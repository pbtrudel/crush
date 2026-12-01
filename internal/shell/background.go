package shell

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"maps"
	"slices"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/charmbracelet/crush/internal/pubsub"
)

const (
	// MaxFinishedJobs bounds how many finished jobs keep their output
	// readable. The oldest are dropped first.
	MaxFinishedJobs = 250
	// CompletedJobRetention is how long a finished job's output stays
	// readable.
	CompletedJobRetention = 8 * time.Hour
)

// ErrBackgroundShellNotFound reports an unknown or already-reaped shell ID.
var ErrBackgroundShellNotFound = errors.New("background shell not found")

// BackgroundJobEvent reports a background shell completion to the agent
// layer. Output is bounded to the inline notice budget; callers can read the
// full output through job_output.
type BackgroundJobEvent struct {
	ShellID     string
	SessionID   string
	Command     string
	Description string
	Output      string
	ExitCode    int
	Awaited     bool
	Killed      bool
}

var backgroundJobBroker = pubsub.NewBroker[BackgroundJobEvent]()

// SubscribeBackgroundJobs returns a channel of background shell completion
// events. The subscription ends when ctx is cancelled.
func SubscribeBackgroundJobs(ctx context.Context) <-chan pubsub.Event[BackgroundJobEvent] {
	return backgroundJobBroker.Subscribe(ctx)
}

// BackgroundShell represents a shell running in the background.
type BackgroundShell struct {
	ID          string
	Command     string
	Description string
	Shell       *Shell
	WorkingDir  string
	// startedAt is when the job was created; it never changes.
	startedAt   time.Time
	owner       any // Who started the shell, for KillOwned
	ctx         context.Context
	cancel      context.CancelFunc
	sessionMu   sync.RWMutex
	sessionID   string
	stdout      *cappedBuffer
	stderr      *cappedBuffer
	done        chan struct{}
	exitErr     error
	completedAt atomic.Int64 // Unix timestamp when job completed (0 if still running)
	awaited     atomic.Bool
	killed      atomic.Bool
	// finishMu guards finished, finisher and note. The finisher runs once,
	// after the command returns and before its completion is announced.
	finishMu sync.Mutex
	finished bool
	finisher func() string
	note     string
}

// SetSessionID attaches the owning session to a job that outlived its
// foreground window, so its completion still earns an in-session notice.
func (bs *BackgroundShell) SetSessionID(sessionID string) {
	bs.sessionMu.Lock()
	defer bs.sessionMu.Unlock()
	bs.sessionID = sessionID
}

// AttachSession attaches the owning session to a job that outlived its
// foreground window, and reports whether it was still running to take it. A
// job that already finished has decided whether to announce its completion,
// so the caller must answer its output inline instead of promising a notice
// that will not come.
func (bs *BackgroundShell) AttachSession(sessionID string) bool {
	// finishMu is the lock the job's own goroutine takes to mark itself
	// finished, so taking it decides the race: either the session lands
	// before that mark and the goroutine sees it, or the mark lands first
	// and the attach is refused.
	bs.finishMu.Lock()
	defer bs.finishMu.Unlock()
	if bs.finished {
		return false
	}
	bs.sessionMu.Lock()
	defer bs.sessionMu.Unlock()
	bs.sessionID = sessionID
	return true
}

func (bs *BackgroundShell) session() string {
	bs.sessionMu.RLock()
	defer bs.sessionMu.RUnlock()
	return bs.sessionID
}

// MarkAwaited records that the model is waiting for this job's result, so
// its completion does not also earn an in-session notice.
func (bs *BackgroundShell) MarkAwaited() { bs.awaited.Store(true) }

// MarkKilledByModel records that the model stopped this job itself, so its
// settlement does not also earn a completion notice.
func (bs *BackgroundShell) MarkKilledByModel() { bs.killed.Store(true) }

// SetFinisher registers fn to run once the job's command returns, before
// its completion is announced. The text fn returns leads the job's output,
// in the completion notice and in job_output. A job that already finished
// runs fn at once: SetFinisher then reports deferred false and returns the
// text.
func (bs *BackgroundShell) SetFinisher(fn func() string) (note string, deferred bool) {
	bs.finishMu.Lock()
	if !bs.finished {
		bs.finisher = fn
		bs.finishMu.Unlock()
		return "", true
	}
	bs.finishMu.Unlock()
	note = fn()
	bs.setNote(note)
	return note, false
}

// Note is the text the finisher returned, or "".
func (bs *BackgroundShell) Note() string {
	bs.finishMu.Lock()
	defer bs.finishMu.Unlock()
	return bs.note
}

