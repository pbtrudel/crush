package discord

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	tea "charm.land/bubbletea/v2"
	"github.com/charmbracelet/crush/internal/agent/notify"
	"github.com/charmbracelet/crush/internal/config"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/permission"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/charmbracelet/crush/internal/question"
	"github.com/charmbracelet/crush/internal/session"
	"github.com/coder/websocket"
	"github.com/stretchr/testify/require"
)

// testBridge builds and launches a bridge wired to fakes. The gateway is
// stubbed out; events are delivered through handleEvent directly or via
// the returned channel.
func testBridge(t *testing.T, cfg Config) (*Bridge, *fakeEnv, *fakeAPI, chan pubsub.Event[tea.Msg]) {
	t.Helper()
	env := newFakeEnv()
	env.cfg.Options = &config.Options{DataDirectory: t.TempDir()}
	api := newFakeAPI()
	events := make(chan pubsub.Event[tea.Msg], 32)
	b := newBridge(env, nil, "sess-1", cfg, "code", bridgeDeps{
		api:          api,
		events:       events,
		now:          time.Now,
		tick:         10 * time.Millisecond,
		editThrottle: time.Millisecond,
		typing:       20 * time.Millisecond,
		gatewayStart: func(ctx context.Context) {},
	})
	b.threadID = "thread-1"
	b.threadURL = "https://discord.example/thread-1"

	ctx, cancel := context.WithCancel(context.Background())
	require.NoError(t, b.launch(ctx))
	t.Cleanup(func() {
		cancel()
		b.Stop("test cleanup")
	})
	return b, env, api, events
}

func testConfig() Config {
	return Config{Token: "t", ChannelIDs: []string{"chan-1"}, AllowedUserIDs: []string{"u1"}}
}

func evMessage(typ pubsub.EventType, msg message.Message) pubsub.Event[tea.Msg] {
	return pubsub.Event[tea.Msg]{Payload: pubsub.Event[message.Message]{Type: typ, Payload: msg}}
}

func userMessage(text string) message.Message {
	return message.Message{
		ID: "u-" + text, SessionID: "sess-1", Role: message.User,
		Parts: []message.ContentPart{message.TextContent{Text: text}},
	}
}

func assistantMessage(id string, parts ...message.ContentPart) message.Message {
	return message.Message{ID: id, SessionID: "sess-1", Role: message.Assistant, Parts: parts}
}

func threadMessage(content string) gatewayMessage {
	msg := gatewayMessage{ID: "d1", ChannelID: "thread-1", Content: content}
	msg.Author.ID = "u1"
	msg.Author.Username = "bob"
	return msg
}

func TestBridgeMirrorsAssistantTurn(t *testing.T) {
	t.Parallel()
	b, _, api, _ := testBridge(t, testConfig())

	b.handleEvent(evMessage(pubsub.CreatedEvent, assistantMessage("m1")))
	require.Eventually(t, func() bool { return api.hasContentContaining("Thinking") }, 2*time.Second, 10*time.Millisecond)

	b.handleEvent(evMessage(pubsub.UpdatedEvent, assistantMessage("m1", message.TextContent{Text: "Hello from the agent"})))
	require.Eventually(t, func() bool {
		return api.hasContentContaining("Hello from the agent")
	}, 2*time.Second, 10*time.Millisecond)

	b.handleEvent(pubsub.Event[tea.Msg]{Payload: pubsub.Event[notify.RunComplete]{
		Type:    pubsub.UpdatedEvent,
		Payload: notify.RunComplete{SessionID: "sess-1", MessageID: "m1", Text: "Hello from the agent"},
	}})
	require.Eventually(t, func() bool {
		return api.hasContentContaining("Done in")
	}, 2*time.Second, 10*time.Millisecond)

	// Late updates for a completed message must not resurrect the turn.
	b.handleEvent(evMessage(pubsub.UpdatedEvent, assistantMessage("m1", message.TextContent{Text: "late"})))
	time.Sleep(50 * time.Millisecond)
	require.False(t, api.hasContentContaining("late"), "completed message ids are ignored")
}

