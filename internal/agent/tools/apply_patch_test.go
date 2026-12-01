package tools

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"charm.land/fantasy"
	"github.com/charmbracelet/crush/internal/permission"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/stretchr/testify/require"
)

// applyPatchFixture is one working directory and the file tracker the tool
// records its reads in, so a test never repeats the wiring.
type applyPatchFixture struct {
	dir     string
	tracker *mockEditFileTracker
	tool    fantasy.AgentTool
}

func newApplyPatchFixture(t *testing.T) applyPatchFixture {
	t.Helper()
	dir := t.TempDir()
	tracker := &mockEditFileTracker{lastRead: time.Now().Add(time.Second)}
	return applyPatchFixture{
		dir:     dir,
		tracker: tracker,
		tool:    NewApplyPatchTool(nil, &mockPermissionService{}, &mockHistoryService{}, tracker, dir),
	}
}

func (f applyPatchFixture) path(name string) string {
	return filepath.Join(f.dir, name)
}

func (f applyPatchFixture) write(t *testing.T, name, content string) string {
	t.Helper()
	path := f.path(name)
	require.NoError(t, os.WriteFile(path, []byte(content), 0o644))
	return path
}

func (f applyPatchFixture) read(t *testing.T, name string) string {
	t.Helper()
	content, err := os.ReadFile(f.path(name))
	require.NoError(t, err)
	return string(content)
}

func (f applyPatchFixture) run(t *testing.T, patch string) fantasy.ToolResponse {
	t.Helper()
	input, err := json.Marshal(ApplyPatchParams{Patch: patch})
	require.NoError(t, err)
	ctx := context.WithValue(t.Context(), SessionIDContextKey, "session")
	resp, err := f.tool.Run(ctx, fantasy.ToolCall{ID: "call", Name: ApplyPatchToolName, Input: string(input)})
	require.NoError(t, err)
	return resp
}

func TestApplyPatchAddsAFile(t *testing.T) {
	t.Parallel()

	f := newApplyPatchFixture(t)
	resp := f.run(t, `*** Begin Patch
*** Add File: added.txt
+alpha
+beta
*** End Patch
`)
	require.False(t, resp.IsError, resp.Content)
	require.Equal(t, "alpha\nbeta\n", f.read(t, "added.txt"))
	require.Equal(t, []string{f.path("added.txt")}, f.tracker.reads)
}

func TestApplyPatchUpdatesWithContext(t *testing.T) {
	t.Parallel()

	f := newApplyPatchFixture(t)
	f.write(t, "main.go", "package main\n\nfunc main() {\n\tprintln(\"hello\")\n}\n")

	resp := f.run(t, `*** Begin Patch
*** Update File: main.go
@@ func main() {
 func main() {
-	println("hello")
+	println("world")
 }
*** End Patch
`)
	require.False(t, resp.IsError, resp.Content)
	require.Equal(t, "package main\n\nfunc main() {\n\tprintln(\"world\")\n}\n", f.read(t, "main.go"))
}

func TestApplyPatchUpdatesSeveralHunks(t *testing.T) {
	t.Parallel()

	f := newApplyPatchFixture(t)
	f.write(t, "notes.txt", "one\ntwo\nthree\nfour\nfive\n")

	resp := f.run(t, `*** Begin Patch
*** Update File: notes.txt
@@
 one
-two
+TWO
 three
@@
 four
-five
+FIVE
*** End Patch
`)
	require.False(t, resp.IsError, resp.Content)
	require.Equal(t, "one\nTWO\nthree\nfour\nFIVE\n", f.read(t, "notes.txt"))
}

// A model often separates two hunks with a blank line. It is a separator, not
// a context line, or the patch would demand a blank line the file lacks.
func TestApplyPatchIgnoresABlankLineBetweenHunks(t *testing.T) {
	t.Parallel()

	f := newApplyPatchFixture(t)
	f.write(t, "notes.txt", "one\ntwo\nthree\nfour\nfive\n")

	resp := f.run(t, `*** Begin Patch
*** Update File: notes.txt
@@
 one
-two
+TWO
 three

@@
 four
-five
+FIVE
*** End Patch
`)
	require.False(t, resp.IsError, resp.Content)
	require.Equal(t, "one\nTWO\nthree\nfour\nFIVE\n", f.read(t, "notes.txt"))
}

func TestApplyPatchDeletesAFile(t *testing.T) {
	t.Parallel()

	f := newApplyPatchFixture(t)
	f.write(t, "gone.txt", "alpha\n")

	resp := f.run(t, `*** Begin Patch
*** Delete File: gone.txt
*** End Patch
`)
	require.False(t, resp.IsError, resp.Content)

	_, err := os.Stat(f.path("gone.txt"))
	require.True(t, os.IsNotExist(err), "the deleted file must be gone")
}

