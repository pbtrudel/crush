// Command webfake serves the web mode UI against a scripted fake
// workspace, for Playwright tests and frontend development.
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/charmbracelet/crush/internal/agent/notify"
	"github.com/charmbracelet/crush/internal/app"
	"github.com/charmbracelet/crush/internal/commands"
	"github.com/charmbracelet/crush/internal/config"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/oauth/signin"
	"github.com/charmbracelet/crush/internal/pinentry"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/charmbracelet/crush/internal/sshaskpass"
	"github.com/charmbracelet/crush/internal/web"
	"github.com/charmbracelet/crush/internal/web/webtest"
	"github.com/charmbracelet/crush/internal/workspace"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	// A browser detach ends the fake the way a signal does. The signal
	// context never closes on a detach, so the seeds watch runCtx instead.
	runCtx, cancelRun := context.WithCancel(ctx)
	defer cancelRun()
	fake := webtest.NewFake()
	fake.OnRun = webtest.Scripted(fake)
	clock := time.Now()
	// now pins the gateway's sign-in timestamps to the seeded clock, so a
	// Playwright run sees a stable expires_at.
	var now func() time.Time
	if v := os.Getenv("WEBFAKE_CLOCK"); v != "" {
		t, err := time.Parse(time.RFC3339, v)
		if err != nil {
			fmt.Fprintln(os.Stderr, "webfake: invalid WEBFAKE_CLOCK:", err)
			os.Exit(1)
		}
		clock = t
		now = func() time.Time { return clock }
	}
	// WEBFAKE_TOOL_CALLS pads the session with that many tool calls, so the
	// browser layout tests can draw a chronoline far wider than the window.
	calls, ok := toolCalls()
	if !ok {
		os.Exit(1)
	}
	teamDir, err := os.MkdirTemp("", "webfake-team-")
	if err != nil {
		fmt.Fprintln(os.Stderr, "webfake:", err)
		os.Exit(1)
	}
	tempProjectDir := ""
	cleanup := func() {
		os.RemoveAll(teamDir)
		if tempProjectDir != "" {
			os.RemoveAll(tempProjectDir)
		}
	}
	defer cleanup()
	// The workspace root is the checkout, so a dev session browses the repo
	// and @ completion sees real files. The m3 scenario writes fixtures, so
	// without WEBFAKE_PROJECT_DIR it gets a fresh temp dir nothing else
	// uses. A screenshot run pins the dir instead: the HUD labels the tab
	// with the basename of this path, so an unpinned root would make every
	// baseline depend on the folder name.
	scenario := os.Getenv("WEBFAKE_SCENARIO")
	// m4 is the interactions scenario: the m3 composer seeds plus every
	// request waiting at once. m4b keeps the old web mode's seeds.
	interactions := scenario == "m4"
	// m5 is the right-sidebar scenario: the m3 composer seeds plus the
	// side panel's workspace fixtures and the review session.
	m5 := scenario == "m5"
	// m6 is the panels-and-settings scenario: the m3 composer seeds plus
	// the session panel's sections and the Settings pages' servers.
	m6 := scenario == "m6"
	m3 := scenario == "m3" || interactions || m5 || m6
	legacyM4 := scenario == "m4b"
	signIn := interactions || legacyM4 || m6
	projectDir := os.Getenv("WEBFAKE_PROJECT_DIR")
	if projectDir == "" && m3 {
		dir, err := os.MkdirTemp("", "webfake-project-")
		if err != nil {
			fmt.Fprintln(os.Stderr, "webfake: project dir:", err)
			cleanup()
			os.Exit(1)
		}
		tempProjectDir = dir
		projectDir = dir
	}
	if projectDir != "" {
		if err := os.MkdirAll(projectDir, 0o755); err != nil {
			fmt.Fprintln(os.Stderr, "webfake: project dir:", err)
		}
		fake.WorkDir = projectDir
	} else if wd, err := os.Getwd(); err == nil {
		fake.WorkDir = wd
	}
	if err := webtest.SeedHolodeck(fake, teamDir, clock); err != nil {
		fmt.Fprintln(os.Stderr, "webfake:", err)
		cleanup()
		os.Exit(1)
	}
	webtest.SeedToolCalls(fake, calls, clock)
	// The log layout case needs one message wider than a log column, which
	// no shared seed can carry without moving the baselines.
	if os.Getenv("WEBFAKE_LONG_PATH") == "1" {
		webtest.SeedLogLayout(fake, clock)
	}
	// The m1 scenario carries the four sessions the M1 browser specs drive:
	// one running, one queued, one that starts waiting for the person and
	// one idle.
	m1 := os.Getenv("WEBFAKE_SCENARIO") == "m1"
	if m1 {
		webtest.SeedM1(fake, clock)
	}
	// The m2 scenario carries the chat sessions the M2 browser specs drive:
	// every Markdown block and tool view, a long history, and a reply that
	// streams in place.
	m2 := os.Getenv("WEBFAKE_SCENARIO") == "m2"
	if m2 {
		webtest.SeedM2(fake, clock)
	}
	// webfake has no TUI, so it plays the terminal's part for mode switches:
	// the request comes back through the channel and the fake applies it.
	modeRequests := make(chan bool, 8)
	// onDetach tells the main goroutine the browser asked to stop web
	// mode; OnDetach runs once, as the gateway promises.
	onDetach := make(chan struct{})
	var detachOnce sync.Once
	opts := web.Options{
		Workspace:            fake,
		AgentTeamsDir:        teamDir,
		OnInputModeRequested: func(plan bool) { modeRequests <- plan },
		OnDetach: func() {
			detachOnce.Do(func() {
				close(onDetach)
				cancelRun()
			})
		},
		Now: now,
	}
	// The m3 scenario carries the M3 seeds and the plan handoff the terminal
	// would confirm; the m4 scenario adds the interactions requests on top
	// of the same seeds, and m4b keeps the old web mode's seeds. The default
	// scenario stays exactly as it was.
	planRequests := make(chan struct{}, 8)
	// signinDone releases a flow still waiting when the server shuts down.
	signinDone := make(chan struct{})
	defer close(signinDone)
	var seams webtest.M4Seams
	if legacyM4 {
		seams, err = webtest.SeedM4b(fake, signinDone, clock)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "webfake:", err)
		cleanup()
		os.Exit(1)
	}
	if legacyM4 {
		// WEBFAKE_DOCKER_MCP=0 exercises the unavailable Docker MCP state.
		opts.DockerMCPAvailable = func() bool {
			return os.Getenv("WEBFAKE_DOCKER_MCP") != "0" && seams.DockerMCPAvailable()
		}
		opts.OnAutomation = seams.Automation
	}
	if m3 {
		if err := webtest.SeedM3(fake, clock); err != nil {
			fmt.Fprintln(os.Stderr, "webfake:", err)
			cleanup()
			os.Exit(1)
		}
		if err := webtest.SeedComposer(fake, clock); err != nil {
			fmt.Fprintln(os.Stderr, "webfake:", err)
			cleanup()
			os.Exit(1)
		}
		if m5 {
			if err := webtest.SeedM5(fake, clock); err != nil {
				fmt.Fprintln(os.Stderr, "webfake:", err)
				cleanup()
				os.Exit(1)
			}
		}
		if m6 {
			if err := webtest.SeedM6(fake, teamDir, clock); err != nil {
				fmt.Fprintln(os.Stderr, "webfake:", err)
				cleanup()
				os.Exit(1)
			}
		}
		fake.OnRun = webtest.ComposerRun(fake, webtest.Scripted(fake))
		if m6 {
			// The failed subagent's row shows a child error, and only a
			// refused run publishes one: fail this one session's prompt and
			// leave every other run to the composer's script.
			composer := fake.OnRun
			fake.OnRun = func(ctx context.Context, sessionID, prompt string, atts []message.Attachment) error {
				if sessionID == webtest.PanelFailed {
					return errors.New("the scripted subagent failed")
				}
				return composer(ctx, sessionID, prompt, atts)
			}
		}
		opts.OnAutomation = fake.ComposerAutomation
	}
	if interactions {
		seams = webtest.SignInSeams(fake, signinDone)
		webtest.SeedInteractions(fake, clock)
	}
	// Settings lists the sign-in providers, which come from the m4 seams,
	// and the Systems page offers the Docker MCP catalog.
	if m6 {
		seams = webtest.SignInSeams(fake, signinDone)
		opts.DockerMCPAvailable = func() bool { return true }
	}
	if signIn {
		opts.KnownProviders = seams.KnownProviders
		opts.TestAPIKey = seams.TestAPIKey
		ms, ok := signinMS()
		if !ok {
			cleanup()
			os.Exit(1)
		}
		opts.SignInFlow = signInFlow(seams.SignInFlow, ms)
	}
	if m3 || legacyM4 {
		opts.LoadCommands = func(*config.Config) ([]commands.CustomCommand, error) {
			return webtest.M3Commands(), nil
		}
		opts.OnPlanHandoff = func(string, bool) { planRequests <- struct{}{} }
	}
	// The terminal has no agent until it has a model, which the browser
	// shows as the starting state on every route that needs one.
	if os.Getenv("WEBFAKE_AGENT_STARTING") == "1" {
		fake.SetReadyErr(workspace.ErrAgentNotInitialized)
	}
	g, err := web.Start(ctx, opts)
	if err != nil {
		fmt.Fprintln(os.Stderr, "webfake:", err)
		cleanup()
		os.Exit(1)
	}
	if m1 {
		// The permission arrives a moment after the page loads, so the
		// waiting marker appears without a reload; that live change is what
		// the multi-session browser spec watches. WEBFAKE_M1_PENDING_ON_FILE
		// hands the moment to the test: the spec writes the file once its page
		// is open, so the change cannot race a page that boots slowly.
		if pendingFile := os.Getenv("WEBFAKE_M1_PENDING_ON_FILE"); pendingFile != "" {
			go func() {
				if waitForFile(runCtx, pendingFile) {
					webtest.SeedM1Pending(fake)
				}
			}()
		} else {
			time.AfterFunc(time.Second, func() { webtest.SeedM1Pending(fake) })
		}
	}
	if m2 {
		// The stream starts when the spec writes the file, so the reply
		// cannot race a page that boots slowly; without one it starts two
		// seconds in, for a person watching the dev server. A spec that
		// reads "Stream a reply" must set WEBFAKE_M2_STREAM_ON_FILE: the
		// auto-start would otherwise finish before the page opens.
		step := 150 * time.Millisecond
		if file := os.Getenv("WEBFAKE_M2_STREAM_ON_FILE"); file != "" {
			go func() {
				if waitForFile(runCtx, file) {
					webtest.PlayM2Stream(runCtx, fake, clock, step)
				}
			}()
		} else {
			time.AfterFunc(2*time.Second, func() { webtest.PlayM2Stream(runCtx, fake, clock, step) })
		}
	}
	if m5 {
		// The second edit lands when the spec writes the file, so the
		// review's refresh cannot race a page that boots slowly.
		if file := os.Getenv("WEBFAKE_M5_EDIT_ON_FILE"); file != "" {
			go func() {
				if waitForFile(runCtx, file) {
					webtest.PlayM5Edit(fake)
				}
			}()
		}
	}
	go func() {
		for plan := range modeRequests {
			fake.SetPlanMode(plan)
			g.SetInputMode(plan)
		}
	}()
	if m3 || legacyM4 {
		go func() {
			for range planRequests {
				g.SetPlanReady("")
				if m3 {
					// Start coding leaves plan mode, as the TUI does.
					fake.SetPlanMode(false)
					g.SetInputMode(false)
				}
			}
		}()
	}
	// Only the m3 scenario opens in plan mode with a ready plan: m4 is the
	// interactions scenario and boots in code mode, so its sessions never
	// show the plan handoff.
	if scenario == "m3" {
		// The terminal reports a ready plan only in plan mode.
		fake.SetPlanMode(true)
		g.SetInputMode(true)
		g.SetPlanReady(webtest.ComposerPlanSession)
	}
	if signIn {
		if kind := os.Getenv("WEBFAKE_SECURE_PROMPT"); kind != "" {
			go playSecurePrompt(runCtx, fake, kind)
		}
		if os.Getenv("WEBFAKE_AWS_SSO") == "1" {
			go playAWSSSO(runCtx, fake, os.Getenv("WEBFAKE_AWS_SSO_LONG") == "1")
		}
	}
	if interactions {
		webtest.PlayInteractions(fake)
		// The "Approve later" request waits for the spec's file, so it
		// lands on a page that already holds a draft there.
		if file := os.Getenv("WEBFAKE_M4_PERMISSION_ON_FILE"); file != "" {
			go func() {
				if waitForFile(runCtx, file) {
					webtest.PlayLaterPermission(fake)
				}
			}()
		}
		// A re-authentication request is a one-shot event, so a page that
		// has not connected yet would never see it. WEBFAKE_REAUTH_ON_FILE
		// hands the moment to the spec, which writes the file once its page
		// is open; WEBFAKE_REAUTH=1 keeps the timer a person watching the
		// dev server gets.
		if file := os.Getenv("WEBFAKE_REAUTH_ON_FILE"); file != "" {
			go func() {
				if waitForFile(runCtx, file) {
					webtest.PlayReauth(fake)
				}
			}()
		} else if os.Getenv("WEBFAKE_REAUTH") == "1" {
			time.AfterFunc(500*time.Millisecond, func() { webtest.PlayReauth(fake) })
		}
	}
	if m6 {
		if err := seedM6Gateway(ctx, fake, g); err != nil {
			fmt.Fprintln(os.Stderr, "webfake:", err)
			cleanup()
			os.Exit(1)
		}
	}
	if os.Getenv("WEBFAKE_PLAN_READY") == "1" {
		// A ready plan only reaches the browser in plan mode, which the
		// terminal's mode switch would have set.
		g.SetInputMode(true)
		g.SetPlanReady(fake.CurrentSessionID())
	}
	fmt.Println(g.LaunchURL())
	fmt.Fprintln(os.Stderr, "Dev server: npm --prefix web run dev serves the UI from source on port 5173.")
	// The terminal's signal and the browser's detach both end the fake;
	// the cancellation releases the seeds before the shutdown closes
	// their channels.
	select {
	case <-ctx.Done():
	case <-onDetach:
	}
	cancelRun()
	sctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if err := g.Shutdown(sctx); err != nil {
		fmt.Fprintln(os.Stderr, "webfake: shutdown:", err)
	}
}

