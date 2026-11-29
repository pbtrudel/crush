package web

import (
	"context"
	"encoding/json"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/charmbracelet/crush/internal/permission"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/charmbracelet/crush/internal/question"
	"github.com/charmbracelet/crush/internal/session"
	"github.com/charmbracelet/crush/internal/web/webtest"
	"github.com/coder/websocket"
	"github.com/stretchr/testify/require"
)

// subagentSession is a child session id the way CreateAgentToolSessionID
// builds one.
const subagentSession = "m-1$$tc-sub"

// entityRoot reads root_session_id from the entity inside an event
// envelope.
func entityRoot(t *testing.T, payload json.RawMessage) string {
	t.Helper()
	var env struct {
		Payload struct {
			Root string `json:"root_session_id"`
		} `json:"payload"`
	}
	require.NoError(t, json.Unmarshal(payload, &env))
	return env.Payload.Root
}

// waitForRequestAndStatus reads frames until it has seen one frame of type
// typ and a session_status frame saying sessionID is status, in either
// order, and answers the request frame.
func waitForRequestAndStatus(t *testing.T, c *websocket.Conn, typ, sessionID, status string) testFrame {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	var request *testFrame
	sawStatus := false
	for request == nil || !sawStatus {
		f := nextFrameOfType(ctx, t, c, "")
		switch f.Type {
		case typ:
			request = &f
		case frameSessionStatus:
			var p map[string]string
			require.NoError(t, json.Unmarshal(f.Payload, &p))
			if p["session_id"] == sessionID && p["status"] == status {
				sawStatus = true
			}
		}
	}
	return *request
}

// waitForStatus reads frames until a session_status frame says sessionID
// is status.
func waitForStatus(t *testing.T, c *websocket.Conn, sessionID, status string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	for {
		f := nextFrameOfType(ctx, t, c, frameSessionStatus)
		var p map[string]string
		require.NoError(t, json.Unmarshal(f.Payload, &p))
		if p["session_id"] == sessionID && p["status"] == status {
			return
		}
	}
}

// TestSubagentPermissionNamesItsTopLevelSession pins the case the field
// exists for: a subagent asks with its own session, and the tab must find
// the request on the parent it can open.
func TestSubagentPermissionNamesItsTopLevelSession(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	fake.AddSession(session.Session{ID: subagentSession, ParentSessionID: "s1", Title: "Map the lexer"})
	c := dialStream(t, g, "")
	readFrame(t, c) // The bootstrap frame: the connection is attached.

	fake.Emit(pubsub.Event[permission.PermissionRequest]{Type: pubsub.CreatedEvent, Payload: permission.PermissionRequest{
		ID: "p-sub", SessionID: subagentSession, ToolCallID: "tc-9", ToolName: "bash",
	}})
	f := waitForRequestAndStatus(t, c, "permission_request", "s1", statusPendingInteraction)
	require.Equal(t, "s1", entityRoot(t, f.Payload))

	b := g.buildBootstrap(t.Context())
	require.Len(t, b.Permissions, 1)
	var entity map[string]any
	require.NoError(t, json.Unmarshal(b.Permissions[0], &entity))
	require.Equal(t, "s1", entity["root_session_id"])
	require.Equal(t, subagentSession, entity["session_id"], "the request keeps the session that asked")
	statuses := map[string]string{}
	for _, row := range b.Sessions {
		statuses[row.ID] = row.Status
	}
	require.Equal(t, statusPendingInteraction, statuses["s1"], "the parent row waits for the person")
}

// TestSubagentQuestionNamesItsTopLevelSession is the same rule for a
// question batch.
func TestSubagentQuestionNamesItsTopLevelSession(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	fake.AddSession(session.Session{ID: subagentSession, ParentSessionID: "s1"})
	c := dialStream(t, g, "")
	readFrame(t, c)

	fake.Emit(pubsub.Event[question.Request]{Type: pubsub.CreatedEvent, Payload: question.Request{
		ID: "q-sub", SessionID: subagentSession,
		Questions: []question.Question{{ID: "q1", Type: question.TypeFreeText, Text: "Which file?"}},
	}})
	f := waitForRequestAndStatus(t, c, "question_batch_request", "s1", statusPendingInteraction)
	require.Equal(t, "s1", entityRoot(t, f.Payload))

	b := g.buildBootstrap(t.Context())
	require.Len(t, b.Questions, 1)
	var entity map[string]any
	require.NoError(t, json.Unmarshal(b.Questions[0], &entity))
	require.Equal(t, "s1", entity["root_session_id"])
}