func (bs *BackgroundShell) setNote(note string) {
	bs.finishMu.Lock()
	bs.note = note
	bs.finishMu.Unlock()
}

// runFinisher marks the command finished and runs the finisher, if one was
// set, in the job's own goroutine. The finisher is dropped once it runs, so
// the snapshot it holds is released with it.
func (bs *BackgroundShell) runFinisher() {
	bs.finishMu.Lock()
	bs.finished = true
	fn := bs.finisher
	bs.finisher = nil
	bs.finishMu.Unlock()
	if fn != nil {
		bs.setNote(fn())
	}
}

// withNote puts the finisher's text before stdout.
func (bs *BackgroundShell) withNote(stdout string) string {
	if note := bs.Note(); note != "" {
		return note + "\n\n" + stdout
	}
	return stdout
}

// BackgroundShellManager manages background shell instances.
type BackgroundShellManager struct {
	mu     sync.Mutex
	shells map[string]*BackgroundShell
}

var (
	backgroundManager     *BackgroundShellManager
	backgroundManagerOnce sync.Once
	idCounter             atomic.Uint64
)

// newBackgroundShellManager creates a new BackgroundShellManager instance.
func newBackgroundShellManager() *BackgroundShellManager {
	return &BackgroundShellManager{shells: map[string]*BackgroundShell{}}
}

// GetBackgroundShellManager returns the singleton background shell manager.
func GetBackgroundShellManager() *BackgroundShellManager {
	backgroundManagerOnce.Do(func() {
		backgroundManager = newBackgroundShellManager()
	})
	return backgroundManager
}

// Start creates and starts a new background shell with the given command,
// unless maxJobs jobs are already running. The shell is tagged with owner, a
// comparable value identifying who started it, so that
// [BackgroundShellManager.KillOwned] can stop it with that owner's other
// shells.
func (m *BackgroundShellManager) Start(ctx context.Context, owner any, workingDir string, blockFuncs []BlockFunc, command, description string, maxJobs int) (*BackgroundShell, error) {
	return m.start(ctx, owner, workingDir, blockFuncs, command, description, "", maxJobs)
}

// StartWithSession is Start with the owning session recorded, so the agent
// that started the job can receive an in-session completion notice.
func (m *BackgroundShellManager) StartWithSession(ctx context.Context, owner any, workingDir string, blockFuncs []BlockFunc, command, description, sessionID string, maxJobs int) (*BackgroundShell, error) {
	return m.start(ctx, owner, workingDir, blockFuncs, command, description, sessionID, maxJobs)
}

func (m *BackgroundShellManager) start(ctx context.Context, owner any, workingDir string, blockFuncs []BlockFunc, command, description, sessionID string, maxJobs int) (*BackgroundShell, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if running := m.prune(); running >= maxJobs {
		return nil, fmt.Errorf("maximum number of running background jobs (%d) reached. Please terminate or wait for some jobs to complete", maxJobs)
	}

	id := fmt.Sprintf("%03X", idCounter.Add(1))

	shell := NewShell(&Options{
		WorkingDir: workingDir,
		BlockFuncs: blockFuncs,
	})

	shellCtx, cancel := context.WithCancel(ctx)

	bgShell := &BackgroundShell{
		ID:          id,
		sessionID:   sessionID,
		Command:     command,
		Description: description,
		WorkingDir:  workingDir,
		startedAt:   time.Now(),
		Shell:       shell,
		owner:       owner,
		ctx:         shellCtx,
		cancel:      cancel,
		stdout:      newCappedBuffer(maxKeptOutput),
		stderr:      newCappedBuffer(maxKeptOutput),
		done:        make(chan struct{}),
	}

	m.shells[id] = bgShell

	go func() {
		defer close(bgShell.done)

		err := shell.ExecStream(shellCtx, command, bgShell.stdout, bgShell.stderr)

		bgShell.exitErr = err
		bgShell.completedAt.Store(time.Now().Unix())
		bgShell.runFinisher()
		// A job with no owning session finished while the model was still
		// waiting on it: its output already reached the tool response, so
		// there is no completion to announce.
		sessionID := bgShell.session()
		if sessionID == "" || bgShell.awaited.Load() || bgShell.killed.Load() {
			return
		}
		output := bgShell.withNote(bgShell.stdout.String())
		if stderr := bgShell.stderr.String(); stderr != "" {
			if output != "" {
				output += "\n"
			}
			output += "[stderr]\n" + stderr
		}
		backgroundJobBroker.Publish(pubsub.CreatedEvent, BackgroundJobEvent{
			ShellID:     bgShell.ID,
			SessionID:   sessionID,
			Command:     bgShell.Command,
			Description: bgShell.Description,
			Output:      inlineBackgroundOutput(output, 2048),
			ExitCode:    ExitCode(err),
		})
	}()

	return bgShell, nil
}

