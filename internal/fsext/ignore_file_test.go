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
