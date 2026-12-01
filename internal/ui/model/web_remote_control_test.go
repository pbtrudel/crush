package model

import (
	"testing"

	"github.com/charmbracelet/crush/internal/discord"
	"github.com/charmbracelet/crush/internal/session"
	"github.com/charmbracelet/crush/internal/web"
	"github.com/stretchr/testify/require"
)

// webToggle sends the browser's toggle through Update, the way root.go
// delivers it, and returns the state the gateway would answer.
func webToggle(t *testing.T, m *UI, sid string) string {
	t.Helper()
	reply := make(chan string, 1)
	_, _ = m.Update(WebRemoteControlMsg{SessionID: sid, Reply: reply})
	select {
	case state := <-reply:
		return state
	default:
		t.Fatal("the terminal must always answer the browser")
		return ""
	}
}

func TestWebRemoteControlStartsThroughThePaletteToggle(t *testing.T) {
	t.Parallel()
	m := newChannelUI(&channelWorkspace{ready: true})
	m.session = &session.Session{ID: "s1"}

	require.Equal(t, web.RemoteControlStarting, webToggle(t, m, "s1"))
	require.True(t, m.rcStarting, "the browser start must run the palette's toggle")

	// A second toggle while the first start is in flight starts nothing.
	require.Equal(t, web.RemoteControlStarting, webToggle(t, m, "s1"))
	require.True(t, m.rcStarting)
	require.Nil(t, m.rc)
}

func TestWebRemoteControlStops(t *testing.T) {
	t.Parallel()
	m := newChannelUI(&channelWorkspace{ready: true})
	m.session = &session.Session{ID: "s1"}
	m.rc = &discord.Bridge{}

	require.Equal(t, web.RemoteControlOff, webToggle(t, m, "s1"))
	require.Nil(t, m.rc, "the browser stop must clear the bridge like the palette")
	require.False(t, m.rcStarting)
}

func TestWebRemoteControlRefusesAnotherSession(t *testing.T) {
	t.Parallel()
	ws := &channelWorkspace{ready: true, newSession: session.Session{ID: "fresh"}}
	m := newChannelUI(ws)
	m.session = &session.Session{ID: "terminal"}

	require.Equal(t, web.RemoteControlOtherSession, webToggle(t, m, "browser"))
	require.False(t, m.rcStarting, "the bridge must not start on a session the browser is not showing")

	// With no session open the palette would create one; the browser's
	// toggle must not.
	m.session = nil
	require.Equal(t, web.RemoteControlOtherSession, webToggle(t, m, "browser"))
	require.False(t, m.rcStarting)
	require.Zero(t, ws.createCalls)
}