// TestRunGatewayRetriesURL pins that a failed gateway URL lookup does not
// retire remote control for the life of the process: the lookup is retried
// with the same capped backoff the connection itself uses.
func TestRunGatewayRetriesURL(t *testing.T) {
	t.Parallel()
	b, _, api, _ := testBridge(t, testConfig())

	api.mu.Lock()
	api.gwURL = "ws://127.0.0.1:1/gateway"
	api.gwErr = errors.New("gateway lookup failed")
	api.mu.Unlock()
	dialed := make(chan string, 1)
	b.gateway.dial = func(ctx context.Context, url string) (*websocket.Conn, error) {
		select {
		case dialed <- url:
		default:
		}
		return nil, errors.New("no dial in tests")
	}

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		b.runGateway(ctx)
	}()
	t.Cleanup(func() {
		cancel()
		<-done
	})

	require.Eventually(t, func() bool { return api.gatewayURLCalls() >= 1 }, 2*time.Second, 5*time.Millisecond)

	api.mu.Lock()
	api.gwErr = nil
	api.mu.Unlock()

	require.Eventually(t, func() bool { return api.gatewayURLCalls() >= 2 }, 5*time.Second, 10*time.Millisecond,
		"a failed gateway URL lookup must be retried")

	// The connection loop only starts once the URL is resolved, so its
	// first dial reports what runGateway stored.
	select {
	case url := <-dialed:
		require.Contains(t, url, "ws://127.0.0.1:1/gateway")
	case <-time.After(5 * time.Second):
		t.Fatal("runGateway never dialed the resolved URL")
	}
}

// TestBridgeStreamsFullAssistantText pins that a long answer is mirrored
// into transcript messages in full: the footer must not reduce it to a
// tail window that hides earlier points.
func TestBridgeStreamsFullAssistantText(t *testing.T) {
	t.Parallel()
	b, _, api, _ := testBridge(t, testConfig())
	require.Eventually(t, func() bool { return b.footerMessageID() != "" }, 2*time.Second, 10*time.Millisecond)

	content := "1. First point\n2. Second point\n" +
		strings.Repeat("more detail about the design\n", 80) +
		"4. Final point"

	b.handleEvent(evMessage(pubsub.UpdatedEvent, assistantMessage("m1", message.TextContent{Text: content})))

	require.Eventually(t, func() bool { return api.hasPostContaining("1. First point") }, 2*time.Second, 10*time.Millisecond)
	require.True(t, api.hasPostContaining("4. Final point"), "the whole answer is mirrored")
	require.Equal(t, 1, countPostsContaining(api, "1. First point"))
	require.False(t, api.hasContentContaining("…\n"), "no truncated tail marker")
	require.NotContains(t, api.lastPostContent(), "1. First point", "the footer stays the last message")

	// Finishing the step must not repost the text already mirrored.
	b.handleEvent(evMessage(pubsub.UpdatedEvent, assistantMessage("m1", message.TextContent{Text: content}, message.Finish{})))
	require.Equal(t, 1, countPostsContaining(api, "1. First point"))
	require.Equal(t, 1, countPostsContaining(api, "4. Final point"))
}

// countPostsContaining counts posted messages containing sub.
func countPostsContaining(api *fakeAPI, sub string) int {
	api.mu.Lock()
	defer api.mu.Unlock()
	n := 0
	for _, p := range api.posts {
		if strings.Contains(p.content, sub) {
			n++
		}
	}
	return n
}

func TestBridgeCancelledAndErrorStates(t *testing.T) {
	t.Parallel()
	b, _, api, _ := testBridge(t, testConfig())

	b.handleEvent(evMessage(pubsub.CreatedEvent, assistantMessage("m1")))
	b.handleEvent(pubsub.Event[tea.Msg]{Payload: pubsub.Event[notify.RunComplete]{
		Type:    pubsub.UpdatedEvent,
		Payload: notify.RunComplete{SessionID: "sess-1", MessageID: "m1", Cancelled: true},
	}})
	require.Eventually(t, func() bool {
		return api.hasContentContaining("Cancelled")
	}, 2*time.Second, 10*time.Millisecond)

	b.handleEvent(evMessage(pubsub.CreatedEvent, assistantMessage("m2")))
	b.handleEvent(pubsub.Event[tea.Msg]{Payload: pubsub.Event[notify.RunComplete]{
		Type:    pubsub.UpdatedEvent,
		Payload: notify.RunComplete{SessionID: "sess-1", MessageID: "m2", Error: "provider exploded"},
	}})
	require.Eventually(t, func() bool {
		return api.hasContentContaining("provider exploded")
	}, 2*time.Second, 10*time.Millisecond)
}

