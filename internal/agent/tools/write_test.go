package tools

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"charm.land/fantasy"
	"github.com/charmbracelet/crush/internal/home"
	"github.com/charmbracelet/crush/internal/permission/testutil"
	"github.com/stretchr/testify/require"
)

type mockFileTrackerService struct{}

func (m mockFileTrackerService) RecordRead(ctx context.Context, sessionID, path string) {}

func (m mockFileTrackerService) LastReadTime(ctx context.Context, sessionID, path string) time.Time {
	return time.Now()
}

func (m mockFileTrackerService) ListReadFiles(ctx context.Context, sessionID string) ([]string, error) {
	return nil, nil
}

func TestWriteToolWritesEmptyNewFile(t *testing.T) {
	t.Parallel()

	workingDir := t.TempDir()
	ctx := context.WithValue(context.Background(), SessionIDContextKey, "test-session")

	tool := NewWriteTool(nil, &testutil.MockPermissionService{}, &mockHistoryService{}, mockFileTrackerService{}, workingDir)

	input, err := json.Marshal(WriteParams{FilePath: "empty.txt", Content: ""})
	require.NoError(t, err)

	resp, err := tool.Run(ctx, fantasy.ToolCall{
		ID:    "test-call",
		Name:  WriteToolName,
		Input: string(input),
	})
	require.NoError(t, err)
	require.False(t, resp.IsError)

	b, err := os.ReadFile(filepath.Join(workingDir, "empty.txt"))
	require.NoError(t, err)
	require.Equal(t, "", string(b))
}

func TestWriteToolExpandsHomeDirectory(t *testing.T) {
	t.Parallel()

	ctx := context.WithValue(context.Background(), SessionIDContextKey, "test-session")
	tool := NewWriteTool(nil, &mockPermissionService{}, &mockHistoryService{}, mockFileTrackerService{}, t.TempDir())

	input, err := json.Marshal(WriteParams{FilePath: "~/tilde-write.txt", Content: "home content"})
	require.NoError(t, err)

	resp, err := tool.Run(ctx, fantasy.ToolCall{
		ID:    "test-call",
		Name:  WriteToolName,
		Input: string(input),
	})
	require.NoError(t, err)
	require.False(t, resp.IsError)

	b, err := os.ReadFile(filepath.Join(home.Dir(), "tilde-write.txt"))
	require.NoError(t, err)
	require.Equal(t, "home content", string(b))
}

func TestWriteRefusalShowsFileAndRecordsRead(t *testing.T) {
	t.Parallel()

	workingDir := t.TempDir()
	filePath := filepath.Join(workingDir, "f.go")
	require.NoError(t, os.WriteFile(filePath, []byte("alpha\nbeta\n"), 0o644))

	ctx := context.WithValue(context.Background(), SessionIDContextKey, "test-session")
	tracker := &refusalTracker{}
	tool := NewWriteTool(nil, &testutil.MockPermissionService{}, &mockHistoryService{}, tracker, workingDir)

	write := func() fantasy.ToolResponse {
		input, err := json.Marshal(WriteParams{FilePath: filePath, Content: "gamma\n"})
		require.NoError(t, err)
		resp, err := tool.Run(ctx, fantasy.ToolCall{ID: "test-call", Name: WriteToolName, Input: string(input)})
		require.NoError(t, err)
		return resp
	}

	resp := write()
	require.True(t, resp.IsError)
	require.Contains(t, resp.Content, "has not been read in this session")
	require.Contains(t, resp.Content, "    1|alpha")
	require.Equal(t, []string{filePath}, tracker.reads)

	resp = write()
	require.False(t, resp.IsError, resp.Content)
	b, err := os.ReadFile(filePath)
	require.NoError(t, err)
	require.Equal(t, "gamma\n", string(b))
}

