package workspace

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	tea "charm.land/bubbletea/v2"
	"github.com/charmbracelet/crush/internal/agent"
	"github.com/charmbracelet/crush/internal/agent/notify"
	"github.com/charmbracelet/crush/internal/agent/tools/mcp"
	"github.com/charmbracelet/crush/internal/agentteam"
	"github.com/charmbracelet/crush/internal/app"
	internalbrowser "github.com/charmbracelet/crush/internal/browser"
	"github.com/charmbracelet/crush/internal/client"
	"github.com/charmbracelet/crush/internal/commands"
	"github.com/charmbracelet/crush/internal/config"
	"github.com/charmbracelet/crush/internal/herdr"
	"github.com/charmbracelet/crush/internal/history"
	"github.com/charmbracelet/crush/internal/log"
	"github.com/charmbracelet/crush/internal/lsp"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/oauth"
	"github.com/charmbracelet/crush/internal/permission"
	"github.com/charmbracelet/crush/internal/pinentry"
	"github.com/charmbracelet/crush/internal/proto"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/charmbracelet/crush/internal/question"
	"github.com/charmbracelet/crush/internal/server"
	"github.com/charmbracelet/crush/internal/session"
	"github.com/charmbracelet/crush/internal/skills"
	"github.com/charmbracelet/crush/internal/sshaskpass"
	"github.com/charmbracelet/crush/internal/ui/util"
	"github.com/charmbracelet/crush/internal/version"
	"github.com/charmbracelet/crush/internal/wire"
)

// ClientWorkspace implements the Workspace interface by delegating all
// operations to a remote server via the client SDK. It caches the
// proto.Workspace returned at creation time and refreshes it after
// config-mutating operations.
type ClientWorkspace struct {
	client *client.Client

	mu     sync.RWMutex
	ws     proto.Workspace
	skills *skills.Manager
	// lastSession is the most recent session ID reported via
	// SetCurrentSession. The subscription loop re-asserts it after a
	// reconnect, because the server's per-client presence entry (or the
	// whole workspace) may have been re-created in the meantime.
	lastSession string
	// mainAgent is the agent this client last made the main agent (empty
	// until it switches). Recovery restores it: a re-created workspace
	// runs the coder agent, so plan mode would otherwise get write tools
	// while the UI still says plan.
	mainAgent string

	// subCtx bounds the lifetime of the event subscription (and its
	// reconnect loop). Shutdown cancels it so Subscribe stops
	// reconnecting instead of racing the teardown.
	subCtx    context.Context
	subCancel context.CancelFunc
	// subStarted reports whether the subscription loop ever ran, and
	// subDone is closed when it returns. Shutdown uses them to let an
	// in-flight workspace recovery finish before it says goodbye to the
	// server, so the workspace it releases is the one recovery just
	// minted.
	subStarted atomic.Bool
	subDone    chan struct{}

	// herdrClient reports agent state to herdr when running inside
	// a herdr-managed pane. Nil when not in a herdr environment.
	herdrClient *herdr.Client

	// fanMu guards fanSubs, the non-TUI event subscribers fed from the
	// same SSE stream the TUI consumes, and fanClosed, which stops new
	// subscriptions once the workspace shuts down.
	fanMu     sync.Mutex
	fanSubs   map[chan any]struct{}
	fanClosed bool
	// fanDrops counts events dropped for slow subscribers and spaces the
	// warnings about them.
	fanDrops dropWarner

	// respawnServer brings a server back on the client's address after the
	// previous one died. Nil leaves the loop retrying the address.
	respawnServer func(context.Context) error
}

// ClientWorkspaceOption configures a ClientWorkspace at construction time.
type ClientWorkspaceOption func(*ClientWorkspace)

// WithServerRespawn sets the hook the subscription loop calls when the
// server is gone, that is, nothing listens on its address any more. The
// hook should start a server there; the loop then finds that the new server
// does not know this workspace and re-registers it. The hook runs on the
// subscription goroutine with the subscription context, which Shutdown
// cancels, and the loop stops calling it once that happens. Its failures
// count toward the loop's escalation to a stuck connection.
func WithServerRespawn(respawn func(ctx context.Context) error) ClientWorkspaceOption {
	return func(w *ClientWorkspace) {
		w.respawnServer = respawn
	}
}

// SSE reconnect backoff bounds for the workspace event stream. Declared
// as vars (not consts) so tests can shrink the delays.
var (
	sseReconnectInitialBackoff = 250 * time.Millisecond
	sseReconnectMaxBackoff     = 10 * time.Second
)

// NewClientWorkspace creates a new ClientWorkspace that proxies all
// operations through the given client SDK. The ws parameter is the
// proto.Workspace snapshot returned by the server at creation time. The
// snapshot's Skills field seeds a process-local skills.Manager so the
// TUI sees discovery state before the first SSE event arrives. The
// manager is constructed with WithGlobalMirror because the client
// process represents exactly one workspace and the TUI reads
// skills.GetLatestStates directly at construction time.
func NewClientWorkspace(c *client.Client, ws proto.Workspace, opts ...ClientWorkspaceOption) *ClientWorkspace {
	if ws.Config != nil {
		ws.Config.SetupAgents()
		ws.Config.NormalizeOptions()
	}
	states := protoToSkillStates(ws.Skills)
	mgr := skills.NewManager(nil, nil, states, skills.WithGlobalMirror())
	subCtx, subCancel := context.WithCancel(context.Background())
	w := &ClientWorkspace{
		client:      c,
		ws:          ws,
		skills:      mgr,
		subCtx:      subCtx,
		subCancel:   subCancel,
		subDone:     make(chan struct{}),
		herdrClient: herdr.Init(),
	}
	for _, opt := range opts {
		opt(w)
	}
	return w
}

// refreshWorkspace re-fetches the workspace from the server, updating
// the cached snapshot. Called after config-mutating operations.
func (w *ClientWorkspace) refreshWorkspace() {
	updated, err := w.client.GetWorkspace(context.Background(), w.workspaceID())
	if err != nil {
		slog.Error("Failed to refresh workspace", "error", err)
		return
	}
	if updated.Config != nil {
		updated.Config.SetupAgents()
		updated.Config.NormalizeOptions()
	}
	w.mu.Lock()
	w.ws = *updated
	w.mu.Unlock()
}

// cached returns a snapshot of the cached workspace.
func (w *ClientWorkspace) cached() proto.Workspace {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return w.ws
}

// workspaceID returns the cached workspace ID.
func (w *ClientWorkspace) workspaceID() string {
	return w.cached().ID
}

// -- Sessions --

func (w *ClientWorkspace) CreateSession(ctx context.Context, title string) (session.Session, error) {
	sess, err := w.client.CreateSession(ctx, w.workspaceID(), title)
	if err != nil {
		return session.Session{}, err
	}
	return protoToSession(*sess), nil
}

func (w *ClientWorkspace) GetSession(ctx context.Context, sessionID string) (session.Session, error) {
	sess, err := w.client.GetSession(ctx, w.workspaceID(), sessionID)
	if err != nil {
		return session.Session{}, err
	}
	return protoToSession(*sess), nil
}

func (w *ClientWorkspace) ListSessions(ctx context.Context) ([]session.Session, error) {
	protoSessions, err := w.client.ListSessions(ctx, w.workspaceID())
	if err != nil {
		return nil, err
	}
	sessions := make([]session.Session, len(protoSessions))
	for i, s := range protoSessions {
		sessions[i] = protoToSession(s)
	}
	return sessions, nil
}

func (w *ClientWorkspace) SaveSession(ctx context.Context, sess session.Session) (session.Session, error) {
	saved, err := w.client.SaveSession(ctx, w.workspaceID(), wire.SessionToProto(sess))
	if err != nil {
		return session.Session{}, err
	}
	return protoToSession(*saved), nil
}

func (w *ClientWorkspace) SessionRename(ctx context.Context, sessionID, title string) (session.Session, error) {
	renamed, err := w.client.RenameSession(ctx, w.workspaceID(), sessionID, title)
	if err != nil {
		return session.Session{}, err
	}
	return protoToSession(*renamed), nil
}

func (w *ClientWorkspace) DeleteSession(ctx context.Context, sessionID string) error {
	return w.client.DeleteSession(ctx, w.workspaceID(), sessionID)
}

func (w *ClientWorkspace) CreateAgentToolSessionID(messageID, toolCallID string) string {
	return fmt.Sprintf("%s$$%s", messageID, toolCallID)
}

func (w *ClientWorkspace) ParseAgentToolSessionID(sessionID string) (string, string, bool) {
	parts := strings.Split(sessionID, "$$")
	if len(parts) != 2 {
		return "", "", false
	}
	return parts[0], parts[1], true
}

func (w *ClientWorkspace) ListChildSessions(ctx context.Context, parentID string) ([]session.Session, error) {
	list, err := w.client.ListChildSessions(ctx, w.workspaceID(), parentID)
	if err != nil {
		return nil, err
	}
	out := make([]session.Session, len(list))
	for i, s := range list {
		out[i] = protoToSession(s)
	}
	return out, nil
}

// SetCurrentSession reports the session this client is currently
// viewing to the server. Empty sessionID clears the entry. The report
// scopes the client's event stream: permission and question prompts
// are only delivered to clients viewing the session that raised them.
// Errors are propagated to the caller; the TUI logs and ignores them
// since the presence record is best-effort, not correctness-critical
// state.
func (w *ClientWorkspace) SetCurrentSession(ctx context.Context, sessionID string) error {
	w.herdrClient.SetSessionID(sessionID)
	w.mu.Lock()
	w.lastSession = sessionID
	w.mu.Unlock()
	return w.client.SetCurrentSession(ctx, w.workspaceID(), sessionID)
}

