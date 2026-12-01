package tools

import (
	"testing"
	"time"

	"github.com/charmbracelet/crush/internal/permission"
	"github.com/stretchr/testify/require"
)

// One "allow for this session" on a rename used to cover every later rename:
// the request named no path, action or grant key.
func TestRenamePermissionRequestIsScopedToOneRename(t *testing.T) {
	t.Parallel()

	params := RenameParams{Symbol: "Old", NewName: "New"}
	req := renamePermissionRequest("session", "call", "/ws/a.go", params, []string{"/ws/a.go", "/ws/b.go"})

	require.Equal(t, RenameToolName, req.ToolName)
	require.Equal(t, "rename", req.Action)
	require.Equal(t, "/ws/a.go", req.Path)
	require.Equal(t, "Old->New", req.GrantKey)
	require.Contains(t, req.Description, "/ws/b.go")

	perm, ok := req.Params.(RenamePermissionsParams)
	require.True(t, ok, "the dialog needs the affected files as params")
	require.Equal(t, []string{"/ws/a.go", "/ws/b.go"}, perm.AffectedFiles)
	require.Equal(t, "New", perm.NewName)
}

// A real session grant taken on one rename must cover that rename again and
// no other: the permission service keys it on the grant, so the next symbol
// and name still prompts.
func TestRenameSessionGrantCoversOneRename(t *testing.T) {
	t.Parallel()

	svc := permission.NewPermissionService(t.TempDir(), nil, nil)
	events := svc.Subscribe(t.Context())

	first := renamePermissionRequest("session", "call-1", "/ws/a.go", RenameParams{Symbol: "Old", NewName: "New"}, nil)
	firstDone := make(chan bool, 1)
	go func() {
		granted, _ := svc.Request(t.Context(), first)
		firstDone <- granted
	}()

	select {
	case ev := <-events:
		require.Equal(t, "Old->New", ev.Payload.GrantKey)
		require.True(t, svc.GrantPersistent(ev.Payload))
	case <-time.After(5 * time.Second):
		t.Fatal("no prompt for the first rename")
	}
	require.True(t, <-firstDone)

	// The same rename in the same session rides the grant and must not ask
	// again, even from another tool call.
	repeat := first
	repeat.ToolCallID = "call-2"
	granted, err := svc.Request(t.Context(), repeat)
	require.NoError(t, err)
	require.True(t, granted)
	select {
	case ev := <-events:
		t.Fatalf("the approved rename prompted again: %#v", ev)
	case <-time.After(100 * time.Millisecond):
	}

	// A different symbol and name is a different grant, so it prompts.
	other := renamePermissionRequest("session", "call-3", "/ws/a.go", RenameParams{Symbol: "Other", NewName: "Renamed"}, nil)
	otherDone := make(chan bool, 1)
	go func() {
		granted, _ := svc.Request(t.Context(), other)
		otherDone <- granted
	}()

	select {
	case ev := <-events:
		require.Equal(t, "Other->Renamed", ev.Payload.GrantKey)
		svc.Deny(ev.Payload)
	case granted := <-otherDone:
		t.Fatalf("a different rename rode the earlier grant (granted=%v)", granted)
	case <-time.After(5 * time.Second):
		t.Fatal("neither prompted nor returned")
	}
	require.False(t, <-otherDone)
}
