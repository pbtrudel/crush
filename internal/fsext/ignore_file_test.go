package fsext

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

// TestOversizedIgnoreFileIsTruncated pins the read bound: a cloned
// repository can carry a .gitignore that never ends, so only its first
// mebibyte contributes patterns and the rest is ignored.
func TestOversizedIgnoreFileIsTruncated(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	padding := strings.Repeat("# padding\n", 128<<10)
	content := "*.waves\n" + padding + "*.surf\n"
	require.Greater(t, len(content), 1<<20)
	require.NoError(t, os.WriteFile(filepath.Join(dir, ".gitignore"), []byte(content), 0o644))

	dl := NewDirectoryLister(dir)
	require.True(t, dl.shouldIgnore(filepath.Join(dir, "a.waves"), nil, false), "the first pattern fits")
	require.False(t, dl.shouldIgnore(filepath.Join(dir, "b.surf"), nil, false), "the rest of the file is ignored")
}

// TestIgnoreFilesAboveTheRootAreNotRead pins the confinement: a lister only
// reads ignore files inside its root, so a path outside it never pulls in
// the rules of a directory above the root.
func TestIgnoreFilesAboveTheRootAreNotRead(t *testing.T) {
	t.Parallel()
	parent := t.TempDir()
	root := filepath.Join(parent, "root")
	require.NoError(t, os.Mkdir(root, 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(parent, ".gitignore"), []byte("*.waves\n"), 0o644))
	require.NoError(t, os.WriteFile(filepath.Join(root, ".gitignore"), []byte("*.surf\n"), 0o644))

	dl := NewDirectoryLister(root)
	require.Empty(t, dl.getDirPatterns(parent), "the directory above the root")
	require.NotEmpty(t, dl.getDirPatterns(root), "the root itself")
}
