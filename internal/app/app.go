// Package app wires together services, coordinates agents, and manages
// application lifecycle.
package app

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	tea "charm.land/bubbletea/v2"
	"github.com/charmbracelet/crush/internal/agent"
	"github.com/charmbracelet/crush/internal/agent/notify"
	"github.com/charmbracelet/crush/internal/agent/tools/mcp"
	"github.com/charmbracelet/crush/internal/claudeagent"
	"github.com/charmbracelet/crush/internal/clipboard"
	"github.com/charmbracelet/crush/internal/config"
	"github.com/charmbracelet/crush/internal/db"
	"github.com/charmbracelet/crush/internal/event"
	"github.com/charmbracelet/crush/internal/filetracker"
	"github.com/charmbracelet/crush/internal/format"
	"github.com/charmbracelet/crush/internal/herdr"
	"github.com/charmbracelet/crush/internal/history"
	"github.com/charmbracelet/crush/internal/hooks"
	"github.com/charmbracelet/crush/internal/log"
	"github.com/charmbracelet/crush/internal/lsp"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/permission"
	"github.com/charmbracelet/crush/internal/pinentry"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/charmbracelet/crush/internal/question"
	"github.com/charmbracelet/crush/internal/session"
	"github.com/charmbracelet/crush/internal/shell"
	"github.com/charmbracelet/crush/internal/skills"
	"github.com/charmbracelet/crush/internal/sshaskpass"
	"github.com/charmbracelet/crush/internal/ui/anim"
	"github.com/charmbracelet/crush/internal/ui/styles"
	"github.com/charmbracelet/crush/internal/update"
	"github.com/charmbracelet/crush/internal/version"
	"github.com/charmbracelet/x/ansi"
	"github.com/charmbracelet/x/term"
)

// UpdateAvailableMsg is sent when a new version is available.
type UpdateAvailableMsg struct {
	CurrentVersion string
	LatestVersion  string
	IsDevelopment  bool
}

type App struct {
	Sessions    session.Service
	Messages    message.Service
	History     history.Service
	Permissions permission.Service
	Questions   question.Service
	FileTracker filetracker.Service
	Pinentry    *pinentry.Service

	AgentCoordinator agent.Coordinator

	// stopCoordinator ends the context the current coordinator was built
	// with, which stops its background-job watcher and any wake-up run it
	// started. A replaced coordinator must not keep waking sessions.
	stopCoordinator context.CancelFunc

	LSPManager *lsp.Manager

	Skills *skills.Manager

	config *config.ConfigStore

	// conn is the session log. `crush run --json` reads what its run wrote
	// from it.
	conn *sql.DB

	serviceEventsWG *sync.WaitGroup
	eventsCtx       context.Context
	events          *pubsub.Broker[tea.Msg]
	tuiWG           *sync.WaitGroup

	// global context and cleanup functions
	globalCtx          context.Context
	cleanupFuncs       []func(context.Context) error
	agentNotifications *pubsub.Broker[notify.Notification]
	// runCompletions is the authoritative per-run completion signal,
	// emitted once per top-level agent turn after all message
	// updates have been flushed. Bridged into app.events so SSE
	// subscribers (notably `crush run` in client/server mode) can
	// drive their exit on a deterministic, payload-bearing event
	// instead of guessing from message finish parts.
	runCompletions *pubsub.Broker[notify.RunComplete]

	// herdrClient reports agent state to herdr when running inside
	// a herdr-managed pane. Nil when not in a herdr environment.
	herdrClient *herdr.Client

	// hookRunner runs user hooks for every event; it reads the config
	// store on each event so reloads need no extra wiring.
	hookRunner *hooks.Runner

	// currentSessionID is the session the user is working in, reported
	// by the TUI and the non-interactive runner, for SessionEnd.
	currentSessionID atomic.Value

	// runWorktree is the Git worktree the command's --worktree flag
	// created for this process, reported by `crush run --json`.
	runWorktree string

	// agentInitMu guards AgentCoordinator creation so concurrent
	// initializers (a client attaching while the server-side channel
	// injection initializes a headless workspace) cannot build two
	// coordinators for one workspace. agentInteractive records which
	// variant the current coordinator was built with.
	agentInitMu      sync.Mutex
	agentInteractive bool
}

