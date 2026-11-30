//go:build unix

package fsext

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"
	"golang.org/x/sys/unix"
)

// unsafeIgnoreTree writes a tree whose .gitignore is a special file a
// cloned repository can carry: a FIFO that blocks an open until a writer
// arrives, or a link to a device that never ends.
func unsafeIgnoreTree(t *testing.T, kind string) string {
	t.Helper()
	dir := t.TempDir()
	parser := filepath.Join(dir, "internal", "parser")
	require.NoError(t, os.MkdirAll(parser, 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(parser, "parser.go"), []byte("package parser\n"), 0o644))
	path := filepath.Join(dir, ".gitignore")
	switch kind {
	case "fifo":
		require.NoError(t, unix.Mkfifo(path, 0o644))
	case "device":
		require.NoError(t, os.Symlink("/dev/zero", path))
	default:
		t.Fatalf("unknown ignore file kind %q", kind)
	}
	return dir
}

// TestUnsafeIgnoreFileDoesNotBlockAListing pins that a listing whose
// ignore file is a FIFO or a device still answers.
func TestUnsafeIgnoreFileDoesNotBlockAListing(t *testing.T) {
	t.Parallel()
	for _, kind := range []string{"fifo", "device"} {
		t.Run(kind, func(t *testing.T) {
			t.Parallel()
			dir := unsafeIgnoreTree(t, kind)
			err := readWithin(t, func() error {
				_, _, err := ListDirectory(dir, nil, -1, -1)
				return err
			})
			require.NoError(t, err)
		})
	}
}

// TestUnsafeIgnoreFileContributesNoPatterns pins the same for the agent's
// glob: a special ignore file is skipped, not read, so it ignores nothing.
func TestUnsafeIgnoreFileContributesNoPatterns(t *testing.T) {
	t.Parallel()
	for _, kind := range []string{"fifo", "device"} {
		t.Run(kind, func(t *testing.T) {
			t.Parallel()
			dir := unsafeIgnoreTree(t, kind)
			parser := filepath.Join(dir, "internal", "parser", "parser.go")
			err := readWithin(t, func() error {
				if NewFastGlobWalker(dir).ShouldSkip(parser) {
					return errors.New("a special ignore file was read as patterns")
				}
				return nil
			})
			require.NoError(t, err)
		})
	}
}

// TestReadIgnoreHandleRefusesASpecialHandle pins the second guard: a
// name that was a regular file when it was listed can be a FIFO or a
// device by the time it is opened, and the open handle's own stat must
// refuse it instead of reading from it.
func TestReadIgnoreHandleRefusesASpecialHandle(t *testing.T) {
	t.Parallel()
	fifo := filepath.Join(t.TempDir(), ".gitignore")
	require.NoError(t, unix.Mkfifo(fifo, 0o644))
	handles := map[string]func() (*os.File, error){
		"fifo": func() (*os.File, error) {
			return os.OpenFile(fifo, os.O_RDONLY|ignoreOpenFlag, 0)
		},
		"device": func() (*os.File, error) { return os.Open("/dev/zero") },
	}
	for name, open := range handles {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f, err := open()
			require.NoError(t, err)
			defer f.Close()
			var data []byte
			require.NoError(t, readWithin(t, func() error {
				data = readIgnoreHandle(f)
				return nil
			}))
			require.Empty(t, data)
		})
	}
}

// TestSymlinkedIgnoreFileIsSkipped pins the link rule: git checks links
// out of a cloned repository, so a .gitignore that is a symlink could
// name anything on the host and contributes no patterns.
func TestSymlinkedIgnoreFileIsSkipped(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "shared.ignore"), []byte("*.waves\n"), 0o644))
	require.NoError(t, os.Symlink("shared.ignore", filepath.Join(dir, ".gitignore")))
	require.NoError(t, os.WriteFile(filepath.Join(dir, "a.waves"), nil, 0o644))
	require.False(t, NewFastGlobWalker(dir).ShouldSkip(filepath.Join(dir, "a.waves")),
		"a symlinked ignore file contributes no patterns")

	// The same patterns in a regular file do apply, so this test can fail.
	plain := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(plain, ".gitignore"), []byte("*.waves\n"), 0o644))
	require.NoError(t, os.WriteFile(filepath.Join(plain, "a.waves"), nil, 0o644))
	require.True(t, NewFastGlobWalker(plain).ShouldSkip(filepath.Join(plain, "a.waves")))
}