// TestTopLevelRequestNamesItself pins the common case: the field is always
// there, so the tab never has to guess.
func TestTopLevelRequestNamesItself(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	c := dialStream(t, g, "")
	readFrame(t, c)
	fake.Emit(pubsub.Event[permission.PermissionRequest]{Type: pubsub.CreatedEvent, Payload: permission.PermissionRequest{
		ID: "p-1", SessionID: "s1", ToolCallID: "tc-1", ToolName: "edit",
	}})
	f := waitForRequestAndStatus(t, c, "permission_request", "s1", statusPendingInteraction)
	require.Equal(t, "s1", entityRoot(t, f.Payload))
}

// TestPendingCountsASubagentTowardItsRoot pins the bookkeeping the status
// reads. Ruling M1 keeps the run-end cleanup on the exact session id, so
// the parent's run end leaves the request and its own run end drops it.
func TestPendingCountsASubagentTowardItsRoot(t *testing.T) {
	t.Parallel()
	p := newPending()
	p.setRoot(subagentSession, "s1")
	p.observe(pubsub.Event[permission.PermissionRequest]{Type: pubsub.CreatedEvent, Payload: permission.PermissionRequest{
		ID: "p1", SessionID: subagentSession, ToolCallID: "tc1",
	}})
	require.True(t, p.interacts("s1"), "the parent waits for the person")
	require.True(t, p.interacts(subagentSession))
	require.False(t, p.interacts("s2"))

	root, known := p.root(subagentSession)
	require.True(t, known)
	require.Equal(t, "s1", root)
	root, known = p.root("s2")
	require.False(t, known)
	require.Equal(t, "s2", root)

	p.observe(runCompleteEvent("s1"))
	require.Len(t, p.permissions(), 1, "the parent's run end leaves its subagent's request waiting")
	p.observe(runCompleteEvent(subagentSession))
	require.Empty(t, p.permissions(), "the subagent's own run end ends its wait")
	require.False(t, p.interacts("s1"))
}

// TestSubagentRequestSurvivesItsParentsRunComplete pins ruling M1: a
// teammate runs in a child session detached from the lead's turn, so the
// lead's run end must leave the teammate's request answerable, and only
// the request's own cancellation ends it.
func TestSubagentRequestSurvivesItsParentsRunComplete(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	fake.AddSession(session.Session{ID: subagentSession, ParentSessionID: "s1"})
	c := dialStream(t, g, "")
	readFrame(t, c)
	// The lead's run end is a per-session frame, so the tab must follow
	// its session the way the browser does.
	subscribeStream(t, c, "s1")

	fake.Emit(pubsub.Event[permission.PermissionRequest]{Type: pubsub.CreatedEvent, Payload: permission.PermissionRequest{
		ID: "p-sub", SessionID: subagentSession, ToolCallID: "tc-9", ToolName: "bash",
	}})
	waitForRequestAndStatus(t, c, "permission_request", "s1", statusPendingInteraction)

	fake.Emit(runCompleteEvent("s1"))
	nextFrameOfType(t.Context(), t, c, "run_complete")
	_, ok := g.pending.permission("p-sub")
	require.True(t, ok, "the parent's run end must not drop its subagent's request")

	rsp, body := doJSON(t, authedClient(t, g), http.MethodPost,
		g.URL()+"/api/permissions/grant", `{"id":"p-sub","action":"allow"}`)
	rsp.Body.Close()
	require.Equal(t, http.StatusOK, rsp.StatusCode, string(body))
	require.Contains(t, fake.CallLog(), "PermissionGrant:p-sub")
	nextFrameOfType(t.Context(), t, c, "permission_notification")
	_, ok = g.pending.permission("p-sub")
	require.False(t, ok, "the grant removes the request it resolved")

	// A second request is cancelled by the service that asked, while its
	// parent's run is already over, and it goes away.
	fake.Emit(pubsub.Event[permission.PermissionRequest]{Type: pubsub.CreatedEvent, Payload: permission.PermissionRequest{
		ID: "p-sub-2", SessionID: subagentSession, ToolCallID: "tc-10", ToolName: "bash",
	}})
	nextFrameOfType(t.Context(), t, c, "permission_request")
	require.Len(t, g.pending.permissions(), 1)

	fake.Emit(pubsub.Event[permission.PermissionNotification]{Type: pubsub.UpdatedEvent, Payload: permission.PermissionNotification{
		SessionID: subagentSession, ToolCallID: "tc-10", Cancelled: true,
	}})
	nextFrameOfType(t.Context(), t, c, "permission_notification")
	_, ok = g.pending.permission("p-sub-2")
	require.False(t, ok, "the subagent's own cancelled notification ends its request")
}

