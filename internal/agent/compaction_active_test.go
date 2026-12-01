package agent

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"charm.land/fantasy"
	"github.com/charmbracelet/crush/internal/session"
	"github.com/stretchr/testify/require"
)

// holdingCompactionModel answers the live step, which pushes the session
// past the auto-compaction limit, and then holds the compaction request open
// until the test releases it or the run is cancelled. The compaction is the
// second tool-bearing request: title generation carries no tools. A request
// after the compaction belongs to a prompt handed off behind it and gets a
// short, ordinary answer.
type holdingCompactionModel struct {
	finishStreamModel
	mu       sync.Mutex
	requests int
	calls    []fantasy.Call

	// failErr, when set, fails the compaction request once the test
	// releases it, instead of returning a summary.
	failErr error

	entered   chan struct{}
	release   chan struct{}
	cancelled chan struct{}
}

func (m *holdingCompactionModel) Stream(ctx context.Context, call fantasy.Call) (fantasy.StreamResponse, error) {
	if len(call.Tools) == 0 {
		return m.finishStreamModel.Stream(ctx, call)
	}
	m.mu.Lock()
	m.calls = append(m.calls, call)
	m.requests++
	request := m.requests
	m.mu.Unlock()
	switch request {
	case 1:
		// Above the default half-of-200,000-token auto-compaction limit, so
		// the finished turn compacts instead of answering and stopping.
		return replayStreamParts(answer("done", fantasy.FinishReasonStop, 150_000).parts), nil
	case 2:
		close(m.entered)
		select {
		case <-m.release:
		case <-ctx.Done():
			close(m.cancelled)
			return nil, ctx.Err()
		}
		if m.failErr != nil {
			return nil, m.failErr
		}
		return replayStreamParts(answer("# Conversation Summary\n\nAll good.", fantasy.FinishReasonStop, 1_000).parts), nil
	}
	return replayStreamParts(answer("answered", fantasy.FinishReasonStop, 1_000).parts), nil
}

// promptCount reports how many model requests carried text in their prompt.
func (m *holdingCompactionModel) promptCount(t *testing.T, text string) int {
	t.Helper()
	m.mu.Lock()
	calls := make([]fantasy.Call, len(m.calls))
	copy(calls, m.calls)
	m.mu.Unlock()
	count := 0
	for _, call := range calls {
		if strings.Contains(callPromptText(t, call), text) {
			count++
		}
	}
	return count
}

func newHoldingCompactionAgent(t *testing.T, env fakeEnv) (*sessionAgent, *holdingCompactionModel) {
	t.Helper()
	model := &holdingCompactionModel{
		finishStreamModel: finishStreamModel{text: "unused"},
		entered:           make(chan struct{}),
		release:           make(chan struct{}),
		cancelled:         make(chan struct{}),
	}
	// A tool gives the agent a tool-bearing palette, so a compaction request is
	// distinguishable from title generation, which carries none.
	return newCompactionAgent(env, model, nil, false, &recordingTool{name: "alpha"}), model
}

// startCompacting runs one turn in the background and returns the channel its
// result lands on once the auto-compaction has started.
func startCompacting(t *testing.T, agent *sessionAgent, env fakeEnv, model *holdingCompactionModel) (session.Session, <-chan error) {
	t.Helper()
	sess, err := env.sessions.Create(t.Context(), "busy")
	require.NoError(t, err)
	done := make(chan error, 1)
	go func() {
		_, runErr := agent.Run(t.Context(), SessionAgentCall{SessionID: sess.ID, Prompt: "hello"})
		done <- runErr
	}()
	select {
	case <-model.entered:
	case err := <-done:
		t.Fatalf("the run ended before compacting: %v", err)
	case <-time.After(10 * time.Second):
		t.Fatal("the auto-compaction never started")
	}
	return sess, done
}

// Auto-compaction belongs to the turn that triggered it: the session stays
// busy while the summary is written, so a second prompt queues and Esc
// reaches the compaction request instead of finding an idle session.
func TestAutoCompactionKeepsTheSessionBusy(t *testing.T) {
	env := testEnv(t)
	agent, model := newHoldingCompactionAgent(t, env)
	sess, done := startCompacting(t, agent, env, model)

	require.True(t, agent.HasActiveTurn(sess.ID), "the session must stay busy while it compacts")

	agent.Cancel(sess.ID)
	select {
	case <-model.cancelled:
	case <-time.After(10 * time.Second):
		t.Fatal("cancel did not reach the compaction request")
	}
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("the run did not stop after the cancellation")
	}
}

