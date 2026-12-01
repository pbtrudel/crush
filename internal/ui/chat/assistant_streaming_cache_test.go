package chat

import (
	"crypto/sha256"
	"encoding/hex"
	"strings"
	"testing"

	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/ui/styles"
	"github.com/stretchr/testify/require"
)

// longTrace is a reasoning trace long enough for the stable-prefix cache to
// seed: it has blank-line boundaries the boundary search accepts.
func longTrace(paragraphs int) string {
	return strings.Repeat("reasoning step with a blank line after it\n\n", paragraphs)
}

// finishedMessage is an assistant message whose turn has ended: neither its
// thinking nor its content can stream again.
func finishedMessage(id, thinking, text string) *message.Message {
	msg := thinkingMessage(id, thinking, text)
	msg.Parts = append(msg.Parts, message.Finish{Reason: message.FinishReasonEndTurn, Time: testFinishTime})
	return msg
}

// digest fingerprints a render so a mismatch reports a short value instead of
// hundreds of lines of styled text.
func digest(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:8])
}

// TestAssistantFinishedRenderDropsStreamingCaches pins the memory fix: the
// streaming stable-prefix cache holds a second copy of the whole thinking
// text and Markdown body, which is ~600 KB of extra memory per finished
// message on a long trace. A finished section can never stream again, so
// the cache must be dropped by the render that finalised it.
func TestAssistantFinishedRenderDropsStreamingCaches(t *testing.T) {
	sty := styles.CharmtonePantera()
	msg := finishedMessage("a1", longTrace(40), "Final answer.\n\nWith a second paragraph.")
	item := NewAssistantMessageItem(&sty, msg).(*AssistantMessageItem)

	const width = 71
	rendered := item.RawRender(width)
	require.NotEmpty(t, rendered)

	require.Empty(t, item.streamingThinking.stablePrefixRender,
		"a finished thinking section must not retain its prefix render")
	require.Empty(t, item.streamingThinking.lastRender,
		"a finished thinking section must not retain its memoized render")
	require.Empty(t, item.streamingContent.stablePrefixRender,
		"finished content must not retain its prefix render")
	require.Empty(t, item.streamingContent.lastRender,
		"finished content must not retain its memoized render")
	require.Empty(t, item.streamingPlan.lastRender,
		"a final plan must not retain its memoized render")

	// Dropping the cache may not change what the user sees: a cold render of
	// the same finished message is the reference.
	cold := NewAssistantMessageItem(&sty, msg).(*AssistantMessageItem)
	require.Equal(t, digest(cold.RawRender(width)), digest(rendered),
		"a finished message must render exactly as it did while streaming")
}

// TestAssistantStreamingRenderKeepsStreamingCaches is the guard on the other
// side: while a section is still streaming its prefix cache must keep
// working, or every delta re-renders the whole document.
func TestAssistantStreamingRenderKeepsStreamingCaches(t *testing.T) {
	sty := styles.CharmtonePantera()

	// A reasoning trace still being emitted: the thinking is the hot path.
	thinking := NewAssistantMessageItem(&sty, thinkingMessage("a2", longTrace(20), "")).(*AssistantMessageItem)
	_ = thinking.RawRender(71)
	thinking.SetMessage(thinkingMessage("a2", longTrace(21), ""))
	_ = thinking.RawRender(71)
	require.NotEmpty(t, thinking.streamingThinking.stablePrefixRender,
		"an unfinished thinking section must keep its prefix render")

	// A body still streaming once the thinking is complete.
	content := NewAssistantMessageItem(&sty, thinkingMessage("a3", "done thinking", longTrace(20))).(*AssistantMessageItem)
	_ = content.RawRender(71)
	content.SetMessage(thinkingMessage("a3", "done thinking", longTrace(21)))
	_ = content.RawRender(71)
	require.NotEmpty(t, content.streamingContent.stablePrefixRender,
		"unfinished content must keep its prefix render")
}