// inlineBackgroundOutput keeps a completion notice small; the full output
// stays available through job_output.
func inlineBackgroundOutput(output string, maxBytes int) string {
	if len(output) <= maxBytes {
		return output
	}
	head := utf8Prefix(output, maxBytes*3/4)
	tail := utf8Suffix(output, maxBytes/4)
	return head + "\n[... output truncated; use job_output for the rest ...]\n" + tail
}

func utf8Prefix(s string, maxBytes int) string {
	if maxBytes <= 0 {
		return ""
	}
	if len(s) <= maxBytes {
		return s
	}
	cut := maxBytes
	for cut > 0 && !utf8.RuneStart(s[cut]) {
		cut--
	}
	return s[:cut]
}

func utf8Suffix(s string, maxBytes int) string {
	if maxBytes <= 0 {
		return ""
	}
	if len(s) <= maxBytes {
		return s
	}
	start := len(s) - maxBytes
	for start < len(s) && !utf8.RuneStart(s[start]) {
		start++
	}
	return s[start:]
}

// prune drops finished jobs that are past retention or beyond
// MaxFinishedJobs, and reports how many jobs are still running. Callers
// must hold m.mu.
func (m *BackgroundShellManager) prune() (running int) {
	cutoff := time.Now().Add(-CompletedJobRetention).Unix()
	var finished []*BackgroundShell
	for id, shell := range m.shells {
		switch at := shell.completedAt.Load(); {
		case at == 0:
			running++
		case at < cutoff:
			delete(m.shells, id)
		default:
			finished = append(finished, shell)
		}
	}

	if over := len(finished) - MaxFinishedJobs; over > 0 {
		slices.SortFunc(finished, func(a, b *BackgroundShell) int {
			return cmp.Compare(a.completedAt.Load(), b.completedAt.Load())
		})
		for _, shell := range finished[:over] {
			delete(m.shells, shell.ID)
		}
	}
	return running
}

// take removes and returns the shell with the given ID.
func (m *BackgroundShellManager) take(id string) (*BackgroundShell, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	shell, ok := m.shells[id]
	if !ok {
		return nil, fmt.Errorf("%w: %s", ErrBackgroundShellNotFound, id)
	}
	delete(m.shells, id)
	return shell, nil
}

// Get retrieves a background shell by ID.
func (m *BackgroundShellManager) Get(id string) (*BackgroundShell, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	shell, ok := m.shells[id]
	return shell, ok
}

// Remove stops tracking a background shell without terminating it.
func (m *BackgroundShellManager) Remove(id string) error {
	_, err := m.take(id)
	return err
}

// killWaitTimeout bounds how long Kill waits for a cancelled shell to
// report done before giving up and returning.
const killWaitTimeout = 5 * time.Second

// Kill terminates a background shell by ID. It never blocks indefinitely:
// a stubborn descendant can keep the shell's pipes open past cancellation,
// so it stops waiting once ctx is done or killWaitTimeout elapses. In that
// case the kill signal has been sent but the process may still be exiting.
func (m *BackgroundShellManager) Kill(ctx context.Context, id string) error {
	shell, err := m.take(id)
	if err != nil {
		return err
	}
	shell.cancel()
	timer := time.NewTimer(killWaitTimeout)
	defer timer.Stop()
	select {
	case <-shell.done:
		return nil
	case <-ctx.Done():
		return errors.New("kill signal sent, process may still be exiting")
	case <-timer.C:
		return errors.New("kill signal sent, process may still be exiting")
	}
}

// BackgroundShellInfo is a point-in-time view of one background job: what
// it runs, for which session, since when, and how it ended. The web
// session panel lists it.
type BackgroundShellInfo struct {
	ID          string
	Command     string
	Description string
	SessionID   string
	StartedAt   time.Time
	// CompletedAt is zero while the job runs.
	CompletedAt time.Time
	Done        bool
	// ExitCode is the finished command's code, and 0 while it runs.
	ExitCode int
}