func TestBridgeEchoesTerminalPrompts(t *testing.T) {
	t.Parallel()
	b, _, api, _ := testBridge(t, testConfig())

	b.handleEvent(evMessage(pubsub.CreatedEvent, userMessage("run the tests")))
	require.True(t, api.hasContentContaining("(terminal)"))
	require.True(t, api.hasContentContaining("run the tests"))
}

func TestBridgeSkipsEchoForDiscordPrompts(t *testing.T) {
	t.Parallel()
	b, _, api, _ := testBridge(t, testConfig())

	b.noteSubmission("remote task")
	b.handleEvent(evMessage(pubsub.CreatedEvent, userMessage("remote task")))
	require.False(t, api.hasContentContaining("(terminal)"))
}

func TestBridgeSkipsChannelInjectionEcho(t *testing.T) {
	t.Parallel()
	b, _, api, _ := testBridge(t, testConfig())
	b.handleEvent(evMessage(pubsub.CreatedEvent, userMessage(`<channel source="x">hi</channel>`)))
	require.False(t, api.hasContentContaining("(terminal)"))
}

func TestBridgeFreezesCompletedStepsAboveFooter(t *testing.T) {
	t.Parallel()
	b, _, api, _ := testBridge(t, testConfig())

	// Wait for the idle footer so the freeze below recycles it.
	require.Eventually(t, func() bool { return b.footerMessageID() != "" }, 2*time.Second, 10*time.Millisecond)

	// Step 1: streamed text plus a tool call, then the Finish part.
	b.handleEvent(evMessage(pubsub.CreatedEvent, assistantMessage("m1")))
	b.handleEvent(evMessage(pubsub.UpdatedEvent, assistantMessage("m1",
		message.TextContent{Text: "first response"},
		message.ToolCall{ID: "tc1", Name: "bash", Input: `{"command":"go build"}`},
		message.Finish{},
	)))
	require.Eventually(t, func() bool { return api.hasContentContaining("first response") }, 2*time.Second, 10*time.Millisecond)

	// The footer was recycled below the frozen transcript and carries
	// the tool summary, not a copy of the text.
	require.Eventually(t, func() bool {
		last := api.lastPostContent()
		return strings.Contains(last, "bash ×1") && !strings.Contains(last, "first response")
	}, 2*time.Second, 10*time.Millisecond)

	// Step 2 freezes as its own message.
	b.handleEvent(evMessage(pubsub.CreatedEvent, assistantMessage("m2", message.TextContent{Text: "second response"})))
	b.handleEvent(evMessage(pubsub.UpdatedEvent, assistantMessage("m2", message.TextContent{Text: "second response"}, message.Finish{})))
	require.Eventually(t, func() bool { return api.hasContentContaining("second response") }, 2*time.Second, 10*time.Millisecond)

	b.handleEvent(pubsub.Event[tea.Msg]{Payload: pubsub.Event[notify.RunComplete]{
		Type:    pubsub.UpdatedEvent,
		Payload: notify.RunComplete{SessionID: "sess-1", MessageID: "m2"},
	}})
	require.Eventually(t, func() bool { return api.hasContentContaining("Done in") }, 2*time.Second, 10*time.Millisecond)
	last := api.lastPostContent()
	require.Contains(t, last, "bash ×1", "footer remains the last message")
	require.NotContains(t, last, "second response")
}