// toolCalls reads WEBFAKE_TOOL_CALLS, the number of tool calls the layout
// case seeds on top of the default session. An invalid value reports false
// after printing, so the caller can exit before creating any state.
func toolCalls() (int, bool) {
	v := os.Getenv("WEBFAKE_TOOL_CALLS")
	if v == "" {
		return 0, true
	}
	n, err := strconv.Atoi(v)
	if err != nil || n < 0 {
		fmt.Fprintln(os.Stderr, "webfake: invalid WEBFAKE_TOOL_CALLS:", v)
		return 0, false
	}
	return n, true
}

// signinMS reads WEBFAKE_SIGNIN_MS and returns -1 when it is unset. An
// invalid value reports false after printing, so the caller can remove the
// team directory before exiting.
func signinMS() (int, bool) {
	v := os.Getenv("WEBFAKE_SIGNIN_MS")
	if v == "" {
		return -1, true
	}
	ms, err := strconv.Atoi(v)
	if err != nil || ms < 0 {
		fmt.Fprintln(os.Stderr, "webfake: invalid WEBFAKE_SIGNIN_MS:", v)
		return 0, false
	}
	return ms, true
}

// signInFlow wraps the scripted flows with WEBFAKE_SIGNIN_MS: a device flow
// completes on its own after that many milliseconds, the way a user
// finishing the approval in a browser would. A negative value leaves the
// flow waiting for a cancel.
func signInFlow(seams func(string) (signin.Flow, error), ms int) func(string) (signin.Flow, error) {
	if ms < 0 {
		return seams
	}
	return func(providerID string) (signin.Flow, error) {
		flow, err := seams(providerID)
		if err != nil {
			return nil, err
		}
		if ff, ok := flow.(*webtest.FakeFlow); ok && ff.Challenge.UserCode != "" {
			time.AfterFunc(time.Duration(ms)*time.Millisecond, ff.Finish)
		}
		return flow, nil
	}
}