// New initializes a new application instance. skillsMgr carries the
// per-workspace skill discovery results computed by the caller; the
// caller is responsible for constructing it (typically via
// skills.NewManager + skills.DiscoverFromConfig).
func New(ctx context.Context, conn *sql.DB, store *config.ConfigStore, skillsMgr *skills.Manager) (*App, error) {
	q := db.New(conn)
	sessions := session.NewService(q, conn)
	messages := message.NewService(q)
	files := history.NewService(q, conn)
	cfg := store.Config()
	var allowedTools []string
	if cfg.Permissions != nil && cfg.Permissions.AllowedTools != nil {
		allowedTools = cfg.Permissions.AllowedTools
	}

	hookRunner := hooks.NewRunner(func() map[string][]config.HookConfig {
		return store.Config().Hooks
	}, store.WorkingDir(), store.WorkingDir())

	permSvc := permission.NewPermissionService(store.WorkingDir(), allowedTools, permissionHooks{hookRunner})
	if store.Overrides().PermissionMode != permission.PermissionModeNormal {
		permSvc.SetPermissionMode(store.Overrides().PermissionMode)
	}

	app := &App{
		Sessions:    sessions,
		Messages:    messages,
		History:     files,
		Permissions: permSvc,
		conn:        conn,
		Questions:   question.NewService(),
		FileTracker: filetracker.NewService(q, store.WorkingDir()),
		Pinentry:    pinentry.DefaultService(),
		LSPManager:  lsp.NewManager(store),
		Skills:      skillsMgr,

		globalCtx:  ctx,
		hookRunner: hookRunner,

		config: store,

		events:             pubsub.NewCoalescingBroker(eventCoalesceKey),
		serviceEventsWG:    &sync.WaitGroup{},
		tuiWG:              &sync.WaitGroup{},
		agentNotifications: pubsub.NewBroker[notify.Notification](),
		runCompletions:     pubsub.NewBroker[notify.RunComplete](),
	}

	app.setupEvents()

	// Start the pinentry watcher so terminal-based GPG passphrase prompts
	// (pinentry-curses/pinentry-tty) get exclusive terminal access while a
	// shell command runs. It only polls while commands are executing, and
	// stops with the events pipeline.
	app.Pinentry.Start(app.eventsCtx)

	// Enable the integrated pinentry: GPG passphrase/PIN prompts are
	// rendered as native dialogs (loopback pinentry) for Crush-spawned
	// processes without touching GPG or git configuration. The
	// terminal-handover watcher above remains the fallback.
	if cfg.Options.GetPinentryIntegrated() {
		if executable, err := os.Executable(); err != nil {
			slog.Warn("Integrated pinentry unavailable", "error", err)
		} else if cleanup, err := pinentry.StartIntegration(ctx, executable, cfg.Options.GetPinentryCacheTimeout()); err != nil {
			slog.Warn("Integrated pinentry unavailable", "error", err)
		} else {
			app.cleanupFuncs = append(app.cleanupFuncs, func(context.Context) error {
				cleanup()
				return nil
			})
		}
	}

	// Enable the integrated ssh askpass: OpenSSH credential and
	// confirmation prompts (passwords, key passphrases, security key
	// touches) for Crush-spawned commands are rendered as native
	// dialogs. The redirect is environment-scoped; no ssh configuration
	// or files are modified.
	if executable, err := os.Executable(); err != nil {
		slog.Warn("Integrated ssh prompts unavailable", "error", err)
	} else if cleanup, err := sshaskpass.StartIntegration(ctx, executable); err != nil {
		slog.Warn("Integrated ssh prompts unavailable", "error", err)
	} else {
		app.cleanupFuncs = append(app.cleanupFuncs, func(context.Context) error {
			cleanup()
			return nil
		})
	}

	// Initialize clipboard support. This is best-effort; if it fails
	// (e.g., headless environment), clipboard operations will return nil.
	if err := clipboard.Init(); err != nil {
		slog.Warn("Clipboard initialization failed", "error", err)
	}

	// Check for updates in the background.
	go app.checkForUpdates(ctx)

	// Watch the config files for edits made outside Crush, so the user is
	// told to reload instead of silently running a stale configuration.
	go app.watchConfigChanges(ctx)

	// Arm initialization synchronously before launching it so WaitForInit
	// blocks for the in-flight init instead of racing the goroutine and
	// returning before any MCP tools register.
	mcp.ArmInit()
	// Config-disabled servers the user enabled via Toggle MCPs have a
	// repository-scoped enabled override; force-start them so the toggle
	// survives restarts. A read failure only means the override is skipped.
	var forceStart []string
	if enabled, err := app.Sessions.MCPServersEnabled(ctx); err != nil {
		slog.Warn("Failed to list enabled MCP overrides; config-disabled servers stay disabled", "error", err)
	} else {
		for _, name := range enabled {
			if m, ok := store.Config().MCP[name]; ok && m.Disabled {
				forceStart = append(forceStart, name)
			}
		}
	}
	// Servers disabled for this repository via Toggle MCPs are not started.
	localDisabled, err := app.Sessions.MCPDisabledServers(ctx)
	if err != nil {
		slog.Warn("Failed to list disabled MCP overrides; starting them anyway", "error", err)
	}
	// MCP clients are process-global and a server hosts one app per
	// workspace, so hold a reference that keeps another app's shutdown from
	// closing them. The mcp.Close cleanup below releases it.
	mcp.Acquire()
	go mcp.Initialize(ctx, app.Permissions, store, forceStart, localDisabled)

	// Start herdr integration when running inside a herdr pane.
	app.herdrClient = herdr.Init()
	herdr.BridgeLocal(ctx, app.herdrClient, herdr.BridgeSources{
		PermRequests:      app.Permissions,
		PermNotifications: app.Permissions,
		RunCompletions:    app.runCompletions,
		Messages:          app.Messages,
	})

	// Release the shared database connection on shutdown. The pool
	// closes the underlying *sql.DB when the last reference is released.
	dataDir := cfg.Options.DataDirectory
	app.cleanupFuncs = append(
		app.cleanupFuncs,
		func(context.Context) error { return db.Release(dataDir) },
		func(ctx context.Context) error { return mcp.Close(ctx) },
	)

	// TODO: remove the concept of agent config, most likely.
	if !cfg.IsConfigured() {
		slog.Warn("No agent configuration found")
		return app, nil
	}
	if err := app.InitCoderAgent(ctx); err != nil {
		// A failed app is never shut down, so release its MCP reference.
		closeCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		_ = mcp.Close(closeCtx)
		cancel()
		return nil, fmt.Errorf("failed to initialize coder agent: %w", err)
	}
	go app.refreshDiscoveredModels(ctx, app.AgentCoordinator)

	// Set up callback for LSP state updates.
	app.LSPManager.SetCallback(func(name string, client *lsp.Client) {
		if client == nil {
			updateLSPState(name, lsp.StateUnstarted, nil, nil, 0)
			return
		}
		client.SetDiagnosticsCallback(updateLSPDiagnostics)
		updateLSPState(name, client.GetServerState(), nil, client, 0)
	})

	// TrackConfigured must run after SetCallback so the callback is already
	// installed when configured-but-not-yet-started LSPs are announced.
	go app.LSPManager.TrackConfigured(ctx)

	return app, nil
}

// refreshDiscoveredModels updates custom provider models that startup took
// from the discovery cache. The coordinator is passed in rather than read
// from app so this goroutine never races a later InitCoderAgent.
func (app *App) refreshDiscoveredModels(ctx context.Context, coordinator agent.Coordinator) {
	defer log.RecoverPanic("app.refreshDiscoveredModels", nil)
	reloaded, err := app.config.RefreshDiscoveredModels(ctx)
	if err != nil {
		slog.Warn("Failed to apply refreshed provider models", "error", err)
	}
	if !reloaded {
		return
	}
	if err := coordinator.UpdateModels(ctx); err != nil {
		slog.Warn("Failed to update agent models after discovery", "error", err)
	}
}

