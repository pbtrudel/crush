// Package web implements web mode: a loopback HTTP gateway that serves a
// browser UI mirroring one crush session.
package web

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"charm.land/catwalk/v3/pkg/catwalk"
	"github.com/charmbracelet/crush/internal/commands"
	"github.com/charmbracelet/crush/internal/config"
	"github.com/charmbracelet/crush/internal/oauth/signin"
	"github.com/charmbracelet/crush/internal/workspace"
)

// Options configures a Gateway.
type Options struct {
	Workspace workspace.Workspace
	// Assets overrides the embedded frontend; nil uses the embedded dist.
	Assets fs.FS
	// OnSessionCreated is called with the id of a session the terminal
	// should open, whether the browser created it or followed it. It may
	// be nil.
	OnSessionCreated func(id string)
	// OnInputModeRequested is called when the browser asks to switch
	// between plan and code mode. The terminal performs the switch. It
	// may be nil.
	OnInputModeRequested func(plan bool)
	// OnPlanHandoff is called when the browser confirms a ready plan.
	// The terminal makes the switch and clears the plan. It may be nil.
	OnPlanHandoff func(sessionID string, yolo bool)
	// OnDetach is called when the browser asks to stop web mode. The
	// caller stops the gateway; the TUI keeps running. Nil means no
	// terminal is attached, and the detach route answers 503.
	OnDetach func()
	// OnAutomation runs a /goal or /loop command in the terminal, which
	// owns the automation state, and returns the reply to show. Nil means
	// no terminal is attached, and the automation route answers 503.
	OnAutomation func(ctx context.Context, sessionID, name, args string) (string, error)
	// OnRemoteControl toggles the terminal's Discord bridge for the
	// session, the way its palette does, and returns the resulting state
	// (a RemoteControl constant). Nil means no terminal is attached, and
	// the remote control route answers 503.
	OnRemoteControl func(ctx context.Context, sessionID string) (string, error)
	// InputMode is the terminal's mode when the gateway starts. Empty
	// means code.
	InputMode string
	// PlanReady is the session whose ready plan waits for confirmation
	// when the gateway starts. Empty means none.
	PlanReady string
	// AgentTeamsDir holds team.json and agents.json. Empty derives it from
	// the workspace config's data directory; with no config there is no
	// team to watch.
	AgentTeamsDir string
	// LoadCommands loads the custom commands the browser lists and runs.
	// Nil uses commands.LoadCustomCommands with the workspace config,
	// which lists none when there is no config.
	LoadCommands func(*config.Config) ([]commands.CustomCommand, error)
	// KnownProviders lists the provider catalog the sign-in picker offers.
	// Nil loads it with config.Providers.
	KnownProviders func(*config.Config) ([]catwalk.Provider, error)
	// TestAPIKey checks a provider API key before it is saved. Nil builds a
	// config.ProviderConfig from the catalog entry and runs TestConnection.
	TestAPIKey func(ctx context.Context, p catwalk.Provider, key string, r config.VariableResolver) error
	// SignInFlow creates the OAuth flow a browser sign-in runs. Nil uses
	// the shared flows in internal/oauth/signin.
	SignInFlow func(providerID string) (signin.Flow, error)
	// Now returns the current time the sign-in timestamps are measured
	// from. Nil uses time.Now; webfake pins it from WEBFAKE_CLOCK.
	Now func() time.Time
	// DockerMCPAvailable reports whether Docker MCP can be enabled. Nil
	// reads the shared cache the terminal's dialog fills; webfake sets it.
	DockerMCPAvailable func() bool
	// automationTimeout overrides how long the automation route waits for
	// the terminal's reply in tests.
	automationTimeout time.Duration
	// idleTimeout overrides the idle limit in tests. The keep-alive ping
	// interval follows it, so a shorter limit also pings sooner.
	idleTimeout time.Duration
	// teamPollInterval overrides teamPollInterval in tests.
	teamPollInterval time.Duration
	// projectInitTimeout overrides how long the config route waits for the
	// project-state read in tests.
	projectInitTimeout time.Duration
	// mcpAuthPoll overrides how long an MCP auth request waits for the
	// OAuth URL in tests.
	mcpAuthPoll time.Duration
	// launchFileTTL overrides how long an unused launch file lives in
	// tests.
	launchFileTTL time.Duration
	// shellTick replaces the shell flush ticker in tests, so a test can
	// decide exactly when coalesced output is published.
	shellTick <-chan time.Time
}