func TestApplyPatchMovesAFile(t *testing.T) {
	t.Parallel()

	f := newApplyPatchFixture(t)
	f.write(t, "from.txt", "alpha\nbeta\n")

	resp := f.run(t, `*** Begin Patch
*** Update File: from.txt
*** Move to: to.txt
@@
 alpha
-beta
+BETA
*** End Patch
`)
	require.False(t, resp.IsError, resp.Content)
	require.Equal(t, "alpha\nBETA\n", f.read(t, "to.txt"))

	_, err := os.Stat(f.path("from.txt"))
	require.True(t, os.IsNotExist(err), "the source of a move must be gone")
}

// A move writes a second path, and that destination can lie outside the
// workspace whose grant covered the source, so it needs its own prompt.
func TestApplyPatchAsksPermissionForAMoveOutsideTheWorkingDir(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "from.txt"), []byte("alpha\n"), 0o644))
	outside := filepath.Join(t.TempDir(), "to.txt")

	permissions := &countingPermissionService{
		mockViewPermissionService: mockViewPermissionService{
			Broker: pubsub.NewBroker[permission.PermissionRequest](),
		},
	}
	tool := NewApplyPatchTool(nil, permissions, &mockHistoryService{}, &mockEditFileTracker{lastRead: time.Now().Add(time.Second)}, dir)

	input, err := json.Marshal(ApplyPatchParams{Patch: fmt.Sprintf(`*** Begin Patch
*** Update File: from.txt
*** Move to: %s
@@
 alpha
+BETA
*** End Patch
`, outside)})
	require.NoError(t, err)

	ctx := context.WithValue(t.Context(), SessionIDContextKey, "session")
	resp, err := tool.Run(ctx, fantasy.ToolCall{ID: "call", Name: ApplyPatchToolName, Input: string(input)})
	require.NoError(t, err)
	require.False(t, resp.IsError, resp.Content)
	require.Len(t, permissions.requests, 2, "a move outside the workspace must be asked about")
	require.Equal(t, dir, permissions.requests[0].Path, "the source inside the workspace is the workspace")
	require.Equal(t, outside, permissions.requests[1].Path)
	require.Equal(t, "write", permissions.requests[1].Action)

	content, err := os.ReadFile(outside)
	require.NoError(t, err)
	require.Equal(t, "alpha\nBETA\n", string(content))
}

// A destination is checked by the place its path names, not by its text: a
// directory inside the workspace that links to one outside is outside, so
// the move needs its own prompt.
func TestApplyPatchAsksPermissionForAMoveThroughALinkOutside(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "from.txt"), []byte("alpha\n"), 0o644))
	outside := t.TempDir()
	link := filepath.Join(dir, "linked")
	if err := os.Symlink(outside, link); err != nil {
		t.Skipf("symlinks unsupported: %v", err)
	}

	permissions := &countingPermissionService{
		mockViewPermissionService: mockViewPermissionService{
			Broker: pubsub.NewBroker[permission.PermissionRequest](),
		},
	}
	tool := NewApplyPatchTool(nil, permissions, &mockHistoryService{}, &mockEditFileTracker{lastRead: time.Now().Add(time.Second)}, dir)

	destination := filepath.Join(link, "to.txt")
	input, err := json.Marshal(ApplyPatchParams{Patch: fmt.Sprintf(`*** Begin Patch
*** Update File: from.txt
*** Move to: %s
@@
 alpha
+BETA
*** End Patch
`, destination)})
	require.NoError(t, err)

	ctx := context.WithValue(t.Context(), SessionIDContextKey, "session")
	resp, err := tool.Run(ctx, fantasy.ToolCall{ID: "call", Name: ApplyPatchToolName, Input: string(input)})
	require.NoError(t, err)
	require.False(t, resp.IsError, resp.Content)
	require.Len(t, permissions.requests, 2, "a move through a link out of the workspace must be asked about")
	params, ok := permissions.requests[1].Params.(EditPermissionsParams)
	require.True(t, ok)
	require.Equal(t, destination, params.FilePath)

	content, err := os.ReadFile(filepath.Join(outside, "to.txt"))
	require.NoError(t, err)
	require.Equal(t, "alpha\nBETA\n", string(content))
}