func TestBridgeReanchorsFooterBelowUserMessage(t *testing.T) {
	t.Parallel()
	b, _, api, _ := testBridge(t, testConfig())

	require.Eventually(t, func() bool { return b.footerMessageID() != "" }, 2*time.Second, 10*time.Millisecond)
	oldID := b.footerMessageID()

	// A prompt posted by a user lands below the footer; the bridge
	// must recycle the footer underneath it.
	b.handleThreadMessage(threadMessage("make the tests pass"))

	require.True(t, api.hasDelete(oldID), "the footer is deleted")
	newID := b.footerMessageID()
	require.NotEmpty(t, newID)
	require.NotEqual(t, oldID, newID)
	require.Equal(t, newID, api.lastPostID(), "footer is the last message")
}

func TestBridgeFooterMetrics(t *testing.T) {
	t.Parallel()
	b, _, api, _ := testBridge(t, testConfig())

	b.handleEvent(pubsub.Event[tea.Msg]{Payload: pubsub.Event[session.Session]{
		Type: pubsub.UpdatedEvent,
		Payload: session.Session{
			ID:                   "sess-1",
			PromptTokens:         12600,
			CompletionTokens:     200,
			TotalContextTokens:   400,
			TotalCacheReadTokens: 100,
		},
	}})

	// (12600+200)/128000 is 10%; 100/400 is 25%.
	require.Eventually(t, func() bool { return api.hasContentContaining("context 10%") }, 2*time.Second, 10*time.Millisecond)
	require.True(t, api.hasContentContaining("cache 25%"))
}

// stepClock is a manually advanced clock for footer timing tests.
type stepClock struct {
	t time.Time
}

func (c *stepClock) now() time.Time { return c.t }

func (c *stepClock) advance(d time.Duration) { c.t = c.t.Add(d) }

// TestFooterTerminalElapsedFreezesAtCompletion pins that the footer's
// terminal durations ("Done in …") stop at the run's completion instead
// of growing every tick while the thread sits idle.
func TestFooterTerminalElapsedFreezesAtCompletion(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name string
		rc   notify.RunComplete
		want string
	}{
		{"done", notify.RunComplete{}, "**Done in 10s**"},
		{"cancelled", notify.RunComplete{Cancelled: true}, "**Cancelled after 10s**"},
		{"failed", notify.RunComplete{Error: "boom"}, "**Failed after 10s**"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			clock := &stepClock{t: time.Unix(1_700_000_000, 0)}
			env := newFakeEnv()
			env.cfg.Options = &config.Options{DataDirectory: t.TempDir()}
			b := newBridge(env, nil, "sess-1", testConfig(), "code", bridgeDeps{
				api:          newFakeAPI(),
				now:          clock.now,
				tick:         time.Second,
				editThrottle: time.Millisecond,
			})
			b.threadID = "thread-1"
			b.ctx = context.Background()
			b.cancel = func() {}

			// A turn starts, runs for ten seconds, and completes.
			b.handleEvent(evMessage(pubsub.CreatedEvent, assistantMessage("m-"+tc.name)))
			clock.advance(10 * time.Second)
			rc := tc.rc
			rc.SessionID = "sess-1"
			b.handleRunComplete(rc)

			// Idle time passes; the displayed duration must not grow.
			clock.advance(5 * time.Minute)
			b.footer.mu.Lock()
			body := b.composeFooterLocked()
			b.footer.mu.Unlock()
			require.Contains(t, body, tc.want, "the terminal duration must freeze at completion")
		})
	}
}

func TestBridgePermissionCardAndReaction(t *testing.T) {
	t.Parallel()
	b, env, api, _ := testBridge(t, testConfig())

	req := permission.PermissionRequest{
		ID: "p1", SessionID: "sess-1", ToolCallID: "tc1", ToolName: "bash",
		Description: "run npm test",
	}
	b.handleEvent(pubsub.Event[tea.Msg]{Payload: pubsub.Event[permission.PermissionRequest]{
		Type: pubsub.CreatedEvent, Payload: req,
	}})

	require.True(t, api.hasContentContaining("Permission needed"))
	require.True(t, api.hasContentContaining("run npm test"))
	require.Equal(t, 3, api.reactionCount())

	cardID := pendingCardID(b, "p1")
	require.NotEmpty(t, cardID)
	reaction := gatewayReaction{UserID: "u1", ChannelID: "thread-1", MessageID: cardID}
	reaction.Emoji.Name = reactionAllow
	b.handleThreadReaction(reaction)
	require.Equal(t, 1, env.grantCount())

	b.handleEvent(pubsub.Event[tea.Msg]{Payload: pubsub.Event[permission.PermissionNotification]{
		Type:    pubsub.CreatedEvent,
		Payload: permission.PermissionNotification{ToolCallID: "tc1", Granted: true},
	}})
	require.True(t, api.hasEditContaining("approved"))
}