// RoutesChannelEvents reports true: the server backend injects each
// channel event exactly once (see backend.startChannelRouter), so this
// client must not inject on EventChannelMessage — with several clients
// attached, per-client injection would run the same event multiple
// times, and it would never run with zero clients attached.
func (w *ClientWorkspace) RoutesChannelEvents() bool { return true }

// -- Messages --

func (w *ClientWorkspace) ListMessages(ctx context.Context, sessionID string) ([]message.Message, error) {
	msgs, err := w.client.ListMessages(ctx, w.workspaceID(), sessionID)
	if err != nil {
		return nil, err
	}
	return protoToMessages(msgs), nil
}

func (w *ClientWorkspace) ListUserMessages(ctx context.Context, sessionID string) ([]message.Message, error) {
	msgs, err := w.client.ListUserMessages(ctx, w.workspaceID(), sessionID)
	if err != nil {
		return nil, err
	}
	return protoToMessages(msgs), nil
}

func (w *ClientWorkspace) ListAllUserMessages(ctx context.Context) ([]message.Message, error) {
	msgs, err := w.client.ListAllUserMessages(ctx, w.workspaceID())
	if err != nil {
		return nil, err
	}
	return protoToMessages(msgs), nil
}

// -- Agent --

func (w *ClientWorkspace) AgentRun(ctx context.Context, sessionID, prompt string, attachments ...message.Attachment) error {
	// The interactive TUI matches notify.RunComplete by session, not
	// RunID, so passing an empty RunID is correct here: it skips the
	// correlator stamping path without functional consequences.
	return agentErr(w.client.SendMessage(ctx, w.workspaceID(), sessionID, "", prompt, attachments...))
}

// AgentRunChannel is unreachable in client/server mode: the TUI skips
// local injection when the workspace routes channel events itself, so
// the server's injection path owns every channel-originated turn.
// Returning an error rather than sending the channel over the wire
// keeps the channel binding of a run server-side only — a client must
// not be able to mark its own turn as channel-originated.
func (w *ClientWorkspace) AgentRunChannel(ctx context.Context, channel, sessionID, prompt string, attachments ...message.Attachment) error {
	return errors.New("channel-originated runs are injected server-side in client/server mode")
}

func (w *ClientWorkspace) AgentRunShellCommand(ctx context.Context, sessionID, command string, termWidth int, _ func(string), _ bool) (proto.ShellCommandResponse, error) {
	return w.client.RunShellCommand(ctx, w.workspaceID(), sessionID, command, termWidth)
}

// agentOpTimeout bounds the agent and permission calls whose workspace
// methods take no context: they answer on the UI's Update goroutine, and the
// client SDK sets no request timeout of its own, so a stalled server would
// hang the UI forever. A var, not a const, so tests can shrink it.
var agentOpTimeout = 30 * time.Second

func agentOpContext() (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.Background(), agentOpTimeout)
}

func (w *ClientWorkspace) AgentCancel(sessionID string) {
	ctx, cancel := agentOpContext()
	defer cancel()
	_ = w.client.CancelAgentSession(ctx, w.workspaceID(), sessionID)
}

func (w *ClientWorkspace) AgentIsBusy() bool {
	ctx, cancel := agentOpContext()
	defer cancel()
	info, err := w.client.GetAgentInfo(ctx, w.workspaceID())
	if err != nil {
		return false
	}
	return info.IsBusy
}

func (w *ClientWorkspace) AgentIsSessionBusy(sessionID string) bool {
	ctx, cancel := agentOpContext()
	defer cancel()
	info, err := w.client.GetAgentSessionInfo(ctx, w.workspaceID(), sessionID)
	if err != nil {
		return false
	}
	return info.IsBusy
}

func (w *ClientWorkspace) AgentModel() AgentModel {
	ctx, cancel := agentOpContext()
	defer cancel()
	info, err := w.client.GetAgentInfo(ctx, w.workspaceID())
	if err != nil {
		return AgentModel{}
	}
	return AgentModel{
		CatwalkCfg: info.Model,
		ModelCfg:   info.ModelCfg,
	}
}

func (w *ClientWorkspace) AgentIsReady() bool {
	return w.AgentReadyErr() == nil
}

func (w *ClientWorkspace) AgentReadyErr() error {
	ctx, cancel := agentOpContext()
	defer cancel()
	info, err := w.client.GetAgentInfo(ctx, w.workspaceID())
	if err != nil {
		if errors.Is(err, client.ErrNotFound) {
			// The server answered, it just does not know this workspace
			// any more. The subscription loop is already re-registering;
			// saying "lost connection" here would be plainly wrong.
			return ErrWorkspaceGone
		}
		// The workspace/server could not be reached. This is distinct
		// from an initialized-but-not-ready agent: the server may have
		// torn the workspace down or restarted underneath us.
		return fmt.Errorf("%w: %v", ErrServerUnreachable, err)
	}
	if !info.IsReady {
		return ErrAgentNotInitialized
	}
	return nil
}

func (w *ClientWorkspace) AgentQueuedPrompts(sessionID string) int {
	count, err := w.client.GetAgentSessionQueuedPrompts(context.Background(), w.workspaceID(), sessionID)
	if err != nil {
		return 0
	}
	return count
}

func (w *ClientWorkspace) AgentQueuedPromptsList(sessionID string) []string {
	prompts, err := w.client.GetAgentSessionQueuedPromptsList(context.Background(), w.workspaceID(), sessionID)
	if err != nil {
		return nil
	}
	return prompts
}

func (w *ClientWorkspace) AgentClearQueue(sessionID string) {
	_ = w.client.ClearAgentSessionQueuedPrompts(context.Background(), w.workspaceID(), sessionID)
}

func (w *ClientWorkspace) AgentSetMain(agentID string) error {
	if err := w.client.SetMainAgent(context.Background(), w.workspaceID(), agentID); err != nil {
		return err
	}
	w.mu.Lock()
	w.mainAgent = agentID
	w.mu.Unlock()
	return nil
}

func (w *ClientWorkspace) AgentSummarize(ctx context.Context, sessionID string) error {
	return agentErr(w.client.AgentSummarizeSession(ctx, w.workspaceID(), sessionID))
}

func (w *ClientWorkspace) AgentAsk(ctx context.Context, sessionID, question string) (string, error) {
	answer, err := w.client.AgentAskSession(ctx, w.workspaceID(), sessionID, question)
	return answer, agentErr(err)
}

func (w *ClientWorkspace) AgentAddNote(ctx context.Context, sessionID, text string) error {
	return agentErr(w.client.AgentAddNote(ctx, w.workspaceID(), sessionID, text))
}

func (w *ClientWorkspace) UpdateAgentModel(ctx context.Context) error {
	return agentErr(w.client.UpdateAgent(ctx, w.workspaceID()))
}

// agentErr restores workspace.ErrAgentNotInitialized from the server's
// code, so both workspaces fail the same way.
func agentErr(err error) error {
	if errors.Is(err, client.ErrAgentNotInitialized) {
		return fmt.Errorf("%w: %w", ErrAgentNotInitialized, err)
	}
	return err
}

func (w *ClientWorkspace) InitCoderAgent(ctx context.Context) error {
	return w.client.InitiateAgentProcessing(ctx, w.workspaceID(), true)
}

func (w *ClientWorkspace) InitCoderAgentNonInteractive(ctx context.Context) error {
	return w.client.InitiateAgentProcessing(ctx, w.workspaceID(), false)
}

func (w *ClientWorkspace) GetDefaultSmallModel(providerID string) config.SelectedModel {
	model, err := w.client.GetDefaultSmallModel(context.Background(), w.workspaceID(), providerID)
	if err != nil {
		return config.SelectedModel{}
	}
	return *model
}

// -- Permissions --

// PermissionGrant grants a permission request once. Like the other
// answers, it leaves the params out of the request it sends back: the
// server resolves a request by its ID and never reads them, and older
// servers reject an MCP tool's params, which are a JSON string, so
// sending them would lose the answer. The error reports an answer that
// never reached the server, which leaves the request pending.
func (w *ClientWorkspace) PermissionGrant(perm permission.PermissionRequest) (bool, error) {
	ctx, cancel := agentOpContext()
	defer cancel()
	return w.client.GrantPermission(ctx, w.workspaceID(), proto.PermissionGrant{
		Permission: proto.PermissionRequest{
			ID:          perm.ID,
			SessionID:   perm.SessionID,
			ToolCallID:  perm.ToolCallID,
			ToolName:    perm.ToolName,
			Description: perm.Description,
			Action:      perm.Action,
			Path:        perm.Path,
		},
		Action: proto.PermissionAllow,
	})
}

func (w *ClientWorkspace) PermissionGrantPersistent(perm permission.PermissionRequest) (bool, error) {
	ctx, cancel := agentOpContext()
	defer cancel()
	return w.client.GrantPermission(ctx, w.workspaceID(), proto.PermissionGrant{
		Permission: proto.PermissionRequest{
			ID:          perm.ID,
			SessionID:   perm.SessionID,
			ToolCallID:  perm.ToolCallID,
			ToolName:    perm.ToolName,
			Description: perm.Description,
			Action:      perm.Action,
			Path:        perm.Path,
		},
		Action: proto.PermissionAllowForSession,
	})
}

