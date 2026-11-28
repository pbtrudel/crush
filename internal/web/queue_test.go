package web

import (
	"bytes"
	"context"
	"mime/multipart"
	"net/http"
	"testing"
	"time"

	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/coder/websocket"
	"github.com/stretchr/testify/require"
)

// postPrompt sends one multipart prompt the way the composer does, with
// any @ mentions as repeated mentions fields, and returns the response.
// The caller closes the body.
func postPrompt(t *testing.T, g *Gateway, sessionID, text string, mentions ...string) *http.Response {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	require.NoError(t, mw.WriteField("prompt", text))
	for _, m := range mentions {
		require.NoError(t, mw.WriteField("mentions", m))
	}
	require.NoError(t, mw.Close())
	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost,
		g.URL()+"/api/sessions/"+sessionID+"/prompt", &buf)
	require.NoError(t, err)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	req.Header.Set("Origin", g.URL())
	return doReq(t, authedClient(t, g), req)
}

// nextQueueFrame reads frames until a session_queue frame arrives.
func nextQueueFrame(t *testing.T, c *websocket.Conn) testFrame {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	return nextFrameOfType(ctx, t, c, frameSessionQueue)
}

// TestSessionQueuePublishesOnChange pins the dedupe and the shape: a
// changed queue publishes one per-session frame, an unchanged one
// publishes nothing.
func TestSessionQueuePublishesOnChange(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	c := dialStream(t, g, "")
	subscribeStream(t, c, "s1")

	fake.SetSessionQueued("s1", []string{"and the tests"})
	g.refreshSessionQueue("s1")
	f := nextQueueFrame(t, c)
	require.Equal(t, "s1", f.Session, "the frame is per-session")
	require.JSONEq(t, `{"session_id":"s1","queued":["and the tests"]}`, string(f.Payload))

	// Unchanged: nothing. The next frame read is the cleared queue.
	g.refreshSessionQueue("s1")
	fake.SetSessionQueued("s1", nil)
	g.refreshSessionQueue("s1")
	f = nextQueueFrame(t, c)
	require.JSONEq(t, `{"session_id":"s1","queued":[]}`, string(f.Payload))
}

// TestPromptIntoABusySessionPublishesTheQueue pins the case the frame
// exists for: the agent queues the prompt and returns, and no event says
// so.
func TestPromptIntoABusySessionPublishesTheQueue(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	fake.OnRun = func(_ context.Context, sid, prompt string, _ []message.Attachment) error {
		fake.SetSessionQueued(sid, []string{prompt})
		return nil
	}
	c := dialStream(t, g, "")
	subscribeStream(t, c, "s1")

	rsp := postPrompt(t, g, "s1", "and the golden files")
	rsp.Body.Close()
	require.Equal(t, http.StatusAccepted, rsp.StatusCode)
	f := nextQueueFrame(t, c)
	require.JSONEq(t, `{"session_id":"s1","queued":["and the golden files"]}`, string(f.Payload))
}

// TestClearQueuePublishesTheEmptyQueue pins the route that empties it.
func TestClearQueuePublishesTheEmptyQueue(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	c := dialStream(t, g, "")
	subscribeStream(t, c, "s1")
	fake.SetSessionQueued("s1", []string{"later"})
	g.refreshSessionQueue("s1")
	nextQueueFrame(t, c)

	rsp, _ := doJSON(t, authedClient(t, g), http.MethodDelete, g.URL()+"/api/sessions/s1/queue", "")
	rsp.Body.Close()
	require.Equal(t, http.StatusNoContent, rsp.StatusCode)
	f := nextQueueFrame(t, c)
	require.JSONEq(t, `{"session_id":"s1","queued":[]}`, string(f.Payload))
}

// TestPumpRefreshesTheQueueWhenAQueuedPromptStarts pins the drain: a
// queued prompt starting creates its user message, which is the event
// the pump refreshes on.
func TestPumpRefreshesTheQueueWhenAQueuedPromptStarts(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	c := dialStream(t, g, "")
	subscribeStream(t, c, "s1")
	fake.SetSessionQueued("s1", []string{"first", "second"})
	g.refreshSessionQueue("s1")
	nextQueueFrame(t, c)

	fake.SetSessionQueued("s1", []string{"second"})
	fake.Emit(pubsub.Event[message.Message]{Type: pubsub.CreatedEvent, Payload: message.Message{
		ID: "u-9", SessionID: "s1", Role: message.User,
		Parts: []message.ContentPart{message.TextContent{Text: "first"}},
	}})
	f := nextQueueFrame(t, c)
	require.JSONEq(t, `{"session_id":"s1","queued":["second"]}`, string(f.Payload))
}

// TestSessionQueueReachesOnlySubscribers pins the per-session routing: a
// tab that does not follow the session never reads its queue.
func TestSessionQueueReachesOnlySubscribers(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	c := dialStream(t, g, "")
	// The dial returns at the handshake, before the gateway registers the
	// connection: reading the bootstrap proves it attached, so the
	// sentinel below cannot be published first and lost.
	readFrame(t, c)
	fake.SetSessionQueued("s1", []string{"private"})
	g.refreshSessionQueue("s1")
	// A global frame after it is the sentinel: everything before it has
	// been delivered.
	g.SetInputMode(true)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	for {
		f := nextFrameOfType(ctx, t, c, "")
		require.NotEqual(t, frameSessionQueue, f.Type)
		if f.Type == frameInputMode {
			return
		}
	}
}
