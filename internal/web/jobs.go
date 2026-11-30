package web

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"unicode/utf8"

	"github.com/charmbracelet/crush/internal/shell"
	"github.com/charmbracelet/crush/internal/workspace"
)

// maxJobOutput bounds one output answer: the tail a person reads in the
// panel, not the whole buffer a job keeps.
const maxJobOutput = 64 << 10

// jobSource is the optional workspace capability the jobs routes read:
// the background shells of the process that runs the agent. The
// in-process workspace implements it; a client/server workspace runs its
// jobs in the server and does not, so the list says it is not available
// instead of claiming there are none.
type jobSource interface {
	BackgroundJobs() []shell.BackgroundShellInfo
	BackgroundJobOutput(id string) (stdout, stderr string, ok bool)
	KillBackgroundJob(ctx context.Context, id string) error
}

// The in-process workspace is the one the jobs routes list with: web mode
// in client/server mode runs its jobs in the server, which answers none.
var _ jobSource = (*workspace.AppWorkspace)(nil)

// jobInfo is one background job as the panel lists it. Times are Unix
// seconds, cut to whole seconds: a job that starts and finishes inside one
// second gets equal stamps, so a duration a tab computes never goes
// negative. finished_at is omitted while the job runs.
type jobInfo struct {
	ID          string `json:"id"`
	Command     string `json:"command"`
	Description string `json:"description,omitempty"`
	SessionID   string `json:"session_id"`
	StartedAt   int64  `json:"started_at"`
	FinishedAt  int64  `json:"finished_at,omitempty"`
	Done        bool   `json:"done"`
	ExitCode    int    `json:"exit_code"`
}

type jobList struct {
	Available bool      `json:"available"`
	Jobs      []jobInfo `json:"jobs"`
}

type jobOutputResponse struct {
	Output    string `json:"output"`
	Truncated bool   `json:"truncated"`
	Done      bool   `json:"done"`
}

// registerJobRoutes installs the session's background jobs routes. Like
// every API route they register through g.route so the auth test walks
// them.
func (g *Gateway) registerJobRoutes(api *http.ServeMux) {
	g.route(api, "GET /api/sessions/{sid}/jobs", g.handleListJobs)
	g.route(api, "GET /api/sessions/{sid}/jobs/{id}/output", g.handleJobOutput)
	g.route(api, "POST /api/sessions/{sid}/jobs/{id}/kill", g.handleKillJob)
}

// jobInfoFrom turns one job snapshot into its wire form.
func jobInfoFrom(job shell.BackgroundShellInfo) jobInfo {
	info := jobInfo{
		ID:          job.ID,
		Command:     job.Command,
		Description: job.Description,
		SessionID:   job.SessionID,
		StartedAt:   job.StartedAt.Unix(),
		Done:        job.Done,
		ExitCode:    job.ExitCode,
	}
	if !job.CompletedAt.IsZero() {
		info.FinishedAt = job.CompletedAt.Unix()
	}
	return info
}

// sessionJobs answers the jobs that run under the top-level session sid:
// its own and its subagents', newest start first. A job with no session
// yet, such as a foreground command still inside its window, belongs to
// nobody the panel shows. Each job session is resolved once per request:
// resolveRoot remembers a walk that worked but not one that failed, and a
// failed walk can take its whole timeout, so the request keeps its own
// answers and skips a session that already failed (Ruling R6d).
func (g *Gateway) sessionJobs(ctx context.Context, src jobSource, sid string) []shell.BackgroundShellInfo {
	var out []shell.BackgroundShellInfo
	roots := map[string]string{}
	for _, job := range src.BackgroundJobs() {
		if job.SessionID == "" {
			continue
		}
		root, seen := roots[job.SessionID]
		if !seen {
			root = g.resolveRoot(ctx, job.SessionID)
			roots[job.SessionID] = root
		}
		if root != sid {
			continue
		}
		out = append(out, job)
	}
	slices.Reverse(out)
	return out
}