// playSecurePrompt opens the prompt WEBFAKE_SECURE_PROMPT names, 300 ms
// after start or after WEBFAKE_PROMPT_AFTER_MS when that is set, or once the
// file WEBFAKE_PROMPT_ON_FILE names exists, and answers it from the terminal
// after WEBFAKE_PROMPT_ELSEWHERE_MS when that is set. The file lets a test
// decide when the prompt opens instead of racing the clock from start.
func playSecurePrompt(ctx context.Context, fake *webtest.Fake, kind string) {
	ev, ok := webtest.SecurePromptFromEnv(kind)
	if !ok {
		fmt.Fprintln(os.Stderr, "webfake: unknown WEBFAKE_SECURE_PROMPT:", kind)
		return
	}
	after := 300
	if v := os.Getenv("WEBFAKE_PROMPT_AFTER_MS"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 0 {
			fmt.Fprintln(os.Stderr, "webfake: invalid WEBFAKE_PROMPT_AFTER_MS:", v)
			return
		}
		after = n
	}
	if file := os.Getenv("WEBFAKE_PROMPT_ON_FILE"); file != "" {
		if !waitForFile(ctx, file) {
			return
		}
	} else {
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Duration(after) * time.Millisecond):
		}
	}
	switch req := ev.(type) {
	case pinentry.PromptRequest:
		fake.AddPinentryPrompt(req)
	case sshaskpass.PromptRequest:
		fake.AddSSHPrompt(req)
	}
	ms := 0
	if v := os.Getenv("WEBFAKE_PROMPT_ELSEWHERE_MS"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 0 {
			fmt.Fprintln(os.Stderr, "webfake: invalid WEBFAKE_PROMPT_ELSEWHERE_MS:", v)
			return
		}
		ms = n
	}
	if ms == 0 {
		return
	}
	select {
	case <-ctx.Done():
		return
	case <-time.After(time.Duration(ms) * time.Millisecond):
	}
	switch req := ev.(type) {
	case pinentry.PromptRequest:
		fake.PinentryRespond(req.ID, "webfake-answer")
	case sshaskpass.PromptRequest:
		// The terminal answers every touch and confirm prompt with "yes".
		fake.SSHRespond(req.ID, "yes")
	}
}

