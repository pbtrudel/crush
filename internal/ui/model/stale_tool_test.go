package model

import (
	"testing"

	"github.com/charmbracelet/crush/internal/config"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/ui/chat"
	"github.com/stretchr/testify/require"
)

// A retried response drops the calls its failed attempt streamed, so their
// items go too instead of spinning forever.
func TestRetryDropsStaleToolItems(t *testing.T) {
	t.Parallel()
	u := newTestUI()
	sty := u.com.Styles
	kept := message.ToolCall{ID: "kept", Name: "bash", Input: `{"command":"ls"}`}
	u.chat.AppendMessages(chat.NewToolMessageItem(sty, "m0", message.ToolCall{ID: "other", Name: "write"}, nil, false, "/tmp"))
	for _, tc := range []message.ToolCall{kept, {ID: "gone", Name: "write"}} {
		u.chat.AppendMessages(chat.NewToolMessageItem(sty, "m1", tc, nil, false, "/tmp"))
	}

	u.chat.RemoveStaleToolCalls("m1", []message.ToolCall{kept})

	require.NotNil(t, u.chat.MessageItem("kept"))
	require.Nil(t, u.chat.MessageItem("gone"))
	require.NotNil(t, u.chat.MessageItem("other"), "another message's calls are left alone")
}

// At low verbosity the run's tool calls live behind one activity row, so a
// retry has to prune the row's children instead of leaving them spinning.
func TestRetryDropsStaleToolItemsInActivityGroup(t *testing.T) {
	t.Parallel()
	u := newTestUI()
	u.chat.verbosity = config.TUIVerbosityLow
	sty := u.com.Styles
	kept := message.ToolCall{ID: "kept", Name: "bash", Input: `{"command":"ls"}`}
	for _, tc := range []message.ToolCall{kept, {ID: "gone", Name: "write"}} {
		u.chat.AppendMessages(chat.NewToolMessageItem(sty, "m1", tc, nil, false, "/tmp"))
	}
	group, ok := u.chat.MessageItemAt(0).(*chat.ActivityGroupItem)
	require.True(t, ok, "low verbosity collapses the run into one activity row")

	u.chat.RemoveStaleToolCalls("m1", []message.ToolCall{kept})

	require.Same(t, group, u.chat.MessageItemAt(0), "the row survives with its kept call")
	require.NotNil(t, u.chat.MessageItem("kept"))
	require.Nil(t, u.chat.MessageItem("gone"))
	require.Len(t, group.ChildItems(), 1)
}

// Dropping every call of the row removes the row itself rather than leaving an
// empty one behind.
func TestRetryDropsEmptiedActivityGroup(t *testing.T) {
	t.Parallel()
	u := newTestUI()
	u.chat.verbosity = config.TUIVerbosityLow
	sty := u.com.Styles
	for _, tc := range []message.ToolCall{{ID: "gone", Name: "bash"}, {ID: "also-gone", Name: "write"}} {
		u.chat.AppendMessages(chat.NewToolMessageItem(sty, "m1", tc, nil, false, "/tmp"))
	}
	require.NotNil(t, u.chat.MessageItemAt(0))

	u.chat.RemoveStaleToolCalls("m1", nil)

	require.Nil(t, u.chat.MessageItemAt(0), "the emptied row is gone")
	require.Nil(t, u.chat.MessageItem("gone"))
	require.Nil(t, u.chat.MessageItem("also-gone"))
}
