package webtest

import (
	"context"
	"testing"
	"time"

	"github.com/charmbracelet/crush/internal/shell"
	"github.com/stretchr/testify/require"
)

func TestFakeJobsListReadAndKill(t *testing.T) {
	t.Parallel()
	f := NewFake()
	at := time.Unix(1_800_000_000, 0)
	f.SetJob(shell.BackgroundShellInfo{ID: "002", SessionID: "s1", StartedAt: at.Add(time.Second)}, "later", "")
	f.SetJob(shell.BackgroundShellInfo{ID: "001", SessionID: "s1", StartedAt: at}, "out", "err")

	jobs := f.BackgroundJobs()
	require.Equal(t, []string{"001", "002"}, []string{jobs[0].ID, jobs[1].ID}, "oldest first, like the manager")
	stdout, stderr, ok := f.BackgroundJobOutput("001")
	require.True(t, ok)
	require.Equal(t, "out", stdout)
	require.Equal(t, "err", stderr)

	require.NoError(t, f.KillBackgroundJob(context.Background(), "001"))
	require.ErrorIs(t, f.KillBackgroundJob(context.Background(), "001"), shell.ErrBackgroundShellNotFound)
	require.Len(t, f.BackgroundJobs(), 1)
	require.Contains(t, f.CallLog(), "KillBackgroundJob:001")
}