// playAWSSSO runs one AWS SSO refresh: the command first, then its
// verification URL 200 ms later. Nothing resolves it, so the card stays
// open for the reader. A long refresh carries a profile name and a host the
// card has to wrap instead of widening past its column.
func playAWSSSO(ctx context.Context, fake *webtest.Fake, long bool) {
	command := "aws sso login --profile dev"
	address := "https://device.sso.us-east-1.amazonaws.com/?user_code=ABCD"
	if long {
		command = "aws sso login --profile " + strings.Repeat("a-very-long-profile-", 5) + "dev"
		address = "https://" + strings.Repeat("a-very-long-subdomain.", 8) +
			"example.test/start?user_code=" + strings.Repeat("ABCDEFGH", 10)
	}
	emit := func(n notify.Notification) {
		fake.Emit(pubsub.Event[notify.Notification]{Type: pubsub.CreatedEvent, Payload: n})
	}
	emit(notify.Notification{
		Type: notify.TypeAWSSSOAuth, ProviderID: "amazon-bedrock",
		AWSSOCommand: command,
	})
	select {
	case <-ctx.Done():
		return
	case <-time.After(200 * time.Millisecond):
	}
	emit(notify.Notification{
		Type: notify.TypeAWSSSOAuth, ProviderID: "amazon-bedrock",
		AWSSOCommand: command,
		AWSSOURL:     address,
	})
}

