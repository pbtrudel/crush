package filetracker

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
	"testing/synctest"
	"time"

	"github.com/charmbracelet/crush/internal/db"
	"github.com/stretchr/testify/require"
)

type testEnv struct {
	ctx        context.Context
	conn       *sql.DB
	q          *db.Queries
	svc        Service
	workingDir string
}

func setupTest(t *testing.T) *testEnv {
	t.Helper()

	conn, err := db.Connect(t.Context(), t.TempDir())
	require.NoError(t, err)
	t.Cleanup(func() { conn.Close() })

	q := db.New(conn)
	workingDir := t.TempDir()
	return &testEnv{
		ctx:        t.Context(),
		conn:       conn,
		q:          q,
		svc:        NewService(q, workingDir),
		workingDir: workingDir,
	}
}

func (e *testEnv) createSession(t *testing.T, sessionID string) {
	t.Helper()
	_, err := e.q.CreateSession(e.ctx, db.CreateSessionParams{
		ID:    sessionID,
		Title: "Test Session",
	})
	require.NoError(t, err)
}

func TestService_RecordRead(t *testing.T) {
	env := setupTest(t)

	sessionID := "test-session-1"
	path := "/path/to/file.go"
	env.createSession(t, sessionID)

	env.svc.RecordRead(env.ctx, sessionID, path)

	lastRead := env.svc.LastReadTime(env.ctx, sessionID, path)
	require.False(t, lastRead.IsZero(), "expected non-zero time after recording read")
	require.WithinDuration(t, time.Now(), lastRead, 2*time.Second)
}

// The read time is what the write guards compare a file's modification time
// against, so it has to keep milliseconds: whole seconds let a write in the
// same second as the read pass for no change.
func TestService_LastReadTimeKeepsMilliseconds(t *testing.T) {
	env := setupTest(t)

	sessionID := "test-session-ms"
	path := "/path/to/file.go"
	env.createSession(t, sessionID)

	env.svc.RecordRead(env.ctx, sessionID, path)

	lastRead := env.svc.LastReadTime(env.ctx, sessionID, path)
	require.False(t, lastRead.IsZero())
	require.WithinDuration(t, time.Now(), lastRead, 50*time.Millisecond,
		"a read recorded now must not be rounded down to the whole second")
}

// read_at used to hold whole seconds, meaning the whole second the read
// happened in. Those rows keep that coarser bound, so a file touched later
// in the same second is still not mistaken for an unchanged one.
func TestService_LastReadTimeReadsLegacySeconds(t *testing.T) {
	env := setupTest(t)

	sessionID := "test-session-legacy"
	path := "/path/to/file.go"
	env.createSession(t, sessionID)

	env.svc.RecordRead(env.ctx, sessionID, path)

	seconds := time.Date(2024, time.March, 1, 10, 30, 0, 0, time.UTC).Unix()
	_, err := env.conn.ExecContext(env.ctx,
		`UPDATE read_files SET read_at = ? WHERE session_id = ?`, seconds, sessionID)
	require.NoError(t, err)

	lastRead := env.svc.LastReadTime(env.ctx, sessionID, path)
	require.Equal(t, time.Unix(seconds, 0).Add(time.Second-time.Millisecond), lastRead,
		"a seconds row must read back as the end of its second")
}

func TestService_LastReadTime_NotFound(t *testing.T) {
	env := setupTest(t)

	lastRead := env.svc.LastReadTime(env.ctx, "nonexistent-session", "/nonexistent/path")
	require.True(t, lastRead.IsZero(), "expected zero time for unread file")
}

func TestService_RecordRead_UpdatesTimestamp(t *testing.T) {
	env := setupTest(t)

	sessionID := "test-session-2"
	path := "/path/to/file.go"
	env.createSession(t, sessionID)

	env.svc.RecordRead(env.ctx, sessionID, path)
	firstRead := env.svc.LastReadTime(env.ctx, sessionID, path)
	require.False(t, firstRead.IsZero())

	synctest.Test(t, func(t *testing.T) {
		time.Sleep(100 * time.Millisecond)
		synctest.Wait()
		env.svc.RecordRead(env.ctx, sessionID, path)
		secondRead := env.svc.LastReadTime(env.ctx, sessionID, path)

		require.False(t, secondRead.Before(firstRead), "second read time should not be before first")
	})
}

func TestService_RecordRead_DifferentSessions(t *testing.T) {
	env := setupTest(t)

	path := "/shared/file.go"
	session1, session2 := "session-1", "session-2"
	env.createSession(t, session1)
	env.createSession(t, session2)

	env.svc.RecordRead(env.ctx, session1, path)

	lastRead1 := env.svc.LastReadTime(env.ctx, session1, path)
	require.False(t, lastRead1.IsZero())

	lastRead2 := env.svc.LastReadTime(env.ctx, session2, path)
	require.True(t, lastRead2.IsZero(), "session 2 should not see session 1's read")
}

func TestService_RecordRead_DifferentPaths(t *testing.T) {
	env := setupTest(t)

	sessionID := "test-session-3"
	path1, path2 := "/path/to/file1.go", "/path/to/file2.go"
	env.createSession(t, sessionID)

	env.svc.RecordRead(env.ctx, sessionID, path1)

	lastRead1 := env.svc.LastReadTime(env.ctx, sessionID, path1)
	require.False(t, lastRead1.IsZero())

	lastRead2 := env.svc.LastReadTime(env.ctx, sessionID, path2)
	require.True(t, lastRead2.IsZero(), "path2 should not be recorded")
}

// TestService_PathsRelativeToWorkingDir guards that read records resolve
// against the workspace, so they survive a server running from another cwd.
func TestService_PathsRelativeToWorkingDir(t *testing.T) {
	env := setupTest(t)
	sessionID := "test-session-4"
	path := filepath.Join(env.workingDir, "main.go")
	env.createSession(t, sessionID)

	t.Chdir(t.TempDir())
	NewService(env.q, env.workingDir).RecordRead(env.ctx, sessionID, path)
	t.Chdir(t.TempDir())
	require.False(t, NewService(env.q, env.workingDir).LastReadTime(env.ctx, sessionID, path).IsZero())
}
