//go:build linux

package web

import (
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// openFileDescriptors lists the paths this process has open. An entry
// that closes while it is read is skipped.
func openFileDescriptors(t *testing.T) []string {
	t.Helper()
	dirents, err := os.ReadDir("/proc/self/fd")
	require.NoError(t, err)
	paths := make([]string, 0, len(dirents))
	for _, d := range dirents {
		path, err := os.Readlink(filepath.Join("/proc/self/fd", d.Name()))
		if err != nil {
			continue
		}
		paths = append(paths, path)
	}
	return paths
}

// TestWorkspaceFileHoldsNoFileWhileItWaits pins the order of the read
// slot and the open: a request queued behind four others holds no file
// descriptor for the file it waits to read. The wait window is generous,
// so a request that opened the file before queuing has time to show it.
func TestWorkspaceFileHoldsNoFileWhileItWaits(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	realRoot, err := filepath.EvalSymlinks(root)
	require.NoError(t, err)
	// The handle is opened through the resolved root, so the descriptor
	// names the resolved path even where the temp directory is a link.
	target := filepath.Join(realRoot, "guide.md")
	writeFile(t, target, "# Guide\n")
	g, _ := startTestAt(t, realRoot)
	c := authedClient(t, g)

	// Take every slot, so the next request has to wait for one.
	releases := make([]func(), 0, maxConcurrentFileReads)
	for range maxConcurrentFileReads {
		release, err := g.fileReads.acquire(t.Context())
		require.NoError(t, err)
		releases = append(releases, release)
	}

	var wg sync.WaitGroup
	wg.Add(1)
	done := make(chan int, 1)
	go func() {
		defer wg.Done()
		req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, workspaceURL(g, "file", "path", "guide.md"), nil)
		if err != nil {
			done <- 0
			return
		}
		rsp, err := c.Do(req)
		if err != nil {
			done <- 0
			return
		}
		rsp.Body.Close()
		done <- rsp.StatusCode
	}()

	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) {
		select {
		case status := <-done:
			t.Fatalf("the request answered %d while no read slot was free", status)
		default:
		}
		for _, path := range openFileDescriptors(t) {
			require.NotEqual(t, target, path, "a request waiting for a read slot holds the file open")
		}
		time.Sleep(10 * time.Millisecond)
	}

	// The slots are free now: the request reads the file and answers.
	for _, release := range releases {
		release()
	}
	select {
	case status := <-done:
		require.Equal(t, http.StatusOK, status)
	case <-time.After(5 * time.Second):
		t.Fatal("the queued request never answered once a read slot was free")
	}
	wg.Wait()
}