func (w *ClientWorkspace) PermissionDeny(perm permission.PermissionRequest) (bool, error) {
	ctx, cancel := agentOpContext()
	defer cancel()
	return w.client.GrantPermission(ctx, w.workspaceID(), proto.PermissionGrant{
		Permission: proto.PermissionRequest{
			ID:          perm.ID,
			SessionID:   perm.SessionID,
			ToolCallID:  perm.ToolCallID,
			ToolName:    perm.ToolName,
			Description: perm.Description,
			Action:      perm.Action,
			Path:        perm.Path,
		},
		Action: proto.PermissionDeny,
	})
}

func (w *ClientWorkspace) PermissionMode() permission.PermissionMode {
	return proto.ProtoModeToPermission(w.cached().PermissionMode)
}

func (w *ClientWorkspace) PermissionSetMode(mode permission.PermissionMode) {
	ctx, cancel := agentOpContext()
	defer cancel()
	_ = w.client.SetPermissionMode(ctx, w.workspaceID(), proto.PermissionModeToProto(mode))
}

// -- Host context --

func (w *ClientWorkspace) HostContext(ctx context.Context) (proto.HostContext, error) {
	return w.client.GetHostContext(ctx, w.workspaceID())
}

// -- Questions --

// QuestionAnswer submits answers for a question via the client SDK.
func (w *ClientWorkspace) QuestionAnswer(batchID string, responses []question.Answer) bool {
	protoResp := proto.QuestionAnswer{
		BatchRequestID: batchID,
		Responses:      make([]proto.QuestionResponse, len(responses)),
	}
	for i, r := range responses {
		protoResp.Responses[i] = proto.QuestionResponse{
			QuestionID:  r.QuestionID,
			SelectedIDs: r.SelectedIDs,
			FillInText:  r.FillInText,
			Yes:         r.Yes,
			Notes:       r.Notes,
		}
	}
	resolved, err := w.client.AnswerQuestionBatch(context.Background(), w.workspaceID(), protoResp)
	if err != nil {
		slog.Error("Failed to answer question", "error", err)
		return false
	}
	return resolved
}

// QuestionCancel cancels the pending question via the client SDK.
func (w *ClientWorkspace) QuestionCancel(batchID string) bool {
	cancelled, err := w.client.CancelQuestionBatch(context.Background(), w.workspaceID(), batchID)
	if err != nil {
		slog.Error("Failed to cancel question", "error", err)
		return false
	}
	return cancelled
}

// -- Pinentry --

// PinentryRespond submits the secret for a pending integrated pinentry
// prompt via the client SDK.
func (w *ClientWorkspace) PinentryRespond(id, secret string) bool {
	resolved, err := w.client.AnswerPinentry(context.Background(), w.workspaceID(), proto.PinentryAnswer{
		RequestID: id,
		Secret:    secret,
	})
	if err != nil {
		slog.Error("Failed to answer pinentry prompt", "error", err)
		return false
	}
	return resolved
}

// PinentryCancel dismisses a pending integrated pinentry prompt via the
// client SDK.
func (w *ClientWorkspace) PinentryCancel(id string) bool {
	cancelled, err := w.client.CancelPinentry(context.Background(), w.workspaceID(), proto.PinentryCancel{
		RequestID: id,
	})
	if err != nil {
		slog.Error("Failed to cancel pinentry prompt", "error", err)
		return false
	}
	return cancelled
}

// -- SSH prompts --

// SSHRespond submits the secret for a pending integrated SSH prompt via
// the client SDK. Confirmations answer "yes".
func (w *ClientWorkspace) SSHRespond(id, secret string) bool {
	resolved, err := w.client.AnswerSSH(context.Background(), w.workspaceID(), proto.SSHAnswer{
		RequestID: id,
		Secret:    secret,
	})
	if err != nil {
		slog.Error("Failed to answer ssh prompt", "error", err)
		return false
	}
	return resolved
}

// SSHCancel dismisses a pending integrated SSH prompt via the client
// SDK.
func (w *ClientWorkspace) SSHCancel(id string) bool {
	cancelled, err := w.client.CancelSSH(context.Background(), w.workspaceID(), proto.SSHCancel{
		RequestID: id,
	})
	if err != nil {
		slog.Error("Failed to cancel ssh prompt", "error", err)
		return false
	}
	return cancelled
}

// -- FileTracker --

func (w *ClientWorkspace) FileTrackerRecordRead(ctx context.Context, sessionID, path string) {
	_ = w.client.FileTrackerRecordRead(ctx, w.workspaceID(), sessionID, path)
}

func (w *ClientWorkspace) FileTrackerLastReadTime(ctx context.Context, sessionID, path string) time.Time {
	t, err := w.client.FileTrackerLastReadTime(ctx, w.workspaceID(), sessionID, path)
	if err != nil {
		return time.Time{}
	}
	return t
}

func (w *ClientWorkspace) FileTrackerListReadFiles(ctx context.Context, sessionID string) ([]string, error) {
	return w.client.FileTrackerListReadFiles(ctx, w.workspaceID(), sessionID)
}

// -- History --

func (w *ClientWorkspace) ListSessionHistory(ctx context.Context, sessionID string) ([]history.File, error) {
	files, err := w.client.ListSessionHistoryFiles(ctx, w.workspaceID(), sessionID)
	if err != nil {
		return nil, err
	}
	return protoToFiles(files), nil
}

func (w *ClientWorkspace) ListSessionHistoryMeta(ctx context.Context, sessionID string) ([]history.FileMeta, error) {
	metas, err := w.client.ListSessionHistoryMeta(ctx, w.workspaceID(), sessionID)
	if err != nil {
		return nil, err
	}
	return protoToFileMetas(metas), nil
}

func (w *ClientWorkspace) GetHistoryVersion(ctx context.Context, id string) (history.File, error) {
	file, err := w.client.GetHistoryFile(ctx, w.workspaceID(), id)
	if err != nil {
		return history.File{}, err
	}
	return protoToFile(file), nil
}

// -- LSP --

func (w *ClientWorkspace) LSPStart(ctx context.Context, path string) {
	_ = w.client.LSPStart(ctx, w.workspaceID(), path)
}

func (w *ClientWorkspace) LSPStopAll(ctx context.Context) {
	_ = w.client.LSPStopAll(ctx, w.workspaceID())
}

func (w *ClientWorkspace) LSPGetStates() map[string]LSPClientInfo {
	states, err := w.client.GetLSPs(context.Background(), w.workspaceID())
	if err != nil {
		return nil
	}
	result := make(map[string]LSPClientInfo, len(states))
	for k, v := range states {
		result[k] = LSPClientInfo{
			Name:            v.Name,
			State:           v.State,
			Error:           v.Error,
			DiagnosticCount: v.DiagnosticCount,
			ConnectedAt:     v.ConnectedAt,
		}
	}
	return result
}

func (w *ClientWorkspace) LSPGetDiagnosticCounts(name string) lsp.DiagnosticCounts {
	diags, err := w.client.GetLSPDiagnostics(context.Background(), w.workspaceID(), name)
	if err != nil {
		return lsp.DiagnosticCounts{}
	}
	var counts lsp.DiagnosticCounts
	for _, fileDiags := range diags {
		for _, d := range fileDiags {
			countSeverity(&counts, d.Severity)
		}
	}
	return counts
}

// LSPDiagnosticsByFile asks the server for every client's per-file
// counts in one call. When that call fails for any reason (an older
// server without the route, a transient error), fall back to asking
// each server, leaving out the ones that fail. Every failure is
// logged.
func (w *ClientWorkspace) LSPDiagnosticsByFile(ctx context.Context) map[string]lsp.DiagnosticCounts {
	out := map[string]lsp.DiagnosticCounts{}
	byFile, err := w.client.GetLSPDiagnosticsByFile(ctx, w.workspaceID())
	if err == nil {
		for path, counts := range byFile {
			out[path] = lsp.DiagnosticCounts{
				Error:       counts.Error,
				Warning:     counts.Warning,
				Information: counts.Information,
				Hint:        counts.Hint,
			}
		}
		return out
	}

	slog.Debug("Batch diagnostics failed, asking each server", "error", err)
	states, err := w.client.GetLSPs(ctx, w.workspaceID())
	if err != nil {
		slog.Debug("LSP list failed", "error", err)
		return out
	}
	for name := range states {
		diags, err := w.client.GetLSPDiagnostics(ctx, w.workspaceID(), name)
		if err != nil {
			slog.Debug("LSP diagnostics failed", "lsp", name, "error", err)
			continue
		}
		lsp.CountByFile(out, diags)
	}
	return out
}

// -- Team --

func (w *ClientWorkspace) TeamSendMessage(ctx context.Context, sessionID, member, text string) error {
	return mapTeamError(w.client.TeamSendMessage(ctx, w.workspaceID(), sessionID, member, text))
}

func (w *ClientWorkspace) TeamInterrupt(ctx context.Context, sessionID, member string) error {
	return mapTeamError(w.client.TeamInterrupt(ctx, w.workspaceID(), sessionID, member))
}

