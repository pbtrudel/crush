package db

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/charmbracelet/crush/internal/lock"
	"github.com/stretchr/testify/require"
)

func TestConnect_SharesConnectionForSameDataDir(t *testing.T) {
	dataDir := t.TempDir()

	conn1, err := Connect(context.Background(), dataDir)
	require.NoError(t, err)

	conn2, err := Connect(context.Background(), dataDir)
	require.NoError(t, err)

	require.Same(t, conn1, conn2, "should return the same *sql.DB for the same data dir")

	// Releasing once should not close the connection.
	require.NoError(t, Release(dataDir))
	require.NoError(t, conn1.PingContext(context.Background()), "connection should still be usable after partial release")

	// Releasing again should close it.
	require.NoError(t, Release(dataDir))
	require.Error(t, conn1.PingContext(context.Background()), "connection should be closed after final release")
}

func TestConnect_SeparateConnectionsForDifferentDataDirs(t *testing.T) {
	dir1 := t.TempDir()
	dir2 := t.TempDir()

	conn1, err := Connect(context.Background(), dir1)
	require.NoError(t, err)

	conn2, err := Connect(context.Background(), dir2)
	require.NoError(t, err)

	require.NotSame(t, conn1, conn2, "different data dirs should get different connections")

	require.NoError(t, Release(dir1))
	require.NoError(t, Release(dir2))
}

// TestConnect_PathWithURIMetacharacters guards that "#", "?" and "%" in
// the data directory are escaped in the SQLite DSN, not parsed as URI syntax.
func TestConnect_PathWithURIMetacharacters(t *testing.T) {
	t.Cleanup(ResetPool)

	dataDir := filepath.Join(t.TempDir(), "C#app", "100%41")
	_, err := Connect(context.Background(), dataDir)
	require.NoError(t, err)
	require.NoError(t, Release(dataDir))
	require.FileExists(t, filepath.Join(dataDir, "crush.db"))
}

func TestRelease_NoopForUnknownDataDir(t *testing.T) {
	require.NoError(t, Release("/nonexistent/path"), "releasing unknown data dir should not error")
}

// TestConnect_FailsWhenDataDirLocked simulates a second crush process by
// taking the data-dir lock directly via the OS primitive on a separate
// file descriptor and then asserting that Connect surfaces a clean
// ErrDataDirLocked instead of opening the database under contention.
func TestConnect_FailsWhenDataDirLocked(t *testing.T) {
	dataDir := t.TempDir()
	lockPath := filepath.Join(dataDir, dataDirLockFile)

	release, err := lock.TryFile(lockPath)
	require.NoError(t, err, "expected to take the data-dir lock for the first time")
	t.Cleanup(release)

	_, err = Connect(context.Background(), dataDir, WithDataDirLock(true))
	require.Error(t, err, "Connect must refuse to open a locked data dir")
	require.ErrorIs(t, err, ErrDataDirLocked)
}

// TestConnect_SucceedsAfterContenderReleases ensures the lock is purely
// advisory and that a clean release lets the next Connect proceed.
func TestConnect_SucceedsAfterContenderReleases(t *testing.T) {
	dataDir := t.TempDir()
	lockPath := filepath.Join(dataDir, dataDirLockFile)

	release, err := lock.TryFile(lockPath)
	require.NoError(t, err)

	_, err = Connect(context.Background(), dataDir, WithDataDirLock(true))
	require.ErrorIs(t, err, ErrDataDirLocked)

	release()

	conn, err := Connect(context.Background(), dataDir, WithDataDirLock(true))
	require.NoError(t, err, "Connect should succeed once the contender releases the lock")
	require.NoError(t, conn.PingContext(context.Background()))
	require.NoError(t, Release(dataDir))
}

