package web

import (
	"context"
	"errors"
	"fmt"
	"net/http"
)

// The states a remote control toggle reports. Starting is asynchronous in
// the terminal: it posts the thread link in its status bar once the bridge
// is up, or the error when it fails.
const (
	RemoteControlOff      = "off"
	RemoteControlStarting = "starting"
	// RemoteControlOtherSession refuses a start because the terminal shows
	// another session, and the bridge always follows the terminal's.
	RemoteControlOtherSession = "other_session"
)

// handleRemoteControl toggles the terminal's Discord bridge, which only the
// TUI holds, through the same code path as its palette command. It answers
// the state the toggle left.
func (g *Gateway) handleRemoteControl(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("sid")
	if !g.sessionExists(w, r, sid) {
		return
	}
	fn := g.remoteControlCallback()
	if fn == nil {
		writeError(w, http.StatusServiceUnavailable, "no_terminal", "no terminal is attached")
		return
	}
	timeout := g.automationTimeout
	if timeout <= 0 {
		timeout = automationTimeout
	}
	ctx, cancel := context.WithTimeout(r.Context(), timeout)
	defer cancel()
	state, err := fn(ctx, sid)
	switch {
	case errors.Is(err, context.Canceled):
		return
	case errors.Is(err, context.DeadlineExceeded):
		writeError(w, http.StatusGatewayTimeout, "terminal_timeout", "the terminal did not answer in time")
		return
	case err != nil:
		writeInternal(w, "remote_control_failed", err)
		return
	}
	switch state {
	case RemoteControlOff, RemoteControlStarting, RemoteControlOtherSession:
		writeJSON(w, http.StatusOK, map[string]string{"state": state})
	default:
		writeInternal(w, "remote_control_failed", fmt.Errorf("unknown remote control state %q", state))
	}
}
