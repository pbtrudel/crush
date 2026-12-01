package model

import (
	"testing"

	tea "charm.land/bubbletea/v2"
	"github.com/stretchr/testify/require"

	"github.com/charmbracelet/crush/internal/config"
	"github.com/charmbracelet/crush/internal/ui/common"
)

// dragSelection installs a mouse selection on the chat: the state a click and
// drag leaves behind, which is what HighlightContent and HasHighlight read.
func dragSelection(c *Chat) {
	c.mouseDown = true
	c.mouseDownItem = 0
	c.mouseDownX = 0
	c.mouseDownY = 0
	c.mouseDragItem = 0
	c.mouseDragX = 4
	c.mouseDragY = 0
}

// TestChatSetMessagesClearsSelection pins that a session switch drops the
// selection: SetMessages replaces the items, so the stored drag indices point
// at unrelated rows and the old highlight would either vanish or paint the
// wrong text.
func TestChatSetMessagesClearsSelection(t *testing.T) {
	com := common.DefaultCommon(nil)
	c := NewChat(com, config.ScrollbarDefault)
	c.SetMessages(testMessageItem{id: "old", text: "old message"})
	dragSelection(c)
	require.True(t, c.HasHighlight())

	c.SetMessages(testMessageItem{id: "new", text: "new message"})

	require.False(t, c.HasHighlight(), "a session switch must not keep the previous selection")
	require.Empty(t, c.HighlightContent())
}

// TestCopyHighlightClearsSelectionInUpdate pins that copying the selection is
// cleared on the Update goroutine. The copy runs inside a tea.Cmd, so mutating
// the chat from it raced the render loop; the command now returns a message
// and Update applies it.
func TestCopyHighlightClearsSelectionInUpdate(t *testing.T) {
	copyChatHighlightToClipboard = func(_ string, _ string, callback tea.Cmd) tea.Cmd {
		return callback
	}
	t.Cleanup(func() { copyChatHighlightToClipboard = common.CopyToClipboardWithCallback })

	m := newTestUI()
	m.chat.SetMessages(testMessageItem{id: "item", text: "selectable text"})
	dragSelection(m.chat)
	require.True(t, m.chat.HasHighlight())

	cmd := m.copyChatHighlight(m.chat)
	require.NotNil(t, cmd)

	msgs := runCmdCollect(cmd)
	var clear *chatClearMouseMsg
	for _, msg := range msgs {
		if c, ok := msg.(chatClearMouseMsg); ok {
			clear = &c
		}
	}
	require.NotNil(t, clear, "the copy command must ask Update to clear the selection")
	require.True(t, m.chat.HasHighlight(),
		"the command goroutine must not mutate the chat; Update does that")

	_, _ = m.Update(*clear)
	require.False(t, m.chat.HasHighlight(), "Update must clear the copied selection")
}
