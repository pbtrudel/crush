package app

import (
	"testing"
	"time"

	"github.com/charmbracelet/crush/internal/config"
	"github.com/stretchr/testify/require"
)

// TestReloadConfigAnnouncesTheReload pins Ruling R27's companion: a reload
// re-reads the config, so the app announces it on the same bus the frames
// come from, and every tab drops its stale notice whichever side reloaded
// (Task 15 fix round 1).
func TestReloadConfigAnnouncesTheReload(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	app := NewForTest(ctx)
	t.Cleanup(app.ShutdownForTest)
	workDir := t.TempDir()
	dataDir := t.TempDir()
	store, err := config.Load(ctx, workDir, dataDir, false)
	require.NoError(t, err)
	app.config = store

	events := app.Events(ctx)
	require.NoError(t, app.ReloadConfig(ctx))

	deadline := time.After(2 * time.Second)
	for {
		select {
		case ev := <-events:
			if _, ok := ev.Payload.(ConfigReloadedMsg); ok {
				return
			}
		case <-deadline:
			t.Fatal("the reload announced nothing on the event bus")
		}
	}
}

// A reload that failed says nothing: the notice has to stay.
func TestFailedReloadAnnouncesNothing(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	app := NewForTest(ctx)
	t.Cleanup(app.ShutdownForTest)
	events := app.Events(ctx)
	require.Error(t, app.ReloadConfig(ctx), "no config is loaded")
	select {
	case ev := <-events:
		if _, ok := ev.Payload.(ConfigReloadedMsg); ok {
			t.Fatal("a failed reload announced itself")
		}
	case <-time.After(200 * time.Millisecond):
	}
}
