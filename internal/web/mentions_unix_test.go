//go:build unix

package web

import (
	"path/filepath"
	"testing"
	"time"

	"github.com/charmbracelet/crush/internal/message"
	"github.com/stretchr/testify/require"
	"golang.org/x/sys/unix"
)

// TestMentionAttachmentsSkipsAFIFOWithoutBlocking pins the non-blocking
// open: a FIFO a mention names is skipped at once, never waiting for a
// writer the way a plain open would.
func TestMentionAttachmentsSkipsAFIFOWithoutBlocking(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	require.NoError(t, unix.Mkfifo(filepath.Join(root, "pipe"), 0o644))

	type result struct {
		atts    []message.Attachment
		skipped []mentionSkip
		err     error
	}
	done := make(chan result, 1)
	go func() {
		atts, skipped, err := mentionAttachments(root, []string{"pipe"}, 0)
		done <- result{atts: atts, skipped: skipped, err: err}
	}()
	select {
	case got := <-done:
		require.NoError(t, got.err)
		require.Empty(t, got.atts)
		require.Equal(t, []mentionSkip{{Path: "pipe", Reason: mentionNotAFile}}, got.skipped)
	case <-time.After(5 * time.Second):
		t.Fatal("a FIFO mention blocked the gateway")
	}
}
