package web

import (
	"context"
	"encoding/json"
	"time"

	"github.com/charmbracelet/crush/internal/permission"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/charmbracelet/crush/internal/question"
)

// maxRootDepth bounds the walk up a subagent's parents. A subagent can
// start its own, but no real tree is this deep, and a cycle in the data
// must not spin the pump.
const maxRootDepth = 8

// rootWalkTimeout bounds the parent walk. A workspace read that hangs,
// such as a client_workspace call whose server is gone, must not hold the
// pump; on timeout the request keeps the session that asked.
const rootWalkTimeout = 2 * time.Second

// resolveRoot answers the top-level session sessionID runs under. The
// parents are read once per session and remembered; a read that fails or
// runs out of time answers the session that asked and is not remembered,
// so the request stays on the session it names and a later one tries
// again.
func (g *Gateway) resolveRoot(ctx context.Context, sessionID string) string {
	if sessionID == "" {
		return ""
	}
	if root, ok := g.pending.root(sessionID); ok {
		return root
	}
	// The pump passes the gateway context, and the walk is bounded on top
	// of it, so a hanging read cannot hold the pump.
	ctx, cancel := context.WithTimeout(ctx, rootWalkTimeout)
	defer cancel()
	root := sessionID
	for range maxRootDepth {
		s, err := g.ws.GetSession(ctx, root)
		if err != nil {
			return sessionID
		}
		if s.ParentSessionID == "" {
			break
		}
		root = s.ParentSessionID
	}
	g.pending.setRoot(sessionID, root)
	return root
}

// interactionSessionID names the session a permission or question request
// asks for, or "" for any other event.
func interactionSessionID(ev any) string {
	switch e := ev.(type) {
	case pubsub.Event[permission.PermissionRequest]:
		return e.Payload.SessionID
	case pubsub.Event[question.Request]:
		return e.Payload.SessionID
	}
	return ""
}

// withInteractionRoot writes root_session_id into a request frame, so a tab
// shows a subagent's request on the session row the person can open. Every
// other frame passes through unchanged.
func (g *Gateway) withInteractionRoot(ev any, raw json.RawMessage) json.RawMessage {
	sessionID := interactionSessionID(ev)
	if sessionID == "" {
		return raw
	}
	root, _ := g.pending.root(sessionID)
	return withRootSession(raw, root)
}

// withRootSession writes root into the entity inside an event envelope. An
// envelope it cannot read is returned as it was.
func withRootSession(raw json.RawMessage, root string) json.RawMessage {
	var env map[string]json.RawMessage
	if err := json.Unmarshal(raw, &env); err != nil {
		return raw
	}
	inner, ok := withRootField(env["payload"], root)
	if !ok {
		return raw
	}
	env["payload"] = inner
	out, err := json.Marshal(env)
	if err != nil {
		return raw
	}
	return out
}

// withRootField writes root_session_id into one entity, and reports false
// for an entity that is not a JSON object.
func withRootField(entity json.RawMessage, root string) (json.RawMessage, bool) {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(entity, &fields); err != nil || fields == nil {
		return entity, false
	}
	value, err := json.Marshal(root)
	if err != nil {
		return entity, false
	}
	fields["root_session_id"] = value
	out, err := json.Marshal(fields)
	if err != nil {
		return entity, false
	}
	return out, true
}