// Gateway is a running web mode server bound to the loopback interface.
type Gateway struct {
	ws      workspace.Workspace
	secret  string
	port    int
	ln      net.Listener
	srv     *http.Server
	ctx     context.Context
	cancel  context.CancelFunc
	done    chan struct{}
	hub     *hub
	pending *pending
	// configStale is the last config signal the pump saw: whether a file
	// changed on disk since the loaded config. The bootstrap reports it, so
	// a tab that missed the frame while disconnected starts with the notice
	// the frames would have raised (Ruling R15).
	configStale atomic.Bool
	// securePubMu serialises publishing the open secure prompts, so a
	// publish that read an older set can never land after a newer one.
	securePubMu sync.Mutex
	idle        time.Duration
	// team rereads the Agent Team files; teamDone closes when its
	// watcher settles on shutdown.
	team     *teamWatcher
	teamDone chan struct{}
	// modelDone closes when the model watch goroutine settles on
	// shutdown.
	modelDone chan struct{}
	// fileStats memoizes the edited-file line counts every snapshot and
	// file list asks for.
	fileStats *fileStatCache
	// diffs bounds the diff work every tab shares, so three tabs
	// refreshing at once queue instead of stacking up.
	diffs *diffSlots
	// fileReads bounds the workspace file reads every tab shares: each
	// holds up to 32 MiB until it is written.
	fileReads *diffSlots
	// searches bounds the workspace walks every tab shares.
	searches *diffSlots
	// apiRoutes lists every token-guarded /api pattern, method included,
	// in registration order. The auth test walks it so a route cannot
	// ship without being covered by the token check. The login route is
	// not here: it has to answer without a token.
	apiRoutes []string
	// loadCommandsFn is Options.LoadCommands; nil falls back to reading
	// the workspace config.
	loadCommandsFn func(*config.Config) ([]commands.CustomCommand, error)
	// knownProvidersFn is Options.KnownProviders; nil falls back to
	// defaultKnownProviders.
	knownProvidersFn func(*config.Config) ([]catwalk.Provider, error)
	// testAPIKeyFn is Options.TestAPIKey; nil falls back to TestConnection.
	testAPIKeyFn func(context.Context, catwalk.Provider, string, config.VariableResolver) error
	// shellTick replaces the shell flush ticker in tests, so a test can
	// decide exactly when coalesced output is published.
	shellTick <-chan time.Time
	// shells holds the cancel func of every running shell command, keyed
	// by run id. shellWG lets Shutdown wait for them before the hub
	// closes, and shellsClosed refuses a run started during shutdown.
	shellMu      sync.Mutex
	shells       map[string]context.CancelFunc
	shellWG      sync.WaitGroup
	shellsClosed bool
	// auths holds every running MCP OAuth flow, keyed by server name. The
	// entry is a pointer so a cancelled flow's cleanup can tell whether it
	// still owns the entry. authWG lets Shutdown wait for them before the
	// hub closes, and authsClosed refuses a flow started during shutdown.
	authMu      sync.Mutex
	auths       map[string]*mcpAuthFlow
	authWG      sync.WaitGroup
	authsClosed bool
	// lspMu guards the one start drain the gateway runs: lspStarting,
	// lspPath (the path it is on) and lspQueue with lspQueued (the paths
	// waiting behind it), plus lspClosed, which refuses new work during
	// shutdown. lspWG covers the whole drain, so Shutdown waits for the
	// queued paths too. lspCtx is what every start runs on: cancelling it
	// bounds a client-mode call whose server is gone, though the
	// in-process manager runs its own servers and may ignore it.
	lspMu       sync.Mutex
	lspStarting bool
	lspPath     string
	lspQueue    []string
	lspQueued   map[string]struct{}
	lspClosed   bool
	lspCtx      context.Context
	lspCancel   context.CancelFunc
	lspWG       sync.WaitGroup
	// authPoll overrides how long an auth request waits for the URL.
	authPoll time.Duration
	// signinMu guards signin, the one sign-in flow the gateway runs, and
	// signinClosed, which refuses a flow started during shutdown.
	// signinWG lets Shutdown wait for the flow's goroutines before the hub
	// closes. Add is called under signinMu after the signinClosed check,
	// so a goroutine can never start after Shutdown began waiting.
	signinMu     sync.Mutex
	signin       *signinRun
	signinWG     sync.WaitGroup
	signinClosed bool
	// signInFlowFn is Options.SignInFlow; nil falls back to signin.New.
	signInFlowFn func(string) (signin.Flow, error)
	// now is Options.Now; nil falls back to time.Now.
	now func() time.Time
	// dockerMCPAvailableFn is Options.DockerMCPAvailable; nil reads the
	// shared availability cache.
	dockerMCPAvailableFn func() bool
	// automationTimeout is Options.automationTimeout; zero uses the
	// default.
	automationTimeout time.Duration
	// projectInitTimeout is Options.projectInitTimeout; zero uses
	// projectInitTimeout's default.
	projectInitTimeout time.Duration
	// projectMu guards projectRead, the one project-state read every
	// config request shares. Sharing it caps the goroutines a stalled
	// stat can leave behind at one.
	projectMu   sync.Mutex
	projectRead *projectRead
	// launchMu guards launch, the private redirect file handed to the
	// browser opener so the token stays out of its arguments, its TTL
	// timer and generation, and launchClosed, which refuses a file after
	// Shutdown. Every timer reset bumps the generation, so a callback that
	// fired just before it cannot remove the renewed file.
	launchMu     sync.Mutex
	launch       *launchFile
	launchTimer  *time.Timer
	launchGen    uint64
	launchClosed bool
	launchTTL    time.Duration

	// onMu guards the callbacks, which the controller may replace while
	// the gateway is running.
	onMu                 sync.RWMutex
	onSessionCreated     func(string)
	onInputModeRequested func(bool)
	onPlanHandoff        func(string, bool)
	onAutomation         func(ctx context.Context, sessionID, name, args string) (string, error)
	onRemoteControl      func(ctx context.Context, sessionID string) (string, error)

	// onDetach is Options.OnDetach, fixed at start. The detach route
	// answers 503 no_terminal when it is nil, and runs it once.
	onDetach func()
	// detachOnce makes a second detach request a no-op: a double click
	// must not ask the terminal to stop web mode twice.
	detachOnce sync.Once
	// closingReason is the reason the gateway_closing frame carries. The
	// detach route sets it before the shutdown it asks for; the empty
	// value means the normal exit.
	closingReason atomic.Value

	modeMu    sync.RWMutex
	inputMode string
	planReady string

	// modelMu guards lastModel, the model info the hub last announced, and
	// modelGen, which counts handler announces. The handlers and the watch
	// both announce through it, so a switch made in the browser reaches
	// every tab once, the watch does not repeat it, and a watch read that
	// started before an announce cannot publish over it.
	modelMu   sync.Mutex
	lastModel ModelInfo
	modelGen  uint64

	// statusMu guards statuses, the last status published per session, so a
	// refresh announces a value only when it really changed.
	statusMu sync.Mutex
	statuses map[string]string
	// queueMu guards queues, the last queue published per session, so a
	// refresh announces a queue only when it really changed.
	queueMu sync.Mutex
	queues  map[string][]string
	// settleMu guards settles, the one re-check timer pending per session,
	// and settleSeq, which tells a live timer from one a newer run end
	// replaced. settleClosed refuses a timer armed during shutdown, so no
	// re-check publishes after the hub closes.
	settleMu     sync.Mutex
	settles      map[string]*statusSettle
	settleSeq    uint64
	settleClosed bool
}

