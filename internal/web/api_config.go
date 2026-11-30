package web

import (
	"cmp"
	"log/slog"
	"net/http"
	"time"
)

// projectInitTimeout bounds the project-state read: a stat that hangs (a
// dead network mount) must not hold the settings page (Ruling R11).
const projectInitTimeout = 2 * time.Second

// projectRead is the one project-state read every config request shares.
// The goroutine leading it fills needs and err, closes done, and leaves the
// gateway's slot; the requests waiting on it read the fields once done is
// closed.
type projectRead struct {
	done  chan struct{}
	needs bool
	err   error
}

// handleConfigGet answers the settings a tab renders: the Agent Teams
// toggle and whether the project still needs the onboarding's
// initialization. The tab offers Initialize project only while it does, and
// project_needs_init is left out when the read could not answer (Ruling
// R14), so a failed or slow read hides the hint without claiming the
// project is ready.
func (g *Gateway) handleConfigGet(w http.ResponseWriter, _ *http.Request) {
	teams := false
	if cfg := g.ws.Config(); cfg != nil {
		teams = cfg.Options.GetAgentTeams()
	}
	body := map[string]any{"agent_teams": teams}
	if needs, known := g.projectNeedsInit(); known {
		body["project_needs_init"] = needs
	}
	writeJSON(w, http.StatusOK, body)
}

// projectNeedsInit reports whether the project still needs initializing,
// and whether the read answered at all. One read serves every request: a
// request that arrives while it runs waits on it under its own deadline
// instead of starting another, so a stalled stat leaves one goroutine
// behind, not one per request. The read takes no context, so a slow one
// finishes on its own and its answer is dropped.
func (g *Gateway) projectNeedsInit() (needs, known bool) {
	g.projectMu.Lock()
	read := g.projectRead
	if read == nil {
		read = &projectRead{done: make(chan struct{})}
		g.projectRead = read
		go g.readProjectNeeds(read)
	}
	g.projectMu.Unlock()

	timeout := cmp.Or(g.projectInitTimeout, projectInitTimeout)
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case <-read.done:
		if read.err != nil {
			slog.Warn("Web config could not read the project state", "error", read.err)
			return false, false
		}
		return read.needs, true
	case <-timer.C:
		slog.Warn("Web config timed out reading the project state", "timeout", timeout)
		return false, false
	}
}

// readProjectNeeds runs one project-state read, hands its answer to every
// request waiting on it, and leaves the gateway's slot so the next request
// reads afresh instead of reusing the answer for the gateway's life.
func (g *Gateway) readProjectNeeds(read *projectRead) {
	read.needs, read.err = g.ws.ProjectNeedsInitialization()
	close(read.done)
	g.projectMu.Lock()
	if g.projectRead == read {
		g.projectRead = nil
	}
	g.projectMu.Unlock()
}