// A move that stays inside the workspace is covered by the prompt on the
// source, so it asks once.
func TestApplyPatchAsksOnceForAMoveInsideTheWorkingDir(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "from.txt"), []byte("alpha\n"), 0o644))

	permissions := &countingPermissionService{
		mockViewPermissionService: mockViewPermissionService{
			Broker: pubsub.NewBroker[permission.PermissionRequest](),
		},
	}
	tool := NewApplyPatchTool(nil, permissions, &mockHistoryService{}, &mockEditFileTracker{lastRead: time.Now().Add(time.Second)}, dir)

	input, err := json.Marshal(ApplyPatchParams{Patch: `*** Begin Patch
*** Update File: from.txt
*** Move to: to.txt
@@
 alpha
+BETA
*** End Patch
`})
	require.NoError(t, err)

	ctx := context.WithValue(t.Context(), SessionIDContextKey, "session")
	resp, err := tool.Run(ctx, fantasy.ToolCall{ID: "call", Name: ApplyPatchToolName, Input: string(input)})
	require.NoError(t, err)
	require.False(t, resp.IsError, resp.Content)
	require.Len(t, permissions.requests, 1, "a move inside the workspace must not ask twice")
}

// Two sections naming one file both plan from the file on disk, so the
// second write would silently drop the first one's change.
func TestApplyPatchRefusesTwoSectionsForOneFile(t *testing.T) {
	t.Parallel()

	f := newApplyPatchFixture(t)
	f.write(t, "twice.txt", "alpha\nbeta\n")

	resp := f.run(t, `*** Begin Patch
*** Update File: twice.txt
@@
 alpha
+first
*** Update File: twice.txt
@@
 beta
+second
*** End Patch
`)
	require.True(t, resp.IsError)
	require.Contains(t, resp.Content, "twice.txt")
	require.Equal(t, "alpha\nbeta\n", f.read(t, "twice.txt"), "a refused patch writes nothing")
}

// A destination that another section also names is the same collision: the
// planned move and the added file would fight over one path.
func TestApplyPatchRefusesAMoveOntoAnotherSection(t *testing.T) {
	t.Parallel()

	f := newApplyPatchFixture(t)
	f.write(t, "from.txt", "alpha\n")

	resp := f.run(t, `*** Begin Patch
*** Update File: from.txt
*** Move to: to.txt
@@
 alpha
+BETA
*** Add File: to.txt
+other
*** End Patch
`)
	require.True(t, resp.IsError)
	require.Contains(t, resp.Content, "to.txt")
	require.Equal(t, "alpha\n", f.read(t, "from.txt"))

	_, err := os.Stat(f.path("to.txt"))
	require.True(t, os.IsNotExist(err), "a refused patch must not create the destination")
}

func TestApplyPatchContextMismatchLeavesTheFileAlone(t *testing.T) {
	t.Parallel()

	f := newApplyPatchFixture(t)
	f.write(t, "kept.txt", "alpha\n")

	resp := f.run(t, `*** Begin Patch
*** Update File: kept.txt
@@
-gamma
+delta
*** End Patch
`)
	require.True(t, resp.IsError)
	require.Equal(t, "alpha\n", f.read(t, "kept.txt"))
	require.Equal(t, ErrorKindTextNotFound, MetadataErrorKind(resp.Metadata))
}

func TestApplyPatchAppliesNothingWhenOneFileFails(t *testing.T) {
	t.Parallel()

	f := newApplyPatchFixture(t)
	f.write(t, "kept.txt", "alpha\n")

	resp := f.run(t, `*** Begin Patch
*** Add File: added.txt
+alpha
*** Update File: kept.txt
@@
-gamma
+delta
*** End Patch
`)
	require.True(t, resp.IsError)

	_, err := os.Stat(f.path("added.txt"))
	require.True(t, os.IsNotExist(err), "a patch that fails anywhere must not create its files")
	require.Equal(t, "alpha\n", f.read(t, "kept.txt"))
}

func TestApplyPatchKeepsCRLF(t *testing.T) {
	t.Parallel()

	f := newApplyPatchFixture(t)
	f.write(t, "crlf.txt", "alpha\r\nbeta\r\n")

	resp := f.run(t, `*** Begin Patch
*** Update File: crlf.txt
@@
 alpha
-beta
+BETA
*** End Patch
`)
	require.False(t, resp.IsError, resp.Content)
	require.Equal(t, "alpha\r\nBETA\r\n", f.read(t, "crlf.txt"))
}

func TestApplyPatchRefusesAFileThatWasNotRead(t *testing.T) {
	t.Parallel()

	f := newApplyPatchFixture(t)
	f.tracker.lastRead = time.Time{}
	f.write(t, "unread.txt", "alpha\n")

	resp := f.run(t, `*** Begin Patch
*** Update File: unread.txt
@@
-alpha
+beta
*** End Patch
`)
	require.True(t, resp.IsError)
	require.Equal(t, ErrorKindNotRead, MetadataErrorKind(resp.Metadata))
	require.Equal(t, "alpha\n", f.read(t, "unread.txt"))
}