// Start binds 127.0.0.1 on a random port and serves until Shutdown.
func Start(ctx context.Context, opts Options) (*Gateway, error) {
	if opts.Workspace == nil {
		return nil, errors.New("web: workspace is required")
	}
	secret, err := newToken()
	if err != nil {
		return nil, fmt.Errorf("web: generate token: %w", err)
	}
	ln, err := (&net.ListenConfig{}).Listen(ctx, "tcp", "127.0.0.1:0")
	if err != nil {
		return nil, fmt.Errorf("web: listen: %w", err)
	}
	assets := opts.Assets
	if assets == nil {
		assets = embeddedAssets()
	}
	knownProvidersFn := opts.KnownProviders
	if knownProvidersFn == nil {
		knownProvidersFn = defaultKnownProviders
	}
	testAPIKeyFn := opts.TestAPIKey
	if testAPIKeyFn == nil {
		// The catalog endpoint resolves with the workspace resolver, while
		// the key is checked as typed.
		ws := opts.Workspace
		testAPIKeyFn = func(ctx context.Context, p catwalk.Provider, key string, r config.VariableResolver) error {
			return testAPIKey(ctx, p, key, r, ws.Resolver())
		}
	}
	signInFlowFn := opts.SignInFlow
	if signInFlowFn == nil {
		signInFlowFn = signin.New
	}
	gctx, cancel := context.WithCancel(context.WithoutCancel(ctx))
	lspCtx, lspCancel := context.WithCancel(gctx)
	now := opts.Now
	if now == nil {
		now = time.Now
	}
	port := ln.Addr().(*net.TCPAddr).Port
	slots := newDiffSlots(maxConcurrentDiffs)
	g := &Gateway{
		ws:        opts.Workspace,
		secret:    secret,
		port:      port,
		ln:        ln,
		ctx:       gctx,
		cancel:    cancel,
		lspCtx:    lspCtx,
		lspCancel: lspCancel,
		done:      make(chan struct{}),
		hub:       newHub(),
		pending:   newPending(),
		idle:      cmp.Or(opts.idleTimeout, idleTimeout),
		team:      newTeamWatcher(teamDir(opts)),
		teamDone:  make(chan struct{}),
		modelDone: make(chan struct{}),
		fileStats: newFileStatCache(slots),
		diffs:     slots,
		fileReads: newDiffSlots(maxConcurrentFileReads),
		searches:  newDiffSlots(maxConcurrentSearches),
		shells:    make(map[string]context.CancelFunc),
		lspQueued: make(map[string]struct{}),
		auths:     make(map[string]*mcpAuthFlow),
		authPoll:  opts.mcpAuthPoll,
		launchTTL: cmp.Or(opts.launchFileTTL, launchFileTTL),
		shellTick: opts.shellTick,

		loadCommandsFn:       opts.LoadCommands,
		knownProvidersFn:     knownProvidersFn,
		testAPIKeyFn:         testAPIKeyFn,
		signInFlowFn:         signInFlowFn,
		now:                  now,
		dockerMCPAvailableFn: opts.DockerMCPAvailable,
		automationTimeout:    opts.automationTimeout,
		projectInitTimeout:   opts.projectInitTimeout,
		onSessionCreated:     opts.OnSessionCreated,
		onInputModeRequested: opts.OnInputModeRequested,
		onPlanHandoff:        opts.OnPlanHandoff,
		onDetach:             opts.OnDetach,
		onAutomation:         opts.OnAutomation,
		onRemoteControl:      opts.OnRemoteControl,
		inputMode:            normalizeInputMode(opts.InputMode),
		planReady:            opts.PlanReady,
		statuses:             make(map[string]string),
		queues:               make(map[string][]string),
		settles:              make(map[string]*statusSettle),
	}
	g.srv = &http.Server{
		Handler:           g.guard(g.routes(assets)),
		ReadHeaderTimeout: 10 * time.Second,
	}
	g.seedSessionStatuses(ctx)
	// Seed the team watcher without publishing, so the first snapshot
	// already carries the roster and a fresh hub still starts at seq 0.
	g.team.poll()
	go g.watchTeam(cmp.Or(opts.teamPollInterval, teamPollInterval))
	// The model the hub starts from is the one at load, seeded before the
	// pump starts so an unchanged model never publishes a frame.
	g.seedModel()
	go g.watchModelLoop(modelWatchInterval)
	// Subscribe before Start returns so no event emitted right after it
	// is lost. The session the terminal views is read here, not in the
	// pump goroutine: a goroutine that starts late would adopt a session
	// changed in the meantime as its baseline and never announce the
	// change.
	events := g.ws.SubscribeEvents(g.ctx)
	go g.pump(events, g.ws.CurrentSessionID())
	go func() {
		defer close(g.done)
		if err := g.srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			slog.Error("Web gateway stopped", "error", err)
		}
	}()
	return g, nil
}