func TestWriteRefusalOfAPartialWindowStaysRefused(t *testing.T) {
	t.Parallel()

	workingDir := t.TempDir()
	filePath := filepath.Join(workingDir, "big.go")
	var lines []string
	for i := 1; i <= 1000; i++ {
		lines = append(lines, fmt.Sprintf("line %d", i))
	}
	require.NoError(t, os.WriteFile(filePath, []byte(strings.Join(lines, "\n")+"\n"), 0o644))

	ctx := context.WithValue(context.Background(), SessionIDContextKey, "test-session")
	tracker := &refusalTracker{}
	tool := NewWriteTool(nil, &testutil.MockPermissionService{}, &mockHistoryService{}, tracker, workingDir)

	write := func() fantasy.ToolResponse {
		input, err := json.Marshal(WriteParams{FilePath: filePath, Content: "gamma\n"})
		require.NoError(t, err)
		resp, err := tool.Run(ctx, fantasy.ToolCall{ID: "test-call", Name: WriteToolName, Input: string(input)})
		require.NoError(t, err)
		return resp
	}

	resp := write()
	require.True(t, resp.IsError)
	require.Contains(t, resp.Content, "has not been read in this session")
	require.Contains(t, resp.Content, "this shows lines 1-200 of 1000; view the rest, or use edit for a targeted change")
	require.Empty(t, tracker.reads, "a partial window must not stand in for the whole file")

	resp = write()
	require.True(t, resp.IsError, "the write must stay refused until the rest is read too")
}

// Write refuses before it asks for any permission, so a refusal for a file
// outside the working directory must not show the file or record a read.
func TestWriteRefusalOutsideWorkingDirShowsNoContent(t *testing.T) {
	t.Parallel()

	workingDir := t.TempDir()
	outside := filepath.Join(t.TempDir(), "secret.txt")
	require.NoError(t, os.WriteFile(outside, []byte("token=abc\n"), 0o644))

	ctx := context.WithValue(context.Background(), SessionIDContextKey, "test-session")
	tracker := &refusalTracker{}
	tool := NewWriteTool(nil, &testutil.MockPermissionService{}, &mockHistoryService{}, tracker, workingDir)
	input, err := json.Marshal(WriteParams{FilePath: outside, Content: "x\n"})
	require.NoError(t, err)
	resp, err := tool.Run(ctx, fantasy.ToolCall{ID: "test-call", Name: WriteToolName, Input: string(input)})
	require.NoError(t, err)
	require.True(t, resp.IsError)
	require.NotContains(t, resp.Content, "token=abc")
	require.Empty(t, tracker.reads)
}

// TestWriteToolRecordsTheToolCall pins the same link for a write: the
// baseline of a new file names no call, and the version holding the
// written content names the write's call.
func TestWriteToolRecordsTheToolCall(t *testing.T) {
	t.Parallel()

	workingDir := t.TempDir()
	files, sessionID := newHistoryForToolTest(t)
	tool := NewWriteTool(nil, &testutil.MockPermissionService{}, files, mockFileTrackerService{}, workingDir)
	input, err := json.Marshal(WriteParams{FilePath: "a.go", Content: "package a\n"})
	require.NoError(t, err)
	ctx := context.WithValue(t.Context(), SessionIDContextKey, sessionID)
	_, err = tool.Run(ctx, fantasy.ToolCall{ID: "tc-w", Name: WriteToolName, Input: string(input)})
	require.NoError(t, err)

	metas, err := files.ListMetaBySession(t.Context(), sessionID)
	require.NoError(t, err)
	require.Len(t, metas, 2)
	require.Equal(t, "", metas[0].ToolCallID, "the new file's empty baseline names no call")
	require.Equal(t, "tc-w", metas[1].ToolCallID)
}