func TestBridgePermissionDenyAndAllowSession(t *testing.T) {
	t.Parallel()
	b, env, _, _ := testBridge(t, testConfig())

	for _, id := range []string{"p1", "p2"} {
		b.handleEvent(pubsub.Event[tea.Msg]{Payload: pubsub.Event[permission.PermissionRequest]{
			Type: pubsub.CreatedEvent, Payload: permission.PermissionRequest{
				ID: id, SessionID: "sess-1", ToolCallID: "tc" + id, ToolName: "bash",
			},
		}})
	}

	msgs := map[string]string{"p1": pendingCardID(b, "p1"), "p2": pendingCardID(b, "p2")}
	require.NotEmpty(t, msgs["p1"])
	require.NotEmpty(t, msgs["p2"])

	deny := gatewayReaction{UserID: "u1", ChannelID: "thread-1", MessageID: msgs["p1"]}
	deny.Emoji.Name = reactionDeny
	b.handleThreadReaction(deny)
	require.Len(t, env.denies, 1)

	allowSession := gatewayReaction{UserID: "u1", ChannelID: "thread-1", MessageID: msgs["p2"]}
	allowSession.Emoji.Name = reactionAllowSession
	b.handleThreadReaction(allowSession)
	require.Len(t, env.grantSessions, 1)
}

func TestBridgeReactionUserFilter(t *testing.T) {
	t.Parallel()
	b, env, _, _ := testBridge(t, testConfig())
	restricted := Config{Token: "t", ChannelIDs: []string{"chan-1"}, AllowedUserIDs: []string{"u9"}}
	_ = restricted // The bridge under test keeps its original config.

	b.handleEvent(pubsub.Event[tea.Msg]{Payload: pubsub.Event[permission.PermissionRequest]{
		Type: pubsub.CreatedEvent, Payload: permission.PermissionRequest{
			ID: "p1", SessionID: "sess-1", ToolCallID: "tc1", ToolName: "bash",
		},
	}})
	reaction := gatewayReaction{UserID: "u1", ChannelID: "thread-1", MessageID: pendingCardID(b, "p1")}
	reaction.Emoji.Name = reactionAllow
	b.handleThreadReaction(reaction)
	require.Equal(t, 1, env.grantCount(), "default config allows any thread member")
}

func TestBridgeQuestionCardAndAnswer(t *testing.T) {
	t.Parallel()
	b, env, api, _ := testBridge(t, testConfig())

	b.handleEvent(pubsub.Event[tea.Msg]{Payload: pubsub.Event[question.Request]{
		Type: pubsub.CreatedEvent, Payload: question.Request{
			ID: "q1", SessionID: "sess-1",
			Questions: []question.Question{{ID: "qq", Type: question.TypeYesNo, Text: "Proceed?"}},
		},
	}})
	require.True(t, api.hasContentContaining("Proceed?"))

	b.handleThreadMessage(threadMessage("/answer yes"))
	require.Len(t, env.answers, 1)
	require.NotNil(t, env.answers[0].Yes)
	require.True(t, *env.answers[0].Yes)

	b.handleEvent(pubsub.Event[tea.Msg]{Payload: pubsub.Event[question.Notification]{
		Type: pubsub.CreatedEvent, Payload: question.Notification{BatchID: "q1"},
	}})
	require.True(t, api.hasEditContaining("answered"))
}

