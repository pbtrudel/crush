package model

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"charm.land/bubbles/v2/key"
	tea "charm.land/bubbletea/v2"
	"github.com/charmbracelet/crush/internal/agentrun"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/permission"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/charmbracelet/crush/internal/question"
	"github.com/charmbracelet/crush/internal/ui/dialog"
	uv "github.com/charmbracelet/ultraviolet"
	"github.com/charmbracelet/x/ansi"
	"github.com/stretchr/testify/require"
)

// The periodic busy probe can fire while these tests drain commands; the
// embedded nil workspace would panic, so report an agent that is not ready.
func (w *agentViewerUIWorkspace) AgentIsReady() bool { return false }

func (w *agentViewerUIWorkspace) PermissionMode() permission.PermissionMode {
	return permission.PermissionModeNormal
}

func agentViewerLines(prefix string, count int) string {
	lines := make([]string, 0, count)
	for idx := range count {
		lines = append(lines, fmt.Sprintf("%s line %d", prefix, idx))
	}
	return strings.Join(lines, "\n")
}

func drawAgentViewerUI(u *UI) string {
	scr := uv.NewScreenBuffer(u.width, u.height)
	u.Draw(scr, scr.Bounds())
	return ansi.Strip(scr.Render())
}

func TestAgentViewerUIFollowsStreamingChildMessages(t *testing.T) {
	t.Parallel()

	u, ws := newAgentViewerUITest(t)
	u.width, u.height = 80, 20
	u.updateLayoutAndSize()
	ws.busy = true
	ws.messages["child"] = []message.Message{agentViewerTextMessage("first", agentViewerLines("FIRST", 3))}
	viewer := openLoadedAgentViewerUI(t, u, dialog.AgentDescriptor{
		SessionID: "child", Name: "researcher", Status: agentrun.StatusRunning,
	})
	drawAgentViewerUI(u)
	require.True(t, viewer.chat.Follow())

	for idx := range 5 {
		created := agentViewerTextMessage(fmt.Sprintf("msg-%d", idx), agentViewerLines(fmt.Sprintf("CREATED%d", idx), 8))
		_, _ = u.Update(pubsub.Event[message.Message]{Type: pubsub.CreatedEvent, Payload: created})
		drawAgentViewerUI(u)
	}
	streaming := agentViewerTextMessage("streaming", "STREAM start")
	_, _ = u.Update(pubsub.Event[message.Message]{Type: pubsub.CreatedEvent, Payload: streaming})
	for idx := range 10 {
		streaming = agentViewerTextMessage("streaming", agentViewerLines("STREAM", idx+2)+"\nSTREAM_TAIL")
		_, _ = u.Update(pubsub.Event[message.Message]{Type: pubsub.UpdatedEvent, Payload: streaming})
		plain := drawAgentViewerUI(u)
		require.True(t, viewer.chat.Follow(), "update %d left follow mode", idx)
		require.True(t, viewer.chat.AtBottom(), "update %d left the viewer above the end", idx)
		require.Contains(t, plain, "STREAM_TAIL", "update %d is not visible", idx)
	}
}

func openFollowingAgentViewerUI(t *testing.T) (*UI, *agentViewer) {
	t.Helper()
	u, ws := newAgentViewerUITest(t)
	u.mouseEnabled = true
	u.width, u.height = 80, 20
	u.updateLayoutAndSize()
	for idx := range 10 {
		ws.messages["child"] = append(ws.messages["child"], agentViewerTextMessage(fmt.Sprintf("first-%d", idx), agentViewerLines("FIRST", 4)))
	}
	viewer := openLoadedAgentViewerUI(t, u, dialog.AgentDescriptor{
		SessionID: "child", Name: "researcher", Status: agentrun.StatusRunning,
	})
	drawAgentViewerUI(u)
	require.True(t, viewer.chat.Follow())
	require.True(t, viewer.chat.AtBottom())
	return u, viewer
}

func TestAgentViewerUIHoverDoesNotLeaveFollowMode(t *testing.T) {
	t.Parallel()

	u, viewer := openFollowingAgentViewerUI(t)
	// A pending question in the main session switches the terminal to
	// all-motion reporting, so plain hovers reach the viewer.
	u.openBatchFormDialog(question.Request{
		Questions: []question.Question{{ID: "question", Type: question.TypeFreeText, Text: "Question?"}},
	})
	require.Equal(t, tea.MouseModeAllMotion, u.View().MouseMode)

	for y := u.layout.agentViewer.Min.Y; y <= u.layout.agentViewer.Min.Y+2; y++ {
		_, _ = u.Update(tea.MouseMotionMsg{X: u.layout.agentViewer.Min.X + 4, Y: y})
	}
	require.True(t, viewer.chat.Follow(), "hovering the viewer top must not scroll the transcript")
	require.True(t, viewer.chat.AtBottom())

	_, _ = u.Update(pubsub.Event[message.Message]{
		Type:    pubsub.CreatedEvent,
		Payload: agentViewerTextMessage("after-hover", "AFTER_HOVER"),
	})
	require.Contains(t, drawAgentViewerUI(u), "AFTER_HOVER")
}

