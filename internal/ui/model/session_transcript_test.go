package model

import (
	"context"
	"fmt"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/charmbracelet/crush/internal/agent"
	"github.com/charmbracelet/crush/internal/config"
	"github.com/charmbracelet/crush/internal/csync"
	"github.com/charmbracelet/crush/internal/history"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/session"
	"github.com/charmbracelet/crush/internal/ui/chat"
	"github.com/charmbracelet/crush/internal/workspace"
)

// transcriptWorkspace is a workspace.Workspace stub that records every read
// a session load performs: the nested subagent transcripts (ListMessages)
// and the dispatch busy probes (AgentIsSessionBusy). Both are synchronous
// HTTP round-trips in client/server mode, so they must never run from
// Update. The embedded interface panics on anything unimplemented.
type transcriptWorkspace struct {
	workspace.Workspace

	messages map[string][]message.Message
	busy     bool

	listCalls int
	busyCalls int
}

func (w *transcriptWorkspace) Config() *config.Config {
	return &config.Config{Providers: csync.NewMap[string, config.ProviderConfig]()}
}

func (w *transcriptWorkspace) WorkingDir() string { return "/tmp/crush-transcript-test" }

// A session load fetches the repository-scoped skill toggles; no overrides
// is the empty state.
func (w *transcriptWorkspace) SkillsDisabled(context.Context) ([]string, error) { return nil, nil }
func (w *transcriptWorkspace) SkillsEnabled(context.Context) ([]string, error)  { return nil, nil }

func (w *transcriptWorkspace) ListMessages(_ context.Context, sessionID string) ([]message.Message, error) {
	w.listCalls++
	return append([]message.Message(nil), w.messages[sessionID]...), nil
}

func (w *transcriptWorkspace) AgentIsSessionBusy(string) bool {
	w.busyCalls++
	return w.busy
}

func (w *transcriptWorkspace) CreateAgentToolSessionID(messageID, toolCallID string) string {
	return fmt.Sprintf("%s$$%s", messageID, toolCallID)
}

func (w *transcriptWorkspace) ParseAgentToolSessionID(sessionID string) (string, string, bool) {
	for i := 0; i+1 < len(sessionID); i++ {
		if sessionID[i] == '$' && sessionID[i+1] == '$' {
			return sessionID[:i], sessionID[i+2:], true
		}
	}
	return "", "", false
}

func (w *transcriptWorkspace) GetSession(_ context.Context, sessionID string) (session.Session, error) {
	return session.Session{ID: sessionID}, nil
}

func (w *transcriptWorkspace) ListSessionHistory(context.Context, string) ([]history.File, error) {
	return nil, nil
}

func (w *transcriptWorkspace) FileTrackerListReadFiles(context.Context, string) ([]string, error) {
	return nil, nil
}

func (w *transcriptWorkspace) SetCurrentSession(context.Context, string) error { return nil }

func (w *transcriptWorkspace) resetCounts() {
	w.listCalls, w.busyCalls = 0, 0
}

// newTranscriptUI builds a UI over the stub workspace with the given session
// loaded, enough state for Update to run end to end.
func newTranscriptUI(ws *transcriptWorkspace) *UI {
	m := newTestUI()
	m.com.Workspace = ws
	m.session = &session.Session{ID: "s1"}
	m.keyMap = DefaultKeyMap()
	m.focus = uiFocusEditor
	warmCaches(m, false)
	return m
}

// sessionTranscriptMessages is a persisted transcript with one subagent tool
// call whose nested session holds a nested tool call.
func sessionTranscriptMessages() []message.Message {
	return []message.Message{
		{ID: "a1", SessionID: "s1", Role: message.Assistant, Parts: []message.ContentPart{
			message.ReasoningContent{Thinking: "delegating"},
			message.ToolCall{ID: "call1", Name: agent.AgentToolName, Input: `{"prompt":"look"}`, Finished: true},
		}},
		{ID: "r1", SessionID: "s1", Role: message.Tool, Parts: []message.ContentPart{
			message.ToolResult{ToolCallID: "call1", Name: agent.AgentToolName, Content: "done"},
		}},
	}
}