func (g *Gateway) routes(assets fs.FS) http.Handler {
	mux := http.NewServeMux()
	api := http.NewServeMux()
	g.registerAPI(api)
	// The login route must work without a token, so it bypasses
	// requireAuth and the registry g.route fills.
	mux.HandleFunc("POST /api/auth", g.handleAuth)
	mux.Handle("/api/", g.requireAuth(api))
	mux.Handle("/", assetHandler(assets))
	return mux
}

// URL returns the gateway origin, without the token.
func (g *Gateway) URL() string { return fmt.Sprintf("http://127.0.0.1:%d", g.port) }

// LaunchURL returns the URL that authenticates a browser tab. The token
// travels in the fragment so it never reaches server logs.
func (g *Gateway) LaunchURL() string { return g.URL() + "/#t=" + g.secret }

func (g *Gateway) token() string { return g.secret }

// setOnSessionCreated replaces the callback for sessions the terminal
// should open. It is safe to call while a handler is notifying.
func (g *Gateway) setOnSessionCreated(fn func(string)) {
	g.onMu.Lock()
	g.onSessionCreated = fn
	g.onMu.Unlock()
}

// notifyOpenSession asks the terminal to open a session, whether the
// browser created it or followed an existing one. No callback means no
// terminal is attached, which is fine.
func (g *Gateway) notifyOpenSession(id string) {
	g.onMu.RLock()
	fn := g.onSessionCreated
	g.onMu.RUnlock()
	if fn != nil {
		fn(id)
	}
}

