package shell

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// TestBackgroundShellManager_JobsReportsRunningAndFinished pins the
// snapshot the web session panel lists: every job the manager keeps,
// oldest first, with its session, its start, and how it ended.
func TestBackgroundShellManager_JobsReportsRunningAndFinished(t *testing.T) {
	t.Parallel()
	manager := newBackgroundShellManager()
	t.Cleanup(func() { manager.KillAll(context.Background()) })

	before := time.Now()
	finished, err := manager.StartWithSession(t.Context(), nil, t.TempDir(), nil, "echo out; exit 3", "fails on purpose", "s1", testMaxJobs)
	require.NoError(t, err)
	finished.Wait()
	running, err := manager.StartWithSession(t.Context(), nil, t.TempDir(), nil, "sleep 30", "", "s2", testMaxJobs)
	require.NoError(t, err)

	jobs := manager.Jobs()
	require.Len(t, jobs, 2)
	require.Equal(t, finished.ID, jobs[0].ID, "oldest first")
	require.Equal(t, "echo out; exit 3", jobs[0].Command)
	require.Equal(t, "fails on purpose", jobs[0].Description)
	require.Equal(t, "s1", jobs[0].SessionID)
	require.True(t, jobs[0].Done)
	require.Equal(t, 3, jobs[0].ExitCode)
	require.False(t, jobs[0].StartedAt.Before(before.Truncate(time.Second)))
	require.False(t, jobs[0].CompletedAt.IsZero())

	require.Equal(t, running.ID, jobs[1].ID)
	require.Equal(t, "s2", jobs[1].SessionID)
	require.False(t, jobs[1].Done)
	require.Zero(t, jobs[1].ExitCode)
	require.True(t, jobs[1].CompletedAt.IsZero(), "a running job has no completion")
}

// TestBackgroundShell_InfoFollowsALateSession pins that a job whose
// session is attached after it started reports that session.
func TestBackgroundShell_InfoFollowsALateSession(t *testing.T) {
	t.Parallel()
	manager := newBackgroundShellManager()
	t.Cleanup(func() { manager.KillAll(context.Background()) })
	job, err := manager.Start(t.Context(), nil, t.TempDir(), nil, "sleep 30", "", testMaxJobs)
	require.NoError(t, err)
	require.Equal(t, "", job.Info().SessionID)
	job.SetSessionID("s9")
	require.Equal(t, "s9", job.Info().SessionID)
}