// waitForFile polls for a file the test writes, and reports false when the
// context ends first. The interval is short enough for a prompt to open in a
// frame or two of the write.
func waitForFile(ctx context.Context, name string) bool {
	for {
		if _, err := os.Stat(name); err == nil {
			return true
		}
		select {
		case <-ctx.Done():
			return false
		case <-time.After(20 * time.Millisecond):
		}
	}
}

// seedM6Gateway delivers what only a running gateway can: the config_stale
// notice, which the pump records so the first bootstrap carries it, and the
// refused prompt whose web_error frame the failed subagent's row reads. The
// frame reaches the page whether it opens before or after it: the hub
// replays every frame to a new subscriber.
func seedM6Gateway(ctx context.Context, fake *webtest.Fake, g *web.Gateway) error {
	fake.Emit(app.ConfigStaleMsg{Changed: []string{"crushrc"}})
	token := gatewayToken(g)
	if err := waitForConfigStale(ctx, g, token); err != nil {
		return err
	}
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	if err := form.WriteField("prompt", "Read the grammar file"); err != nil {
		return err
	}
	if err := form.Close(); err != nil {
		return err
	}
	target := g.URL() + "/api/sessions/" + url.PathEscape(webtest.PanelFailed) + "/prompt"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, target, &body)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", form.FormDataContentType())
	req.Header.Set("Origin", g.URL())
	req.Header.Set("Authorization", "Bearer "+token)
	rsp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer rsp.Body.Close()
	if rsp.StatusCode != http.StatusAccepted {
		return fmt.Errorf("the failed subagent's prompt answered %d", rsp.StatusCode)
	}
	return nil
}