// Config returns the pure-data configuration.
func (app *App) Config() *config.Config {
	return app.config.Config()
}

// Store returns the config store.
func (app *App) Store() *config.ConfigStore {
	return app.config
}

// Events returns a per-caller subscription channel for application events.
// Each caller receives its own channel; all callers receive every event.
func (app *App) Events(ctx context.Context) <-chan pubsub.Event[tea.Msg] {
	return app.events.Subscribe(ctx)
}

// EventsWithOverflow is like [App.Events], but also returns a channel that
// is closed the first time an event is dropped for this caller because it
// fell behind. See [pubsub.Broker.SubscribeWithOverflow].
func (app *App) EventsWithOverflow(ctx context.Context) (<-chan pubsub.Event[tea.Msg], <-chan struct{}) {
	return app.events.SubscribeWithOverflow(ctx)
}

// SendEvent publishes a message to all event subscribers.
func (app *App) SendEvent(msg tea.Msg) {
	app.events.Publish(pubsub.UpdatedEvent, msg)
}

// AgentNotifications returns the broker for agent notification events.
func (app *App) AgentNotifications() *pubsub.Broker[notify.Notification] {
	return app.agentNotifications
}

// RunCompletions returns the broker for the authoritative per-run
// terminal RunComplete events. The dispatcher (backend.runAgent) uses
// it to emit a reliable terminal event when a run fails before the
// coordinator could publish one of its own.
func (app *App) RunCompletions() *pubsub.Broker[notify.RunComplete] {
	return app.runCompletions
}

// ReportCurrentSession tells herdr which session the user is now
// viewing so it can persist a resumable reference for the pane. Safe
// to call when not running inside a herdr pane; the underlying client
// is nil-safe. Call this whenever the active session changes (load,
// new, or select).
func (app *App) ReportCurrentSession(sessionID string) {
	app.currentSessionID.Store(sessionID)
	app.herdrClient.SetSessionID(sessionID)
}

// CurrentSessionID returns the session last reported by the TUI.
func (app *App) CurrentSessionID() string {
	id, _ := app.currentSessionID.Load().(string)
	return id
}

// SetRunWorktree records the Git worktree the command's --worktree flag
// created, so `crush run --json` can report where the run happened.
func (app *App) SetRunWorktree(path string) {
	app.runWorktree = path
}