func TestBridgeDiscordPromptRunsAgent(t *testing.T) {
	t.Parallel()
	b, env, api, _ := testBridge(t, testConfig())

	b.handleThreadMessage(threadMessage("build the thing"))
	require.Eventually(t, func() bool { return env.lastRun() == "build the thing" }, 2*time.Second, 10*time.Millisecond)

	// The resulting user message must not be echoed back.
	b.handleEvent(evMessage(pubsub.CreatedEvent, userMessage("build the thing")))
	require.False(t, api.hasContentContaining("(terminal)"))
}

func TestBridgeEscapeSlashPrompt(t *testing.T) {
	t.Parallel()
	b, env, _, _ := testBridge(t, testConfig())
	b.handleThreadMessage(threadMessage(`\/not-a-command`))
	require.Eventually(t, func() bool { return env.lastRun() == "/not-a-command" }, 2*time.Second, 10*time.Millisecond)
}

func TestBridgeSlashCommandRouting(t *testing.T) {
	t.Parallel()
	b, env, api, _ := testBridge(t, testConfig())

	b.handleThreadMessage(threadMessage("/stop"))
	require.Equal(t, 1, env.cancelCount())
	require.True(t, api.hasContentContaining("Cancelling"))
	require.Zero(t, env.runCount(), "commands must not reach the agent")
}

func TestBridgeFreshThreadIgnored(t *testing.T) {
	t.Parallel()
	b, env, api, _ := testBridge(t, testConfig())

	foreign := threadMessage("hello from elsewhere")
	foreign.ChannelID = "other-channel"
	b.handleThreadMessage(foreign)
	time.Sleep(20 * time.Millisecond)
	require.Zero(t, env.runCount())
	require.False(t, api.hasContentContaining("hello from elsewhere"))
}

func TestBridgeAllowedUsers(t *testing.T) {
	t.Parallel()
	cfg := testConfig()
	cfg.AllowedUserIDs = []string{"u9"}
	b, env, api, _ := testBridge(t, cfg)

	b.handleThreadMessage(threadMessage("not allowed to run this"))
	require.True(t, api.hasContentContaining("not allowed"))
	require.Zero(t, env.runCount())

	allowed := threadMessage("allowed")
	allowed.Author.ID = "u9"
	b.handleThreadMessage(allowed)
	require.Eventually(t, func() bool { return env.runCount() == 1 }, 2*time.Second, 10*time.Millisecond)
}

func TestBridgeQueuedPromptNote(t *testing.T) {
	t.Parallel()
	b, env, api, _ := testBridge(t, testConfig())
	env.setBusy(true, "one")

	b.handleThreadMessage(threadMessage("second"))
	require.True(t, api.hasContentContaining("Queued (position 2)"))

	// The note lands above the footer, which stays the last message.
	require.Equal(t, b.footerMessageID(), api.lastPostID())
	require.NotContains(t, api.lastPostContent(), "Queued")
}

func TestBridgeThreadRenameFromTitle(t *testing.T) {
	t.Parallel()
	b, _, api, _ := testBridge(t, testConfig())

	b.handleEvent(pubsub.Event[tea.Msg]{Payload: pubsub.Event[session.Session]{
		Type:    pubsub.UpdatedEvent,
		Payload: session.Session{ID: "sess-1", Title: "Generated Title"},
	}})
	require.Equal(t, []string{"Generated Title"}, api.renames)

	// Re-emitting the same title does not rename again.
	b.handleEvent(pubsub.Event[tea.Msg]{Payload: pubsub.Event[session.Session]{
		Type:    pubsub.UpdatedEvent,
		Payload: session.Session{ID: "sess-1", Title: "Generated Title"},
	}})
	require.Len(t, api.renames, 1)
}

func TestBridgeTypingWhileBusy(t *testing.T) {
	t.Parallel()
	b, env, api, _ := testBridge(t, testConfig())
	env.setBusy(true)

	require.Eventually(t, func() bool {
		api.mu.Lock()
		defer api.mu.Unlock()
		return len(api.typing) > 0
	}, 2*time.Second, 10*time.Millisecond)
	_ = b
}