// TestConnect_LockReleasedOnFinalRelease confirms that closing the last
// reference to a pool entry also drops the OS lock, so subsequent
// processes can take the data dir.
func TestConnect_LockReleasedOnFinalRelease(t *testing.T) {
	dataDir := t.TempDir()
	lockPath := filepath.Join(dataDir, dataDirLockFile)

	conn, err := Connect(context.Background(), dataDir, WithDataDirLock(true))
	require.NoError(t, err)
	require.NoError(t, conn.PingContext(context.Background()))

	// Holding the in-process entry must keep the OS lock held so a
	// "second process" (simulated by a fresh lock.TryFile call) is
	// rejected.
	_, lockErr := lock.TryFile(lockPath)
	require.Error(t, lockErr)
	require.True(t, errors.Is(lockErr, lock.ErrContended), "expected contended lock while pool entry is live")

	require.NoError(t, Release(dataDir))

	// After the final release the lock is free again.
	release, err := lock.TryFile(lockPath)
	require.NoError(t, err, "expected lock to be released after final Release")
	release()
}

// TestConnect_SharedPoolDoesNotReacquireLock makes sure that subsequent
// in-process Connect calls reuse the existing OS lock through refcount,
// not by re-acquiring it. The simplest observable signal of correctness
// is that the second Connect does not error and the lock is still held
// after a single Release.
func TestConnect_SharedPoolDoesNotReacquireLock(t *testing.T) {
	dataDir := t.TempDir()
	lockPath := filepath.Join(dataDir, dataDirLockFile)

	_, err := Connect(context.Background(), dataDir, WithDataDirLock(true))
	require.NoError(t, err)

	_, err = Connect(context.Background(), dataDir, WithDataDirLock(true))
	require.NoError(t, err)

	// Drop one reference; lock must still be held.
	require.NoError(t, Release(dataDir))
	_, lockErr := lock.TryFile(lockPath)
	require.ErrorIs(t, lockErr, lock.ErrContended)

	require.NoError(t, Release(dataDir))
}

// TestConnect_SharesEntryAcrossDataDirSpellings guards that a symlinked
// spelling of an open data dir reuses its pool entry instead of contending
// for its lock.
func TestConnect_SharesEntryAcrossDataDirSpellings(t *testing.T) {
	t.Cleanup(ResetPool)

	dataDir := t.TempDir()
	alias := filepath.Join(t.TempDir(), "alias")
	if err := os.Symlink(dataDir, alias); err != nil {
		t.Skipf("cannot create symlink: %v", err)
	}

	conn1, err := Connect(context.Background(), dataDir, WithDataDirLock(true))
	require.NoError(t, err)
	conn2, err := Connect(context.Background(), alias, WithDataDirLock(true))
	require.NoError(t, err)
	require.Same(t, conn1, conn2)

	require.NoError(t, Release(dataDir))
	require.NoError(t, Release(alias))
	require.Error(t, conn1.PingContext(context.Background()))
}

// TestConnect_SkipLockEnvBypassesAcquisition exercises the escape
// hatch used by users on filesystems where flock is unreliable.
func TestConnect_SkipLockEnvBypassesAcquisition(t *testing.T) {
	dataDir := t.TempDir()
	lockPath := filepath.Join(dataDir, dataDirLockFile)

	release, err := lock.TryFile(lockPath)
	require.NoError(t, err)
	t.Cleanup(release)

	t.Setenv("CRUSH_SKIP_DATADIR_LOCK", "1")

	conn, err := Connect(context.Background(), dataDir, WithDataDirLock(true))
	require.NoError(t, err, "skip-lock env should bypass contention")
	require.NoError(t, conn.PingContext(context.Background()))
	require.NoError(t, Release(dataDir))
}