// TestSessionLoadDoesNoWorkspaceReadsInUpdate pins the session-switch fix:
// nested subagent transcripts and dispatch busy probes are workspace reads,
// so the loadSession command gathers them and Update only installs what it
// was handed. Update is the render loop, and a long session's subagent
// transcripts used to freeze it on every switch.
func TestSessionLoadDoesNoWorkspaceReadsInUpdate(t *testing.T) {
	ws := &transcriptWorkspace{messages: map[string][]message.Message{
		"s1": sessionTranscriptMessages(),
		"a1$$call1": {
			{ID: "n1", SessionID: "a1$$call1", Role: message.Assistant, Parts: []message.ContentPart{
				message.ToolCall{ID: "nested1", Name: "view", Input: `{}`, Finished: true},
			}},
		},
	}}
	m := newTranscriptUI(ws)

	// A load that ran its reads in the command, so the message carries them.
	load := loadSessionMsg{session: &session.Session{ID: "s1"}, messages: sessionTranscriptMessages()}
	load.evidence = sessionEvidence{
		nested: map[string][]message.Message{"a1$$call1": ws.messages["a1$$call1"]},
	}
	ws.resetCounts()

	_, _ = m.Update(load)

	require.Zero(t, ws.listCalls, "Update must not read nested transcripts")
	require.Zero(t, ws.busyCalls, "Update must not probe dispatch busy state")

	parent, ok := m.chat.MessageItem("call1").(chat.NestedToolContainer)
	require.True(t, ok, "the agent tool item must be installed")
	require.Len(t, parent.NestedTools(), 1, "the preloaded nested transcript must be attached")
	require.Equal(t, "nested1", parent.NestedTools()[0].ID())
	require.NotNil(t, m.chat.MessageItem("nested1"))
}

// TestLoadSessionCommandGathersSessionEvidence pins the other half of the
// fix: the reads that left Update happen in the load command instead, and
// the message it returns carries them.
func TestLoadSessionCommandGathersSessionEvidence(t *testing.T) {
	ws := &transcriptWorkspace{
		messages: map[string][]message.Message{
			"s1": sessionTranscriptMessages(),
			"a1$$call1": {
				{ID: "n1", SessionID: "a1$$call1", Role: message.Assistant, Parts: []message.ContentPart{
					message.ToolCall{ID: "nested1", Name: "view", Input: `{}`, Finished: true},
				}},
			},
		},
		busy: true,
	}
	m := newTranscriptUI(ws)

	var load loadSessionMsg
	for _, msg := range runCmdCollect(m.loadSession("s1")) {
		if l, ok := msg.(loadSessionMsg); ok {
			load = l
		}
	}
	require.Equal(t, "s1", load.session.ID)
	require.Contains(t, load.evidence.nested, "a1$$call1",
		"the command must preload the nested transcripts")
	require.True(t, ws.listCalls >= 2,
		"the command reads the session and its nested transcript")
}

// TestLoadDispatchBusySessionsProbesOnlyOpenDispatches pins the busy probe
// preload: only a dispatch that is still the latest under its label and is
// open can be running, so only that one is probed, once.
func TestLoadDispatchBusySessionsProbesOnlyOpenDispatches(t *testing.T) {
	ws := &transcriptWorkspace{messages: map[string][]message.Message{}, busy: true}
	msgs := []message.Message{
		{ID: "m1", SessionID: "s1", Role: message.Assistant, Parts: []message.ContentPart{
			message.ToolCall{ID: "d1", Name: agent.AgentDispatchToolName, Input: `{"label":"researcher","prompt":"inspect"}`, Finished: true},
		}},
	}

	busy := loadDispatchBusySessions(ws, msgs, nil)

	require.Equal(t, 1, ws.busyCalls, "one probe per open dispatch")
	require.True(t, busy[ws.CreateAgentToolSessionID("m1", "d1")],
		"the busy answer must be keyed by agent tool session")
}