// mapTeamError restores the error identity the server attached to a Team
// action failure. Errors without a wire code pass through unchanged.
func mapTeamError(err error) error {
	if err == nil {
		return nil
	}
	var apiErr *client.TeamError
	if !errors.As(err, &apiErr) {
		return err
	}
	switch apiErr.Code {
	case proto.TeamCodeDisabled:
		return agent.ErrAgentTeamsDisabled
	case proto.TeamCodeAgentNotInitialized:
		return ErrAgentNotInitialized
	}
	return &agentteam.Error{Code: apiErr.Code, Message: apiErr.Message}
}

// -- Config (read-only) --

func (w *ClientWorkspace) Config() *config.Config {
	return w.cached().Config
}

func (w *ClientWorkspace) WorkingDir() string {
	return w.cached().Path
}

// GitBranch asks the server for the branch checked out in the workspace's
// working directory. Callers keep this off the render path; the TUI polls it
// on a ticker and renders from its own state.
func (w *ClientWorkspace) GitBranch(ctx context.Context) (string, error) {
	return w.client.GitBranch(ctx, w.workspaceID())
}

func (w *ClientWorkspace) Resolver() config.VariableResolver {
	return config.IdentityResolver()
}

// -- Config mutations --

func (w *ClientWorkspace) UpdatePreferredModel(scope config.Scope, modelType config.SelectedModelType, model config.SelectedModel) error {
	err := w.client.UpdatePreferredModel(context.Background(), w.workspaceID(), scope, modelType, model)
	if err == nil {
		w.refreshWorkspace()
	}
	return err
}

func (w *ClientWorkspace) SetCompactMode(scope config.Scope, enabled bool) error {
	err := w.client.SetCompactMode(context.Background(), w.workspaceID(), scope, enabled)
	if err == nil {
		w.refreshWorkspace()
	}
	return err
}

func (w *ClientWorkspace) SetProviderAPIKey(scope config.Scope, providerID string, apiKey any) error {
	err := w.client.SetProviderAPIKey(context.Background(), w.workspaceID(), scope, providerID, apiKey)
	if err == nil {
		w.refreshWorkspace()
	}
	return err
}

func (w *ClientWorkspace) SetConfigField(scope config.Scope, key string, value any) error {
	err := w.client.SetConfigField(context.Background(), w.workspaceID(), scope, key, value)
	if err == nil {
		w.refreshWorkspace()
	}
	return err
}

func (w *ClientWorkspace) SetConfigFields(scope config.Scope, fields map[string]any) error {
	for key, value := range fields {
		if err := w.SetConfigField(scope, key, value); err != nil {
			return err
		}
	}
	return nil
}

func (w *ClientWorkspace) RemoveConfigField(scope config.Scope, key string) error {
	err := w.client.RemoveConfigField(context.Background(), w.workspaceID(), scope, key)
	if err == nil {
		w.refreshWorkspace()
	}
	return err
}

func (w *ClientWorkspace) ImportCopilot() (*oauth.Token, bool) {
	token, ok, err := w.client.ImportCopilot(context.Background(), w.workspaceID())
	if err != nil {
		return nil, false
	}
	if ok {
		w.refreshWorkspace()
	}
	return token, ok
}

func (w *ClientWorkspace) RefreshOAuthToken(ctx context.Context, scope config.Scope, providerID string) error {
	err := w.client.RefreshOAuthToken(ctx, w.workspaceID(), scope, providerID)
	if err == nil {
		w.refreshWorkspace()
	}
	return err
}

// -- Project lifecycle --

func (w *ClientWorkspace) ProjectNeedsInitialization() (bool, error) {
	return w.client.ProjectNeedsInitialization(context.Background(), w.workspaceID())
}

func (w *ClientWorkspace) MarkProjectInitialized() error {
	return w.client.MarkProjectInitialized(context.Background(), w.workspaceID())
}

func (w *ClientWorkspace) InitializePrompt() (string, error) {
	return w.client.GetInitializePrompt(context.Background(), w.workspaceID())
}

func (w *ClientWorkspace) ListSkills(ctx context.Context) ([]skills.CatalogEntry, error) {
	entries, err := w.client.ListSkills(ctx, w.workspaceID())
	if err != nil {
		return nil, skillsErr(err)
	}
	return catalogEntries(entries), nil
}

// ListAllSkills returns every discovered skill, including the ones the
// config or this repository disabled.
func (w *ClientWorkspace) ListAllSkills(ctx context.Context) ([]skills.CatalogEntry, error) {
	entries, err := w.client.ListAllSkills(ctx, w.workspaceID())
	if err != nil {
		return nil, skillsErr(err)
	}
	return catalogEntries(entries), nil
}

// skillsErr maps a skills call failure to the workspace's link state so
// the gateway answers 503 while the link recovers. An unsupported route
// is not a lost link: the server answered, it just predates the route,
// and callers fall back to the visible skill set. A cancelled caller also
// fails inside a url.Error, but the link is healthy, so it stays as is.
func skillsErr(err error) error {
	switch {
	case err == nil:
		return nil
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		return err
	case errors.Is(err, client.ErrUnsupported):
		return err
	case errors.Is(err, client.ErrNotFound):
		return fmt.Errorf("%w: %w", ErrWorkspaceGone, err)
	case errors.Is(err, client.ErrServerShuttingDown), isTransportErr(err):
		return fmt.Errorf("%w: %w", ErrServerUnreachable, err)
	}
	return err
}

// isTransportErr reports whether err means the request never got an
// answer, as opposed to the server answering with a failure. The HTTP
// client wraps every round-trip failure in a url.Error.
func isTransportErr(err error) bool {
	var urlErr *url.Error
	return errors.As(err, &urlErr)
}

// catalogEntries converts the server's skill list back to the catalog the
// frontends consume.
func catalogEntries(entries []proto.SkillInfo) []skills.CatalogEntry {
	result := make([]skills.CatalogEntry, len(entries))
	for i, entry := range entries {
		result[i] = skills.CatalogEntry{
			ID:            entry.ID,
			Name:          entry.Name,
			Description:   entry.Description,
			Label:         entry.Label,
			Source:        skills.SourceType(entry.Source),
			UserInvocable: entry.UserInvocable,
		}
	}
	return result
}

func (w *ClientWorkspace) ReloadSkills(ctx context.Context) error {
	return w.client.ReloadSkills(ctx, w.workspaceID())
}

func (w *ClientWorkspace) ReloadConfig(ctx context.Context) error {
	err := w.client.ReloadConfig(ctx, w.workspaceID())
	if errors.Is(err, client.ErrConfigReloadBusy) {
		// The frontends match the in-process error, so a busy server reads
		// the same as a busy local agent.
		return fmt.Errorf("%w: %w", app.ErrConfigReloadBusy, err)
	}
	return err
}

func (w *ClientWorkspace) ReadSkill(ctx context.Context, skillID string) ([]byte, skills.SkillReadResult, error) {
	resp, err := w.client.ReadSkill(ctx, w.workspaceID(), skillID)
	if err != nil {
		return nil, skills.SkillReadResult{}, err
	}
	return resp.Content, skills.SkillReadResult{
		Name:        resp.Result.Name,
		Description: resp.Result.Description,
		Source:      skills.SourceType(resp.Result.Source),
		Builtin:     resp.Result.Builtin,
	}, nil
}

// -- MCP operations --

// mcpStatesTimeout bounds a single MCP state probe. The client SDK sets no
// request timeout of its own, and the UI serializes refreshes behind an
// in-flight flag: without a deadline a hung request would wedge that flag
// forever, queueing every later refresh behind it and silently freezing the
// MCP sidebar. A var, not a const, so tests can shrink it.
var mcpStatesTimeout = 10 * time.Second

func (w *ClientWorkspace) MCPGetStates() map[string]mcp.ClientInfo {
	ctx, cancel := context.WithTimeout(context.Background(), mcpStatesTimeout)
	defer cancel()
	states, err := w.client.MCPGetStates(ctx, w.workspaceID())
	if err != nil {
		slog.Warn("Failed to fetch MCP states", "error", err)
		return nil
	}
	result := make(map[string]mcp.ClientInfo, len(states))
	for k, v := range states {
		result[k] = mcp.ClientInfo{
			Name:  v.Name,
			State: mcp.State(v.State),
			Error: v.Error,
			Counts: mcp.Counts{
				Tools:     v.ToolCount,
				Prompts:   v.PromptCount,
				Resources: v.ResourceCount,
			},
			ConnectedAt:    v.ConnectedAt,
			Channel:        v.Channel,
			ChannelOptIn:   v.ChannelOptIn,
			ChannelCapable: v.ChannelCapable,
		}
	}
	return result
}

func (w *ClientWorkspace) MCPRefreshPrompts(ctx context.Context, name string) {
	_ = w.client.MCPRefreshPrompts(ctx, w.workspaceID(), name)
}

func (w *ClientWorkspace) MCPRefreshResources(ctx context.Context, name string) {
	_ = w.client.MCPRefreshResources(ctx, w.workspaceID(), name)
}

func (w *ClientWorkspace) RefreshMCPTools(ctx context.Context, name string) {
	_ = w.client.RefreshMCPTools(ctx, w.workspaceID(), name)
}

func (w *ClientWorkspace) ReadMCPResource(ctx context.Context, name, uri string) ([]MCPResourceContents, error) {
	contents, err := w.client.ReadMCPResource(ctx, w.workspaceID(), name, uri)
	if err != nil {
		return nil, err
	}
	result := make([]MCPResourceContents, len(contents))
	for i, c := range contents {
		result[i] = MCPResourceContents{
			URI:      c.URI,
			MIMEType: c.MIMEType,
			Text:     c.Text,
			Blob:     c.Blob,
		}
	}
	return result, nil
}