func TestApplyPatchRejectsAnUnterminatedPatch(t *testing.T) {
	t.Parallel()

	f := newApplyPatchFixture(t)
	resp := f.run(t, `*** Begin Patch
*** Add File: added.txt
+alpha
`)
	require.True(t, resp.IsError)
	require.Contains(t, resp.Content, "*** End Patch")

	_, err := os.Stat(f.path("added.txt"))
	require.True(t, os.IsNotExist(err))
}

func TestApplyPatchParsesSections(t *testing.T) {
	t.Parallel()

	ops, err := parseApplyPatch(`*** Begin Patch
*** Add File: added.txt
+alpha
*** Update File: updated.txt
*** Move to: moved.txt
@@ heading
 ctx
-old
+new
*** Delete File: deleted.txt
*** End Patch
`)
	require.NoError(t, err)
	require.Len(t, ops, 3)

	require.Equal(t, patchOpAdd, ops[0].kind)
	require.Equal(t, "added.txt", ops[0].path)
	require.Equal(t, []string{"alpha"}, ops[0].content)

	require.Equal(t, patchOpUpdate, ops[1].kind)
	require.Equal(t, "updated.txt", ops[1].path)
	require.Equal(t, "moved.txt", ops[1].moveTo)
	require.Len(t, ops[1].hunks, 1)
	require.Equal(t, []patchHunk{{
		{kind: ' ', text: "ctx"},
		{kind: '-', text: "old"},
		{kind: '+', text: "new"},
	}}, ops[1].hunks)

	require.Equal(t, patchOpDelete, ops[2].kind)
	require.Equal(t, "deleted.txt", ops[2].path)
}

// TestApplyPatchAddRecordsTheToolCall pins the drawer's link for a patch
// that adds a file: the empty baseline names no call and the version
// holding the added content names the patch's call.
func TestApplyPatchAddRecordsTheToolCall(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	files, sessionID := newHistoryForToolTest(t)
	tool := NewApplyPatchTool(nil, &mockPermissionService{}, files, &mockEditFileTracker{lastRead: time.Now().Add(time.Second)}, dir)
	input, err := json.Marshal(ApplyPatchParams{Patch: `*** Begin Patch
*** Add File: added.txt
+alpha
*** End Patch
`})
	require.NoError(t, err)
	ctx := context.WithValue(t.Context(), SessionIDContextKey, sessionID)
	resp, err := tool.Run(ctx, fantasy.ToolCall{ID: "tc-add", Name: ApplyPatchToolName, Input: string(input)})
	require.NoError(t, err)
	require.False(t, resp.IsError, resp.Content)

	metas, err := files.ListMetaBySession(t.Context(), sessionID)
	require.NoError(t, err)
	require.Len(t, metas, 2)
	require.Equal(t, "", metas[0].ToolCallID, "the new file's empty baseline names no call")
	require.Equal(t, "tc-add", metas[1].ToolCallID)
}

// TestApplyPatchUpdateRecordsTheToolCall pins the same link for a patch
// that updates a file: the new version names the patch's call, and the
// baselines recorded before it name none.
func TestApplyPatchUpdateRecordsTheToolCall(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := filepath.Join(dir, "main.go")
	require.NoError(t, os.WriteFile(path, []byte("package main\n\nfunc main() {\n\tprintln(\"hello\")\n}\n"), 0o644))
	files, sessionID := newHistoryForToolTest(t)
	tool := NewApplyPatchTool(nil, &mockPermissionService{}, files, &mockEditFileTracker{lastRead: time.Now().Add(time.Second)}, dir)
	input, err := json.Marshal(ApplyPatchParams{Patch: `*** Begin Patch
*** Update File: main.go
@@
-	println("hello")
+	println("world")
*** End Patch
`})
	require.NoError(t, err)
	ctx := context.WithValue(t.Context(), SessionIDContextKey, sessionID)
	resp, err := tool.Run(ctx, fantasy.ToolCall{ID: "tc-up", Name: ApplyPatchToolName, Input: string(input)})
	require.NoError(t, err)
	require.False(t, resp.IsError, resp.Content)

	metas, err := files.ListMetaBySession(t.Context(), sessionID)
	require.NoError(t, err)
	require.NotEmpty(t, metas)
	last := metas[len(metas)-1]
	require.Equal(t, "tc-up", last.ToolCallID)
	for _, m := range metas[:len(metas)-1] {
		require.Equal(t, "", m.ToolCallID, "a baseline names no call")
	}
}

