package webtest

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/charmbracelet/crush/internal/agent/notify"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/permission"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/stretchr/testify/require"
)

func TestSeedComposer(t *testing.T) {
	t.Parallel()
	f := NewFake()
	f.WorkDir = t.TempDir()
	require.NoError(t, SeedComposer(f, time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC)))

	s, err := f.GetSession(t.Context(), ComposerSession)
	require.NoError(t, err)
	require.Equal(t, "Compose a prompt", s.Title)
	msgs, err := f.ListMessages(t.Context(), ComposerSession)
	require.NoError(t, err)
	require.Len(t, msgs, 2)
	require.Equal(t, message.User, msgs[0].Role)

	_, err = f.GetSession(t.Context(), ComposerPlanSession)
	require.NoError(t, err)
	data, err := os.ReadFile(filepath.Join(f.WorkDir, "internal", "parser", "parser.go"))
	require.NoError(t, err)
	require.Contains(t, string(data), "package parser")
	// The @ completion fixtures include a name with a space, which the
	// mention route must round-trip.
	notes, err := os.ReadFile(filepath.Join(f.WorkDir, "docs", "parser notes.md"))
	require.NoError(t, err)
	require.Contains(t, string(notes), "Parser notes")
}

// recordingNext is a next run that records its prompts and returns.
func recordingNext(got chan<- string) func(context.Context, string, string, []message.Attachment) error {
	return func(_ context.Context, _, prompt string, _ []message.Attachment) error {
		got <- prompt
		return nil
	}
}

func TestComposerRunQueuesBehindABusySession(t *testing.T) {
	t.Parallel()
	f := NewFake()
	got := make(chan string, 4)
	run := ComposerRun(f, recordingNext(got))
	f.SetSessionBusy("s1", true)
	require.NoError(t, run(t.Context(), "s1", "second", nil))
	require.Equal(t, []string{"second"}, f.AgentQueuedPromptsList("s1"))
	require.Empty(t, got, "a queued prompt does not run yet")
}

func TestComposerRunDrainsTheQueueInOrder(t *testing.T) {
	t.Parallel()
	f := NewFake()
	got := make(chan string, 4)
	run := ComposerRun(f, recordingNext(got))
	f.SetSessionQueued("s1", []string{"second", "third"})
	require.NoError(t, run(t.Context(), "s1", "first", nil))
	require.Equal(t, "first", <-got)
	require.Equal(t, "second", <-got)
	require.Equal(t, "third", <-got)
	require.Empty(t, f.AgentQueuedPromptsList("s1"))
	require.False(t, f.AgentIsSessionBusy("s1"))
}

func TestComposerRunStopsASlowTurnAndClearsTheQueue(t *testing.T) {
	t.Parallel()
	f := NewFake()
	run := ComposerRun(f, recordingNext(make(chan string, 4)))
	done := make(chan error, 1)
	go func() { done <- run(t.Context(), "s1", "write it slowly", nil) }()
	require.Eventually(t, func() bool { return f.AgentIsSessionBusy("s1") }, 2*time.Second, 10*time.Millisecond)
	f.SetSessionQueued("s1", []string{"later"})
	f.AgentCancel("s1")
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("the slow turn did not stop")
	}
	require.Empty(t, f.AgentQueuedPromptsList("s1"))
	require.False(t, f.AgentIsSessionBusy("s1"))
	finish := requireLastFinish(t, f, "s1")
	require.Equal(t, message.FinishReasonCanceled, finish.Reason)
}

// requireLastFinish returns the finish part of the last message, which the
// composer's end-of-turn surfaces read.
func requireLastFinish(t *testing.T, f *Fake, sid string) message.Finish {
	t.Helper()
	msgs, err := f.ListMessages(t.Context(), sid)
	require.NoError(t, err)
	require.NotEmpty(t, msgs)
	last := msgs[len(msgs)-1]
	require.Equal(t, message.Assistant, last.Role)
	require.NotEmpty(t, last.Parts)
	finish, ok := last.Parts[len(last.Parts)-1].(message.Finish)
	require.True(t, ok, "got %T", last.Parts[len(last.Parts)-1])
	return finish
}

// TestComposerRunFinishesItsTurn pins the end of a completed run: one
// run_complete that is not a cancel, after a final assistant part that
// carries the finish.
func TestComposerRunFinishesItsTurn(t *testing.T) {
	t.Parallel()
	f := NewFake()
	events := f.SubscribeEvents(t.Context())
	run := ComposerRun(f, Scripted(f))
	require.NoError(t, run(t.Context(), "s1", "Port the lexer", nil))
	finish := requireLastFinish(t, f, "s1")
	require.Equal(t, message.FinishReasonEndTurn, finish.Reason)
	var complete []notify.RunComplete
	for len(events) > 0 {
		if ev, ok := (<-events).(pubsub.Event[notify.RunComplete]); ok {
			complete = append(complete, ev.Payload)
		}
	}
	require.Len(t, complete, 1)
	require.False(t, complete[0].Cancelled)
	require.False(t, f.AgentIsSessionBusy("s1"))
}

// TestComposerRunStopsWhenTheContextEnds pins that a shutdown releases a
// slow turn instead of leaving it to the five-second timer.
func TestComposerRunStopsWhenTheContextEnds(t *testing.T) {
	t.Parallel()
	f := NewFake()
	run := ComposerRun(f, recordingNext(make(chan string, 4)))
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan error, 1)
	go func() { done <- run(ctx, "s1", "write it slowly", nil) }()
	require.Eventually(t, func() bool { return f.AgentIsSessionBusy("s1") }, 2*time.Second, 10*time.Millisecond)
	cancel()
	select {
	case err := <-done:
		require.NoError(t, err)
	case <-time.After(2 * time.Second):
		t.Fatal("the canceled turn did not stop")
	}
	require.False(t, f.AgentIsSessionBusy("s1"))
}

func TestSeedComposerPublishesModeChanges(t *testing.T) {
	t.Parallel()
	f := NewFake()
	f.WorkDir = t.TempDir()
	require.NoError(t, SeedComposer(f, time.Now()))
	events := f.SubscribeEvents(t.Context())
	f.PermissionSetMode(permission.PermissionModeYolo)
	select {
	case ev := <-events:
		changed, ok := ev.(pubsub.Event[permission.ModeChangedEvent])
		require.True(t, ok, "got %T", ev)
		require.Equal(t, permission.PermissionModeYolo, changed.Payload.Mode)
	case <-time.After(2 * time.Second):
		t.Fatal("no mode change was published")
	}
}

// TestFakePermissionSetModeIsQuietByDefault pins that the mode event is
// opted into, so a scenario that never sets EmitModeChanges publishes
// nothing new.
func TestFakePermissionSetModeIsQuietByDefault(t *testing.T) {
	t.Parallel()
	f := NewFake()
	events := f.SubscribeEvents(t.Context())
	f.PermissionSetMode(permission.PermissionModeYolo)
	select {
	case ev := <-events:
		t.Fatalf("got %T, want no event", ev)
	case <-time.After(100 * time.Millisecond):
	}
}

func TestComposerAutomation(t *testing.T) {
	t.Parallel()
	reply, err := ComposerAutomation(t.Context(), "s1", "goal", "ship the parser")
	require.NoError(t, err)
	require.Equal(t, "Goal set: ship the parser", reply)
	reply, err = ComposerAutomation(t.Context(), "s1", "goal", "status")
	require.NoError(t, err)
	require.Equal(t, "Goal: ship the parser (in progress)", reply)
}
