package tools

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"charm.land/fantasy"
	"github.com/charmbracelet/crush/internal/config"
	"github.com/charmbracelet/crush/internal/permission"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/stretchr/testify/require"
)

// The depth notice used to overwrite the truncation notice whenever a
// depth limit was configured, so a listing cut by max_items read as if it
// were complete. Both notices have to survive.
func TestListDirectoryTreeKeepsBothNotices(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	for d := range 3 {
		dir := filepath.Join(root, fmt.Sprintf("dir%d", d))
		require.NoError(t, os.MkdirAll(dir, 0o755))
		for i := range 3 {
			name := filepath.Join(dir, fmt.Sprintf("file%d.txt", i))
			require.NoError(t, os.WriteFile(name, []byte("x"), 0o644))
		}
	}

	depth, items := 2, 2
	limits := config.ToolLs{MaxDepth: &depth, MaxItems: &items}

	out, meta, err := ListDirectoryTree(root, LSParams{}, limits)
	require.NoError(t, err)
	require.True(t, meta.Truncated, "the listing must be cut by max_items")
	require.Contains(t, out, "There are more than 2 files")
	require.Contains(t, out, "up to a depth of 2")
}

// A directory inside the workspace whose entries are actually outside it is
// a listing outside the workspace: the containment check has to look at the
// directory the path names, not at the text of the path.
func TestLsToolPromptsForDirectoryBehindEscapingLink(t *testing.T) {
	t.Parallel()

	workingDir := t.TempDir()
	outside := t.TempDir()
	require.NoError(t, os.MkdirAll(filepath.Join(outside, "inner"), 0o755))
	require.NoError(t, os.Symlink(outside, filepath.Join(workingDir, "escape")))

	permissions := &countingPermissionService{
		mockViewPermissionService: mockViewPermissionService{
			Broker: pubsub.NewBroker[permission.PermissionRequest](),
		},
	}
	tool := NewLsTool(permissions, workingDir, config.ToolLs{})

	ctx := context.WithValue(t.Context(), SessionIDContextKey, "test-session")
	resp, err := tool.Run(ctx, fantasy.ToolCall{ID: "ls-1", Name: LSToolName, Input: `{"path":"escape"}`})
	require.NoError(t, err)
	require.False(t, resp.IsError, resp.Content)
	require.Len(t, permissions.requests, 1,
		"a symlink pointing out of the workspace must be permission-checked")
	require.Equal(t, filepath.Join(workingDir, "escape"), permissions.requests[0].Path)
}

// The mirror case: a workspace reached through a symlink is still the
// workspace, so listing a directory in it must not prompt.
func TestLsToolDoesNotPromptInLinkedWorkspace(t *testing.T) {
	t.Parallel()

	realWorkspace := t.TempDir()
	require.NoError(t, os.MkdirAll(filepath.Join(realWorkspace, "src"), 0o755))
	linkedWorkspace := filepath.Join(t.TempDir(), "ws")
	require.NoError(t, os.Symlink(realWorkspace, linkedWorkspace))

	permissions := &countingPermissionService{
		mockViewPermissionService: mockViewPermissionService{
			Broker: pubsub.NewBroker[permission.PermissionRequest](),
		},
	}
	tool := NewLsTool(permissions, linkedWorkspace, config.ToolLs{})

	ctx := context.WithValue(t.Context(), SessionIDContextKey, "test-session")
	resp, err := tool.Run(ctx, fantasy.ToolCall{ID: "ls-2", Name: LSToolName, Input: `{"path":"src"}`})
	require.NoError(t, err)
	require.False(t, resp.IsError, resp.Content)
	require.Empty(t, permissions.requests,
		"a directory inside a workspace reached through a symlink must not prompt")
}