func (w *ClientWorkspace) ListMCPPrompts(ctx context.Context) ([]commands.MCPPrompt, error) {
	prompts, err := w.client.ListMCPPrompts(ctx, w.workspaceID())
	if err != nil {
		return nil, err
	}
	result := make([]commands.MCPPrompt, len(prompts))
	for i, prompt := range prompts {
		arguments := make([]commands.Argument, len(prompt.Arguments))
		for j, argument := range prompt.Arguments {
			arguments[j] = commands.Argument{
				ID:          argument.ID,
				Title:       argument.Title,
				Description: argument.Description,
				Required:    argument.Required,
			}
		}
		result[i] = commands.MCPPrompt{
			ID:          prompt.ID,
			Title:       prompt.Title,
			Description: prompt.Description,
			PromptID:    prompt.PromptID,
			ClientID:    prompt.ClientID,
			Arguments:   arguments,
		}
	}
	return result, nil
}

func (w *ClientWorkspace) GetMCPPrompt(clientID, promptID string, args map[string]string) (string, error) {
	return w.client.GetMCPPrompt(context.Background(), w.workspaceID(), clientID, promptID, args)
}

func (w *ClientWorkspace) EnableDockerMCP(ctx context.Context) error {
	return w.client.EnableDockerMCP(ctx, w.workspaceID())
}

func (w *ClientWorkspace) DisableDockerMCP() error {
	return w.client.DisableDockerMCP(context.Background(), w.workspaceID())
}

func (w *ClientWorkspace) MCPServersDisabled(ctx context.Context) ([]string, error) {
	return w.client.MCPServersDisabled(ctx, w.workspaceID())
}

func (w *ClientWorkspace) MCPServersEnabled(ctx context.Context) ([]string, error) {
	return w.client.MCPServersEnabled(ctx, w.workspaceID())
}

func (w *ClientWorkspace) MCPSetServerDisabled(ctx context.Context, name string, disabled bool) error {
	return w.client.SetMCPServerDisabled(ctx, w.workspaceID(), name, disabled)
}

func (w *ClientWorkspace) MCPSetServerConfigDisabled(ctx context.Context, name string, disabled bool) error {
	return w.client.SetMCPServerConfigDisabled(ctx, w.workspaceID(), name, disabled)
}

func (w *ClientWorkspace) SkillsDisabled(ctx context.Context) ([]string, error) {
	return w.client.SkillsDisabled(ctx, w.workspaceID())
}

func (w *ClientWorkspace) SkillSetDisabled(ctx context.Context, name string, disabled bool) error {
	return w.client.SetSkillDisabled(ctx, w.workspaceID(), name, disabled)
}

func (w *ClientWorkspace) SkillsEnabled(ctx context.Context) ([]string, error) {
	return w.client.SkillsEnabled(ctx, w.workspaceID())
}

func (w *ClientWorkspace) SkillSetConfigDisabled(ctx context.Context, name string, disabled bool) error {
	return w.client.SetSkillConfigDisabled(ctx, w.workspaceID(), name, disabled)
}

func (w *ClientWorkspace) MCPStartServer(ctx context.Context, name string) error {
	return w.client.StartMCPServer(ctx, w.workspaceID(), name)
}

func (w *ClientWorkspace) MCPAuthenticate(ctx context.Context, name string) error {
	// The server suppresses its own browser open for this flow; the client
	// polls the auth URL and opens it locally so the user authorizes on
	// their own machine. The OAuth callback listener runs on the server
	// (localhost ports shared when server and client are co-located).
	authErr := make(chan error, 1)
	go func() {
		authErr <- w.client.MCPAuthenticate(ctx, w.workspaceID(), name)
	}()

	// Poll for the authorization URL so we can open it in the local
	// browser as soon as the flow generates one.
	var opened bool
	ticker := time.NewTicker(200 * time.Millisecond)
	defer ticker.Stop()

	for {
		select {
		case err := <-authErr:
			return err
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
			if opened {
				continue
			}
			if u := w.MCPAuthURL(name); u != "" {
				if err := internalbrowser.OpenURL(u); err != nil {
					slog.Warn("Failed to open MCP OAuth URL in browser", "error", err)
				}
				opened = true
			}
		}
	}
}

func (w *ClientWorkspace) MCPPendingAuth() []mcp.PendingAuthServer {
	pending, err := w.client.MCPPendingAuth(context.Background(), w.workspaceID())
	if err != nil {
		slog.Warn("Failed to fetch MCP pending auth", "error", err)
		return nil
	}
	result := make([]mcp.PendingAuthServer, len(pending))
	for i, p := range pending {
		result[i] = mcp.PendingAuthServer{Name: p.Name, URL: p.URL}
	}
	return result
}

func (w *ClientWorkspace) MCPAuthURL(name string) string {
	// The server's in-progress authorization URL is exposed through the
	// pending-auth list while the flow runs; a server in StateNeedsAuth
	// paired with an active flow reports its URL here. Poll the server
	// for the in-flight URL.
	u, err := w.client.MCPAuthURL(context.Background(), w.workspaceID(), name)
	if err != nil {
		return ""
	}
	return u
}

// -- Lifecycle --

func (w *ClientWorkspace) Subscribe(program *tea.Program) {
	defer log.RecoverPanic("ClientWorkspace.Subscribe", func() {
		slog.Info("TUI subscription panic: attempting graceful shutdown")
		program.Quit()
	})

	w.runSubscription(program.Send)
}

// maxRecoveryEscalate is the number of consecutive failed recovery
// attempts (re-registering the workspace or restarting the server) after
// which the loop tells the UI the connection looks unrecoverable. It keeps
// retrying regardless: a hard stop would strand a user whose server comes
// back a minute later, and Shutdown can always cancel it.
const maxRecoveryEscalate = 20

// recoveryCreateTimeout bounds a single re-registration attempt. It is
// generous because workspace startup is slow (config, database, LSP, MCP);
// it exists only so an unresponsive server cannot pin the subscription
// goroutine indefinitely, and the loop simply retries when it trips.
// A var, not a const, so tests can shrink it.
var recoveryCreateTimeout = 30 * time.Second

// runSubscription subscribes to the workspace event stream and forwards
// translated events to send, reconnecting with capped exponential
// backoff whenever the stream drops. It returns only when the
// subscription context is cancelled (via Shutdown). Split out from
// Subscribe so it can be tested without a real *tea.Program.
//
// Some failures need more than a retry. A 404 means the server no longer
// knows this workspace, so resubscribing with the same ID can never
// succeed and the loop re-registers instead. When nothing listens on the
// server's address at all, the server died and no retry can reach it, so
// the loop has the respawn hook start a new one, which then answers with
// that 404. And any stream that closes loses whatever was published while
// the client was away, so every re-established stream — even one that
// reconnects on the first try — re-asserts the client's session and asks
// the UI to resync.
func (w *ClientWorkspace) runSubscription(send func(tea.Msg)) {
	w.subStarted.Store(true)
	defer close(w.subDone)

	backoff := sseReconnectInitialBackoff
	degraded := false
	recoveryFailures := 0
	// versionWarning is the server version warning last shown, so a
	// server is not reported again on every reconnect.
	versionWarning := ""
	markDegraded := func(err error, stuck bool) {
		if degraded && !stuck {
			return
		}
		degraded = true
		send(ConnectionEvent{State: ConnectionDegraded, Err: err, Stuck: stuck})
	}
	recoveryFailed := func(err error) {
		recoveryFailures++
		if recoveryFailures == maxRecoveryEscalate {
			markDegraded(err, true)
		}
	}

	for {
		if w.subCtx.Err() != nil {
			return
		}

		evc, err := w.client.SubscribeEvents(w.subCtx, w.workspaceID())
		if err != nil {
			if w.subCtx.Err() != nil {
				return
			}
			markDegraded(err, false)
			if !errors.Is(err, client.ErrNotFound) {
				slog.Error("Failed to subscribe to workspace events; retrying",
					"error", err, "retry_in", backoff)
				if w.respawnServer != nil && server.IsStaleSocketErr(err) {
					// The server died: bring up the one the retry will reach.
					if err := w.respawnServer(w.subCtx); err != nil && w.subCtx.Err() == nil {
						slog.Error("Failed to restart the crush server", "error", err)
						recoveryFailed(fmt.Errorf("%w: %v", ErrServerUnreachable, err))
					}
				}
			} else if w.recoverWorkspace() == nil {
				// Re-registered: resubscribe immediately under the fresh
				// workspace ID.
				backoff = sseReconnectInitialBackoff
				continue
			} else if w.subCtx.Err() == nil {
				recoveryFailed(ErrWorkspaceGone)
			}
			if !w.sleepOrDone(backoff) {
				return
			}
			backoff = min(backoff*2, sseReconnectMaxBackoff)
			continue
		}

		if degraded {
			degraded = false
			recoveryFailures = 0
			w.afterReconnect(send)
		}
		// Recovery may have re-created the workspace on another server,
		// so check the version on every attach. It goes after the
		// reconnect notice so that notice does not replace it.
		if msg := ServerVersionWarning(w.cached().Version); msg != versionWarning {
			versionWarning = msg
			if msg != "" {
				send(util.InfoMsg{Type: util.InfoTypeWarn, Msg: msg, TTL: 10 * time.Second})
			}
		}
		backoff = sseReconnectInitialBackoff
		w.consumeEvents(evc, send)

		// The event channel closed: the server restarted, the stream was
		// interrupted, or the workspace briefly went away. Reconnect
		// after a short delay instead of leaving the TUI permanently
		// orphaned, which is what surfaced as a stuck "coder agent is
		// offline".
		if w.subCtx.Err() != nil {
			return
		}
		markDegraded(ErrStreamClosed, false)
		slog.Warn("Workspace event stream closed; reconnecting", "retry_in", backoff)
		if !w.sleepOrDone(backoff) {
			return
		}
		backoff = min(backoff*2, sseReconnectMaxBackoff)
	}
}