func TestAgentViewerUIDragAtTopStillScrollsUp(t *testing.T) {
	t.Parallel()

	u, viewer := openFollowingAgentViewerUI(t)
	x := u.layout.agentViewer.Min.X + 4
	firstChatRow := u.layout.agentViewer.Min.Y + 2
	_, _ = u.Update(tea.MouseClickMsg{X: x, Y: firstChatRow, Button: uv.MouseLeft})
	require.True(t, viewer.chat.mouseDown)
	_, _ = u.Update(tea.MouseMotionMsg{X: x, Y: firstChatRow, Button: uv.MouseLeft})
	require.False(t, viewer.chat.Follow(), "dragging a selection past the top scrolls up")
}

func TestAgentViewerUICtrlEndResumesFollow(t *testing.T) {
	t.Parallel()

	u, viewer := openFollowingAgentViewerUI(t)
	_, _ = u.Update(tea.KeyPressMsg{Code: tea.KeyPgUp})
	require.False(t, viewer.chat.Follow())
	require.False(t, viewer.chat.AtBottom())

	_, _ = u.Update(pubsub.Event[message.Message]{
		Type:    pubsub.CreatedEvent,
		Payload: agentViewerTextMessage("while-scrolled", "WHILE_SCROLLED"),
	})
	require.NotContains(t, drawAgentViewerUI(u), "WHILE_SCROLLED", "a scrolled-up viewer stays put")

	_, _ = u.Update(tea.KeyPressMsg{Code: tea.KeyEnd, Mod: tea.ModCtrl})
	require.True(t, viewer.chat.Follow())
	require.True(t, viewer.chat.AtBottom())
	require.Contains(t, drawAgentViewerUI(u), "WHILE_SCROLLED")

	_, _ = u.Update(pubsub.Event[message.Message]{
		Type:    pubsub.CreatedEvent,
		Payload: agentViewerTextMessage("after-follow", "AFTER_FOLLOW"),
	})
	require.True(t, viewer.chat.AtBottom())
	require.Contains(t, drawAgentViewerUI(u), "AFTER_FOLLOW")
}

func TestAgentViewerUIHelpShowsEndFollow(t *testing.T) {
	t.Parallel()

	u, _ := openFollowingAgentViewerUI(t)
	u.focus = uiFocusEditor
	helpKeys := func(groups ...[]key.Binding) []string {
		var keys []string
		for _, group := range groups {
			for _, binding := range group {
				keys = append(keys, binding.Help().Key)
			}
		}
		return keys
	}
	require.Contains(t, helpKeys(u.FullHelp()...), "ctrl+end")
	require.NotContains(t, helpKeys(u.ShortHelp()), "tab", "the viewer has no editor to focus")
	require.NotContains(t, helpKeys(u.FullHelp()...), "tab")
}

func TestAgentViewerUIFollowsThroughLoadAndReconcile(t *testing.T) {
	t.Parallel()

	u, ws := newAgentViewerUITest(t)
	u.width, u.height = 80, 20
	u.updateLayoutAndSize()
	ws.busy = true
	persisted := []message.Message{agentViewerTextMessage("first", agentViewerLines("FIRST", 30))}
	ws.messages["child"] = persisted

	loadCmd := u.openAgentViewer(dialog.AgentDescriptor{
		SessionID: "child", Name: "researcher", Status: agentrun.StatusRunning,
	})
	viewer := u.agentViewer
	pending := []tea.Msg{loadCmd()}

	emit := func(idx int) {
		assistant := message.Message{
			ID: fmt.Sprintf("assistant-%d", idx), SessionID: "child", Role: message.Assistant,
			Parts: []message.ContentPart{
				message.TextContent{Text: agentViewerLines(fmt.Sprintf("STEP%d", idx), 4)},
				message.ToolCall{ID: fmt.Sprintf("call-%d", idx), Name: "view", Input: `{"file_path":"a.go"}`, Finished: true},
			},
		}
		result := message.Message{
			ID: fmt.Sprintf("tool-%d", idx), SessionID: "child", Role: message.Tool,
			Parts: []message.ContentPart{message.ToolResult{ToolCallID: fmt.Sprintf("call-%d", idx), Content: agentViewerLines("RESULT", 6)}},
		}
		ws.mu.Lock()
		ws.messages["child"] = append(ws.messages["child"], assistant, result)
		ws.mu.Unlock()
		_, cmd := u.Update(pubsub.Event[message.Message]{Type: pubsub.CreatedEvent, Payload: assistant})
		pending = append(pending, runCmdCollect(cmd)...)
		_, cmd = u.Update(pubsub.Event[message.Message]{Type: pubsub.CreatedEvent, Payload: result})
		pending = append(pending, runCmdCollect(cmd)...)
	}

	for idx := range 12 {
		emit(idx)
		drawAgentViewerUI(u)
		viewer.now = func() time.Time { return time.Now().Add(time.Hour) }
		for len(pending) > 0 {
			msg := pending[0]
			pending = pending[1:]
			switch msg.(type) {
			case agentViewerLoadMsg, agentViewerReconcileMsg:
			default:
				continue
			}
			_, cmd := u.Update(msg)
			pending = append(pending, runCmdCollect(cmd)...)
		}
		plain := drawAgentViewerUI(u)
		require.True(t, viewer.chat.Follow(), "step %d left follow mode", idx)
		require.True(t, viewer.chat.AtBottom(), "step %d left the viewer above the end", idx)
		require.Contains(t, plain, fmt.Sprintf("STEP%d", idx), "step %d is not visible", idx)
	}
}