// TestWriteRefusesAWriteTheFileChangedUnder pins the stale write: the file
// gets an edit of its own while the prompt is open, and the tool must not
// overwrite it with the content it was asked to write.
func TestWriteRefusesAWriteTheFileChangedUnder(t *testing.T) {
	t.Parallel()

	workingDir := t.TempDir()
	filePath := filepath.Join(workingDir, "f.go")
	require.NoError(t, os.WriteFile(filePath, []byte("alpha\n"), 0o644))

	ctx := context.WithValue(t.Context(), SessionIDContextKey, "test-session")
	tool := NewWriteTool(nil, &writingPermissionService{path: filePath, content: "external\n"}, &mockHistoryService{}, mockFileTrackerService{}, workingDir)
	input, err := json.Marshal(WriteParams{FilePath: filePath, Content: "overwrite\n"})
	require.NoError(t, err)
	resp, err := tool.Run(ctx, fantasy.ToolCall{ID: "test-call", Name: WriteToolName, Input: string(input)})
	require.NoError(t, err)
	require.True(t, resp.IsError)
	require.Contains(t, resp.Content, "changed while awaiting permission")

	b, err := os.ReadFile(filePath)
	require.NoError(t, err)
	require.Equal(t, "external\n", string(b), "the change made during the prompt must stand")
}

// The read guard used whole seconds on both sides, so a write by something
// else in the same second as the session's read looked like no change at all.
func TestWriteRefusesAChangeFromTheSameSecondAsTheRead(t *testing.T) {
	t.Parallel()

	workingDir := t.TempDir()
	filePath := filepath.Join(workingDir, "f.go")
	require.NoError(t, os.WriteFile(filePath, []byte("external\n"), 0o644))

	// Pin the modification time instead of trusting the filesystem to
	// keep a fraction: the change has to fall later in the same second
	// the session read the file.
	readAt := time.Date(2024, time.March, 1, 10, 30, 0, 0, time.UTC)
	touchedAt := readAt.Add(500 * time.Millisecond)
	require.NoError(t, os.Chtimes(filePath, touchedAt, touchedAt))

	info, err := os.Stat(filePath)
	require.NoError(t, err)
	if info.ModTime().Truncate(time.Second).Equal(info.ModTime()) {
		t.Skip("this filesystem keeps whole-second modification times")
	}

	tracker := &mockEditFileTracker{lastRead: readAt}

	ctx := context.WithValue(t.Context(), SessionIDContextKey, "test-session")
	tool := NewWriteTool(nil, &mockPermissionService{}, &mockHistoryService{}, tracker, workingDir)
	input, err := json.Marshal(WriteParams{FilePath: filePath, Content: "mine\n"})
	require.NoError(t, err)
	resp, err := tool.Run(ctx, fantasy.ToolCall{ID: "test-call", Name: WriteToolName, Input: string(input)})
	require.NoError(t, err)
	require.True(t, resp.IsError)
	require.Contains(t, resp.Content, "modified since it was last read")

	b, err := os.ReadFile(filePath)
	require.NoError(t, err)
	require.Equal(t, "external\n", string(b), "a change in the read's own second must stand")
}

// A file that did not exist when the tool looked and does when the prompt
// closes is the same race: writing would erase what was created meanwhile.
func TestWriteRefusesAFileCreatedWhileAwaitingPermission(t *testing.T) {
	t.Parallel()

	workingDir := t.TempDir()
	filePath := filepath.Join(workingDir, "new.go")

	ctx := context.WithValue(t.Context(), SessionIDContextKey, "test-session")
	tool := NewWriteTool(nil, &writingPermissionService{path: filePath, content: "external\n"}, &mockHistoryService{}, mockFileTrackerService{}, workingDir)
	input, err := json.Marshal(WriteParams{FilePath: filePath, Content: "mine\n"})
	require.NoError(t, err)
	resp, err := tool.Run(ctx, fantasy.ToolCall{ID: "test-call", Name: WriteToolName, Input: string(input)})
	require.NoError(t, err)
	require.True(t, resp.IsError)
	require.Contains(t, resp.Content, "changed while awaiting permission")

	b, err := os.ReadFile(filePath)
	require.NoError(t, err)
	require.Equal(t, "external\n", string(b), "the file created during the prompt must stand")
}