// recoverWorkspace re-registers the workspace after the server reported it
// gone: it re-creates it from the cached snapshot (the server's own view of
// path, data dir, flags and env), adopts the new ID, and re-initializes the
// coder agent when the config is ready, mirroring the startup handshake,
// before switching it back to the main agent this client chose. The
// server's path dedupe means this either rejoins a live sibling workspace or
// mints a fresh one. It must only be called from the subscription goroutine,
// the only writer of the cached ID.
//
// The create deliberately runs detached from the subscription context: the
// server does not abandon a create when the requesting connection goes away,
// so cancelling would hide the outcome while the workspace got registered
// anyway. Riding it out means the ID is known by the time Shutdown looks,
// and retirement covers a lost response regardless. Its own timeout keeps a
// wedged server from pinning the subscription goroutine forever; the client
// SDK sets no request timeout of its own.
func (w *ClientWorkspace) recoverWorkspace() error {
	ctx, cancel := context.WithTimeout(
		context.WithoutCancel(w.subCtx), recoveryCreateTimeout,
	)
	defer cancel()
	created, err := w.client.CreateWorkspace(ctx, w.recreateArgs())
	if err != nil {
		slog.Error("Failed to re-register workspace; retrying", "error", err)
		return err
	}
	if created.Config != nil {
		created.Config.SetupAgents()
		created.Config.NormalizeOptions()
	}
	w.mu.Lock()
	oldID := w.ws.ID
	w.ws = *created
	w.mu.Unlock()
	slog.Info("Re-registered workspace after server-side loss",
		"old_id", oldID, "new_id", created.ID)

	if created.Config != nil && created.Config.IsConfigured() {
		if err := w.InitCoderAgent(w.subCtx); err != nil {
			// Matches the startup handshake: agent init failure is
			// logged, not fatal, since the user can still pick a model.
			slog.Error("Failed to initialize coder agent after workspace recovery", "error", err)
		} else {
			w.restoreMainAgent()
		}
	}
	return nil
}

// restoreMainAgent switches a freshly initialized agent back to the main
// agent this client chose. The new coordinator runs the coder agent, so a
// client in plan mode would otherwise get write tools while its UI still
// says plan mode; a client on the coder agent needs nothing.
func (w *ClientWorkspace) restoreMainAgent() {
	w.mu.RLock()
	agentID := w.mainAgent
	w.mu.RUnlock()
	if agentID == "" || agentID == config.AgentCoder {
		return
	}
	if err := w.client.SetMainAgent(w.subCtx, w.workspaceID(), agentID); err != nil {
		slog.Error("Failed to restore main agent after workspace recovery", "agent", agentID, "error", err)
	}
}

// recreateArgs derives the CreateWorkspace request used for recovery from
// the cached snapshot. The ID is dropped so the server can dedupe by
// path or mint a fresh workspace, and Version carries this client's
// version, matching the startup handshake.
func (w *ClientWorkspace) recreateArgs() proto.Workspace {
	ws := w.cached()
	return proto.Workspace{
		Path:           ws.Path,
		DataDir:        ws.DataDir,
		Debug:          ws.Debug,
		PermissionMode: ws.PermissionMode,
		Channels:       ws.Channels,
		Env:            ws.Env,
		Version:        version.Version,
	}
}

// ServerVersionWarning returns the warning to show the user when the
// server, which reports its version in every workspace it returns, runs a
// different Crush version than this client. It returns "" when the
// versions match or the server is too old to report its version.
func ServerVersionWarning(serverVersion string) string {
	if serverVersion == "" || serverVersion == version.Version {
		return ""
	}
	return fmt.Sprintf(
		"Server version %q differs from client version %q. Consider restarting the server.",
		serverVersion, version.Version,
	)
}

// afterReconnect runs once a degraded subscription is re-established. It
// re-asserts the client's current-session selection, since the server's
// presence entry (or the whole workspace) may have been re-created while we
// were away, re-reads the host theme, and tells the UI to resync state
// published while detached. The SSE handler attaches the client before
// writing its 200, so the presence call cannot be rejected as not-attached
// here.
func (w *ClientWorkspace) afterReconnect(send func(tea.Msg)) {
	w.mu.RLock()
	sid := w.lastSession
	w.mu.RUnlock()
	if sid != "" {
		if err := w.SetCurrentSession(w.subCtx, sid); err != nil {
			slog.Warn("Failed to re-assert current session after reconnect", "error", err)
		}
	}
	w.resyncHostTheme(send)
	send(ConnectionEvent{State: ConnectionRecovered})
}

// hostThemeResyncTimeout bounds the host theme read after a reconnect, so a
// wedged server cannot pin the subscription goroutine.
const hostThemeResyncTimeout = 5 * time.Second

// resyncHostTheme hands the UI the host theme the server holds after a
// reconnect. The attach replay only covers a theme that is set, so a clear
// published while the client was away, or a workspace re-created without
// one, would otherwise leave the TUI on the host's colors. The read runs
// after the new stream attached, so any later change still arrives as an
// event, and the UI ignores a theme equal to the last one it received.
func (w *ClientWorkspace) resyncHostTheme(send func(tea.Msg)) {
	ctx, cancel := context.WithTimeout(w.subCtx, hostThemeResyncTimeout)
	defer cancel()
	st, err := w.client.GetHostTheme(ctx, w.workspaceID())
	if err != nil {
		// Servers that predate host themes have no such endpoint.
		slog.Debug("Failed to read host theme after reconnect", "error", err)
		return
	}
	send(HostThemeEvent{Theme: st.Theme})
}

// sleepOrDone waits for d or until the subscription context is
// cancelled. It reports false when the context was cancelled, signalling
// the caller to stop reconnecting.
func (w *ClientWorkspace) sleepOrDone(d time.Duration) bool {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-t.C:
		return true
	case <-w.subCtx.Done():
		return false
	}
}

// consumeEvents drives the workspace event loop. It is split out from
// Subscribe so tests can drive it without a real *tea.Program.
// ConfigChanged events refresh the cached workspace and go to the fan
// subscribers only; all other events are translated into domain types and
// forwarded to send and the fan.
func (w *ClientWorkspace) consumeEvents(evc <-chan any, send func(tea.Msg)) {
	for ev := range evc {
		// Forward events to herdr if running inside a herdr pane.
		if hev := herdr.Translate(ev); hev != nil {
			w.herdrClient.HandleEvent(hev)
		}

		if changed, ok := ev.(pubsub.Event[proto.ConfigChanged]); ok {
			w.refreshWorkspace()
			// The TUI reads the change through the refreshed cache and never
			// takes this event as a message; web mode's subscribers build
			// their own snapshot, so the event goes to them (a tab clears
			// its stale notice on it).
			w.broadcast(changed)
			continue
		}
		if e, ok := ev.(pubsub.Event[proto.PermissionModeEvent]); ok {
			w.broadcast(pubsub.Event[permission.ModeChangedEvent]{
				Type: e.Type,
				Payload: permission.ModeChangedEvent{
					Mode: proto.ProtoModeToPermission(e.Payload.Mode),
				},
			})
		}
		translated := w.translateEvent(ev)
		if translated != nil {
			w.broadcast(translated)
		}
		if translated != nil && send != nil {
			send(translated)
		}
	}
}

// fanBuffer bounds each non-TUI subscriber; a full subscriber drops
// events and is expected to resync from a snapshot.
const fanBuffer = 512

// SubscribeEvents returns a channel of domain events for a non-TUI
// consumer. It fans out the same translated events consumeEvents hands
// the TUI, plus permission mode changes, which translateEvent reports as
// nil because it only refreshes the cached workspace.
func (w *ClientWorkspace) SubscribeEvents(ctx context.Context) <-chan any {
	ch := make(chan any, fanBuffer)
	w.fanMu.Lock()
	if w.fanClosed {
		w.fanMu.Unlock()
		close(ch)
		return ch
	}
	if w.fanSubs == nil {
		w.fanSubs = make(map[chan any]struct{})
	}
	w.fanSubs[ch] = struct{}{}
	w.fanMu.Unlock()
	go func() {
		<-ctx.Done()
		w.fanMu.Lock()
		// Shutdown may already have closed and removed the channel.
		if _, ok := w.fanSubs[ch]; ok {
			delete(w.fanSubs, ch)
			close(ch)
		}
		w.fanMu.Unlock()
	}()
	return ch
}

// broadcast delivers ev to every non-TUI subscriber. A subscriber whose
// buffer is full loses the event rather than blocking the SSE loop.
func (w *ClientWorkspace) broadcast(ev any) {
	w.fanMu.Lock()
	defer w.fanMu.Unlock()
	for ch := range w.fanSubs {
		select {
		case ch <- ev:
		default:
			if total, warn := w.fanDrops.drop(time.Now()); warn {
				slog.Warn("Dropped workspace events for a slow subscriber", "type", fmt.Sprintf("%T", ev), "dropped_total", total)
			}
		}
	}
}

