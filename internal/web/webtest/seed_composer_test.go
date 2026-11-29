package webtest

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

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

// TestSeedComposerLeavesExistingFilesAlone pins the second guard: a file
// already in the project directory is never overwritten, so pointing the
// fake at a real checkout cannot clobber it.
func TestSeedComposerLeavesExistingFilesAlone(t *testing.T) {
	t.Parallel()
	f := NewFake()
	f.WorkDir = t.TempDir()
	readme := filepath.Join(f.WorkDir, "README.md")
	require.NoError(t, os.WriteFile(readme, []byte("ORIGINAL"), 0o644))
	require.NoError(t, SeedComposer(f, time.Now()))

	data, err := os.ReadFile(readme)
	require.NoError(t, err)
	require.Equal(t, "ORIGINAL", string(data))
	// A fixture that does not exist yet still lands.
	parser, err := os.ReadFile(filepath.Join(f.WorkDir, "internal", "parser", "parser.go"))
	require.NoError(t, err)
	require.Contains(t, string(parser), "package parser")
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

// TestComposerRunStopsANormalTurnWithACanceledFinish pins the other stop
// path: a Scripted turn waiting for a permission is canceled, and the
// wrapper writes the canceled finish the agent would persist.
func TestComposerRunStopsANormalTurnWithACanceledFinish(t *testing.T) {
	t.Parallel()
	f := NewFake()
	events := f.SubscribeEvents(t.Context())
	run := ComposerRun(f, Scripted(f))
	done := make(chan error, 1)
	go func() { done <- run(t.Context(), "s1", "ask for permission", nil) }()
	waitForAssistantEvent(t, events)
	f.AgentCancel("s1")
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("the normal turn did not stop")
	}
	finish := requireLastFinish(t, f, "s1")
	require.Equal(t, message.FinishReasonCanceled, finish.Reason)
	require.Empty(t, f.AgentQueuedPromptsList("s1"))
	require.False(t, f.AgentIsSessionBusy("s1"))
}

// waitForAssistantEvent waits until the scripted agent has streamed an
// assistant update, so a stop lands mid-turn rather than before it starts.
func waitForAssistantEvent(t *testing.T, events <-chan any) {
	t.Helper()
	deadline := time.After(2 * time.Second)
	for {
		select {
		case ev := <-events:
			if msg, ok := ev.(pubsub.Event[message.Message]); ok && msg.Payload.Role == message.Assistant {
				return
			}
		case <-deadline:
			t.Fatal("the scripted turn never streamed an assistant update")
		}
	}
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

// TestComposerRunClearQueueSharesTheRunMutex clears the queue while a
// scripted run drains it; the run reads the empty queue and finishes.
func TestComposerRunClearQueueSharesTheRunMutex(t *testing.T) {
	t.Parallel()
	f := NewFake()
	started := make(chan struct{})
	var once sync.Once
	next := func(_ context.Context, _, _ string, _ []message.Attachment) error {
		once.Do(func() { close(started) })
		time.Sleep(5 * time.Millisecond)
		return nil
	}
	run := ComposerRun(f, next)
	f.SetSessionQueued("s1", []string{"second", "third"})
	done := make(chan error, 1)
	go func() { done <- run(t.Context(), "s1", "first", nil) }()
	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("the run did not start")
	}
	f.AgentClearQueue("s1")
	select {
	case err := <-done:
		require.NoError(t, err)
	case <-time.After(2 * time.Second):
		t.Fatal("the run did not finish")
	}
	require.Empty(t, f.AgentQueuedPromptsList("s1"))
	require.False(t, f.AgentIsSessionBusy("s1"))
}