// TestParentStatusSettlesAfterChildRequestResolves pins the parent row's
// status: pending while its subagent waits, and back to idle once the
// request is granted or cancelled.
func TestParentStatusSettlesAfterChildRequestResolves(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	fake.AddSession(session.Session{ID: subagentSession, ParentSessionID: "s1"})
	c := dialStream(t, g, "")
	readFrame(t, c)

	fake.Emit(pubsub.Event[permission.PermissionRequest]{Type: pubsub.CreatedEvent, Payload: permission.PermissionRequest{
		ID: "p-grant", SessionID: subagentSession, ToolCallID: "tc-grant", ToolName: "bash",
	}})
	waitForRequestAndStatus(t, c, "permission_request", "s1", statusPendingInteraction)

	rsp, body := doJSON(t, authedClient(t, g), http.MethodPost,
		g.URL()+"/api/permissions/grant", `{"id":"p-grant","action":"allow"}`)
	rsp.Body.Close()
	require.Equal(t, http.StatusOK, rsp.StatusCode, string(body))
	waitForStatus(t, c, "s1", statusIdle)

	fake.Emit(pubsub.Event[permission.PermissionRequest]{Type: pubsub.CreatedEvent, Payload: permission.PermissionRequest{
		ID: "p-cancel", SessionID: subagentSession, ToolCallID: "tc-cancel", ToolName: "bash",
	}})
	waitForRequestAndStatus(t, c, "permission_request", "s1", statusPendingInteraction)

	fake.Emit(pubsub.Event[permission.PermissionNotification]{Type: pubsub.UpdatedEvent, Payload: permission.PermissionNotification{
		SessionID: subagentSession, ToolCallID: "tc-cancel", Cancelled: true,
	}})
	waitForStatus(t, c, "s1", statusIdle)
}

// TestResolveRootStopsOnACycle keeps bad data from spinning the pump.
func TestResolveRootStopsOnACycle(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	fake.AddSession(session.Session{ID: "a", ParentSessionID: "b"})
	fake.AddSession(session.Session{ID: "b", ParentSessionID: "a"})
	require.Contains(t, []string{"a", "b"}, g.resolveRoot(t.Context(), "a"))
}

// TestResolveRootForgetsAFailedRead keeps a request on its own session
// when the walk cannot read it, and lets a later request try again.
func TestResolveRootForgetsAFailedRead(t *testing.T) {
	t.Parallel()
	g, _ := startTest(t)
	require.Equal(t, "gone", g.resolveRoot(t.Context(), "gone"))
	_, known := g.pending.root("gone")
	require.False(t, known, "a failed read is not remembered")
}

// TestResolveRootAnswersTheRequestOnADeletedParent keeps a subagent's
// request on its own session when a parent in the tree cannot be read,
// not on the half-walked id, and remembers nothing.
func TestResolveRootAnswersTheRequestOnADeletedParent(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	fake.AddSession(session.Session{ID: subagentSession, ParentSessionID: "deleted"})
	require.Equal(t, subagentSession, g.resolveRoot(t.Context(), subagentSession),
		"the request stays on the session that asked")
	_, known := g.pending.root(subagentSession)
	require.False(t, known, "a failed read is not remembered")
}

// TestResolveRootWalksEveryParent pins a nested subagent: a task session
// under a teammate session under the top-level session resolves to the
// top.
func TestResolveRootWalksEveryParent(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	fake.AddSession(session.Session{ID: subagentSession, ParentSessionID: "team-x"})
	fake.AddSession(session.Session{ID: "team-x", ParentSessionID: "s1"})
	require.Equal(t, "s1", g.resolveRoot(t.Context(), subagentSession))
	root, known := g.pending.root(subagentSession)
	require.True(t, known)
	require.Equal(t, "s1", root)
}

// hangingSessions is a workspace whose session reads never return, the
// way a client_workspace call whose server is gone does.
type hangingSessions struct {
	*webtest.Fake
	entered chan struct{}
	once    sync.Once
}

func (h *hangingSessions) GetSession(ctx context.Context, _ string) (session.Session, error) {
	h.once.Do(func() { close(h.entered) })
	<-ctx.Done()
	return session.Session{}, ctx.Err()
}

// TestResolveRootFallsBackWhenAReadHangs pins the walk timeout: a
// workspace read that never returns must not hold the pump, and the
// request keeps the session that asked, uncached.
func TestResolveRootFallsBackWhenAReadHangs(t *testing.T) {
	t.Parallel()
	ws := &hangingSessions{Fake: webtest.NewFake(), entered: make(chan struct{})}
	g := &Gateway{ws: ws, pending: newPending()}

	start := time.Now()
	require.Equal(t, "slow", g.resolveRoot(t.Context(), "slow"))
	elapsed := time.Since(start)
	require.GreaterOrEqual(t, elapsed, rootWalkTimeout, "the walk waited for its timeout")
	require.Less(t, elapsed, rootWalkTimeout+5*time.Second, "the walk is bounded")
	select {
	case <-ws.entered:
	default:
		t.Fatal("GetSession was not called")
	}
	_, known := g.pending.root("slow")
	require.False(t, known, "a timed-out read is not remembered")
}