// TestConnect_DefaultIgnoresContendedLock confirms that without
// WithDataDirLock(true) the lock file is irrelevant: a contender can
// hold lock.TryFile and Connect still succeeds. This pins the
// local-mode default to its pre-lock behavior.
func TestConnect_DefaultIgnoresContendedLock(t *testing.T) {
	dataDir := t.TempDir()
	lockPath := filepath.Join(dataDir, dataDirLockFile)

	release, err := lock.TryFile(lockPath)
	require.NoError(t, err, "expected to take the data-dir lock for the first time")
	t.Cleanup(release)

	conn, err := Connect(context.Background(), dataDir)
	require.NoError(t, err, "default Connect must not take the lock and must succeed under contention")
	require.NoError(t, conn.PingContext(context.Background()))
	require.NoError(t, Release(dataDir))
}

// TestConnect_ServerPathFailsWhenDataDirLocked is the server's
// workspace-bootstrap analogue of TestConnect_FailsWhenDataDirLocked:
// passing WithDataDirLock(true) must surface ErrDataDirLocked when a
// contender already holds the lock.
func TestConnect_ServerPathFailsWhenDataDirLocked(t *testing.T) {
	dataDir := t.TempDir()
	lockPath := filepath.Join(dataDir, dataDirLockFile)

	release, err := lock.TryFile(lockPath)
	require.NoError(t, err, "expected to take the data-dir lock for the first time")
	t.Cleanup(release)

	_, err = Connect(context.Background(), dataDir, WithDataDirLock(true))
	require.Error(t, err, "server-path Connect must refuse to open a locked data dir")
	require.ErrorIs(t, err, ErrDataDirLocked)
}

// TestConnect_AppliesMissingOutOfOrderMigration guards that a database
// whose goose_db_version row for one already-applied migration was
// lost still opens: the fork interleaves its migrations with upstream,
// so the next upstream merge can make an applied version sit below the
// newest one, and goose otherwise refuses to start.
func TestConnect_AppliesMissingOutOfOrderMigration(t *testing.T) {
	t.Cleanup(ResetPool)

	dataDir := t.TempDir()
	_, err := Connect(context.Background(), dataDir)
	require.NoError(t, err)
	require.NoError(t, Release(dataDir))

	// Delete the row for a migration that is safe to replay: it only
	// creates an index IF NOT EXISTS and nothing drops it.
	raw, err := openDB(filepath.Join(dataDir, "crush.db"))
	require.NoError(t, err)
	_, err = raw.ExecContext(context.Background(), "DELETE FROM goose_db_version WHERE version_id = ?", int64(20261122000000))
	require.NoError(t, err)
	require.NoError(t, raw.Close())

	conn, err := Connect(context.Background(), dataDir)
	require.NoError(t, err, "a missing out-of-order migration must not block startup")
	require.NoError(t, conn.PingContext(context.Background()))

	var applied int
	require.NoError(t, conn.QueryRowContext(context.Background(), "SELECT count(*) FROM goose_db_version WHERE version_id = ?", int64(20261122000000)).Scan(&applied))
	require.Equal(t, 1, applied, "the missing migration must be re-applied")

	require.NoError(t, Release(dataDir))
}

// TestConnect_SerializesMigrations guards that two processes starting
// against the same data directory cannot run migrations at the same
// time: the second one waits for the migration lock instead of racing
// the first on the same ALTER TABLE.
func TestConnect_SerializesMigrations(t *testing.T) {
	t.Cleanup(ResetPool)

	dataDir := t.TempDir()
	release, err := lock.TryFile(filepath.Join(dataDir, migrateLockFile))
	require.NoError(t, err, "expected to take the migration lock for the first time")

	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	_, err = Connect(ctx, dataDir)
	require.Error(t, err, "Connect must not migrate while another process holds the migration lock")
	require.ErrorIs(t, err, context.DeadlineExceeded)

	release()

	_, err = Connect(context.Background(), dataDir)
	require.NoError(t, err, "Connect should migrate once the contender releases the lock")

	// The migration lock must be dropped again so the next process can
	// migrate.
	release, err = lock.TryFile(filepath.Join(dataDir, migrateLockFile))
	require.NoError(t, err, "migration lock must be released after migrating")
	release()

	require.NoError(t, Release(dataDir))
}