// gatewayToken answers the token LaunchURL carries in its fragment.
func gatewayToken(g *web.Gateway) string {
	launch := g.LaunchURL()
	at := strings.LastIndex(launch, "#t=")
	if at < 0 {
		return ""
	}
	return launch[at+len("#t="):]
}

// waitForConfigStale waits until the bootstrap reports the notice the m6
// scenario emitted, so the first page load already carries it.
func waitForConfigStale(ctx context.Context, g *web.Gateway, token string) error {
	deadline := time.Now().Add(2 * time.Second)
	for {
		if stale, err := bootstrapStale(ctx, g, token); err == nil && stale {
			return nil
		}
		if time.Now().After(deadline) {
			return errors.New("the config_stale frame never reached the bootstrap")
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(10 * time.Millisecond):
		}
	}
}

// bootstrapStale reads the bootstrap's staleness, the way the tab does.
func bootstrapStale(ctx context.Context, g *web.Gateway, token string) (bool, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, g.URL()+"/api/bootstrap", nil)
	if err != nil {
		return false, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	rsp, err := http.DefaultClient.Do(req)
	if err != nil {
		return false, err
	}
	defer rsp.Body.Close()
	var body struct {
		ConfigStale bool `json:"config_stale"`
	}
	if err := json.NewDecoder(rsp.Body).Decode(&body); err != nil {
		return false, err
	}
	return body.ConfigStale, nil
}