// closeFan closes every non-TUI subscription and refuses new ones.
func (w *ClientWorkspace) closeFan() {
	w.fanMu.Lock()
	defer w.fanMu.Unlock()
	w.fanClosed = true
	for ch := range w.fanSubs {
		delete(w.fanSubs, ch)
		close(ch)
	}
}

// CurrentSessionID returns the session last reported through
// SetCurrentSession, or an empty string.
func (w *ClientWorkspace) CurrentSessionID() string {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return w.lastSession
}

// shutdownDrainTimeout bounds how long Shutdown waits for the subscription
// loop to stop. Exceeding it is not a correctness problem — retiring the
// client releases whatever a late recovery registers — it only makes the
// goodbye less tidy.
const shutdownDrainTimeout = 5 * time.Second

// shutdownRetireTimeout bounds Shutdown's goodbye to the server, the legacy
// fallback included. The client SDK sets no request timeout of its own, and
// by the time Shutdown runs the TUI is gone and the root signal handler
// swallows Ctrl+C, so a server that accepts the request and never answers
// (stopped in a debugger, suspended with Ctrl+Z) would hang the exit
// forever. Giving up is safe: the server releases a client that left without
// a goodbye once its detach or create grace runs out. A var, not a const, so
// tests can shrink it.
var shutdownRetireTimeout = 5 * time.Second

func (w *ClientWorkspace) Shutdown() {
	w.closeFan()

	// Stop the reconnect/recovery loop first, then wait for it: cancelling
	// alone does not unwind a workspace recovery that is already in
	// flight, and we want to release the workspace that recovery ended up
	// with rather than one it is about to replace.
	if w.subCancel != nil {
		w.subCancel()
	}
	w.awaitSubscription()
	w.herdrClient.Close()

	// Retiring the client releases every claim it holds, on every workspace,
	// and blocks any further create from this client ID. That is what makes
	// teardown exact even when a recovery create's response was lost: the
	// create either landed before this call, and its claim is released here,
	// or it arrives afterwards and registers nothing.
	ctx, cancel := context.WithTimeout(context.Background(), shutdownRetireTimeout)
	defer cancel()
	err := w.client.RetireClient(ctx)
	if err == nil {
		return
	}
	if !errors.Is(err, client.ErrUnsupported) {
		slog.Warn("Failed to retire client on the server", "error", err)
		return
	}
	// The server predates client retirement, so fall back to releasing
	// the workspace we know about. Nothing better is possible against an
	// older server.
	_ = w.client.DeleteWorkspace(ctx, w.workspaceID())
}

// awaitSubscription waits for the subscription loop to return. It returns
// immediately when the loop never started, which is the case for
// workspaces shut down before Subscribe runs.
func (w *ClientWorkspace) awaitSubscription() {
	if !w.subStarted.Load() || w.subDone == nil {
		return
	}
	t := time.NewTimer(shutdownDrainTimeout)
	defer t.Stop()
	select {
	case <-w.subDone:
	case <-t.C:
		slog.Warn("Timed out waiting for the workspace subscription to stop")
	}
}

// translateEvent converts proto-typed SSE events into the domain types
// that the TUI's Update() method expects. Skills events also update the
// process-local skills.Manager so callers reading
// skills.GetLatestStates see fresh data.
func (w *ClientWorkspace) translateEvent(ev any) tea.Msg {
	switch e := ev.(type) {
	case pubsub.Event[proto.LSPEvent]:
		return pubsub.Event[LSPEvent]{
			Type: e.Type,
			Payload: LSPEvent{
				Type:            LSPEventType(e.Payload.Type),
				Name:            e.Payload.Name,
				State:           e.Payload.State,
				Error:           e.Payload.Error,
				DiagnosticCount: e.Payload.DiagnosticCount,
			},
		}
	case pubsub.Event[proto.MCPEvent]:
		return pubsub.Event[mcp.Event]{
			Type: e.Type,
			Payload: mcp.Event{
				Type:  protoToMCPEventType(e.Payload.Type),
				Name:  e.Payload.Name,
				State: mcp.State(e.Payload.State),
				Error: e.Payload.Error,
				Counts: mcp.Counts{
					Tools:     e.Payload.ToolCount,
					Prompts:   e.Payload.PromptCount,
					Resources: e.Payload.ResourceCount,
				},
				ChannelMessage: e.Payload.ChannelMessage,
			},
		}
	case pubsub.Event[proto.PermissionRequest]:
		return pubsub.Event[permission.PermissionRequest]{
			Type: e.Type,
			Payload: permission.PermissionRequest{
				ID:          e.Payload.ID,
				SessionID:   e.Payload.SessionID,
				ToolCallID:  e.Payload.ToolCallID,
				ToolName:    e.Payload.ToolName,
				Description: e.Payload.Description,
				Action:      e.Payload.Action,
				Path:        e.Payload.Path,
				Params:      e.Payload.Params,
				Danger:      e.Payload.Danger,
			},
		}
	case pubsub.Event[proto.PermissionNotification]:
		return pubsub.Event[permission.PermissionNotification]{
			Type: e.Type,
			Payload: permission.PermissionNotification{
				SessionID:  e.Payload.SessionID,
				ToolCallID: e.Payload.ToolCallID,
				Granted:    e.Payload.Granted,
				Denied:     e.Payload.Denied,
				Cancelled:  e.Payload.Cancelled,
			},
		}
	case pubsub.Event[proto.QuestionRequest]:
		return pubsub.Event[question.Request]{
			Type: e.Type,
			Payload: question.Request{
				ID:                 e.Payload.ID,
				SessionID:          e.Payload.SessionID,
				ToolCallID:         e.Payload.ToolCallID,
				Questions:          protoQuestionsToDomain(e.Payload.Questions),
				ConfirmTitle:       e.Payload.ConfirmTitle,
				ConfirmDescription: e.Payload.ConfirmDescription,
			},
		}
	case pubsub.Event[proto.QuestionNotification]:
		return pubsub.Event[question.Notification]{
			Type: e.Type,
			Payload: question.Notification{
				BatchID: e.Payload.BatchID,
			},
		}
	case pubsub.Event[proto.PinentryPromptRequest]:
		return pubsub.Event[pinentry.PromptRequest]{
			Type: e.Type,
			Payload: pinentry.PromptRequest{
				ID:     e.Payload.ID,
				Prompt: e.Payload.Prompt,
				Key: pinentry.Key{
					CardNumber:  e.Payload.Key.CardNumber,
					KeyID:       e.Payload.Key.KeyID,
					Fingerprint: e.Payload.Key.Fingerprint,
					Holder:      e.Payload.Key.Holder,
				},
				Kind:       pinentry.Kind(e.Payload.Kind),
				RetryCount: e.Payload.RetryCount,
				Error:      e.Payload.Error,
			},
		}
	case pubsub.Event[proto.PinentryNotification]:
		return pubsub.Event[pinentry.Notification]{
			Type: e.Type,
			Payload: pinentry.Notification{
				RequestID: e.Payload.RequestID,
			},
		}
	case pubsub.Event[proto.SSHPromptRequest]:
		return pubsub.Event[sshaskpass.PromptRequest]{
			Type: e.Type,
			Payload: sshaskpass.PromptRequest{
				ID:      e.Payload.ID,
				Prompt:  e.Payload.Prompt,
				KeyInfo: e.Payload.KeyInfo,
				Kind:    sshaskpass.Kind(e.Payload.Kind),
				Title:   e.Payload.Title,
				Message: e.Payload.Message,
			},
		}
	case pubsub.Event[proto.SSHNotification]:
		return pubsub.Event[sshaskpass.Notification]{
			Type: e.Type,
			Payload: sshaskpass.Notification{
				RequestID: e.Payload.RequestID,
			},
		}
	case pubsub.Event[proto.Message]:
		return pubsub.Event[message.Message]{
			Type:    e.Type,
			Payload: protoToMessage(e.Payload),
		}
	case pubsub.Event[proto.Session]:
		return pubsub.Event[session.Session]{
			Type:    e.Type,
			Payload: protoToSession(e.Payload),
		}
	case pubsub.Event[proto.File]:
		return pubsub.Event[history.File]{
			Type:    e.Type,
			Payload: protoToFile(e.Payload),
		}
	case pubsub.Event[proto.AgentEvent]:
		n := notify.Notification{
			SessionID:    e.Payload.SessionID,
			SessionTitle: e.Payload.SessionTitle,
			RunID:        e.Payload.RunID,
			Type:         notify.Type(e.Payload.Type),
			ProviderID:   e.Payload.ProviderID,
			AWSSOCommand: e.Payload.AWSSOCommand,
			AWSSOURL:     e.Payload.AWSSOURL,
		}
		if e.Payload.Error != nil {
			n.Message = e.Payload.Error.Error()
		}
		return pubsub.Event[notify.Notification]{
			Type:    e.Type,
			Payload: n,
		}
	case pubsub.Event[proto.RunComplete]:
		// Translate the wire-level proto.RunComplete back into the
		// agent's domain notify.RunComplete. The TUI ends its pending
		// turn and clears its busy probe on it.
		return pubsub.Event[notify.RunComplete]{
			Type: e.Type,
			Payload: notify.RunComplete{
				SessionID: e.Payload.SessionID,
				RunID:     e.Payload.RunID,
				MessageID: e.Payload.MessageID,
				Text:      e.Payload.Text,
				Error:     e.Payload.Error,
				Cancelled: e.Payload.Cancelled,
			},
		}
	case pubsub.Event[proto.SkillsEvent]:
		states := protoToSkillStates(e.Payload.States)
		if w.skills != nil {
			w.skills.SetLatestStates(states)
		}
		return pubsub.Event[skills.Event]{
			Type:    e.Type,
			Payload: skills.Event{States: states},
		}
	case pubsub.Event[proto.ConfigStale]:
		return app.ConfigStaleMsg{
			Changed: e.Payload.Changed,
			Missing: e.Payload.Missing,
		}
	case pubsub.Event[proto.UpdateAvailable]:
		return app.UpdateAvailableMsg{
			CurrentVersion: e.Payload.CurrentVersion,
			LatestVersion:  e.Payload.LatestVersion,
			IsDevelopment:  e.Payload.IsDevelopment,
		}
	case pubsub.Event[proto.HostThemeState]:
		theme := e.Payload.Theme
		if e.Type == pubsub.DeletedEvent {
			theme = nil
		}
		return HostThemeEvent{Theme: theme}
	case pubsub.Event[proto.PermissionModeEvent]:
		// Keep the cached workspace in sync so PermissionMode() never goes
		// stale when another client or the server changes the mode.
		w.mu.Lock()
		w.ws.PermissionMode = e.Payload.Mode
		w.mu.Unlock()
		return nil
	default:
		slog.Warn("Unknown event type in translateEvent", "type", fmt.Sprintf("%T", ev))
		return nil
	}
}

