package web

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/charmbracelet/crush/internal/client"
	"github.com/charmbracelet/crush/internal/fsext"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/proto"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/charmbracelet/crush/internal/question"
	"github.com/charmbracelet/crush/internal/session"
	"github.com/charmbracelet/crush/internal/workspace"
)

const (
	maxPromptBytes = 32 << 20
	maxJSONBytes   = 1 << 20
	maxCompletions = 50
)

// registerAPI installs the M1 REST API on api. Every handler assumes the
// caller is already authenticated.
func (g *Gateway) registerAPI(api *http.ServeMux) {
	g.route(api, "GET /api/health", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})
	g.route(api, "GET /api/bootstrap", g.handleBootstrap)
	g.route(api, "GET /api/stream", g.handleStream)
	g.route(api, "GET /api/sessions", g.handleListSessions)
	g.route(api, "POST /api/sessions", g.handleCreateSession)
	g.route(api, "GET /api/sessions/{sid}", g.handleGetSession)
	g.registerSessionRoutes(api)
	g.route(api, "GET /api/sessions/{sid}/messages", g.handleMessages)
	g.route(api, "GET /api/sessions/{sid}/files", g.handleFiles)
	g.route(api, "GET /api/sessions/{sid}/files/diff", g.handleFileDiff)
	g.route(api, "POST /api/sessions/{sid}/prompt", g.handlePrompt)
	g.route(api, "POST /api/sessions/{sid}/cancel", g.handleCancel)
	g.route(api, "GET /api/sessions/{sid}/queue", g.handleQueue)
	g.route(api, "DELETE /api/sessions/{sid}/queue", g.handleClearQueue)
	g.route(api, "POST /api/permissions/grant", g.handleGrant)
	g.route(api, "POST /api/permissions/mode", g.handleMode)
	g.route(api, "POST /api/input-mode", g.handleInputMode)
	g.route(api, "POST /api/questions/answer", g.handleAnswer)
	g.route(api, "POST /api/questions/cancel", g.handleQuestionCancel)
	g.registerPromptRoutes(api)
	g.route(api, "GET /api/complete/files", g.handleCompleteFiles)
	g.registerWorkspaceRoutes(api)
	g.registerJobRoutes(api)
	g.route(api, "POST /api/team/members/{member}/message", g.handleTeamMessage)
	g.route(api, "POST /api/team/members/{member}/interrupt", g.handleTeamInterrupt)
	g.registerCommandRoutes(api)
	g.registerAgentRoutes(api)
	g.registerModelRoutes(api)
	g.route(api, "GET /api/config", g.handleConfigGet)
	g.route(api, "POST /api/detach", g.handleDetach)
	g.registerSystemRoutes(api)
	g.registerPlanRoutes(api)
	g.registerSignInRoutes(api)
	g.registerProjectRoutes(api)
}

// route registers an API handler and records its pattern for the auth
// test. Every token-guarded /api route registers through here, the login
// route excepted: a direct api.HandleFunc would skip the registry, and
// with it the test that proves the route refuses a request without the
// token.
func (g *Gateway) route(api *http.ServeMux, pattern string, h http.HandlerFunc) {
	api.HandleFunc(pattern, h)
	g.apiRoutes = append(g.apiRoutes, pattern)
}

// writeInternal answers a failed workspace call without its error text,
// which can carry file paths, SQL or provider details, and logs it instead.
func writeInternal(w http.ResponseWriter, code string, err error) {
	slog.Warn("Web API call failed", "code", code, "error", err)
	writeError(w, http.StatusInternalServerError, code, "the workspace could not complete the request")
}

// isNotFound reports a lookup of something the workspace does not have. The
// in-process workspace answers sql.ErrNoRows; the server-backed one, which
// the gateway talks to in client/server mode, answers client.ErrNotFound
// for a workspace it no longer knows and client.ErrSessionNotFound for a
// session it does not have.
func isNotFound(err error) bool {
	return errors.Is(err, sql.ErrNoRows) ||
		errors.Is(err, client.ErrNotFound) ||
		errors.Is(err, client.ErrSessionNotFound)
}

