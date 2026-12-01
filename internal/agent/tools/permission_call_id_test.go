package tools

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"charm.land/fantasy"
	"github.com/charmbracelet/crush/internal/permission"
	"github.com/stretchr/testify/require"
)

// A PreToolUse hook that answers allow stamps the context with the tool call
// ID, and the permission service grants the matching request without asking.
// A request that carries no call ID can never match, so the tool prompts
// anyway. Download is the cheapest of the affected tools to drive end to end.
func TestDownloadPermissionRequestCarriesTheToolCallID(t *testing.T) {
	t.Parallel()

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("payload"))
	}))
	defer server.Close()

	workingDir := t.TempDir()
	tool := NewDownloadTool(permission.NewPermissionService(workingDir, nil, nil), workingDir, server.Client())

	ctx := permission.WithHookApproval(
		context.WithValue(t.Context(), SessionIDContextKey, "session"),
		"call-download",
	)

	type outcome struct {
		resp fantasy.ToolResponse
		err  error
	}
	done := make(chan outcome, 1)
	go func() {
		resp, err := tool.Run(ctx, fantasy.ToolCall{
			ID:    "call-download",
			Name:  DownloadToolName,
			Input: `{"url":"` + server.URL + `","file_path":"out.txt"}`,
		})
		done <- outcome{resp, err}
	}()

	select {
	case got := <-done:
		require.NoError(t, got.err)
		require.False(t, got.resp.IsError, got.resp.Content)
	case <-time.After(5 * time.Second):
		t.Fatal("download prompted despite the hook approval: its permission request carried no tool call ID")
	}

	data, err := os.ReadFile(filepath.Join(workingDir, "out.txt"))
	require.NoError(t, err)
	require.Equal(t, "payload", string(data))
}