// setOnInputModeRequested replaces the callback for browser mode switches.
// It is safe to call while a handler is notifying.
func (g *Gateway) setOnInputModeRequested(fn func(bool)) {
	g.onMu.Lock()
	g.onInputModeRequested = fn
	g.onMu.Unlock()
}

// notifyInputModeRequested asks the terminal to switch modes. No callback
// means no terminal is attached, which is fine.
func (g *Gateway) notifyInputModeRequested(plan bool) {
	g.onMu.RLock()
	fn := g.onInputModeRequested
	g.onMu.RUnlock()
	if fn != nil {
		fn(plan)
	}
}

// setOnPlanHandoff replaces the callback for browser plan confirms. It is
// safe to call while a handler is notifying.
func (g *Gateway) setOnPlanHandoff(fn func(string, bool)) {
	g.onMu.Lock()
	g.onPlanHandoff = fn
	g.onMu.Unlock()
}

// notifyPlanHandoff asks the terminal to confirm a ready plan. It reports
// whether a terminal is attached, so the caller can answer the browser
// instead of pretending the confirm went through.
func (g *Gateway) notifyPlanHandoff(sessionID string, yolo bool) bool {
	g.onMu.RLock()
	fn := g.onPlanHandoff
	g.onMu.RUnlock()
	if fn == nil {
		return false
	}
	fn(sessionID, yolo)
	return true
}

// setOnAutomation replaces the callback for browser automation commands. It
// is safe to call while a handler is reading it.
func (g *Gateway) setOnAutomation(fn func(ctx context.Context, sessionID, name, args string) (string, error)) {
	g.onMu.Lock()
	g.onAutomation = fn
	g.onMu.Unlock()
}

// automationCallback returns the terminal callback for automation commands,
// or nil when no terminal is attached.
func (g *Gateway) automationCallback() func(ctx context.Context, sessionID, name, args string) (string, error) {
	g.onMu.RLock()
	defer g.onMu.RUnlock()
	return g.onAutomation
}

// setOnRemoteControl replaces the callback for browser remote control
// toggles. It is safe to call while a handler is reading it.
func (g *Gateway) setOnRemoteControl(fn func(ctx context.Context, sessionID string) (string, error)) {
	g.onMu.Lock()
	g.onRemoteControl = fn
	g.onMu.Unlock()
}

// remoteControlCallback returns the terminal callback for remote control
// toggles, or nil when no terminal is attached.
func (g *Gateway) remoteControlCallback() func(ctx context.Context, sessionID string) (string, error) {
	g.onMu.RLock()
	defer g.onMu.RUnlock()
	return g.onRemoteControl
}

