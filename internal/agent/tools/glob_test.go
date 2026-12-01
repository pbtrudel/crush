package tools

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"charm.land/fantasy"
	"github.com/charmbracelet/crush/internal/config"
	"github.com/charmbracelet/crush/internal/home"
	"github.com/charmbracelet/crush/internal/permission"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/stretchr/testify/require"
)

// The two glob backends sort differently, so the description must not
// promise an order at all.
func TestGlobDescriptionPromisesNoOrder(t *testing.T) {
	t.Parallel()

	description := globDescription()
	require.NotContains(t, description, "sorted")
	require.NotContains(t, description, "modification time")
}

func TestGlobFilesScopedPrefixMatchesUnscoped(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	mkfile := func(rel string) {
		full := filepath.Join(root, rel)
		require.NoError(t, os.MkdirAll(filepath.Dir(full), 0o755))
		require.NoError(t, os.WriteFile(full, []byte("x"), 0o644))
	}
	mkfile("a/b/one.go")
	mkfile("a/b/c/two.go")
	mkfile("a/other.txt")
	mkfile("z/three.go")

	got, _, err := globFiles(context.Background(), "a/**/*.go", root, 100)
	require.NoError(t, err)
	require.Len(t, got, 2)
	for _, p := range got {
		require.Contains(t, p, filepath.Join("a", "b"))
	}
}

func TestGlobFilesDoesNotFollowSymlinkEscape(t *testing.T) {
	t.Parallel()

	// Build a project dir with a symlink pointing outside it. With symlink
	// following disabled, the glob must not pick up files behind the link.
	outside := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(outside, "secret.go"), []byte("x"), 0o644))

	project := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(project, "in.go"), []byte("x"), 0o644))
	link := filepath.Join(project, "escape")
	if err := os.Symlink(outside, link); err != nil {
		t.Skipf("symlinks unsupported: %v", err)
	}

	got, _, err := globFiles(context.Background(), "**/*.go", project, 100)
	require.NoError(t, err)
	for _, p := range got {
		require.NotContains(t, p, "secret.go", "glob followed a symlink out of the search root")
	}
}

func TestGlobFilesCapsResultsOnLargeTree(t *testing.T) {
	t.Parallel()

	// A tree with far more matches than the limit must still return at
	// most `limit` results and report truncation, regardless of which
	// backend (ripgrep or the doublestar fallback) runs.
	root := t.TempDir()
	for i := range 500 {
		dir := filepath.Join(root, "pkg")
		require.NoError(t, os.MkdirAll(dir, 0o755))
		name := filepath.Join(dir, "file"+string(rune('a'+i%26))+string(rune('a'+(i/26)%26))+"_"+string(rune('0'+i%10))+".go")
		require.NoError(t, os.WriteFile(name, []byte("x"), 0o644))
	}

	got, truncated, err := globFiles(context.Background(), "**/*.go", root, 10)
	require.NoError(t, err)
	require.LessOrEqual(t, len(got), 10, "must not exceed limit")
	require.True(t, truncated, "should report truncation on an over-limit tree")
}

func TestGlobToolExpandsHomeDirectory(t *testing.T) {
	t.Parallel()

	require.NoError(t, os.WriteFile(filepath.Join(home.Dir(), "tilde-glob.txt"), []byte("x"), 0o644))

	tool := NewGlobTool(&mockPermissionService{}, t.TempDir(), config.ToolGlob{})
	input, err := json.Marshal(GlobParams{Pattern: "tilde-glob.txt", Path: "~"})
	require.NoError(t, err)

	// A home directory search is outside the workspace, so it needs a
	// session to ask about.
	ctx := context.WithValue(context.Background(), SessionIDContextKey, "test-session")
	resp, err := tool.Run(ctx, fantasy.ToolCall{
		ID:    "test-call",
		Name:  GlobToolName,
		Input: string(input),
	})
	require.NoError(t, err)
	require.False(t, resp.IsError)
	require.Contains(t, resp.Content, "tilde-glob.txt")
}