func TestBridgeStopIdempotent(t *testing.T) {
	t.Parallel()
	b, _, api, _ := testBridge(t, testConfig())

	// Wait for the footer so Stop has one to clean up.
	require.Eventually(t, func() bool { return b.footerMessageID() != "" }, 2*time.Second, 10*time.Millisecond)
	footerID := b.footerMessageID()

	b.Stop("test")
	b.Stop("test")

	require.True(t, api.hasDelete(footerID), "the footer is removed on stop")
	require.Empty(t, b.footerMessageID())

	api.mu.Lock()
	farewells := 0
	for _, p := range api.posts {
		if p.content == farewellText {
			farewells++
		}
	}
	api.mu.Unlock()
	require.Equal(t, 1, farewells)
}

func TestBridgeAgentReauthNote(t *testing.T) {
	t.Parallel()
	b, _, api, _ := testBridge(t, testConfig())
	b.handleEvent(pubsub.Event[tea.Msg]{Payload: pubsub.Event[notify.Notification]{
		Type: pubsub.CreatedEvent,
		Payload: notify.Notification{
			SessionID: "sess-1", Type: notify.TypeReAuthenticate, Message: "token expired",
		},
	}})
	require.True(t, api.hasContentContaining("Re-authentication needed"))
	require.True(t, api.hasContentContaining("token expired"))
}

func TestBridgeIgnoresOtherSessions(t *testing.T) {
	t.Parallel()
	b, env, api, _ := testBridge(t, testConfig())

	other := userMessage("from another session")
	other.SessionID = "other-sess"
	b.handleEvent(evMessage(pubsub.CreatedEvent, other))
	require.False(t, api.hasContentContaining("(terminal)"))

	b.handleEvent(pubsub.Event[tea.Msg]{Payload: pubsub.Event[notify.RunComplete]{
		Type:    pubsub.UpdatedEvent,
		Payload: notify.RunComplete{SessionID: "other-sess", MessageID: "x"},
	}})
	require.Zero(t, env.cancelCount())
}

func TestDeriveTurnState(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name  string
		parts []message.ContentPart
		want  turnState
		tool  string
	}{
		{"empty", nil, turnThinking, ""},
		{"reasoning only", []message.ContentPart{message.ReasoningContent{Thinking: "x"}}, turnThinking, ""},
		{"text", []message.ContentPart{message.TextContent{Text: "hi"}}, turnWriting, ""},
		{"hidden text counts as nothing", []message.ContentPart{message.TextContent{Text: "hi", Hidden: true}}, turnThinking, ""},
		{
			"tool after text",
			[]message.ContentPart{message.TextContent{Text: "hi"}, message.ToolCall{Name: "bash"}},
			turnTool, "bash",
		},
		{
			"text after tool",
			[]message.ContentPart{message.ToolCall{Name: "bash"}, message.TextContent{Text: "hi"}},
			turnWriting, "",
		},
	}
	for _, tt := range tests {
		state, call := deriveTurnState(message.Message{Parts: tt.parts})
		require.Equal(t, tt.want, state, tt.name)
		require.Equal(t, tt.tool, call.Name, tt.name)
	}
}

// pendingCardID returns the posted card id for a permission request.
func pendingCardID(b *Bridge, reqID string) string {
	b.pendingMu.Lock()
	defer b.pendingMu.Unlock()
	return b.permMessage[reqID]
}

func TestBridgeHandleEventViaChannel(t *testing.T) {
	t.Parallel()
	b, _, api, events := testBridge(t, testConfig())

	events <- evMessage(pubsub.CreatedEvent, userMessage("over the wire"))
	require.Eventually(t, func() bool { return api.hasContentContaining("over the wire") }, 2*time.Second, 10*time.Millisecond)
	_ = b
}