// RunNonInteractive runs the application in non-interactive mode with the
// given prompt, printing to stdout. With asJSON it prints one JSON object
// that describes the run instead of its text, and returns an [ExitError]
// when the run did not complete. Limits bound the steps and the time of the
// session's tree. An archived run hides the session it creates from the
// session lists.
func (app *App) RunNonInteractive(ctx context.Context, output io.Writer, prompt, largeModel, smallModel, reasoningEffort string, hideSpinner bool, continueSessionID string, useLast, asJSON bool, limits agent.RunLimits, archived bool) error {
	slog.Info("Running in non-interactive mode")

	// No dialog can answer an integrated pinentry prompt here, so GPG
	// would wait forever: let the agent's own pinentry ask instead.
	pinentry.DisableIntegration()

	// No dialog can answer an ssh prompt here, so ssh would wait forever:
	// let it fail instead.
	sshaskpass.DisableIntegration()

	// Re-initialize the coder agent without interactive-only tools.
	if err := app.InitCoderAgentNonInteractive(ctx); err != nil {
		return fmt.Errorf("failed to reinitialize agent for non-interactive mode: %w", err)
	}

	ctx, cancel := context.WithCancel(ctx)
	defer cancel()

	if largeModel != "" || smallModel != "" {
		if err := app.overrideModelsForNonInteractive(ctx, largeModel, smallModel); err != nil {
			return fmt.Errorf("failed to override models: %w", err)
		}
	}

	// The reasoning effort applies to the model that will actually run.
	// On a continued session without an explicit model override, the
	// model is resolved later from the session's last assistant message,
	// so the override is applied after that restore instead.
	deferredEffort := (continueSessionID != "" || useLast) && largeModel == "" && smallModel == ""
	if reasoningEffort != "" && !deferredEffort {
		if err := app.overrideReasoningEffort(ctx, reasoningEffort); err != nil {
			return err
		}
	}

	var (
		spinner     *format.Spinner
		stderrTTY   bool
		progress    bool
		interrupted bool
	)

	// The object is the whole output, and a spinner in raw mode would turn
	// Ctrl-C into a key press that the signal handling never sees.
	hideSpinner = hideSpinner || asJSON
	stderrTTY = term.IsTerminal(os.Stderr.Fd())
	progress = app.config.Config().Options.Progress == nil || *app.config.Config().Options.Progress

	if !hideSpinner && stderrTTY {
		activeTheme := ""
		if cfg := app.config.Config(); cfg != nil && cfg.Options != nil && cfg.Options.TUI != nil {
			activeTheme = cfg.Options.TUI.ActiveTheme
		}
		t := styles.ThemeFromConfig(activeTheme)

		spinner = format.NewSpinner(ctx, cancel, anim.Settings{
			Size:        10,
			Label:       "Generating",
			GradColorA:  t.WorkingGradFromColor,
			GradColorB:  t.WorkingGradToColor,
			CycleColors: true,
		})
		spinner.Start()
	}

	// Helper function to stop spinner once. A spinner the user stopped with
	// Ctrl-C or Esc saw a key press, not a signal, so its interrupt is
	// recorded here for the exit path.
	stopSpinner := func() {
		if !hideSpinner && spinner != nil {
			spinner.Stop()
			interrupted = interrupted || spinner.Interrupted()
			spinner = nil
		}
	}

	// Non-interactive runs get a single shot at the tool palette, so wait for
	// MCP initialization to settle before reading MCP tools. The coordinator
	// waits again for the same reason (it is the gate the client/server path
	// goes through); doing it here too surfaces the failure before we create a
	// session, and lets the UpdateModels below see every MCP tool. The wait is
	// bounded so a server wedged mid-handshake cannot stall the one-shot run
	// for its full connect timeout; past the budget the run proceeds without
	// the unfinished servers' tools.
	if err := mcp.WaitForInitBudget(ctx, mcp.InitWaitBudget); err != nil {
		return fmt.Errorf("failed to wait for MCP initialization: %w", err)
	}

	// force update of agent models before running so mcp tools are loaded
	app.Agent().UpdateModels(ctx)

	defer stopSpinner()

	sess, err := app.resolveSession(ctx, continueSessionID, useLast)
	if err != nil {
		return fmt.Errorf("failed to create session for non-interactive mode: %w", err)
	}

	if continueSessionID != "" || useLast {
		slog.Info("Continuing session for non-interactive run", "session_id", sess.ID)
		// If no explicit model override was requested, restore the
		// model/provider from the last assistant message in the
		// session, provided it is still available.
		if largeModel == "" && smallModel == "" {
			if err := app.restoreModelFromSession(ctx, sess.ID); err != nil {
				slog.Warn("Failed to restore model from session", "error", err)
			}
		}
	} else {
		slog.Info("Created session for non-interactive run", "session_id", sess.ID)
	}

	if archived {
		sess, err = app.archiveRunSession(ctx, sess)
		if err != nil {
			return fmt.Errorf("failed to archive the session: %w", err)
		}
	}

	if reasoningEffort != "" && deferredEffort {
		if err := app.overrideReasoningEffort(ctx, reasoningEffort); err != nil {
			return err
		}
	}

	// Automatically approve all permission requests for this non-interactive
	// session.
	app.Permissions.AutoApproveSession(sess.ID)

	// Report session identity to herdr.
	app.ReportCurrentSession(sess.ID)

	// With --json the object counts only the rows this command writes, so
	// the rows already in the session's tree are noted first.
	var start runStart
	if asJSON {
		if start, err = app.startRun(ctx, sess); err != nil {
			return fmt.Errorf("failed to read the session log: %w", err)
		}
	}

	// The command ends with its session tree, not with this first turn: a
	// teammate the turn started may still be working. The loop below keeps
	// printing the session's output meanwhile.
	done := make(chan runResponse, 1)
	coord := app.Agent()
	go func() {
		done <- runAndWait(ctx, coord, sess.ID, prompt, limits)
	}()
	if asJSON {
		// Nothing is streamed: the object is all that goes to output.
		return app.finishRunJSON(ctx, output, sess.ID, start, done)
	}

	messageEvents := app.Messages.Subscribe(ctx)
	messageReadBytes := make(map[string]int)
	var printed bool

	defer func() {
		if progress && stderrTTY {
			_, _ = fmt.Fprintf(os.Stderr, ansi.ResetProgressBar)
		}

		// Always print a newline at the end. If output is a TTY this will
		// prevent the prompt from overwriting the last line of output.
		_, _ = fmt.Fprintln(output)
	}()

	for {
		if progress && stderrTTY {
			// HACK: Reinitialize the terminal progress bar on every iteration
			// so it doesn't get hidden by the terminal due to inactivity.
			_, _ = fmt.Fprintf(os.Stderr, ansi.SetIndeterminateProgressBar)
		}

		select {
		case result := <-done:
			stopSpinner()
			if interrupted {
				return InterruptedExit(interrupted, nil)
			}
			if result.err != nil {
				if errors.Is(result.err, context.Canceled) || errors.Is(result.err, agent.ErrRequestCancelled) {
					slog.Debug("Non-interactive: agent processing cancelled", "session_id", sess.ID)
					return nil
				}
				return fmt.Errorf("agent processing failed: %w", result.err)
			}
			return nil

		case event := <-messageEvents:
			msg := event.Payload
			if msg.SessionID == sess.ID && msg.Role == message.Assistant && len(msg.Parts) > 0 {
				stopSpinner()

				content := msg.Content().String()
				readBytes := messageReadBytes[msg.ID]

				if len(content) < readBytes {
					slog.Error("Non-interactive: message content is shorter than read bytes", "message_length", len(content), "read_bytes", readBytes)
					return fmt.Errorf("message content is shorter than read bytes: %d < %d", len(content), readBytes)
				}

				part := content[readBytes:]
				// Trim leading whitespace. Sometimes the LLM includes leading
				// formatting and indentation, which we don't want here.
				// Newlines are included because assistant text is stored
				// verbatim (see OnTextDelta) to keep prompt-cache prefixes
				// byte-stable across turns.
				if readBytes == 0 {
					part = strings.TrimLeft(part, " \t\r\n")
				}
				// Ignore initial whitespace-only messages.
				if printed || strings.TrimSpace(part) != "" {
					printed = true
					fmt.Fprint(output, part)
				}
				messageReadBytes[msg.ID] = len(content)
			}

		case <-ctx.Done():
			stopSpinner()
			return InterruptedExit(interrupted, ctx.Err())
		}
	}
}

func (app *App) UpdateAgentModel(ctx context.Context) error {
	coord := app.Agent()
	if coord == nil {
		return fmt.Errorf("agent configuration is missing")
	}
	return coord.UpdateModels(ctx)
}

// ReloadSkills re-discovers the workspace's skills from the current
// configuration and refreshes agents and subscribers. It backs the
// "Reload Skills" command; client palettes refresh from the published
// skills event.
func (app *App) ReloadSkills(ctx context.Context) error {
	if app.Skills == nil {
		return nil
	}
	skills.Reload(app.Skills, config.SkillsDiscoveryConfig(app.config))
	coord := app.Agent()
	if coord == nil {
		return nil
	}
	return coord.RefreshSkills(ctx)
}

// ErrConfigReloadBusy is returned when a reload is requested while an agent
// is running. Models and tools are swapped per agent, so reloading mid-turn
// would change them under the request that is already streaming.
var ErrConfigReloadBusy = errors.New("cannot reload the configuration while an agent is running")

