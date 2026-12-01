package tools

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"charm.land/fantasy"
	"github.com/charmbracelet/crush/internal/db"
	"github.com/charmbracelet/crush/internal/filetracker"
	"github.com/charmbracelet/crush/internal/session"
	"github.com/stretchr/testify/require"
)

// The read guard compares a file's modification time with the read the
// session recorded. A write records its own read, so the edit right after
// it must succeed: a read stored a millisecond low would make the file look
// changed and refuse the edit the model was told to make.
func TestEditRightAfterWriteSucceeds(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	dataDir := t.TempDir()
	t.Cleanup(func() {
		// Release closes this test's pooled connection. Do not call
		// db.ResetPool: parallel tests share the global pool.
		require.NoError(t, db.Release(dataDir))
	})
	conn, err := db.Connect(t.Context(), dataDir)
	require.NoError(t, err)
	q := db.New(conn)
	sess, err := session.NewService(q, conn).Create(t.Context(), "write then edit")
	require.NoError(t, err)
	tracker := filetracker.NewService(q, dir)

	ctx := context.WithValue(t.Context(), SessionIDContextKey, sess.ID)

	writeTool := NewWriteTool(nil, &mockPermissionService{}, &mockHistoryService{}, tracker, dir)
	input, err := json.Marshal(WriteParams{FilePath: "f.go", Content: "alpha\n"})
	require.NoError(t, err)
	resp, err := writeTool.Run(ctx, fantasy.ToolCall{ID: "w", Name: WriteToolName, Input: string(input)})
	require.NoError(t, err)
	require.False(t, resp.IsError, resp.Content)

	editTool := NewEditTool(nil, &mockPermissionService{}, &mockHistoryService{}, tracker, dir, false)
	input, err = json.Marshal(EditParams{FilePath: "f.go", OldString: "alpha", NewString: "beta"})
	require.NoError(t, err)
	resp, err = editTool.Run(ctx, fantasy.ToolCall{ID: "e", Name: EditToolName, Input: string(input)})
	require.NoError(t, err)
	require.False(t, resp.IsError, resp.Content)

	content, err := os.ReadFile(filepath.Join(dir, "f.go"))
	require.NoError(t, err)
	require.Equal(t, "beta\n", string(content))
}
