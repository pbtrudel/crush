package web

import (
	"log/slog"
	"net/http"
	"time"
)

// projectInitTimeout bounds the project-state read: a stat that hangs (a
// dead network mount) must not hold the settings page (Ruling R11).
const projectInitTimeout = 2 * time.Second

// handleConfigGet answers the settings a tab renders: the Agent Teams
// toggle and whether the project still needs the onboarding's
// initialization. The tab offers Initialize project only while it does.
func (g *Gateway) handleConfigGet(w http.ResponseWriter, _ *http.Request) {
	teams := false
	if cfg := g.ws.Config(); cfg != nil {
		teams = cfg.Options.GetAgentTeams()
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"agent_teams":        teams,
		"project_needs_init": g.projectNeedsInit(),
	})
}

// projectNeedsInit reads whether the project still needs initializing,
// under projectInitTimeout. A read that fails or runs out of time answers
// false: the button still works, and only its hint is lost. The read takes
// no context, so a slow one finishes on its own and its answer is dropped.
func (g *Gateway) projectNeedsInit() bool {
	type answer struct {
		needs bool
		err   error
	}
	// The channel is buffered so a read that answers after the timeout
	// ends on its own instead of blocking on a receiver that is gone.
	done := make(chan answer, 1)
	go func() {
		needs, err := g.ws.ProjectNeedsInitialization()
		done <- answer{needs: needs, err: err}
	}()
	timer := time.NewTimer(projectInitTimeout)
	defer timer.Stop()
	select {
	case got := <-done:
		if got.err != nil {
			slog.Warn("Web config could not read the project state", "error", got.err)
			return false
		}
		return got.needs
	case <-timer.C:
		slog.Warn("Web config timed out reading the project state", "timeout", projectInitTimeout)
		return false
	}
}