// ReloadConfig re-reads every config file (crushrc included) and applies the
// result to the live app: agent models, their tools, and skills. It backs the
// "Reload Configuration" command.
//
// Without it, config edits only take effect on the next start: the store
// keeps the snapshot it loaded at startup, and every per-turn refresh rebuilds
// from that snapshot rather than from disk.
//
// The reload is in place on purpose: it must not touch app-level services (the
// event broker, MCP clients, the app context). Long-lived subscribers such as
// the Discord remote-control bridge hold those, and a reload has to leave them
// connected.
func (app *App) ReloadConfig(ctx context.Context) error {
	if app.config == nil {
		return errors.New("configuration is not loaded")
	}
	if coord := app.Agent(); coord != nil && coord.IsBusy() {
		return ErrConfigReloadBusy
	}
	if err := app.config.ReloadFromDisk(ctx); err != nil {
		return err
	}
	// Skills first: the edit may have added skill paths, and the reloaded
	// manager feeds the tool list the model refresh rebuilds below.
	if err := app.ReloadSkills(ctx); err != nil {
		return err
	}
	if coord := app.Agent(); coord != nil {
		if err := coord.RefreshModels(ctx); err != nil {
			return err
		}
	}
	// LSP servers added by the edit start now. Already-running ones are left
	// alone by TrackConfigured, and the app context outlives this call.
	if app.LSPManager != nil {
		lspCtx := app.globalCtx
		if lspCtx == nil {
			lspCtx = context.Background()
		}
		go app.LSPManager.TrackConfigured(lspCtx)
	}
	// The files were read again: every surface's stale notice goes, whether
	// the terminal or a tab asked for the reload.
	app.SendEvent(ConfigReloadedMsg{})
	return nil
}

// configStalePollInterval is how often the app checks the tracked config
// files for edits made outside Crush.
const configStalePollInterval = 2 * time.Second

// ConfigReloadedMsg is sent when a reload read the config files again. The
// stale notice it clears belongs to every surface: the terminal's, and the
// browser's through the frames the gateway pumps (Task 15 fix round 1).
type ConfigReloadedMsg struct{}

// ConfigStaleMsg is sent when config files changed on disk since the last
// load. Crush keeps the config it loaded at startup, so an external edit
// (including a provider catalog refreshed in the background) needs an explicit
// reload before it applies.
type ConfigStaleMsg struct {
	// Changed and Missing hold the paths that differ from the loaded state.
	Changed []string
	Missing []string
}

// staleWatcher turns successive staleness snapshots into at most one notice
// per distinct change set. A change has to survive two consecutive polls so a
// write Crush is performing itself (and its follow-up staleness snapshot)
// never raises a false alarm, and a reload (which leaves the files clean)
// re-arms the watcher.
type staleWatcher struct {
	announced string
	pending   string
}

// observe records one poll and reports the notice to publish, if any.
func (w *staleWatcher) observe(staleness config.StalenessResult) (ConfigStaleMsg, bool) {
	if !staleness.Dirty {
		w.announced, w.pending = "", ""
		return ConfigStaleMsg{}, false
	}
	key := strings.Join(staleness.Changed, "\x00") + "\x01" + strings.Join(staleness.Missing, "\x00")
	if key == w.announced {
		return ConfigStaleMsg{}, false
	}
	if key != w.pending {
		w.pending = key
		return ConfigStaleMsg{}, false
	}
	w.announced = key
	return ConfigStaleMsg{Changed: staleness.Changed, Missing: staleness.Missing}, true
}

// watchConfigChanges polls the tracked config files and announces edits made
// outside Crush. It only notifies; applying them is the reload command's job.
func (app *App) watchConfigChanges(ctx context.Context) {
	if app.config == nil {
		return
	}
	ticker := time.NewTicker(configStalePollInterval)
	defer ticker.Stop()

	var watcher staleWatcher
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}

		if notice, ok := watcher.observe(app.config.ConfigStaleness()); ok {
			app.events.Publish(pubsub.UpdatedEvent, notice)
		}
	}
}

// restoreModelFromSession reads the last assistant message in the
// session and, if it used a different provider/model than the current
// config, overrides the preferred model in-memory (non-persistent)
// provided the provider/model is still available. This ensures that
// continuing a session uses the same model that produced the last
// response.
func (app *App) restoreModelFromSession(ctx context.Context, sessionID string) error {
	lastMsg, err := app.Messages.GetLastAssistantMessage(ctx, sessionID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		return fmt.Errorf("failed to get last assistant message: %w", err)
	}
	if lastMsg.Provider == "" || lastMsg.Model == "" {
		return nil
	}

	cfg := app.config.Config()
	currentLarge := cfg.Models[config.SelectedModelTypeMain]
	if currentLarge.Provider == lastMsg.Provider && currentLarge.Model == lastMsg.Model {
		return nil
	}

	if !cfg.IsModelAvailable(lastMsg.Provider, lastMsg.Model) {
		slog.Debug("Skipping model restoration: provider/model not available",
			"provider", lastMsg.Provider,
			"model", lastMsg.Model)
		return nil
	}

	app.config.OverridePreferredModel(config.SelectedModelTypeMain, config.SelectedModel{
		Provider: lastMsg.Provider,
		Model:    lastMsg.Model,
	})
	if _, ok := cfg.Models[config.SelectedModelTypeSmall]; !ok {
		smallModel := app.GetDefaultSmallModel(lastMsg.Provider)
		app.config.OverridePreferredModel(config.SelectedModelTypeSmall, smallModel)
	}
	if err := app.Agent().UpdateModels(ctx); err != nil {
		return fmt.Errorf("failed to update agent models: %w", err)
	}
	slog.Info("Restored model from session",
		"provider", lastMsg.Provider,
		"model", lastMsg.Model)
	return nil
}

