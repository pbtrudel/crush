//go:build unix

package web

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"golang.org/x/sys/unix"
)

// TestSearchWalkRefusesAFIFOInPlaceOfADirectory pins the open of a walked
// directory: a listing that saw a directory whose name is a FIFO by the
// time the walk opens it answers at once instead of waiting for a writer.
func TestSearchWalkRefusesAFIFOInPlaceOfADirectory(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "sub", "parser.go"), "package parser\n")
	sub := dirEntryNamed(t, root, "sub")
	require.True(t, sub.IsDir())
	require.NoError(t, os.RemoveAll(filepath.Join(root, "sub")))
	require.NoError(t, unix.Mkfifo(filepath.Join(root, "sub"), 0o644))

	w := newTestSearchWalk(t, root)
	done := make(chan struct{})
	go func() {
		defer close(done)
		w.walk("sub", sub)
	}()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("the walk blocked on a FIFO where a directory was expected")
	}
	require.Empty(t, w.matches)
	require.False(t, w.truncated)
}