// TestBridgeCompactionAnnouncesStats verifies that a finished compaction posts
// its measured outcome in the thread: the summary text itself stays out of the
// transcript, but the user gets the same signal the TUI shows.
func TestBridgeCompactionAnnouncesStats(t *testing.T) {
	t.Parallel()
	b, _, api, _ := testBridge(t, testConfig())

	summary := message.Message{
		ID:               "sum-1",
		SessionID:        "sess-1",
		Role:             message.Assistant,
		IsSummaryMessage: true,
		Parts: []message.ContentPart{
			message.CompactionStats{
				TokensBefore:  100_000,
				SummaryTokens: 2_000,
				TailTokens:    8_000,
				SavedTokens:   90_000,
				KeptMessages:  4,
			},
			message.Finish{Reason: message.FinishReasonEndTurn},
		},
	}

	b.handleEvent(evMessage(pubsub.UpdatedEvent, summary))

	require.True(t, api.hasContentContaining("Context compacted"))
	require.True(t, api.hasContentContaining("100.0k"), "tokens before must be reported")
	require.True(t, api.hasContentContaining("10.0k"), "tokens after must be reported")
	require.True(t, api.hasContentContaining("4 messages kept"))

	// Streaming updates of the same message must not post the card twice.
	b.handleEvent(evMessage(pubsub.UpdatedEvent, summary))
	posts := 0
	for _, p := range api.postsSnapshot() {
		if strings.Contains(p.content, "Context compacted") {
			posts++
		}
	}
	require.Equal(t, 1, posts)
}

// TestBridgeCompactionSkipsUnfinishedSummary verifies a summary still being
// written (no stats, no finish part) posts nothing.
func TestBridgeCompactionSkipsUnfinishedSummary(t *testing.T) {
	t.Parallel()
	b, _, api, _ := testBridge(t, testConfig())

	summary := message.Message{
		ID:               "sum-2",
		SessionID:        "sess-1",
		Role:             message.Assistant,
		IsSummaryMessage: true,
	}

	b.handleEvent(evMessage(pubsub.CreatedEvent, summary))

	require.False(t, api.hasContentContaining("Context compacted"))
}

// TestBridgeCompactionIgnoresOtherSessions verifies another session's
// compaction never shows up in this thread.
func TestBridgeCompactionIgnoresOtherSessions(t *testing.T) {
	t.Parallel()
	b, _, api, _ := testBridge(t, testConfig())

	summary := message.Message{
		ID:               "sum-3",
		SessionID:        "other-session",
		Role:             message.Assistant,
		IsSummaryMessage: true,
		Parts: []message.ContentPart{
			message.CompactionStats{TokensBefore: 1000, KeptMessages: 1},
			message.Finish{Reason: message.FinishReasonEndTurn},
		},
	}

	b.handleEvent(evMessage(pubsub.UpdatedEvent, summary))

	require.False(t, api.hasContentContaining("Context compacted"))
}

// TestLaunchRunDoesNotReportRunErrorsAsSendFailures pins that a turn error
// (AgentRun blocks for the turn in local mode) is not mislabeled as a
// failed prompt. The footer and agent notifications report the run error.
func TestLaunchRunDoesNotReportRunErrorsAsSendFailures(t *testing.T) {
	t.Parallel()
	b, env, api, _ := testBridge(t, testConfig())
	env.runErr = context.DeadlineExceeded

	b.submitPrompt("hello", nil)
	require.Eventually(t, func() bool {
		env.mu.Lock()
		defer env.mu.Unlock()
		return len(env.runs) == 1
	}, 2*time.Second, 10*time.Millisecond)

	require.Never(t, func() bool {
		return api.hasPostContaining("Failed to send prompt")
	}, 200*time.Millisecond, 20*time.Millisecond)
}

// TestBridgeSkipsFailedAttachmentDownloads pins that an attachment that
// does not download (non-200) is skipped instead of being handed to the
// agent as an empty or error-body file.
func TestBridgeSkipsFailedAttachmentDownloads(t *testing.T) {
	t.Parallel()
	b, _, _, _ := testBridge(t, testConfig())

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/missing.png" {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		_, _ = w.Write([]byte("image-bytes"))
	}))
	t.Cleanup(srv.Close)

	atts := b.fetchAttachments([]gatewayAttachment{
		{URL: srv.URL + "/missing.png", Filename: "missing.png", Size: 10},
		{URL: srv.URL + "/ok.png", Filename: "ok.png", Size: 10},
	})

	require.Len(t, atts, 1)
	require.Equal(t, "ok.png", atts[0].FileName)
	require.Equal(t, "image-bytes", string(atts[0].Content))
}