// overrideModelsForNonInteractive parses the model strings and temporarily
// overrides the model configurations, then rebuilds the agent.
// Format: "model-name" (searches all providers) or "provider/model-name".
// Model matching is case-insensitive.
// If largeModel is provided but smallModel is not, the small model defaults to
// the provider's default small model.
func (app *App) overrideModelsForNonInteractive(ctx context.Context, largeModel, smallModel string) error {
	providers := app.config.Config().Providers.Copy()

	largeMatches, smallMatches, err := findModels(providers, largeModel, smallModel)
	if err != nil {
		return err
	}

	var largeProviderID string

	// Override the main model.
	if largeModel != "" {
		found, err := validateMatches(largeMatches, largeModel, "main")
		if err != nil {
			return err
		}
		largeProviderID = found.provider
		slog.Info("Overriding the main model for non-interactive run", "provider", found.provider, "model", found.modelID)
		app.config.OverridePreferredModel(config.SelectedModelTypeMain, config.SelectedModel{
			Provider: found.provider,
			Model:    found.modelID,
		})
	}

	// Override small model.
	switch {
	case smallModel != "":
		found, err := validateMatches(smallMatches, smallModel, "small")
		if err != nil {
			return err
		}
		slog.Info("Overriding small model for non-interactive run", "provider", found.provider, "model", found.modelID)
		app.config.OverridePreferredModel(config.SelectedModelTypeSmall, config.SelectedModel{
			Provider: found.provider,
			Model:    found.modelID,
		})

	case largeModel != "":
		// No small model specified, but the main model was - use the provider's default.
		smallCfg := app.GetDefaultSmallModel(largeProviderID)
		app.config.OverridePreferredModel(config.SelectedModelTypeSmall, smallCfg)
	}

	return app.Agent().UpdateModels(ctx)
}

// overrideReasoningEffort validates the requested reasoning effort against
// the main model in effect for this run (which may have been overridden by
// --model or restored from a continued session) and applies it as an
// in-memory override.
func (app *App) overrideReasoningEffort(ctx context.Context, reasoningEffort string) error {
	cfg := app.config.Config()
	selected, ok := cfg.Models[config.SelectedModelTypeMain]
	if !ok {
		return fmt.Errorf("no model selected; set one with the --model flag or 'model main'")
	}
	if err := cfg.ValidateReasoningEffort(selected.Provider, selected.Model, reasoningEffort); err != nil {
		return err
	}
	selected.ReasoningEffort = reasoningEffort
	slog.Info("Overriding reasoning effort for non-interactive run",
		"provider", selected.Provider,
		"model", selected.Model,
		"reasoning_effort", reasoningEffort)
	app.config.OverridePreferredModel(config.SelectedModelTypeMain, selected)
	return app.Agent().UpdateModels(ctx)
}

// GetDefaultSmallModel returns the default small model for the given
// provider. It prefers the model the user already selected on that provider,
// so Crush never bills a model the user did not choose, and falls back to the
// provider's declared default only when nothing else is available.
func (app *App) GetDefaultSmallModel(providerID string) config.SelectedModel {
	cfg := app.config.Config()
	mainModelCfg := cfg.Models[config.SelectedModelTypeMain]
	knownProviders, _ := config.Providers(cfg)

	small := cfg.DefaultSmallModel(providerID, mainModelCfg, knownProviders)
	slog.Info("Using default small model",
		"provider", small.Provider, "model", small.Model)
	return small
}

func (app *App) setupEvents() {
	ctx, cancel := context.WithCancel(app.globalCtx)
	app.eventsCtx = ctx
	subscribe(app, ctx, "sessions", app.Sessions.Subscribe)
	subscribe(app, ctx, "messages", app.Messages.Subscribe)
	subscribeMustDeliver(app, ctx, "permissions", app.Permissions.Subscribe)
	subscribeMustDeliver(app, ctx, "permissions-notifications", app.Permissions.SubscribeNotifications)
	subscribeMustDeliver(app, ctx, "question-batches", app.Questions.Subscribe)
	subscribeMustDeliver(app, ctx, "question-notifications", app.Questions.SubscribeNotifications)
	// SSH credential prompts hang a running ssh command if lost, so
	// the fan-in must not drop them.
	subscribeMustDeliver(app, ctx, "ssh-prompts", sshaskpass.DefaultPrompts().Subscribe)
	subscribeMustDeliver(app, ctx, "ssh-notifications", sshaskpass.DefaultPrompts().SubscribeNotifications)
	subscribeMustDeliver(app, ctx, "permissions-mode", app.Permissions.SubscribeModeChanges)
	subscribe(app, ctx, "history", app.History.Subscribe)
	subscribe(app, ctx, "agent-notifications", app.agentNotifications.Subscribe)
	// Pinentry transitions are rare and drive the terminal handover, so
	// they must not be dropped: a lost release/restore would leave the
	// terminal in the wrong state. The same goes for integrated pinentry
	// credential prompts, which hang a GPG command if lost.
	subscribeMustDeliver(app, ctx, "pinentry", app.Pinentry.Subscribe)
	subscribeMustDeliver(app, ctx, "pinentry-prompts", pinentry.DefaultPrompts().Subscribe)
	subscribeMustDeliver(app, ctx, "pinentry-notifications", pinentry.DefaultPrompts().SubscribeNotifications)
	subscribeMustDeliver(app, ctx, "run-completions", app.runCompletions.Subscribe)
	subscribe(app, ctx, "mcp", mcp.SubscribeEvents)
	subscribe(app, ctx, "mcp-channels", app.subscribeScopedChannelEvents)
	subscribe(app, ctx, "lsp", SubscribeLSPEvents)
	if app.Skills != nil {
		subscribe(app, ctx, "skills", app.Skills.SubscribeEvents)
	}
	cleanupFunc := func(context.Context) error {
		cancel()
		app.serviceEventsWG.Wait()
		app.events.Shutdown()
		return nil
	}
	app.cleanupFuncs = append(app.cleanupFuncs, cleanupFunc)
}