// TestAgentClearQueueUsesTheHook pins that the scripted run owns the
// clear when it installed its hook.
func TestAgentClearQueueUsesTheHook(t *testing.T) {
	t.Parallel()
	f := NewFake()
	f.SetSessionQueued("s1", []string{"later"})
	var got string
	f.OnClearQueue = func(sid string) { got = sid }
	f.AgentClearQueue("s1")
	require.Equal(t, "s1", got)
	require.Equal(t, []string{"later"}, f.AgentQueuedPromptsList("s1"), "the hook owns the clear")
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

// TestComposerAutomationGoal pins the TUI's goal wording and the
// per-session state: another session has no goal of its own.
func TestComposerAutomationGoal(t *testing.T) {
	t.Parallel()
	f := NewFake()
	reply, err := f.ComposerAutomation(t.Context(), "s1", "goal", "ship the parser")
	require.NoError(t, err)
	require.Equal(t, "Goal set: ship the parser", reply)
	reply, err = f.ComposerAutomation(t.Context(), "s1", "goal", "status")
	require.NoError(t, err)
	require.Regexp(t, `^Goal active · turn 0/100 · \d+s$`, reply)

	// A padded status and an empty argument both ask for the status.
	reply, err = f.ComposerAutomation(t.Context(), "s1", "goal", "  status  ")
	require.NoError(t, err)
	require.Regexp(t, `^Goal active · turn 0/100 · \d+s$`, reply)
	reply, err = f.ComposerAutomation(t.Context(), "s1", "goal", "")
	require.NoError(t, err)
	require.Regexp(t, `^Goal active · turn 0/100 · \d+s$`, reply)

	// The goal belongs to s1 only.
	reply, err = f.ComposerAutomation(t.Context(), "s2", "goal", "status")
	require.NoError(t, err)
	require.Equal(t, "No goal set", reply)

	// A budget flag is not part of the objective.
	reply, err = f.ComposerAutomation(t.Context(), "s3", "goal", "polish the parser --max-turns 5")
	require.NoError(t, err)
	require.Equal(t, "Goal set: polish the parser", reply)
	reply, err = f.ComposerAutomation(t.Context(), "s3", "goal", "status")
	require.NoError(t, err)
	require.Regexp(t, `^Goal active · turn 0/5 · \d+s$`, reply)

	reply, err = f.ComposerAutomation(t.Context(), "s1", "goal", "clear")
	require.NoError(t, err)
	require.Equal(t, "Goal cleared", reply)
	reply, err = f.ComposerAutomation(t.Context(), "s1", "goal", "clear")
	require.NoError(t, err)
	require.Equal(t, "No goal set", reply)
}

// TestComposerAutomationTruncatesTheGoal pins the 60-rune goal title the
// TUI shows after "Goal set: ".
func TestComposerAutomationTruncatesTheGoal(t *testing.T) {
	t.Parallel()
	f := NewFake()
	objective := strings.Repeat("é", 70)
	reply, err := f.ComposerAutomation(t.Context(), "s1", "goal", objective)
	require.NoError(t, err)
	title, ok := strings.CutPrefix(reply, "Goal set: ")
	require.True(t, ok)
	require.Equal(t, 60, utf8.RuneCountInString(title))
	require.True(t, strings.HasSuffix(title, "…"), "got %q", title)
}

// TestComposerAutomationLoopRefusesInPlanMode pins the TUI's refusal, and
// the start line's shape once plan mode is off.
func TestComposerAutomationLoopRefusesInPlanMode(t *testing.T) {
	t.Parallel()
	f := NewFake()
	f.SetPlanMode(true)
	for _, args := range []string{"10m check the build", "status", "clear"} {
		reply, err := f.ComposerAutomation(t.Context(), "s1", "loop", args)
		require.NoError(t, err)
		require.Equal(t, "Loops cannot start in plan mode; leave plan mode and run /loop again", reply)
	}
	f.SetPlanMode(false)
	reply, err := f.ComposerAutomation(t.Context(), "s1", "loop", "10m check the build")
	require.NoError(t, err)
	require.Regexp(t, `^Loop started · [0-9a-f]{8} · every 10m$`, reply)
	reply, err = f.ComposerAutomation(t.Context(), "s1", "loop", "check the build")
	require.NoError(t, err)
	require.Regexp(t, `^Loop started · [0-9a-f]{8} · self-paced$`, reply)
}

// TestComposerAutomationLoops pins status, the real start line and clear.
func TestComposerAutomationLoops(t *testing.T) {
	t.Parallel()
	f := NewFake()
	reply, err := f.ComposerAutomation(t.Context(), "s1", "loop", "status")
	require.NoError(t, err)
	require.Equal(t, "No loops scheduled", reply)
	reply, err = f.ComposerAutomation(t.Context(), "s1", "loop", "  status  ")
	require.NoError(t, err)
	require.Equal(t, "No loops scheduled", reply)

	reply, err = f.ComposerAutomation(t.Context(), "s1", "loop", "5m check the build")
	require.NoError(t, err)
	require.Regexp(t, `^Loop started · [0-9a-f]{8} · every 5m$`, reply)
	reply, err = f.ComposerAutomation(t.Context(), "s1", "loop", "status")
	require.NoError(t, err)
	require.Regexp(t, `^Loops: [0-9a-f]{8} · every 5m · next in \d+s$`, reply)

	reply, err = f.ComposerAutomation(t.Context(), "s1", "loop", "clear")
	require.NoError(t, err)
	require.Equal(t, "Loop stopped · 1 scheduled tasks cancelled", reply)
	reply, err = f.ComposerAutomation(t.Context(), "s1", "loop", "status")
	require.NoError(t, err)
	require.Equal(t, "No loops scheduled", reply)
}