// A usage rollup that lands while the compaction request runs survives it:
// the compaction records its own usage as an increment and adopts its summary
// without writing back totals it read before the rollup.
func TestAutoCompactionKeepsAConcurrentUsageRollup(t *testing.T) {
	env := testEnv(t)
	agent, model := newHoldingCompactionAgent(t, env)
	sess, done := startCompacting(t, agent, env, model)

	require.NoError(t, env.sessions.AddSessionUsage(t.Context(), sess.ID, 0, 0, 5))
	close(model.release)
	select {
	case err := <-done:
		require.NoError(t, err)
	case <-time.After(10 * time.Second):
		t.Fatal("the run did not finish after the compaction was released")
	}

	got, err := env.sessions.Get(t.Context(), sess.ID)
	require.NoError(t, err)
	require.Equal(t, 5.0, got.Cost, "the rollup must survive the compaction's own write")
	require.NotEmpty(t, got.SummaryMessageID, "the session must have been compacted")
}

// Escape during auto-compaction cancels the summary and drops the prompt
// that was queued behind it.
func TestAutoCompactionCancelClearsTheQueue(t *testing.T) {
	t.Parallel()

	env := testEnv(t)
	agent, model := newHoldingCompactionAgent(t, env)
	sess, done := startCompacting(t, agent, env, model)

	agent.enqueueCall(SessionAgentCall{SessionID: sess.ID, Prompt: "queued behind the compaction"})
	require.Equal(t, 1, agent.QueuedPrompts(sess.ID))

	agent.Cancel(sess.ID)
	require.Zero(t, agent.QueuedPrompts(sess.ID), "Escape must clear the queue")

	select {
	case <-model.cancelled:
	case <-time.After(10 * time.Second):
		t.Fatal("cancel did not reach the compaction request")
	}
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("the run did not stop after the cancellation")
	}
	require.Zero(t, model.promptCount(t, "queued behind the compaction"),
		"a prompt cancelled with the compaction must not run")
}

// A prompt typed while the session compacts runs once the summary lands,
// exactly once.
func TestAutoCompactionRunsTheQueuedPromptOnce(t *testing.T) {
	t.Parallel()

	env := testEnv(t)
	agent, model := newHoldingCompactionAgent(t, env)
	sess, done := startCompacting(t, agent, env, model)

	agent.enqueueCall(SessionAgentCall{SessionID: sess.ID, Prompt: "queued behind the compaction"})
	require.Equal(t, 1, agent.QueuedPrompts(sess.ID))

	close(model.release)
	select {
	case err := <-done:
		require.NoError(t, err)
	case <-time.After(10 * time.Second):
		t.Fatal("the run did not finish after the compaction was released")
	}

	require.Zero(t, agent.QueuedPrompts(sess.ID), "the queue must drain")
	require.Equal(t, 1, model.promptCount(t, "queued behind the compaction"),
		"the queued prompt must run exactly once")
	got, err := env.sessions.Get(t.Context(), sess.ID)
	require.NoError(t, err)
	require.NotEmpty(t, got.SummaryMessageID, "the session must have been compacted")
	require.False(t, agent.HasActiveTurn(sess.ID), "the session must be idle once the queue drains")
}

// A compaction that fails must still hand the session to a prompt queued
// while it ran: the turn reports the failure, but the prompt does not sit in
// the queue behind an idle session.
func TestAutoCompactionFailureRunsTheQueuedPrompt(t *testing.T) {
	t.Parallel()

	env := testEnv(t)
	agent, model := newHoldingCompactionAgent(t, env)
	compactionErr := errors.New("summary provider failed")
	model.failErr = compactionErr
	sess, done := startCompacting(t, agent, env, model)

	agent.enqueueCall(SessionAgentCall{SessionID: sess.ID, Prompt: "queued behind the compaction"})
	require.Equal(t, 1, agent.QueuedPrompts(sess.ID))

	close(model.release)
	select {
	case err := <-done:
		require.ErrorIs(t, err, compactionErr, "the turn still reports the failed compaction")
	case <-time.After(10 * time.Second):
		t.Fatal("the run did not finish after the failed compaction")
	}

	require.Zero(t, agent.QueuedPrompts(sess.ID), "the queue must drain")
	require.Equal(t, 1, model.promptCount(t, "queued behind the compaction"),
		"the queued prompt must run exactly once")
	require.False(t, agent.HasActiveTurn(sess.ID), "the session must be idle after the hand-off")
}