func (g *Gateway) handleListJobs(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("sid")
	if !g.sessionExists(w, r, sid) {
		return
	}
	src, ok := g.ws.(jobSource)
	if !ok {
		writeJSON(w, http.StatusOK, jobList{Available: false, Jobs: []jobInfo{}})
		return
	}
	jobs := g.sessionJobs(r.Context(), src, sid)
	out := make([]jobInfo, 0, len(jobs))
	for _, job := range jobs {
		out = append(out, jobInfoFrom(job))
	}
	writeJSON(w, http.StatusOK, jobList{Available: true, Jobs: out})
}

// sessionJob finds the job the path names under its session, and answers
// 404 itself when there is none. A session the store cannot read answers
// unknown_session, the same as the list does, before any job is looked at;
// another session's job, a job already reaped, and a workspace without
// jobs then all read the same unknown_job.
func (g *Gateway) sessionJob(w http.ResponseWriter, r *http.Request) (jobSource, shell.BackgroundShellInfo, bool) {
	sid := r.PathValue("sid")
	if !g.sessionExists(w, r, sid) {
		return nil, shell.BackgroundShellInfo{}, false
	}
	if src, ok := g.ws.(jobSource); ok {
		id := r.PathValue("id")
		for _, job := range g.sessionJobs(r.Context(), src, sid) {
			if job.ID == id {
				return src, job, true
			}
		}
	}
	writeError(w, http.StatusNotFound, "unknown_job", "no such background job in this session")
	return nil, shell.BackgroundShellInfo{}, false
}

// jobDone reports whether the job is done as of a snapshot read after its
// output, so a job that finished between the two reads still answers done
// with the text the output read left. A job the manager no longer lists was
// reaped after its output was read, which only happens once it ended, so it
// reads as done.
func jobDone(src jobSource, id string) bool {
	for _, job := range src.BackgroundJobs() {
		if job.ID == id {
			return job.Done
		}
	}
	return true
}

// jobOutputText joins stdout and stderr the way the agent's completion
// notice does, and keeps the last maxJobOutput bytes, moved forward to a
// rune start so the answer stays valid UTF-8.
func jobOutputText(stdout, stderr string) (string, bool) {
	text := stdout
	if stderr != "" {
		if text != "" {
			text += "\n"
		}
		text += "[stderr]\n" + stderr
	}
	if len(text) <= maxJobOutput {
		return text, false
	}
	cut := len(text) - maxJobOutput
	for cut < len(text) && !utf8.RuneStart(text[cut]) {
		cut++
	}
	return text[cut:], true
}

func (g *Gateway) handleJobOutput(w http.ResponseWriter, r *http.Request) {
	src, job, ok := g.sessionJob(w, r)
	if !ok {
		return
	}
	stdout, stderr, found := src.BackgroundJobOutput(job.ID)
	if !found {
		writeError(w, http.StatusNotFound, "unknown_job", "no such background job in this session")
		return
	}
	text, truncated := jobOutputText(stdout, stderr)
	writeJSON(w, http.StatusOK, jobOutputResponse{
		Output:    text,
		Truncated: truncated,
		Done:      jobDone(src, job.ID),
	})
}

// handleKillJob stops a job. The stop outlives the request, like the MCP
// start action: a tab that gives up must not leave a job half stopped.
// The manager takes the job out of its list before it waits, so a wait
// that runs out still means the job is going: that answers 202.
func (g *Gateway) handleKillJob(w http.ResponseWriter, r *http.Request) {
	src, job, ok := g.sessionJob(w, r)
	if !ok {
		return
	}
	err := src.KillBackgroundJob(context.WithoutCancel(r.Context()), job.ID)
	switch {
	case err == nil:
		w.WriteHeader(http.StatusNoContent)
	case errors.Is(err, shell.ErrBackgroundShellNotFound):
		writeError(w, http.StatusNotFound, "unknown_job", "no such background job in this session")
	default:
		slog.Debug("Background job still stopping", "job", job.ID, "error", err)
		writeJSON(w, http.StatusAccepted, map[string]bool{"stopping": true})
	}
}