// InputMode returns the mode the terminal last reported.
func (g *Gateway) InputMode() string {
	g.modeMu.RLock()
	defer g.modeMu.RUnlock()
	return g.inputMode
}

// SetInputMode records the terminal's mode and tells every tab. It is a
// pure in-memory call: the hub only queues the frame. The publish happens
// under the same lock as the update so concurrent reports cannot publish an
// older mode after a newer one.
func (g *Gateway) SetInputMode(plan bool) {
	mode := inputModeCode
	if plan {
		mode = inputModePlan
	}
	g.modeMu.Lock()
	defer g.modeMu.Unlock()
	changed := g.inputMode != mode
	g.inputMode = mode
	if changed {
		g.hub.publishJSON(frameInputMode, map[string]string{"mode": mode})
	}
}

// PlanReadySessionID returns the session whose ready plan waits for
// confirmation, or the empty string when none does.
func (g *Gateway) PlanReadySessionID() string {
	g.modeMu.RLock()
	defer g.modeMu.RUnlock()
	return g.planReady
}

// SetPlanReady records the terminal's pending ready plan and tells every
// tab. An empty id clears it. Like SetInputMode it is a pure in-memory call,
// and the publish happens under the same lock as the update so concurrent
// reports cannot publish an older plan after a newer one.
func (g *Gateway) SetPlanReady(sessionID string) {
	g.modeMu.Lock()
	defer g.modeMu.Unlock()
	if g.planReady == sessionID {
		return
	}
	g.planReady = sessionID
	g.hub.publishJSON(framePlanReady, map[string]string{"session_id": sessionID})
}

// reportInputModeRefused tells every tab why the terminal kept its mode.
// A refused switch is a busy agent, so the frame carries the same agent_busy
// code the routes answer on a conflict. It is a contract for clients; the
// browser does not branch on it in M3.
func (g *Gateway) reportInputModeRefused(reason string) {
	g.hub.publishJSON(frameError, webErrorPayload("", "agent_busy", reason))
}

const (
	inputModeCode = "code"
	inputModePlan = "plan"
)

// closingReasonText is the reason the gateway_closing frame carries: the
// one the detach route stored, or the normal exit when nothing did.
func (g *Gateway) closingReasonText() string {
	if reason, ok := g.closingReason.Load().(string); ok {
		return reason
	}
	return "crush exited"
}

func normalizeInputMode(mode string) string {
	if mode == inputModePlan {
		return inputModePlan
	}
	return inputModeCode
}

// Shutdown tells every tab the session ended, drains their queues and
// stops the server.
func (g *Gateway) Shutdown(ctx context.Context) error {
	// A launch file handed to a browser opener after shutdown began would
	// outlive the process with the token in it, so the gateway stops
	// writing them before anything else stops.
	g.launchMu.Lock()
	g.launchClosed = true
	g.launchMu.Unlock()
	// The status re-checks are timer goroutines that publish, so they stop
	// here, before the hub closes. A re-check that already passed the
	// closed check only publishes into a hub with no readers.
	g.settleMu.Lock()
	g.settleClosed = true
	for id, entry := range g.settles {
		entry.timer.Stop()
		delete(g.settles, id)
	}
	g.settleMu.Unlock()
	// Cancel every running shell and MCP OAuth flow, then wait for them
	// before the hub closes, so no final frame is published into a closed
	// hub. The wait honours the caller's deadline: work that ignores
	// cancellation must not hold shutdown open.
	g.shellMu.Lock()
	g.shellsClosed = true
	for _, cancel := range g.shells {
		cancel()
	}
	g.shellMu.Unlock()
	g.authMu.Lock()
	g.authsClosed = true
	for _, flow := range g.auths {
		flow.cancel()
	}
	g.authMu.Unlock()
	// The start drain is cancelled here, before the wait below, so a
	// client-mode call whose server is gone settles without using up the
	// caller's deadline. The in-process manager runs its own servers, so a
	// start that ignores the context is bounded by the same deadline.
	g.lspMu.Lock()
	g.lspClosed = true
	g.lspCancel()
	g.lspMu.Unlock()
	// A running sign-in is cancelled and its listener freed here, before
	// the wait below, so its goroutines settle while the hub is still
	// open.
	g.signinMu.Lock()
	g.signinClosed = true
	g.stopRunLocked(g.signin)
	g.signinMu.Unlock()
	workDone := make(chan struct{})
	go func() {
		g.shellWG.Wait()
		g.authWG.Wait()
		g.lspWG.Wait()
		g.signinWG.Wait()
		close(workDone)
	}()
	select {
	case <-workDone:
	case <-ctx.Done():
	}
	g.hub.publishJSON(frameClosing, map[string]string{"reason": g.closingReasonText()})
	g.hub.close()
	g.removeLaunchFile()
	g.cancel()
	// The watchers settle on their own, but a caller's deadline outranks
	// them: an expired context must not leave Shutdown waiting on a file
	// read or a workspace call that never returns.
	select {
	case <-g.teamDone:
	case <-ctx.Done():
	}
	select {
	case <-g.modelDone:
	case <-ctx.Done():
	}
	err := g.srv.Shutdown(ctx)
	<-g.done
	return err
}