// subscribeScopedChannelEvents forwards channel message events for servers
// this workspace both declares in its MCP config and opted in (via
// --channels or channel_enabled; see mcp.ChannelOptIn).
// The MCP broker is process-global and channel events carry no workspace
// identity, so this per-app scoping is what keeps another workspace's channel
// messages out of this app's event stream (see mcp.SubscribeChannelEvents).
// The scoped events feed the TUI's in-process injection and, in server mode,
// the SSE stream to attached clients.
func (app *App) subscribeScopedChannelEvents(ctx context.Context) <-chan pubsub.Event[mcp.Event] {
	raw := mcp.SubscribeChannelEvents(ctx)
	scoped := make(chan pubsub.Event[mcp.Event], 64)
	go func() {
		defer close(scoped)
		for ev := range raw {
			mcpCfg, declared := app.config.Config().MCP[ev.Payload.Name]
			if !declared {
				continue
			}
			if !mcp.ChannelOptIn(mcpCfg, app.config.Overrides().EnabledChannels, ev.Payload.Name) {
				continue
			}
			select {
			case scoped <- ev:
			case <-ctx.Done():
				return
			}
		}
	}()
	return scoped
}

// eventCoalesceKey keeps at most one pending message update per message
// for each slow app.events subscriber.
func eventCoalesceKey(ev pubsub.Event[tea.Msg]) string {
	if e, ok := ev.Payload.(pubsub.Event[message.Message]); ok {
		return message.CoalesceKey(e)
	}
	return ""
}

// subscribe fans a service's event stream into the shared app.events
// broker on app.serviceEventsWG, re-publishing each upstream event as a
// tea.Msg. Upstream must-deliver events stay must-deliver. The goroutine
// exits when ctx is cancelled or the upstream channel closes. It is a free
// function rather than a method because generic methods are flagged by
// gopls ("method must have no type parameters"), which broke editor
// diagnostics for this package. It subscribes before the fan-in
// goroutine starts, so an event published as soon as it returns is not
// dropped.
func subscribe[T any](
	app *App,
	ctx context.Context,
	name string,
	subscriber func(context.Context) <-chan pubsub.Event[T],
) {
	subCh := subscriber(ctx)
	app.serviceEventsWG.Go(func() {
		for {
			select {
			case event, ok := <-subCh:
				if !ok {
					slog.Debug("Subscription channel closed", "name", name)
					return
				}
				if event.MustDeliver {
					app.events.PublishMustDeliver(ctx, pubsub.UpdatedEvent, tea.Msg(event))
				} else {
					app.events.Publish(pubsub.UpdatedEvent, tea.Msg(event))
				}
			case <-ctx.Done():
				slog.Debug("Subscription cancelled", "name", name)
				return
			}
		}
	})
}

// subscribeMustDeliver is the bounded-blocking fan-in variant of
// [subscribe]: it re-publishes upstream events onto the shared
// app.events broker using PublishMustDeliver instead of Publish. Use
// this for terminal events that subscribers cannot tolerate losing —
// notably RunComplete, which is the authoritative end-of-run signal
// for `crush run`. A lossy fan-in here can drop the only terminal
// event and hang non-interactive clients waiting on it. Like
// [subscribe], it subscribes before the fan-in goroutine starts.
func subscribeMustDeliver[T any](
	app *App,
	ctx context.Context,
	name string,
	subscriber func(context.Context) <-chan pubsub.Event[T],
) {
	subCh := subscriber(ctx)
	app.serviceEventsWG.Go(func() {
		for {
			select {
			case event, ok := <-subCh:
				if !ok {
					slog.Debug("Subscription channel closed", "name", name)
					return
				}
				app.events.PublishMustDeliver(ctx, pubsub.UpdatedEvent, tea.Msg(event))
			case <-ctx.Done():
				slog.Debug("Subscription cancelled", "name", name)
				return
			}
		}
	})
}

func (app *App) InitCoderAgent(ctx context.Context) error {
	return app.initCoderAgent(ctx, true)
}

// InitCoderAgentNonInteractive initializes the coder agent without
// interactive-only tools (e.g. question).
func (app *App) InitCoderAgentNonInteractive(ctx context.Context) error {
	return app.initCoderAgent(ctx, false)
}

// newCoordinatorContext returns the context for a coordinator that is not
// built yet, leaving the current coordinator's context running. It derives
// from the app's context, not the caller's: a server request or a UI
// operation that initializes the agent ends long before the coordinator
// should.
func (app *App) newCoordinatorContext() (context.Context, context.CancelFunc) {
	return context.WithCancel(app.globalCtx)
}

// adoptCoordinatorContext ends the current coordinator's context and makes
// stop the one that ends the next. Callers hold agentInitMu.
func (app *App) adoptCoordinatorContext(stop context.CancelFunc) {
	if app.stopCoordinator != nil {
		app.stopCoordinator()
	}
	app.stopCoordinator = stop
}