// Info answers the job's snapshot. The exit error and the completion time
// are written before done closes, so a read after done is safe.
func (bs *BackgroundShell) Info() BackgroundShellInfo {
	info := BackgroundShellInfo{
		ID:          bs.ID,
		Command:     bs.Command,
		Description: bs.Description,
		SessionID:   bs.session(),
		StartedAt:   bs.startedAt,
	}
	select {
	case <-bs.done:
		info.Done = true
		info.ExitCode = ExitCode(bs.exitErr)
		if at := bs.completedAt.Load(); at != 0 {
			info.CompletedAt = time.Unix(at, 0)
		}
	default:
	}
	return info
}

// Jobs answers every job the manager still keeps, running or finished,
// oldest first. Finished jobs past their retention are pruned first, the
// way a start prunes them, so the list never shows a job whose output is
// already gone.
func (m *BackgroundShellManager) Jobs() []BackgroundShellInfo {
	m.mu.Lock()
	m.prune()
	shells := slices.Collect(maps.Values(m.shells))
	m.mu.Unlock()
	jobs := make([]BackgroundShellInfo, 0, len(shells))
	for _, shell := range shells {
		jobs = append(jobs, shell.Info())
	}
	slices.SortFunc(jobs, func(a, b BackgroundShellInfo) int {
		return cmp.Or(a.StartedAt.Compare(b.StartedAt), cmp.Compare(a.ID, b.ID))
	})
	return jobs
}

// List returns all background shell IDs.
func (m *BackgroundShellManager) List() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return slices.Collect(maps.Keys(m.shells))
}

// KillAll terminates all background shells. The provided context bounds how
// long the function waits for each shell to exit.
func (m *BackgroundShellManager) KillAll(ctx context.Context) {
	m.mu.Lock()
	shells := m.shells
	m.shells = map[string]*BackgroundShell{}
	m.mu.Unlock()

	killShells(ctx, shells)
}

// KillOwned terminates the background shells started on behalf of owner,
// leaving every other owner's shells running. The provided context bounds
// how long the function waits for each shell to exit.
func (m *BackgroundShellManager) KillOwned(ctx context.Context, owner any) {
	m.mu.Lock()
	shells := map[string]*BackgroundShell{}
	for id, shell := range m.shells {
		if shell.owner == owner {
			shells[id] = shell
			delete(m.shells, id)
		}
	}
	m.mu.Unlock()

	killShells(ctx, shells)
}

// KillSession terminates the background shells started by one session and
// waits for each to report done, so a job's finisher, its scope check, has
// run when it returns. It leaves every other session's shells running, and
// a session ID of "" matches nothing. The provided context bounds how long
// it waits for each shell to exit.
func (m *BackgroundShellManager) KillSession(ctx context.Context, sessionID string) {
	if sessionID == "" {
		return
	}
	m.mu.Lock()
	shells := map[string]*BackgroundShell{}
	for id, shell := range m.shells {
		if shell.session() == sessionID {
			shells[id] = shell
			delete(m.shells, id)
		}
	}
	m.mu.Unlock()

	killShells(ctx, shells)
}

// killShells cancels the given shells and waits for each to exit, or for
// ctx to be done.
func killShells(ctx context.Context, shells map[string]*BackgroundShell) {
	var wg sync.WaitGroup
	for _, shell := range shells {
		wg.Go(func() {
			shell.cancel()
			select {
			case <-shell.done:
			case <-ctx.Done():
			}
		})
	}
	wg.Wait()
}

// GetOutput returns the current output of a background shell.
func (bs *BackgroundShell) GetOutput() (stdout string, stderr string, done bool, err error) {
	select {
	case <-bs.done:
		return bs.withNote(bs.stdout.String()), bs.stderr.String(), true, bs.exitErr
	default:
		return bs.stdout.String(), bs.stderr.String(), false, nil
	}
}

// IsDone checks if the background shell has finished execution.
func (bs *BackgroundShell) IsDone() bool {
	select {
	case <-bs.done:
		return true
	default:
		return false
	}
}

// Done returns a channel that is closed when the background shell exits.
func (bs *BackgroundShell) Done() <-chan struct{} {
	return bs.done
}

// Wait blocks until the background shell completes.
func (bs *BackgroundShell) Wait() {
	<-bs.done
}

func (bs *BackgroundShell) WaitContext(ctx context.Context) bool {
	select {
	case <-bs.done:
		return true
	case <-ctx.Done():
		return false
	}
}

// WaitContextOrSteering blocks until the shell completes, the context is
// canceled, or steering is closed. It reports whether the shell completed.
// A nil steering channel disables the steering case.
func (bs *BackgroundShell) WaitContextOrSteering(ctx context.Context, steering <-chan struct{}) bool {
	select {
	case <-bs.done:
		return true
	case <-ctx.Done():
		return false
	case <-steering:
		return false
	}
}