// followInterval is how often the gateway checks which session the
// terminal is viewing. Polling keeps the TUI free of web-specific hooks.
const followInterval = 250 * time.Millisecond

// modelWatchInterval is how often the gateway checks the agent's model. A
// change made in the terminal reaches a tab within two seconds, which is
// often enough for the HUD and cheap enough to poll.
const modelWatchInterval = 2 * time.Second

// pump turns workspace events into frames and reports session and model
// changes the terminal makes. last is the session the terminal was viewing
// when the gateway started.
func (g *Gateway) pump(events <-chan any, last string) {
	ticker := time.NewTicker(followInterval)
	defer ticker.Stop()
	for {
		select {
		case <-g.ctx.Done():
			return
		case ev, ok := <-events:
			if !ok {
				// The workspace stopped sending events, but the terminal
				// can still switch sessions and models; keep following it.
				slog.Warn("Workspace events stopped; the tab keeps following the terminal")
				events = nil
				continue
			}
			// A request names the session that asked; the top-level session
			// it runs under is resolved before the pending store sees it, so
			// the status and the frame below both read the root.
			if sessionID := interactionSessionID(ev); sessionID != "" {
				g.resolveRoot(g.ctx, sessionID)
			}
			if g.pending.observe(ev) {
				g.publishSecurePrompts()
			}
			sessionID := statusSessionID(ev)
			if sessionID != "" {
				status := g.refreshSessionStatus(sessionID)
				// The agent clears its busy flag after it publishes
				// run_complete, so a run end can still read running.
				// The value comes from the refresh, so a busy flag that
				// clears right after it cannot skip the re-checks.
				if runEnded(ev) && status == statusRunning {
					g.settleSessionStatus(sessionID)
				}
				// A subagent waiting for the person makes its top-level
				// session wait too: that is the row the person can open.
				if root, _ := g.pending.root(sessionID); root != sessionID {
					g.refreshSessionStatus(root)
				}
			}
			if stale, known := configStaleness(ev); known {
				g.configStale.Store(stale)
			}
			if typ, raw, ok := encode(ev); ok {
				raw = g.withInteractionRoot(ev, raw)
				if sid := eventSessionID(ev); sid != "" {
					g.hub.publishSession(sid, typ, raw)
				} else {
					g.hub.publish(typ, raw)
				}
			}
			if sessionID != "" {
				// The same events start a queued prompt or end the run
				// that drains the queue. The refresh follows the event's
				// own frame, which keeps the first live frame after a
				// snapshot predictable; either order is a one-frame
				// transient.
				g.refreshSessionQueue(sessionID)
			}
		case <-ticker.C:
			if cur := g.ws.CurrentSessionID(); cur != last {
				last = cur
				g.hub.publishJSON(frameFollow, map[string]string{"session_id": cur})
			}
		}
	}
}

// publishSecurePrompts tells every tab the open prompts. The set is read
// and published under one lock, so a publish that read an older set can
// never land after one that read a newer set.
func (g *Gateway) publishSecurePrompts() {
	g.securePubMu.Lock()
	defer g.securePubMu.Unlock()
	g.hub.publishJSON(frameSecurePrompt, map[string][]SecurePrompt{"prompts": g.pending.securePrompts()})
}
