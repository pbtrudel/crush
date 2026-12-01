package web

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/charmbracelet/crush/internal/session"
	"github.com/charmbracelet/crush/internal/web/webtest"
	"github.com/stretchr/testify/require"
)

func TestRemoteControlGoesThroughTheTerminal(t *testing.T) {
	t.Parallel()
	got := make(chan string, 1)
	g, f := startWith(t, Options{OnRemoteControl: func(_ context.Context, sid string) (string, error) {
		got <- sid
		return RemoteControlStarting, nil
	}})
	f.AddSession(session.Session{ID: "s1"})
	rsp, body := doJSON(t, authedClient(t, g), http.MethodPost, g.URL()+"/api/sessions/s1/remote-control", `{}`)
	defer rsp.Body.Close()
	require.Equal(t, http.StatusOK, rsp.StatusCode, string(body))
	require.JSONEq(t, `{"state":"starting"}`, string(body))
	require.Equal(t, "s1", <-got)
}

func TestRemoteControlRejectsUnauthenticated(t *testing.T) {
	t.Parallel()
	called := false
	g, f := startWith(t, Options{OnRemoteControl: func(context.Context, string) (string, error) {
		called = true
		return RemoteControlOff, nil
	}})
	f.AddSession(session.Session{ID: "s1"})
	rsp, _ := doJSON(t, nil, http.MethodPost, g.URL()+"/api/sessions/s1/remote-control", `{}`)
	defer rsp.Body.Close()
	require.Equal(t, http.StatusUnauthorized, rsp.StatusCode)
	require.False(t, called, "an unauthenticated request never reaches the terminal")
}

func TestRemoteControlUnknownSession(t *testing.T) {
	t.Parallel()
	called := false
	g, _ := startWith(t, Options{OnRemoteControl: func(context.Context, string) (string, error) {
		called = true
		return RemoteControlOff, nil
	}})
	rsp, body := doJSON(t, authedClient(t, g), http.MethodPost, g.URL()+"/api/sessions/nope/remote-control", `{}`)
	defer rsp.Body.Close()
	require.Equal(t, http.StatusNotFound, rsp.StatusCode, string(body))
	require.False(t, called, "an unknown session never reaches the terminal")
}

func TestRemoteControlWithoutTerminal503(t *testing.T) {
	t.Parallel()
	g, f := startTest(t)
	f.AddSession(session.Session{ID: "s1"})
	rsp, body := doJSON(t, authedClient(t, g), http.MethodPost, g.URL()+"/api/sessions/s1/remote-control", `{}`)
	defer rsp.Body.Close()
	require.Equal(t, http.StatusServiceUnavailable, rsp.StatusCode, string(body))
	require.Contains(t, string(body), "no_terminal")
}

func TestRemoteControlTimesOut(t *testing.T) {
	t.Parallel()
	g, f := startWith(t, Options{
		automationTimeout: 50 * time.Millisecond,
		OnRemoteControl:   func(ctx context.Context, _ string) (string, error) { <-ctx.Done(); return "", ctx.Err() },
	})
	f.AddSession(session.Session{ID: "s1"})
	rsp, body := doJSON(t, authedClient(t, g), http.MethodPost, g.URL()+"/api/sessions/s1/remote-control", `{}`)
	defer rsp.Body.Close()
	require.Equal(t, http.StatusGatewayTimeout, rsp.StatusCode, string(body))
	require.Contains(t, string(body), "terminal_timeout")
}

// TestControllerSetOnRemoteControl pins the production order: root.go sets
// the callback after Start, so the running gateway must pick it up.
func TestControllerSetOnRemoteControl(t *testing.T) {
	t.Parallel()
	c := NewController(webtest.NewFake())
	c.isWSL = func() bool { return false }
	t.Cleanup(func() { _ = c.Shutdown(context.Background()) })

	_, err := c.Start(t.Context())
	require.NoError(t, err)
	c.mu.Lock()
	g := c.gw
	c.mu.Unlock()
	require.NotNil(t, g)

	c.SetOnRemoteControl(func(context.Context, string) (string, error) { return RemoteControlOff, nil })
	rsp, body := doJSON(t, authedClient(t, g), http.MethodPost, g.URL()+"/api/sessions/s1/remote-control", `{}`)
	defer rsp.Body.Close()
	require.Equal(t, http.StatusOK, rsp.StatusCode, string(body))
	require.JSONEq(t, `{"state":"off"}`, string(body))
}
