package model

import (
	"reflect"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/charmbracelet/crush/internal/agent"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/charmbracelet/crush/internal/ui/chat"
)

// TestChildSessionMessageIndexesOnlyTheNewNestedTool pins the append-only
// index update: every nested tool event used to rebuild the whole transcript
// ID map, while a live turn only ever appends. The new ID must be reachable
// after the append without rebuilding the map.
func TestChildSessionMessageIndexesOnlyTheNewNestedTool(t *testing.T) {
	u, _ := newAgentViewerUITest(t)

	parent := chat.NewToolMessageItem(
		u.com.Styles,
		"parent-message",
		message.ToolCall{ID: "parent-tool", Name: agent.AgentToolName, Input: `{}`, Finished: true},
		nil, false, u.com.Workspace.WorkingDir(),
	)
	u.chat.SetMessages(parent)
	require.NotNil(t, u.chat.MessageItem("parent-tool"))

	indexBefore := reflect.ValueOf(u.chat.idInxMap).Pointer()

	u.handleChildSessionMessage(pubsub.Event[message.Message]{
		Type: pubsub.CreatedEvent,
		Payload: message.Message{
			ID:        "child-message",
			SessionID: "child",
			Role:      message.Assistant,
			Parts: []message.ContentPart{
				message.ToolCall{ID: "nested-new", Name: "view", Input: `{}`, Finished: true},
			},
		},
	})

	require.NotNil(t, u.chat.MessageItem("nested-new"),
		"an appended nested tool must be indexed so animations and lookups find it")
	require.Equal(t, indexBefore, reflect.ValueOf(u.chat.idInxMap).Pointer(),
		"an append must register the new ID instead of rebuilding the whole index")

	container, ok := u.chat.MessageItem("parent-tool").(chat.NestedToolContainer)
	require.True(t, ok)
	require.Len(t, container.NestedTools(), 1)
}
