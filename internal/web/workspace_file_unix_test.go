//go:build unix

package web

import (
	"encoding/json"
	"io"
	"net/http"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"golang.org/x/sys/unix"
)

// fileAnswer is one answer from a request that must not wait.
type fileAnswer struct {
	status int
	body   string
}

// getWithoutWaiting asks one URL and fails the test if no answer arrives,
// so a route that waits on a FIFO cannot hang the suite.
func getWithoutWaiting(t *testing.T, c *http.Client, target string) fileAnswer {
	t.Helper()
	done := make(chan fileAnswer, 1)
	go func() {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, target, nil)
		if err != nil {
			done <- fileAnswer{}
			return
		}
		rsp, err := c.Do(req)
		if err != nil {
			done <- fileAnswer{}
			return
		}
		defer rsp.Body.Close()
		body, _ := io.ReadAll(rsp.Body)
		done <- fileAnswer{status: rsp.StatusCode, body: string(body)}
	}()
	select {
	case answer := <-done:
		return answer
	case <-time.After(5 * time.Second):
		t.Fatal("the workspace route waited for a writer on a FIFO")
		return fileAnswer{}
	}
}

// TestWorkspaceFileRefusesAFIFOWithoutBlocking pins the non-blocking
// open: a FIFO is refused at once, never waiting for a writer.
func TestWorkspaceFileRefusesAFIFOWithoutBlocking(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	require.NoError(t, unix.Mkfifo(filepath.Join(root, "pipe"), 0o644))
	g, _ := startTestAt(t, root)

	answer := getWithoutWaiting(t, authedClient(t, g), workspaceURL(g, "file", "path", "pipe"))
	require.Equal(t, http.StatusBadRequest, answer.status)
	require.Contains(t, answer.body, "not_a_file")
}

// TestWorkspaceFilesRefusesAFIFOWithoutBlocking pins the same on the
// listing route: a FIFO is not a directory, and asking for it does not
// wait for a writer.
func TestWorkspaceFilesRefusesAFIFOWithoutBlocking(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	require.NoError(t, unix.Mkfifo(filepath.Join(root, "pipe"), 0o644))
	g, _ := startTestAt(t, root)

	answer := getWithoutWaiting(t, authedClient(t, g), workspaceURL(g, "files", "path", "pipe"))
	require.Equal(t, http.StatusBadRequest, answer.status)
	require.Contains(t, answer.body, "not_a_directory")
}

// TestWorkspaceFilesListsAFIFOAsOther pins how a special entry lists: it
// is other, with no size, and the listing does not wait for a writer
// either.
func TestWorkspaceFilesListsAFIFOAsOther(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	require.NoError(t, unix.Mkfifo(filepath.Join(root, "pipe"), 0o644))
	writeFile(t, filepath.Join(root, "main.go"), "package main\n")
	g, _ := startTestAt(t, root)

	answer := getWithoutWaiting(t, authedClient(t, g), workspaceURL(g, "files", "path", ""))
	require.Equal(t, http.StatusOK, answer.status, answer.body)
	var listing workspaceListing
	require.NoError(t, json.Unmarshal([]byte(answer.body), &listing))
	require.Equal(t, []workspaceEntry{
		{Name: "main.go", Type: entryFile, Size: 13},
		{Name: "pipe", Type: entryOther},
	}, listing.Entries)
}