// initCoderAgent builds the workspace's coder coordinator. It is
// create-only: once a coordinator exists the call is a no-op, so a
// channel push initializing the agent headlessly cannot race a client
// attach into building a second coordinator. The one refinement is an
// upgrade: an interactive initializer replaces a coordinator that was
// built headlessly, so an attached client regains the interactive-only
// tools (notably question). A downgrade or a re-init while a run is in
// flight keeps the existing coordinator, because swapping it then
// would strand the run.
func (app *App) initCoderAgent(ctx context.Context, interactive bool) error {
	app.agentInitMu.Lock()
	defer app.agentInitMu.Unlock()
	if app.AgentCoordinator != nil {
		if !interactive || app.agentInteractive {
			return nil
		}
		if app.AgentCoordinator.IsBusy() {
			slog.Warn("Keeping headless coder agent: interactive init raced a running turn")
			return nil
		}
	}
	coderAgentCfg := app.config.Config().Agents[config.AgentCoder]
	if coderAgentCfg.ID == "" {
		return fmt.Errorf("coder agent configuration is missing")
	}
	// The replacement is built on a context of its own, and the current
	// coordinator keeps running until it exists: if building fails, the
	// app must not be left pointing at a coordinator that was shut down.
	coordinatorCtx, stopNew := app.newCoordinatorContext()
	coord, err := agent.NewCoordinator(coordinatorCtx, agent.CoordinatorOptions{
		Config:      app.config,
		Sessions:    app.Sessions,
		Messages:    app.Messages,
		Permissions: app.Permissions,
		Questions:   app.Questions,
		History:     app.History,
		FileTracker: app.FileTracker,
		LSPManager:  app.LSPManager,
		Notify:      app.agentNotifications,
		RunComplete: app.runCompletions,
		Skills:      app.Skills,
		HookRunner:  app.hookRunner,
		Interactive: interactive,
		ShellOwner:  app,
	})
	if err != nil {
		stopNew()
		slog.Error("Failed to create coder agent", "err", err)
		return err
	}
	if old := app.AgentCoordinator; old != nil {
		// Interactive upgrade: cancel anything the headless coordinator
		// still has in flight. The IsBusy check above covers the common
		// case, but a channel push can start a run between the check and
		// the swap, and nothing reaches the old coordinator afterwards.
		old.CancelAll()
	}
	app.adoptCoordinatorContext(stopNew)
	app.AgentCoordinator = coord
	app.agentInteractive = interactive
	if app.config.Config().Permissions.GetAutoReview() {
		if setter, ok := app.Permissions.(permission.ReviewerSetter); ok {
			if reviewer, ok := coord.(interface {
				ReviewToolCall(context.Context, permission.PermissionRequest) (permission.ReviewDecision, error)
			}); ok {
				setter.SetReviewer(reviewer.ReviewToolCall)
			}
		}
	}
	return nil
}

// Agent returns the current coder coordinator under the init lock. Every
// reader of the AgentCoordinator field goes through here, so an
// interactive upgrade replacing a headless coordinator cannot race a
// dispatch into calling methods on a half-replaced value. The returned
// coordinator may be swapped for a newer one right after the call; a
// superseded coordinator has been cancelled and is safe to finish calls
// on.
func (app *App) Agent() agent.Coordinator {
	app.agentInitMu.Lock()
	defer app.agentInitMu.Unlock()
	return app.AgentCoordinator
}

// Subscribe sends events to the TUI as tea.Msgs.
func (app *App) Subscribe(program *tea.Program) {
	defer log.RecoverPanic("app.Subscribe", func() {
		slog.Info("TUI subscription panic: attempting graceful shutdown")
		program.Quit()
	})

	app.tuiWG.Add(1)
	tuiCtx, tuiCancel := context.WithCancel(app.globalCtx)
	app.cleanupFuncs = append(app.cleanupFuncs, func(context.Context) error {
		slog.Debug("Cancelling TUI message handler")
		tuiCancel()
		app.tuiWG.Wait()
		return nil
	})
	defer app.tuiWG.Done()

	events := app.events.Subscribe(tuiCtx)
	for {
		select {
		case <-tuiCtx.Done():
			slog.Debug("TUI message handler shutting down")
			return
		case ev, ok := <-events:
			if !ok {
				slog.Debug("TUI message channel closed")
				return
			}
			program.Send(ev.Payload)
		}
	}
}

// Shutdown performs a graceful shutdown of the application.
func (app *App) Shutdown() {
	start := time.Now()
	defer func() { slog.Debug("Shutdown took " + time.Since(start).String()) }()

	// Stop the coordinator first, so no wake-up run starts after CancelAll
	// collected the active ones, then cancel all agents and wait for them to
	// finish. This must complete before closing the DB so agents can finish
	// writing their state.
	app.agentInitMu.Lock()
	stopCoordinator := app.stopCoordinator
	app.agentInitMu.Unlock()
	if stopCoordinator != nil {
		stopCoordinator()
	}
	if coord := app.Agent(); coord != nil {
		coord.CancelAll()
	}
	app.fireSessionEnd()

	// Shared shutdown context for all timeout-bounded cleanup.
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	// Drain any debounced message updates before the DB-close cleanup
	// runs in the parallel block below. message.Service buffers
	// streaming deltas (see internal/message/message.go) and we must
	// land them while the connection is still open.
	if app.Messages != nil {
		if err := app.Messages.FlushAll(shutdownCtx); err != nil {
			slog.Error("Failed to flush pending message updates on shutdown", "error", err)
		}
	}

	// Now run remaining cleanup tasks in parallel.
	var wg sync.WaitGroup

	// Send exit event
	wg.Go(func() {
		event.AppExited()
	})

	// Kill the background shells this app started. The shell manager is
	// shared by the whole process, and the server hosts one app per
	// workspace, so other workspaces' shells must keep running.
	wg.Go(func() {
		shell.GetBackgroundShellManager().KillOwned(shutdownCtx, app)
	})

	// Close herdr client to stop its background writer.
	app.herdrClient.Close()

	// Shutdown all LSP clients.
	wg.Go(func() {
		app.LSPManager.KillAll(shutdownCtx)
	})

	// Stop the Claude Agent provider's processes so they do not outlive Crush.
	wg.Go(func() {
		claudeagent.DefaultManager(filepath.Dir(config.GlobalConfigData())).Close()
	})

	// Call all cleanup functions.
	for _, cleanup := range app.cleanupFuncs {
		if cleanup != nil {
			wg.Go(func() {
				if err := cleanup(shutdownCtx); err != nil {
					slog.Error("Failed to cleanup app properly on shutdown", "error", err)
				}
			})
		}
	}
	wg.Wait()
}

// checkForUpdates checks for available updates.
func (app *App) checkForUpdates(ctx context.Context) {
	checkCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	info, err := update.Check(checkCtx, version.Version, update.Default)
	if err != nil || !info.Available() {
		return
	}
	app.events.Publish(pubsub.UpdatedEvent, UpdateAvailableMsg{
		CurrentVersion: info.Current,
		LatestVersion:  info.Latest,
		IsDevelopment:  info.IsDevelopment(),
	})
}