func protoToMCPEventType(t proto.MCPEventType) mcp.EventType {
	switch t {
	case proto.MCPEventStateChanged:
		return mcp.EventStateChanged
	case proto.MCPEventToolsListChanged:
		return mcp.EventToolsListChanged
	case proto.MCPEventPromptsListChanged:
		return mcp.EventPromptsListChanged
	case proto.MCPEventResourcesListChanged:
		return mcp.EventResourcesListChanged
	case proto.MCPEventChannelMessage:
		return mcp.EventChannelMessage
	default:
		return mcp.EventStateChanged
	}
}

// protoToSession converts a wire-level proto.Session into the domain
// session.Session. Fields that exist only on the wire (computed-on-read
// signals like IsBusy, and any future presence counters) are
// intentionally dropped here: session.Session models persisted state,
// not transient runtime signals. UI features that need those signals
// should either extend session.Session or read them from the proto
// payload directly before this conversion runs.
func protoToSession(s proto.Session) session.Session {
	return session.Session{
		ID:                  s.ID,
		ParentSessionID:     s.ParentSessionID,
		Title:               s.Title,
		SummaryMessageID:    s.SummaryMessageID,
		SummaryCutMessageID: s.SummaryCutMessageID,
		MessageCount:        s.MessageCount,
		PromptTokens:        s.PromptTokens,
		CompletionTokens:    s.CompletionTokens,
		Cost:                s.Cost,
		Todos:               protoToTodos(s.Todos),
		Channel:             s.Channel,
		CreatedAt:           s.CreatedAt,
		UpdatedAt:           s.UpdatedAt,
	}
}

func protoToTodos(todos []proto.Todo) []session.Todo {
	if len(todos) == 0 {
		return nil
	}
	out := make([]session.Todo, len(todos))
	for i, t := range todos {
		out[i] = session.Todo{
			Content:    t.Content,
			Status:     session.TodoStatus(t.Status),
			ActiveForm: t.ActiveForm,
		}
	}
	return out
}

func protoToFileMeta(f proto.FileMeta) history.FileMeta {
	return history.FileMeta{
		ID:         f.ID,
		SessionID:  f.SessionID,
		Path:       f.Path,
		Version:    f.Version,
		CreatedAt:  f.CreatedAt,
		UpdatedAt:  f.UpdatedAt,
		Size:       f.Size,
		ToolCallID: f.ToolCallID,
	}
}

func protoToFileMetas(files []proto.FileMeta) []history.FileMeta {
	out := make([]history.FileMeta, len(files))
	for i, f := range files {
		out[i] = protoToFileMeta(f)
	}
	return out
}

func protoToFile(f proto.File) history.File {
	return history.File{
		ID:         f.ID,
		SessionID:  f.SessionID,
		Path:       f.Path,
		Content:    f.Content,
		Version:    f.Version,
		CreatedAt:  f.CreatedAt,
		UpdatedAt:  f.UpdatedAt,
		ToolCallID: f.ToolCallID,
	}
}

func protoToMessage(m proto.Message) message.Message {
	msg := message.Message{
		ID:                      m.ID,
		SessionID:               m.SessionID,
		Role:                    message.MessageRole(m.Role),
		Model:                   m.Model,
		ModelName:               m.ModelName,
		Provider:                m.Provider,
		PrismModelID:            m.PrismModelID,
		PrismModelName:          m.PrismModelName,
		PrismHypercreditSavings: m.PrismHypercreditSavings,
		PrismDollarSavings:      m.PrismDollarSavings,
		CreatedAt:               m.CreatedAt,
		UpdatedAt:               m.UpdatedAt,
		IsSummaryMessage:        m.IsSummaryMessage,
	}

	for _, p := range m.Parts {
		switch v := p.(type) {
		case proto.TextContent:
			msg.Parts = append(msg.Parts, message.TextContent{Text: v.Text, Hidden: v.Hidden})
		case proto.ReasoningContent:
			msg.Parts = append(msg.Parts, message.ReasoningContent{
				Thinking:   v.Thinking,
				Signature:  v.Signature,
				StartedAt:  v.StartedAt,
				FinishedAt: v.FinishedAt,
			})
		case proto.ToolCall:
			msg.Parts = append(msg.Parts, message.ToolCall{
				ID:          v.ID,
				Name:        v.Name,
				Input:       v.Input,
				Finished:    v.Finished,
				StartedAtMs: v.StartedAtMs,
			})
		case proto.ToolResult:
			msg.Parts = append(msg.Parts, message.ToolResult{
				ToolCallID:   v.ToolCallID,
				Name:         v.Name,
				Content:      v.Content,
				Data:         v.Data,
				MIMEType:     v.MIMEType,
				Metadata:     v.Metadata,
				IsError:      v.IsError,
				FinishedAtMs: v.FinishedAtMs,
			})
		case proto.Finish:
			msg.Parts = append(msg.Parts, message.Finish{
				Reason:   message.FinishReason(v.Reason),
				Time:     v.Time,
				Message:  v.Message,
				Details:  v.Details,
				DecodeMs: v.DecodeMs,
			})
		case proto.ImageURLContent:
			msg.Parts = append(msg.Parts, message.ImageURLContent{URL: v.URL, Detail: v.Detail})
		case proto.BinaryContent:
			msg.Parts = append(msg.Parts, message.BinaryContent{Path: v.Path, MIMEType: v.MIMEType, Data: v.Data})
		case proto.ShellCommand:
			msg.Parts = append(msg.Parts, message.ShellCommand{
				Command:  v.Command,
				Output:   v.Output,
				ExitCode: v.ExitCode,
			})
		case proto.CompactionStats:
			msg.Parts = append(msg.Parts, message.CompactionStats{
				TokensBefore:  v.TokensBefore,
				SummaryTokens: v.SummaryTokens,
				TailTokens:    v.TailTokens,
				SavedTokens:   v.SavedTokens,
				KeptMessages:  v.KeptMessages,
			})
		case proto.SubAgentReport:
			msg.Parts = append(msg.Parts, message.SubAgentReport{
				Label:  v.Label,
				Output: v.Output,
				Failed: v.Failed,
				Model:  v.Model,
			})
		}
	}

	return msg
}

func protoToMessages(msgs []proto.Message) []message.Message {
	out := make([]message.Message, len(msgs))
	for i, m := range msgs {
		out[i] = protoToMessage(m)
	}
	return out
}

func protoToFiles(files []proto.File) []history.File {
	out := make([]history.File, len(files))
	for i, f := range files {
		out[i] = protoToFile(f)
	}
	return out
}

// protoToSkillStates reconstructs internal skill state slices from
// their wire representation. Non-empty Error strings are turned into
// synthetic error values; the TUI never type-asserts on Err.
func protoToSkillStates(in []proto.SkillState) []*skills.SkillState {
	if len(in) == 0 {
		return nil
	}
	out := make([]*skills.SkillState, len(in))
	for i, s := range in {
		state := &skills.SkillState{
			Name:  s.Name,
			Path:  s.Path,
			State: skills.DiscoveryState(s.State),
		}
		if s.Error != "" {
			state.Err = errors.New(s.Error)
		}
		out[i] = state
	}
	return out
}

func protoQuestionsToDomain(qs []proto.QuestionItem) []question.Question {
	if len(qs) == 0 {
		return nil
	}
	out := make([]question.Question, len(qs))
	for i, q := range qs {
		choices := make([]question.Choice, len(q.Choices))
		for j, c := range q.Choices {
			choices[j] = question.Choice{
				ID:          c.ID,
				Label:       c.Label,
				Description: c.Description,
			}
		}
		out[i] = question.Question{
			ID:          q.ID,
			Type:        question.Type(q.Type),
			Label:       q.Label,
			Text:        q.Question,
			Description: q.Description,
			Choices:     choices,
		}
	}
	return out
}