// isSessionNotFound reports a session the workspace does not have. A
// workspace-gone 404 is not one: it says nothing about the session, and
// the subscription loop is already recovering the workspace, so session
// routes answer it as a workspace failure rather than "unknown session".
func isSessionNotFound(err error) bool {
	return errors.Is(err, sql.ErrNoRows) || errors.Is(err, client.ErrSessionNotFound)
}

// decodeJSON reads a bounded JSON body into v. An empty body is accepted
// and leaves v untouched.
func decodeJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxJSONBytes)).Decode(v); err != nil && !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "bad_json", "request body is not valid JSON")
		return false
	}
	return true
}

func (g *Gateway) handleListSessions(w http.ResponseWriter, r *http.Request) {
	list, err := g.ws.ListSessions(r.Context())
	if err != nil {
		writeInternal(w, "list_sessions", err)
		return
	}
	// The switcher shows newest first. UpdatedAt alone can tie (two
	// sessions start within the same second), so the ID breaks ties and
	// keeps the order stable across requests.
	sortSessionsNewestFirst(list)
	writeJSON(w, http.StatusOK, g.sessionRows(list))
}

func (g *Gateway) handleCreateSession(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Title string `json:"title"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	title := strings.TrimSpace(body.Title)
	if title == "" {
		// Match the TUI, which creates "New Session" on the first prompt.
		title = "New Session"
	}
	s, err := g.ws.CreateSession(r.Context(), title)
	if err != nil {
		writeInternal(w, "create_session", err)
		return
	}
	// Report the session before answering or notifying the terminal, so a
	// permission the first prompt raises is routed to this client. The
	// terminal reports the same session again when it follows the callback,
	// which is harmless. Presence is best-effort, like the TUI's reports.
	if err := g.ws.SetCurrentSession(r.Context(), s.ID); err != nil {
		slog.Debug("Failed to report the browser-created session", "session_id", s.ID, "error", err)
	}
	// The terminal opens the session so both clients show the same
	// conversation. The callback is nil when no terminal is attached.
	g.notifyOpenSession(s.ID)
	writeJSON(w, http.StatusCreated, innerPayload(pubsub.Event[session.Session]{Type: pubsub.CreatedEvent, Payload: s}))
}

// handleInputMode asks the terminal to switch between plan and code mode.
// The gateway never switches the agent itself: the terminal owns the busy
// check and the agent switch.
func (g *Gateway) handleInputMode(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Mode string `json:"mode"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if body.Mode != inputModePlan && body.Mode != inputModeCode {
		writeError(w, http.StatusBadRequest, "invalid_mode", "mode must be plan or code")
		return
	}
	g.notifyInputModeRequested(body.Mode == inputModePlan)
	w.WriteHeader(http.StatusAccepted)
}

// messagePageSize is the page a tab loads first, and maxMessagePageSize the
// most a caller may ask for.
const (
	messagePageSize    = 100
	maxMessagePageSize = 500
)

// errUnknownMessage reports a ?before id the session does not have.
var errUnknownMessage = errors.New("web: unknown message id")

// pageMessages returns the page of msgs that ends just before before, oldest
// first, and whether older messages remain. msgs is oldest first. An empty
// before asks for the newest page.
func pageMessages(msgs []message.Message, before string, limit int) ([]message.Message, bool, error) {
	end := len(msgs)
	if before != "" {
		index := -1
		for i, m := range msgs {
			if m.ID == before {
				index = i
				break
			}
		}
		if index < 0 {
			return nil, false, errUnknownMessage
		}
		end = index
	}
	start := max(0, end-limit)
	return msgs[start:end], start > 0, nil
}

// messagePager is the optional workspace capability the paging paths use: one
// page of a session's transcript, read straight from the store so a long
// session is never loaded whole, and settled first so a call a dead process
// left open is never paged back as still running. The in-process workspace
// implements it; a client/server workspace does not, and the gateway reads the
// whole session there as it always has.
type messagePager interface {
	ListMessagesPage(ctx context.Context, sessionID, before string, limit int) ([]message.Message, bool, error)
}

