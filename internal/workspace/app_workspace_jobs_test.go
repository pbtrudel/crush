package workspace

import (
	"context"
	"testing"

	"github.com/charmbracelet/crush/internal/shell"
	"github.com/stretchr/testify/require"
)

// TestAppWorkspaceReadsTheProcessJobs pins the jobs capability the web
// gateway reads: the process's own background manager, through the
// in-process workspace only.
func TestAppWorkspaceReadsTheProcessJobs(t *testing.T) {
	t.Parallel()
	w := &AppWorkspace{}
	manager := shell.GetBackgroundShellManager()
	job, err := manager.StartWithSession(t.Context(), nil, t.TempDir(), nil, "echo hello; echo oops >&2", "", "ws-jobs-test", 50)
	require.NoError(t, err)
	t.Cleanup(func() { _ = manager.Remove(job.ID) })
	job.Wait()

	var found *shell.BackgroundShellInfo
	for _, info := range w.BackgroundJobs() {
		if info.ID == job.ID {
			found = &info
		}
	}
	require.NotNil(t, found, "the job is listed")
	require.Equal(t, "ws-jobs-test", found.SessionID)
	require.True(t, found.Done)

	stdout, stderr, ok := w.BackgroundJobOutput(job.ID)
	require.True(t, ok)
	require.Contains(t, stdout, "hello")
	require.Contains(t, stderr, "oops")

	_, _, ok = w.BackgroundJobOutput("no-such-job")
	require.False(t, ok)
	require.ErrorIs(t, w.KillBackgroundJob(context.Background(), "no-such-job"), shell.ErrBackgroundShellNotFound)
}
