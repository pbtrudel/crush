package model

import (
	tea "charm.land/bubbletea/v2"
	"github.com/charmbracelet/crush/internal/web"
)

// WebRemoteControlMsg asks the terminal to toggle remote control for the
// browser's session. Reply receives the resulting web.RemoteControl state;
// it must be buffered, since the answer never blocks the update loop.
type WebRemoteControlMsg struct {
	SessionID string
	Reply     chan<- string
}

// webRemoteControl runs the palette's toggle for the browser. A start only
// runs on the session the browser shows: the palette would otherwise bind
// the bridge to the terminal's session, or create a new one.
func (m *UI) webRemoteControl(msg WebRemoteControlMsg) []tea.Cmd {
	var cmds []tea.Cmd
	state := web.RemoteControlStarting
	switch {
	case m.rc != nil:
		cmds = m.toggleRemoteControl()
		state = web.RemoteControlOff
	case !m.rcStarting && (!m.hasSession() || m.session.ID != msg.SessionID):
		state = web.RemoteControlOtherSession
	default:
		// Starts the bridge, or reports in the status bar that a start is
		// already in flight.
		cmds = m.toggleRemoteControl()
	}
	select {
	case msg.Reply <- state:
	default:
	}
	return cmds
}