// TestApplyPatchRefusesAWriteTheFileChangedUnder pins the stale patch write:
// the file gets an edit of its own while the prompt is open, and the tool
// must not overwrite it with the patch resolved against the earlier content.
func TestApplyPatchRefusesAWriteTheFileChangedUnder(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	filePath := filepath.Join(dir, "notes.txt")
	require.NoError(t, os.WriteFile(filePath, []byte("alpha\nbeta\n"), 0o644))

	tool := NewApplyPatchTool(nil, &writingPermissionService{path: filePath, content: "alpha\nexternal\n"}, &mockHistoryService{}, &mockEditFileTracker{lastRead: time.Now().Add(time.Second)}, dir)
	input, err := json.Marshal(ApplyPatchParams{Patch: `*** Begin Patch
*** Update File: notes.txt
@@
 alpha
-beta
+EDIT
*** End Patch
`})
	require.NoError(t, err)

	ctx := context.WithValue(t.Context(), SessionIDContextKey, "session")
	resp, err := tool.Run(ctx, fantasy.ToolCall{ID: "call", Name: ApplyPatchToolName, Input: string(input)})
	require.NoError(t, err)
	require.True(t, resp.IsError)
	require.Contains(t, resp.Content, "changed while awaiting permission")

	content, err := os.ReadFile(filePath)
	require.NoError(t, err)
	require.Equal(t, "alpha\nexternal\n", string(content), "the change made during the prompt must stand")
}

// TestApplyPatchRefusesToAddAFileCreatedWhileAwaitingPermission pins the
// creation race for a patch: the path was free when the patch resolved, and
// something created it before the prompt closed.
func TestApplyPatchRefusesToAddAFileCreatedWhileAwaitingPermission(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	addedPath := filepath.Join(dir, "added.txt")
	tool := NewApplyPatchTool(nil, &writingPermissionService{path: addedPath, content: "external\n"}, &mockHistoryService{}, &mockEditFileTracker{lastRead: time.Now().Add(time.Second)}, dir)
	input, err := json.Marshal(ApplyPatchParams{Patch: `*** Begin Patch
*** Add File: added.txt
+mine
*** End Patch
`})
	require.NoError(t, err)

	ctx := context.WithValue(t.Context(), SessionIDContextKey, "session")
	resp, err := tool.Run(ctx, fantasy.ToolCall{ID: "call", Name: ApplyPatchToolName, Input: string(input)})
	require.NoError(t, err)
	require.True(t, resp.IsError)
	require.Contains(t, resp.Content, "changed while awaiting permission")
	require.Equal(t, ErrorKindChangedSinceRead, MetadataErrorKind(resp.Metadata))

	content, err := os.ReadFile(addedPath)
	require.NoError(t, err)
	require.Equal(t, "external\n", string(content), "the file created during the prompt must stand")
}

// TestApplyPatchRefusesAMoveOntoAFileThatAppeared pins the same race on a
// move: the destination was free when the patch resolved, and something
// created it before the prompt closed.
func TestApplyPatchRefusesAMoveOntoAFileThatAppeared(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	fromPath := filepath.Join(dir, "from.txt")
	toPath := filepath.Join(dir, "to.txt")
	require.NoError(t, os.WriteFile(fromPath, []byte("alpha\nbeta\n"), 0o644))

	tool := NewApplyPatchTool(nil, &writingPermissionService{path: toPath, content: "external\n"}, &mockHistoryService{}, &mockEditFileTracker{lastRead: time.Now().Add(time.Second)}, dir)
	input, err := json.Marshal(ApplyPatchParams{Patch: `*** Begin Patch
*** Update File: from.txt
*** Move to: to.txt
@@
 alpha
-beta
+BETA
*** End Patch
`})
	require.NoError(t, err)

	ctx := context.WithValue(t.Context(), SessionIDContextKey, "session")
	resp, err := tool.Run(ctx, fantasy.ToolCall{ID: "call", Name: ApplyPatchToolName, Input: string(input)})
	require.NoError(t, err)
	require.True(t, resp.IsError)
	require.Contains(t, resp.Content, "changed while awaiting permission")
	require.Equal(t, ErrorKindChangedSinceRead, MetadataErrorKind(resp.Metadata))

	content, err := os.ReadFile(toPath)
	require.NoError(t, err)
	require.Equal(t, "external\n", string(content), "the destination created during the prompt must stand")

	source, err := os.ReadFile(fromPath)
	require.NoError(t, err)
	require.Equal(t, "alpha\nbeta\n", string(source), "a refused move must leave its source alone")
}
