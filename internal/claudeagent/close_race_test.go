package claudeagent

import (
	"context"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"charm.land/fantasy"
	"github.com/stretchr/testify/require"
)

// Closing the manager while a step is streaming must wait for the step
// instead of clearing the session's process under it: the step holds the
// session's lock for its whole run, and a state cleared mid-stream is a nil
// dereference on the next read.
func TestCloseWaitsForTheStepInFlight(t *testing.T) {
	fakeExecutable(t)
	t.Setenv("FAKECLAUDE_LOG", filepath.Join(t.TempDir(), "fake.log"))

	manager := NewManager(t.TempDir())
	defer manager.Close()

	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()

	streaming := make(chan struct{})
	release := make(chan struct{})
	var once sync.Once
	stepDone := make(chan error, 1)
	go func() {
		stepDone <- manager.Stream(ctx, turnRequest{
			SessionKey:   "close-race-session",
			Dir:          t.TempDir(),
			Model:        "fake-opus",
			SystemPrompt: "You are a test agent.",
			Prompt: fantasy.Prompt{{
				Role:    fantasy.MessageRoleUser,
				Content: []fantasy.MessagePart{fantasy.TextPart{Text: "Say hello."}},
			}},
		}, func(fantasy.StreamPart) error {
			once.Do(func() { close(streaming) })
			<-release
			return nil
		})
	}()

	select {
	case <-streaming:
	case <-ctx.Done():
		t.Fatal("the fake CLI never streamed a part")
	}

	closed := make(chan struct{})
	go func() {
		manager.Close()
		close(closed)
	}()
	// Give Close the time it needs to reach the session's fields.
	time.Sleep(100 * time.Millisecond)
	close(release)

	select {
	case <-closed:
	case <-ctx.Done():
		t.Fatal("Close never returned")
	}
	select {
	case <-stepDone:
	case <-ctx.Done():
		t.Fatal("the step never returned")
	}
	require.True(t, manager.closed)
}