// A root that does not exist is not a failure: the honest answer is that no
// files matched.
func TestGlobMissingRootIsNoFiles(t *testing.T) {
	t.Parallel()

	missing := filepath.Join(t.TempDir(), "nope")
	tool := NewGlobTool(&mockPermissionService{}, t.TempDir(), config.ToolGlob{})
	input, err := json.Marshal(GlobParams{Pattern: "*.go", Path: missing})
	require.NoError(t, err)

	ctx := context.WithValue(context.Background(), SessionIDContextKey, "test-session")
	resp, err := tool.Run(ctx, fantasy.ToolCall{
		ID:    "test-call",
		Name:  GlobToolName,
		Input: string(input),
	})
	require.NoError(t, err)
	require.False(t, resp.IsError)
	require.Contains(t, resp.Content, "No files found")
	require.Contains(t, resp.Content, "does not exist")
}

// glob listed any directory without the prompt view and ls ask for, so a
// grant on the workspace also covered the rest of the disk.
func TestGlobToolPromptsForAPathOutsideTheWorkspace(t *testing.T) {
	t.Parallel()

	workingDir := t.TempDir()
	outside := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(outside, "notes.txt"), []byte("x"), 0o644))

	permissions := &countingPermissionService{
		mockViewPermissionService: mockViewPermissionService{
			Broker: pubsub.NewBroker[permission.PermissionRequest](),
		},
	}
	tool := NewGlobTool(permissions, workingDir, config.ToolGlob{})
	input, err := json.Marshal(GlobParams{Pattern: "*.txt", Path: outside})
	require.NoError(t, err)

	ctx := context.WithValue(t.Context(), SessionIDContextKey, "test-session")
	resp, err := tool.Run(ctx, fantasy.ToolCall{ID: "glob-outside", Name: GlobToolName, Input: string(input)})
	require.NoError(t, err)
	require.False(t, resp.IsError, resp.Content)
	require.Len(t, permissions.requests, 1, "a search outside the workspace must be asked about")
	require.Equal(t, outside, permissions.requests[0].Path)
	require.Equal(t, "search", permissions.requests[0].Action)
	require.Contains(t, resp.Content, "notes.txt")
}

// The walk starts at the pattern's literal prefix, not at the search path,
// so a "../" pattern escapes the workspace without the path argument ever
// naming a directory outside it.
func TestGlobToolPromptsForAPatternWalkingOutsideTheWorkspace(t *testing.T) {
	t.Parallel()

	workingDir := t.TempDir()
	outside := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(outside, "escape.txt"), []byte("x"), 0o644))

	rel, err := filepath.Rel(workingDir, outside)
	require.NoError(t, err)
	pattern := filepath.ToSlash(rel) + "/*.txt"
	require.True(t, strings.HasPrefix(pattern, "../"), "the pattern must climb out of the workspace")

	permissions := &countingPermissionService{
		mockViewPermissionService: mockViewPermissionService{
			Broker: pubsub.NewBroker[permission.PermissionRequest](),
		},
	}
	tool := NewGlobTool(permissions, workingDir, config.ToolGlob{})
	input, err := json.Marshal(GlobParams{Pattern: pattern})
	require.NoError(t, err)

	ctx := context.WithValue(t.Context(), SessionIDContextKey, "test-session")
	resp, err := tool.Run(ctx, fantasy.ToolCall{ID: "glob-climb", Name: GlobToolName, Input: string(input)})
	require.NoError(t, err)
	require.False(t, resp.IsError, resp.Content)
	require.Len(t, permissions.requests, 1, "a pattern that walks outside the workspace must be asked about")
	require.Equal(t, outside, permissions.requests[0].Path)
	require.Equal(t, "search", permissions.requests[0].Action)
	require.Contains(t, resp.Content, "escape.txt")
}

// The same search inside the workspace asks nothing.
func TestGlobToolDoesNotPromptForTheWorkspace(t *testing.T) {
	t.Parallel()

	workingDir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(workingDir, "notes.txt"), []byte("x"), 0o644))

	permissions := &countingPermissionService{
		mockViewPermissionService: mockViewPermissionService{
			Broker: pubsub.NewBroker[permission.PermissionRequest](),
		},
	}
	tool := NewGlobTool(permissions, workingDir, config.ToolGlob{})
	input, err := json.Marshal(GlobParams{Pattern: "*.txt", Path: workingDir})
	require.NoError(t, err)

	ctx := context.WithValue(t.Context(), SessionIDContextKey, "test-session")
	resp, err := tool.Run(ctx, fantasy.ToolCall{ID: "glob-inside", Name: GlobToolName, Input: string(input)})
	require.NoError(t, err)
	require.False(t, resp.IsError, resp.Content)
	require.Empty(t, permissions.requests, "a search inside the workspace must not prompt")
}