// The in-process workspace is the one the paging routes page with: web mode
// serves the session the terminal already owns.
var _ messagePager = (*workspace.AppWorkspace)(nil)

// messagePage reads one page of a session's messages. The paging workspace
// settles and pages in one call, so the gateway has no busy branch of its own:
// settling leaves a live run's calls alone, and paging one is exactly what a
// busy session should get.
func (g *Gateway) messagePage(ctx context.Context, sessionID, before string, limit int) ([]message.Message, bool, error) {
	if pager, ok := g.ws.(messagePager); ok {
		page, hasMore, err := pager.ListMessagesPage(ctx, sessionID, before, limit)
		if errors.Is(err, message.ErrUnknownMessage) {
			// The handler answers the same unknown_message it always has.
			return nil, false, errUnknownMessage
		}
		return page, hasMore, err
	}
	msgs, err := g.ws.ListMessages(ctx, sessionID)
	if err != nil {
		return nil, false, err
	}
	return pageMessages(msgs, before, limit)
}

// messageLimit reads the limit query parameter: absent means the default
// page, a value below one is refused, and anything above the cap clamps.
func messageLimit(w http.ResponseWriter, r *http.Request) (int, bool) {
	raw := r.URL.Query().Get("limit")
	if raw == "" {
		return messagePageSize, true
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 1 {
		writeError(w, http.StatusBadRequest, "bad_limit", "limit must be a positive integer")
		return 0, false
	}
	return min(n, maxMessagePageSize), true
}

// messagesResponse is one page of a session's messages.
type messagesResponse struct {
	Messages []json.RawMessage `json:"messages"`
	HasMore  bool              `json:"has_more"`
}

func (g *Gateway) handleMessages(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("sid")
	if _, err := g.ws.GetSession(r.Context(), sid); err != nil {
		if isSessionNotFound(err) {
			writeError(w, http.StatusNotFound, "unknown_session", "no such session")
			return
		}
		writeInternal(w, "get_session", err)
		return
	}
	limit, ok := messageLimit(w, r)
	if !ok {
		return
	}
	page, hasMore, err := g.messagePage(r.Context(), sid, r.URL.Query().Get("before"), limit)
	if errors.Is(err, errUnknownMessage) {
		writeError(w, http.StatusNotFound, "unknown_message", "no message with that id in this session")
		return
	}
	if err != nil {
		writeInternal(w, "list_messages", err)
		return
	}
	writeJSON(w, http.StatusOK, messagesResponse{Messages: entities(page), HasMore: hasMore})
}

// promptResponse answers a prompt that started. Skipped names the
// mentions the agent has to read itself, by the path the browser sent.
type promptResponse struct {
	Accepted bool          `json:"accepted"`
	Skipped  []mentionSkip `json:"skipped,omitempty"`
}

// handlePrompt starts a run detached from the HTTP request, the same way
// the TUI runs prompts in a background command. Failures reach the tab as
// a web_error frame.
func (g *Gateway) handlePrompt(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("sid")
	r.Body = http.MaxBytesReader(w, r.Body, maxPromptBytes)
	if err := r.ParseMultipartForm(maxPromptBytes); err != nil {
		writeError(w, http.StatusBadRequest, "bad_form", "prompt must be multipart form data under 32 MiB")
		return
	}
	prompt := r.FormValue("prompt")
	if strings.TrimSpace(prompt) == "" {
		writeError(w, http.StatusBadRequest, "empty_prompt", "prompt is empty")
		return
	}
	var atts []message.Attachment
	uploaded := 0
	for _, fh := range r.MultipartForm.File["attachments"] {
		f, err := fh.Open()
		if err != nil {
			writeError(w, http.StatusBadRequest, "bad_attachment", "an attachment could not be read")
			return
		}
		data, err := io.ReadAll(f)
		f.Close()
		if err != nil {
			writeError(w, http.StatusBadRequest, "bad_attachment", "an attachment could not be read")
			return
		}
		atts = append(atts, message.Attachment{
			FileName: filepath.Base(fh.Filename),
			MimeType: attachmentMime(data),
			Content:  data,
		})
		uploaded += len(data)
	}
	mentioned, skipped, err := mentionAttachments(g.ws.WorkingDir(), r.MultipartForm.Value["mentions"], uploaded)
	switch {
	case errors.Is(err, errBadMention):
		writeError(w, http.StatusBadRequest, "bad_mention", "a mention must name a file inside the working directory")
		return
	case errors.Is(err, errTooManyMentions):
		writeError(w, http.StatusBadRequest, "too_many_mentions", fmt.Sprintf("at most %d files can be mentioned", maxMentions))
		return
	case errors.Is(err, errMentionsTooLarge):
		writeError(w, http.StatusBadRequest, "mentions_too_large", fmt.Sprintf("attachments and mentioned files together are over the %d MiB request cap", maxPromptBytes>>20))
		return
	case err != nil:
		writeInternal(w, "read_mentions", err)
		return
	}
	// The tab may have given up while the mentions were read: a run it
	// cannot see would hold the session it has already freed.
	if requestAbandoned(r) {
		return
	}
	g.runDetached(sid, prompt, append(atts, mentioned...)...)
	writeJSON(w, http.StatusAccepted, promptResponse{Accepted: true, Skipped: skipped})
}

// requestAbandoned reports whether the tab gave up on the request before
// its run started: its deadline fired or its tab closed, which cancels the
// context. The run would outlive the request that started it, so the route
// starts none and the session the tab has freed stays free for its next
// attempt.
func requestAbandoned(r *http.Request) bool {
	return r.Context().Err() != nil
}

// runDetached starts text in sessionID without waiting for it, the way the
// TUI runs a prompt as a background command. The run outlives the request
// that started it, since a tab can navigate away while the agent works, and
// a failure reaches the tab as a web_error frame. The prompt, command and
// MCP prompt routes share it.
func (g *Gateway) runDetached(sessionID, text string, atts ...message.Attachment) {
	ctx := context.WithoutCancel(g.ctx)
	go func() {
		err := g.ws.AgentRun(ctx, sessionID, text, atts...)
		// A prompt for a busy session joins the queue and AgentRun
		// returns at once; one that ran ends with the queue drained or
		// grown. Either way the queue may have changed with no event.
		g.refreshSessionQueue(sessionID)
		if err != nil {
			slog.Warn("Web prompt failed", "session_id", sessionID, "error", err)
			g.hub.publishJSON(frameError, promptFailure(sessionID, err))
		}
	}()
}

// attachmentMime classifies attachment content the way the TUI does: the
// first 512 bytes decide, and the file name is ignored. Browser-supplied
// types and extensions lie often enough (a .json holds text, a pasted PNG
// can keep any name) that the bytes are the only trustworthy signal.
func attachmentMime(data []byte) string {
	return http.DetectContentType(data[:min(512, len(data))])
}

func (g *Gateway) handleCancel(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("sid")
	g.ws.AgentCancel(sid)
	// Cancelling drops the session's queued prompts, and a prompt without
	// a run id raises no event the pump sees, so the route refreshes the
	// queue and the status it decides itself.
	g.refreshSessionStatus(sid)
	g.refreshSessionQueue(sid)
	w.WriteHeader(http.StatusNoContent)
}

func (g *Gateway) handleQueue(w http.ResponseWriter, r *http.Request) {
	q := g.ws.AgentQueuedPromptsList(r.PathValue("sid"))
	if q == nil {
		q = []string{}
	}
	writeJSON(w, http.StatusOK, map[string][]string{"queued": q})
}

func (g *Gateway) handleClearQueue(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("sid")
	g.ws.AgentClearQueue(sid)
	// Clearing the queue changes the status without an event the pump
	// sees, so the route refreshes it itself.
	g.refreshSessionStatus(sid)
	g.refreshSessionQueue(sid)
	w.WriteHeader(http.StatusNoContent)
}

func (g *Gateway) handleGrant(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ID     string `json:"id"`
		Action string `json:"action"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	req, ok := g.pending.permission(body.ID)
	if !ok {
		writeError(w, http.StatusNotFound, "not_pending", "permission request is no longer pending")
		return
	}
	var (
		resolved bool
		err      error
	)
	switch body.Action {
	case "allow":
		resolved, err = g.ws.PermissionGrant(req)
	case "allow_session":
		resolved, err = g.ws.PermissionGrantPersistent(req)
	case "deny":
		resolved, err = g.ws.PermissionDeny(req)
	default:
		writeError(w, http.StatusBadRequest, "bad_action", "action must be allow, allow_session or deny")
		return
	}
	if err != nil {
		// The answer never reached the workspace, so the request may
		// still be pending. Keep it in the pending set for a retry.
		writeError(w, http.StatusBadGateway, "workspace_error", "the workspace did not accept the answer")
		return
	}
	if !resolved {
		// The service no longer holds the request, so it can never be
		// answered from the browser.
		g.pending.forget(body.ID)
		writeError(w, http.StatusNotFound, "not_pending", "permission request is no longer pending")
		return
	}
	g.pending.forget(body.ID)
	writeJSON(w, http.StatusOK, map[string]bool{"resolved": true})
}

func (g *Gateway) handleMode(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Mode string `json:"mode"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	switch proto.WorkspacePermissionMode(body.Mode) {
	case proto.WorkspacePermissionModeNormal, proto.WorkspacePermissionModeYolo, proto.WorkspacePermissionModeSysadmin:
	default:
		writeError(w, http.StatusBadRequest, "bad_mode", "mode must be normal, yolo or sysadmin")
		return
	}
	g.ws.PermissionSetMode(proto.ProtoModeToPermission(proto.WorkspacePermissionMode(body.Mode)))
	w.WriteHeader(http.StatusNoContent)
}

func (g *Gateway) handleAnswer(w http.ResponseWriter, r *http.Request) {
	var body struct {
		BatchID string            `json:"batch_id"`
		Answers []question.Answer `json:"answers"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if body.BatchID == "" {
		writeError(w, http.StatusBadRequest, "bad_batch_id", "batch_id is required")
		return
	}
	if _, ok := g.pending.question(body.BatchID); ok && g.ws.QuestionAnswer(body.BatchID, body.Answers) {
		writeJSON(w, http.StatusOK, map[string]bool{"resolved": true})
		return
	}
	g.pending.forgetQuestion(body.BatchID)
	writeError(w, http.StatusNotFound, "not_pending", "question batch is no longer pending")
}

func (g *Gateway) handleQuestionCancel(w http.ResponseWriter, r *http.Request) {
	var body struct {
		BatchID string `json:"batch_id"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if body.BatchID == "" {
		writeError(w, http.StatusBadRequest, "bad_batch_id", "batch_id is required")
		return
	}
	if _, ok := g.pending.question(body.BatchID); ok && g.ws.QuestionCancel(body.BatchID) {
		writeJSON(w, http.StatusOK, map[string]bool{"resolved": true})
		return
	}
	g.pending.forgetQuestion(body.BatchID)
	writeError(w, http.StatusNotFound, "not_pending", "question batch is no longer pending")
}

func (g *Gateway) handleCompleteFiles(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	// Glob syntax in user input must not be interpreted.
	q = strings.NewReplacer("[", "", "]", "", "{", "", "}", "", "*", "", "?", "").Replace(q)
	pattern := "**/*"
	if q != "" {
		pattern = "**/*" + q + "*"
	}
	root := g.ws.WorkingDir()
	files, truncated, err := fsext.GlobGitignoreAwareCtx(r.Context(), pattern, root, maxCompletions)
	if err != nil {
		writeInternal(w, "complete_files", err)
		return
	}
	out := make([]string, 0, len(files))
	for _, f := range files {
		if rel, err := filepath.Rel(root, f); err == nil {
			out = append(out, filepath.ToSlash(rel))
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"files": out, "truncated": truncated})
}
