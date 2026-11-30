package workspace_test

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	tea "charm.land/bubbletea/v2"
	"github.com/charmbracelet/crush/internal/app"
	"github.com/charmbracelet/crush/internal/config"
	"github.com/charmbracelet/crush/internal/proto"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/charmbracelet/crush/internal/web"
	"github.com/charmbracelet/crush/internal/workspace"
	"github.com/stretchr/testify/require"
)

// TestClientWorkspace_ConfigChangedReachesFanSubscribers pins the client/server
// path web mode takes: a config change the workspace handles itself, to
// refresh its cache, must also reach SubscribeEvents, or a tab that changes a
// config file never learns the change was applied.
func TestClientWorkspace_ConfigChangedReachesFanSubscribers(t *testing.T) {
	xdgIsolate(t)
	rt := newRuntimeServer(t)

	cwd := t.TempDir()
	c := rt.newClient(t, cwd)
	ctx, cancel := context.WithCancel(t.Context())
	t.Cleanup(cancel)

	wsProto, err := c.CreateWorkspace(ctx, proto.Workspace{Path: cwd, DataDir: t.TempDir()})
	require.NoError(t, err)
	ws := workspace.NewClientWorkspace(c, *wsProto)
	t.Cleanup(ws.Shutdown)

	evc, err := c.SubscribeEvents(ctx, wsProto.ID)
	require.NoError(t, err)
	fan := ws.SubscribeEvents(ctx)
	var tuiMu sync.Mutex
	var tui []tea.Msg
	go ws.ConsumeEventsForTest(evc, func(msg tea.Msg) {
		tuiMu.Lock()
		tui = append(tui, msg)
		tuiMu.Unlock()
	})

	require.NoError(t, c.SetConfigField(ctx, wsProto.ID, config.ScopeGlobal, "options.debug", true))

	var got pubsub.Event[proto.ConfigChanged]
	require.Eventually(t, func() bool {
		select {
		case ev := <-fan:
			if cc, ok := ev.(pubsub.Event[proto.ConfigChanged]); ok {
				got = cc
				return true
			}
			return false
		case <-time.After(50 * time.Millisecond):
			return false
		}
	}, 3*time.Second, 10*time.Millisecond, "the fan subscribers receive the config change")
	require.Equal(t, wsProto.ID, got.Payload.WorkspaceID)

	// The TUI reads the change through its cache refresh and never receives
	// this event as a message: web mode's fan is the only stream it joins.
	tuiMu.Lock()
	defer tuiMu.Unlock()
	for _, msg := range tui {
		_, isConfig := msg.(pubsub.Event[proto.ConfigChanged])
		require.False(t, isConfig, "the TUI's own message stream is unchanged")
	}
}

// TestClientWorkspace_ConfigChangeClearsWebStaleness drives the whole
// client/server path a browser tab takes: the server publishes the stale
// notice, another client writes a config field, and the gateway's bootstrap
// stops reporting the notice. The client workspace handles ConfigChanged
// itself, so without the fan hand-off the tab keeps the notice forever.
func TestClientWorkspace_ConfigChangeClearsWebStaleness(t *testing.T) {
	xdgIsolate(t)
	rt := newRuntimeServer(t)

	cwd := t.TempDir()
	c := rt.newClient(t, cwd)
	ctx, cancel := context.WithCancel(t.Context())
	t.Cleanup(cancel)

	wsProto, err := c.CreateWorkspace(ctx, proto.Workspace{Path: cwd, DataDir: t.TempDir()})
	require.NoError(t, err)
	ws := workspace.NewClientWorkspace(c, *wsProto)
	t.Cleanup(ws.Shutdown)

	evc, err := c.SubscribeEvents(ctx, wsProto.ID)
	require.NoError(t, err)
	go ws.ConsumeEventsForTest(evc, func(tea.Msg) {})

	g, err := web.Start(ctx, web.Options{Workspace: ws})
	require.NoError(t, err)
	t.Cleanup(func() { _ = g.Shutdown(context.Background()) })

	require.False(t, bootstrapStale(t, g), "a fresh gateway has a clean config")

	serverWS, err := rt.srv.Backend().GetWorkspace(wsProto.ID)
	require.NoError(t, err)
	serverWS.SendEvent(app.ConfigStaleMsg{Changed: []string{"crushrc"}})
	require.Eventually(t, func() bool { return bootstrapStale(t, g) },
		5*time.Second, 10*time.Millisecond, "the stale notice reaches the tab through the client workspace")

	require.NoError(t, c.SetConfigField(ctx, wsProto.ID, config.ScopeGlobal, "options.debug", true))
	require.Eventually(t, func() bool { return !bootstrapStale(t, g) },
		5*time.Second, 10*time.Millisecond, "an applied config change clears the notice")
}

// bootstrapStale reads the gateway's bootstrap the way a tab does.
func bootstrapStale(t *testing.T, g *web.Gateway) bool {
	t.Helper()
	launch := g.LaunchURL()
	at := strings.LastIndex(launch, "#t=")
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, g.URL()+"/api/bootstrap", nil)
	require.NoError(t, err)
	req.Header.Set("Authorization", "Bearer "+launch[at+len("#t="):])
	rsp, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	defer rsp.Body.Close()
	var body struct {
		ConfigStale bool `json:"config_stale"`
	}
	require.NoError(t, json.NewDecoder(rsp.Body).Decode(&body))
	return body.ConfigStale
}
