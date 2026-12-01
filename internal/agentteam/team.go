// Package agentteam implements the durable Agent Teams domain: one Lead,
// named teammates, direct inbox messages, and a shared task board.
//
// The service is the only owner of Team state. Tools and UI read model-facing
// views from it; they never mutate roster or task state themselves.
package agentteam

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/charmbracelet/crush/internal/lock"
)

// Defaults mirror the experimental DSH Agent Teams bundle.
const (
	DefaultMaxMembers      = 8
	DefaultMaxTasks        = 256
	DefaultMaxMessageBytes = 65536

	leadName = "lead"

	// defaultLockTimeout bounds how long a write waits for another
	// process to finish its own.
	defaultLockTimeout = 5 * time.Second
)

// LeadName is the roster name of the Team Lead. Frontends that steer a
// team on the user's behalf act as the Lead.
const LeadName = leadName

// Policy is the shared coordination guidance every Team member receives. It
// mirrors the experimental DSH Agent Teams policy.
const Policy = `## Agent Teams

Agent Teams is available in this session. Use it by default: the Lead coordinates and delegates, and teammates do the work.

Work solo only for a single trivial action (one command, one file read, a direct factual answer) or when the user explicitly asks you to. Everything else goes to the Team: create shared tasks, spawn at least one teammate, and delegate. Requests with two or more steps, multiple files, investigation, or tests must use the Team. Reuse existing teammates before spawning new ones. When in doubt, delegate.

One teammate per concrete, self-contained brief, never a wave. Do not spawn near-identical teammates for a small or routine job: do the work inline when it is small. Cap a fan-out at what the task actually needs. Pick a role from the spawn_teammate catalog when one fits the brief.

The Team Lead and all teammates share the same working directory and filesystem. Edits are immediately visible to every member. Split write work into disjoint scopes, record expected write scopes on shared tasks, and use task dependencies when work must be ordered. Write-scope overlap is advisory, not a lock.

The Lead owns the task worktree. Create it with the worktree tool before delegating, include its absolute path in every task description, and have every teammate work inside that path. Remove it only after the branch is pushed and merged.

Prefer read/edit/write for file changes. If an edit or write is refused because the file changed since you read it, read the current file, rebase your intended change onto the new content, and retry. Bash, formatters, code generators, and scripts are not fully protected by the filesystem version guard; coordinate them explicitly and have the Lead review the final diff and run tests.

Keep the shared task board current at every step, because the user watches it. Create a task for each unit of work before delegating it, claim it with the current revision, and complete it the moment the work is verified. Edit tasks whose scope changed, and delete tasks that are superseded, abandoned, or no longer relevant. Once a completed task's result has been reported, delete it too, so the board holds only live work. Never report work as done while its task is still pending or in progress.

Report progress to the Lead as you work. Send a one-line message when you start a task, when you finish it, and when you are blocked; never end a turn silently. A settled turn also sends the Lead an automatic report, and wait_agent returns the current roster and live task board, so the Lead always knows where things stand. Finish your tasks before ending a turn: the service completes the tasks you leave in progress when your turn succeeds, and releases them when it fails.

Use the target returned by spawn_teammate or list_agents for send_message and interrupt_agent, or as owner when assigning or filtering shared tasks. send_message steers a running target at its nearest step boundary and starts or resumes an inactive target. inactive means no turn is executing; it does not describe task completion, success, failure, or waiting for other agents. provisioning means member creation is in progress; failed means member creation failed. A peer message starts with its sender name. A successful send does not mean the recipient has processed it. Shared-task workflow is list, get, claim with the current revision, perform the work, then complete. A ready task that names a role starts on its own; tasks without a role stay manual. Before wait_agent, use list_agents and make sure another required member is running or provisioning; use send_message first when the required member is inactive. wait_agent observes only changes after that call starts, never wakes a member, and returns noProgress immediately when no other member can produce a change; it also returns the current roster and live task board, so re-list only when you need the full task details. The Lead must wait for required teammates before giving the final answer.`

// ToolNames are the tool names that make the Policy apply. A prompt package
// cannot import the agent package that declares them, so they are repeated
// here for the prompt builder to check a palette against.
var ToolNames = []string{
	"spawn_teammate",
	"send_message",
	"list_agents",
	"wait_agent",
	"interrupt_agent",
	"team_task_create",
	"team_task_list",
	"team_task_get",
	"team_task_update",
}

// Role is a Team member role.
type Role string

// Team roles.
const (
	RoleLead     Role = "lead"
	RoleTeammate Role = "teammate"
)

// Status is a member's current availability.
type Status string

// Member statuses. Inactive means no turn is executing; it says nothing
// about task completion or outcome.
const (
	StatusRunning      Status = "running"
	StatusInactive     Status = "inactive"
	StatusProvisioning Status = "provisioning"
	StatusFailed       Status = "failed"
)

// ContextMode selects how a teammate starts.
type ContextMode string

// Teammate context modes.
const (
	ContextFresh ContextMode = "fresh"
	ContextFork  ContextMode = "fork"
)

// TaskStatus is a shared task's lifecycle state.
type TaskStatus string

// Task statuses.
const (
	TaskPending    TaskStatus = "pending"
	TaskInProgress TaskStatus = "in_progress"
	TaskCompleted  TaskStatus = "completed"
	TaskDeleted    TaskStatus = "deleted"
	// TaskInReview is finished work waiting for its verification task.
	TaskInReview TaskStatus = "in_review"
)

// Error codes match the DSH Agent Teams domain so callers can branch on them.
const (
	CodeInvalidMemberName     = "TEAM_INVALID_MEMBER_NAME"
	CodeMemberLimit           = "TEAM_MEMBER_LIMIT"
	CodeMemberNotFound        = "TEAM_MEMBER_NOT_FOUND"
	CodeNotMember             = "TEAM_NOT_MEMBER"
	CodeLeadRequired          = "TEAM_LEAD_REQUIRED"
	CodeMessageTooLarge       = "TEAM_MESSAGE_TOO_LARGE"
	CodeTaskNotFound          = "TEAM_TASK_NOT_FOUND"
	CodeTaskLimit             = "TEAM_TASK_LIMIT"
	CodeTaskStaleRevision     = "TEAM_TASK_STALE_REVISION"
	CodeTaskDeleted           = "TEAM_TASK_DELETED"
	CodeTaskUnauthorized      = "TEAM_TASK_UNAUTHORIZED"
	CodeTaskAlreadyClaimed    = "TEAM_TASK_ALREADY_CLAIMED"
	CodeTaskBlocked           = "TEAM_TASK_BLOCKED"
	CodeTaskInvalidTransition = "TEAM_TASK_INVALID_TRANSITION"
	CodeTaskHasDependents     = "TEAM_TASK_HAS_DEPENDENTS"
	CodeTaskDependencyCycle   = "TEAM_TASK_DEPENDENCY_CYCLE"
	CodeInvalidArgument       = "TEAM_INVALID_ARGUMENT"
	CodeInvalidWriteScope     = "TEAM_INVALID_WRITE_SCOPE"
	CodeStateBusy             = "TEAM_STATE_BUSY"
	CodeTaskGit               = "TEAM_TASK_GIT"
)

// Error is a typed Team failure.
type Error struct {
	Code    string
	Message string
}

func (e *Error) Error() string { return e.Message }

func newError(code, format string, args ...any) *Error {
	return &Error{Code: code, Message: fmt.Sprintf(format, args...)}
}

// ErrorCode returns the Team error code carried by err, if any.
func ErrorCode(err error) string {
	var teamErr *Error
	if errors.As(err, &teamErr) {
		return teamErr.Code
	}
	return ""
}

type memberContextKey struct{}

// WithMember records the calling Team member on a context.
func WithMember(ctx context.Context, name string) context.Context {
	return context.WithValue(ctx, memberContextKey{}, name)
}

// MemberFromContext returns the calling Team member, or the Lead when the
// context carries no member identity.
func MemberFromContext(ctx context.Context) string {
	if name, ok := ctx.Value(memberContextKey{}).(string); ok && name != "" {
		return name
	}
	return leadName
}

// IsLead reports whether the caller is the Team Lead. A context with no
// member identity is the Lead's own session, so tools that only the Lead may
// run gate on this rather than on the member name.
func IsLead(ctx context.Context) bool {
	return MemberFromContext(ctx) == leadName
}

// Member is a durable roster entry. Names are permanent and never reused.
// Provider is the runtime that hosts the member, not its model provider;
// the optional model override is Model, ModelProvider, and Reasoning.
type Member struct {
	ID            string      `json:"id"`
	Name          string      `json:"name"`
	Role          Role        `json:"role"`
	Description   string      `json:"description,omitempty"`
	Provider      string      `json:"provider,omitempty"`
	Context       ContextMode `json:"context,omitempty"`
	Model         string      `json:"model,omitempty"`
	ModelProvider string      `json:"model_provider,omitempty"`
	Reasoning     string      `json:"reasoning,omitempty"`
	RoleName      string      `json:"role_name,omitempty"`
	SessionID     string      `json:"session_id,omitempty"`
	ParentID      string      `json:"parent_session_id,omitempty"`
	Status        Status      `json:"status,omitempty"`
	Failed        bool        `json:"failed,omitempty"`
	Diagnostics   []string    `json:"diagnostics,omitempty"`
	// LastActiveAt is when the member last stopped working. It is the
	// clock the save path prunes an idle member by.
	LastActiveAt *time.Time `json:"last_active_at,omitempty"`
	// ContextSummary is the summary message id of the teammate session when
	// its fork prefix was last sent. A different id at the next start means
	// the session was compacted since, and the prefix is sent again.
	ContextSummary string `json:"context_summary,omitempty"`
}

// MemberView is the model-facing roster row.
type MemberView struct {
	Target        string      `json:"target"`
	Role          Role        `json:"role"`
	Status        Status      `json:"status"`
	Description   string      `json:"description,omitempty"`
	Provider      string      `json:"provider,omitempty"`
	Context       ContextMode `json:"context,omitempty"`
	Model         string      `json:"model,omitempty"`
	ModelProvider string      `json:"model_provider,omitempty"`
	Reasoning     string      `json:"reasoning,omitempty"`
	RoleName      string      `json:"role_name,omitempty"`
	Diagnostics   []string    `json:"diagnostics"`
}

// Task is a durable shared task.
type Task struct {
	ID          string     `json:"id"`
	Revision    int        `json:"revision"`
	Subject     string     `json:"subject"`
	Description string     `json:"description"`
	Status      TaskStatus `json:"status"`
	OwnerID     string     `json:"owner_id,omitempty"`
	BlockedBy   []string   `json:"blocked_by"`
	WriteScopes []string   `json:"write_scopes"`
	// SessionID is the Lead session whose team owns the task. Tasks
	// written before this field existed carry no session; they are
	// hidden from every scope so they cannot leak into a new session.
	SessionID string `json:"session_id,omitempty"`
	// Role names the role that should do the task. Empty keeps the task
	// manual: nothing starts it on its own.
	Role string `json:"role,omitempty"`
	// Verify says whether finished work goes to a verifier before it
	// completes. Nil means true for role implementer and false otherwise.
	Verify *bool `json:"verify,omitempty"`
	// Verifies is set on a verification task: the id of the task it checks.
	Verifies string `json:"verifies,omitempty"`
	// Attempts counts failed auto-starts, failed turns and failed
	// verifications.
	Attempts int `json:"attempts,omitempty"`
	// Escalated means the dispatcher no longer touches the task; the Lead
	// decides what happens next.
	Escalated bool `json:"escalated,omitempty"`
	// RoleReported records that the Lead was told the task's role no
	// longer exists, so it is told once.
	RoleReported bool `json:"role_reported,omitempty"`
	// LastFailure holds the notes of the latest failed verification, so the
	// next implementer's brief carries them even when the mail that took
	// them to the owner is gone. A pass and a Lead edit clear it.
	LastFailure string `json:"last_failure,omitempty"`
	// Worktree is the absolute path of the task's own git worktree, and
	// Branch its branch. They are set when the task is first given to a
	// teammate inside a git repository and kept through release, reopen
	// and failed verification; a merge or a delete removes the worktree.
	Worktree string `json:"worktree,omitempty"`
	Branch   string `json:"branch,omitempty"`
	// UpdatedAt is when the task last reached a terminal status. A
	// tombstone is kept as long as it is recent, so an update against a
	// just-deleted task still reports TEAM_TASK_DELETED.
	UpdatedAt *time.Time `json:"updated_at,omitempty"`
}

// TaskView is the model-facing task row.
type TaskView struct {
	ID                 string     `json:"id"`
	Revision           int        `json:"revision"`
	Subject            string     `json:"subject"`
	Description        string     `json:"description"`
	Status             TaskStatus `json:"status"`
	OwnerID            string     `json:"ownerId,omitempty"`
	OwnerName          string     `json:"ownerName,omitempty"`
	BlockedBy          []string   `json:"blockedBy"`
	WriteScopes        []string   `json:"writeScopes"`
	Ready              bool       `json:"ready"`
	WriteScopeWarnings []string   `json:"writeScopeWarnings"`
	SessionID          string     `json:"sessionId,omitempty"`
	Role               string     `json:"role,omitempty"`
	Verify             bool       `json:"verify,omitempty"`
	Verifies           string     `json:"verifies,omitempty"`
	Attempts           int        `json:"attempts,omitempty"`
	Escalated          bool       `json:"escalated,omitempty"`
	Worktree           string     `json:"worktree,omitempty"`
	Branch             string     `json:"branch,omitempty"`
}

// Message is one inbox entry.
type Message struct {
	ID        string    `json:"id"`
	From      string    `json:"from"`
	To        string    `json:"to"`
	Text      string    `json:"text"`
	CreatedAt time.Time `json:"created_at"`
	Delivered bool      `json:"delivered,omitempty"`
	// SessionID scopes a runtime notice to the Lead session it is for.
	// Member mail leaves it empty: the sender says which team it is from.
	SessionID string `json:"session_id,omitempty"`
}

// SpawnRequest describes one teammate creation.
type SpawnRequest struct {
	Name          string
	Description   string
	Prompt        string
	Context       ContextMode
	Provider      string
	Model         string
	ModelProvider string
	Reasoning     string
	RoleName      string
	ParentID      string
}

// SendRequest describes one direct message.
type SendRequest struct {
	Target  string
	Message string
}

// CreateTaskRequest describes one new shared task.
type CreateTaskRequest struct {
	Subject     string
	Description string
	BlockedBy   []string
	WriteScopes []string
	Role        string
	Verify      *bool
}

// TaskFilter narrows a task listing.
type TaskFilter struct {
	Status *TaskStatus
	Owner  string
	Ready  *bool
	Cursor int
	Limit  int
}

// TaskList is one page of shared tasks.
type TaskList struct {
	Tasks      []TaskView
	NextCursor int
}

// UpdateTaskRequest is one compare-and-set task transition.
type UpdateTaskRequest struct {
	TaskID           string
	ExpectedRevision int
	Action           string
	Subject          string
	Description      string
	BlockedBy        []string
	WriteScopes      []string
	Owner            string
	// Role replaces the task's role on edit; an empty string clears it.
	Role *string
	// Verify replaces the task's verify setting on edit.
	Verify *bool
	// Notes describe what failed, for the fail action.
	Notes string
	// SessionID is the caller's session. It scopes the task to the caller's
	// team and reconciles session todos when the Lead completes a task
	// itself.
	SessionID string
}

// ProgressTask is a compact task row for progress snapshots.
type ProgressTask struct {
	ID        string     `json:"id"`
	Subject   string     `json:"subject"`
	Status    TaskStatus `json:"status"`
	OwnerName string     `json:"ownerName,omitempty"`
	Ready     bool       `json:"ready"`
}

// Progress is a compact roster and live task board snapshot.
type Progress struct {
	Members []MemberView   `json:"members"`
	Tasks   []ProgressTask `json:"tasks"`
}

// WaitResult reports whether a wait timed out and the state it observed.
type WaitResult struct {
	TimedOut bool     `json:"timedOut"`
	Progress Progress `json:"progress"`
}

// Run is one live teammate turn.
type Run interface {
	// SessionID is the Crush session backing the run.
	SessionID() string
	// Done closes when the run settles.
	Done() <-chan struct{}
	// Output is the teammate's final report for this turn.
	Output() string
	// Err reports the run failure, if any.
	Err() error
	// Cancel stops the run.
	Cancel()
}

// Runner starts teammate turns. Implementations own agent construction.
type Runner interface {
	Start(ctx context.Context, member Member, prompt string) (Run, error)
}

// contextSummaryRun is a Run that reports the session summary its fork
// prefix was rendered against; sent is false when the turn sent none.
type contextSummaryRun interface {
	ContextSummary() (summary string, sent bool)
}

// Config bounds a Team.
type Config struct {
	MaxMembers      int
	MaxTasks        int
	MaxMessageBytes int
	// Autostart reports whether a dispatch pass may start teammates. It is
	// read on every pass, so a config reload applies at once. Nil means on.
	Autostart func() bool
	// RoleExists reports whether a role name still resolves. Nil means every
	// role exists.
	RoleExists func(name string) bool
	// WorkingDir is the Lead's working directory. Inside a git repository,
	// a scoped task given to a teammate gets its own worktree; empty, or
	// outside a repository, every member shares this tree.
	WorkingDir string
	// SettleMemberJobs, when set, stops a member's running background shell
	// jobs and returns once their scope checks have run. The service calls
	// it before it commits that member's worktree, with no lock held, so a
	// commit cannot capture a change a check is about to restore.
	SettleMemberJobs func(ctx context.Context, member string)
}

func (c Config) autostart() bool { return c.Autostart == nil || c.Autostart() }

func (c Config) roleExists(name string) bool { return c.RoleExists == nil || c.RoleExists(name) }

func (c Config) withDefaults() Config {
	if c.MaxMembers <= 0 {
		c.MaxMembers = DefaultMaxMembers
	}
	if c.MaxTasks <= 0 {
		c.MaxTasks = DefaultMaxTasks
	}
	if c.MaxMessageBytes <= 0 {
		c.MaxMessageBytes = DefaultMaxMessageBytes
	}
	return c
}

// State is the durable Team record.
type State struct {
	Version     int       `json:"version"`
	TeamID      string    `json:"team_id"`
	CreatedAt   time.Time `json:"created_at"`
	Members     []Member  `json:"members"`
	Tasks       []Task    `json:"tasks"`
	Messages    []Message `json:"messages"`
	NextMember  int       `json:"next_member"`
	NextTask    int       `json:"next_task"`
	NextMessage int       `json:"next_message"`
}

// Service owns Team state and enforces Lead authority.
type Service struct {
	mu       sync.Mutex
	state    State
	path     string
	cfg      Config
	runner   Runner
	runs     map[string]Run
	starting map[string]bool
	// watchers tracks the goroutines settling runs, so Shutdown can wait
	// for the last state write instead of returning while one is pending.
	watchers sync.WaitGroup
	// closed is set by Shutdown. A settling run must not resume its member
	// once it is set, or it would add a watcher after the wait began.
	closed bool
	// claims records the task the dispatcher claimed for a member, until
	// its start records a run or settles its failure. Shutdown hands a
	// recorded claim back, so a start it refuses strands no task.
	claims map[string]dispatchClaim
	// done closes when Shutdown runs, so a goroutine waiting to retry a
	// dispatch pass ends at once instead of serving out its backoff.
	done    chan struct{}
	changes chan struct{}
	now     func() time.Time
	// stamp is the state file this process last read or wrote. A different
	// stamp means another process wrote since.
	stamp fileStamp
	// unsaved is set while a write failed. The in-memory record is the
	// newest until the next save succeeds, so reloading would drop it.
	unsaved bool
	// mine names the members this process spawned or started. Only it may
	// report their status.
	mine map[string]bool
	// wrote names the messages this process appended. Only it may deliver
	// them.
	wrote map[string]bool
	// lockTimeout bounds the wait for the cross-process state lock.
	lockTimeout time.Duration
	// lockWarned makes an unexpected lock failure warn once per Service.
	lockWarned bool
	// taskCompletedHook is called after a task settles as completed. It
	// runs without the service lock and is best-effort.
	taskCompletedHook func(sessionID, subject string)
	// leadNotifyHook is called when a teammate's report or message lands in
	// the Lead's inbox, so an idle Lead can be woken to read it. It runs
	// without the service lock and is best-effort.
	leadNotifyHook func(sessionID string)
	// gitMu serializes the service's git commands, which share one
	// repository. It is never held with s.mu, the write slot or the file
	// lock.
	gitMu sync.Mutex
	// repoOnce resolves, once and outside every lock, whether WorkingDir is
	// in a git repository and where.
	repoOnce   sync.Once
	repoRoot   string
	repoPrefix string
	repoOK     bool
	// worktreeRefused maps a task (refusalKey) to the revision it was
	// handed back at after its worktree failed, so the dispatcher leaves
	// it until the Lead changes it.
	worktreeRefused map[string]int
	// holds names the members whose next settle must leave their
	// in-progress tasks alone, because a caller stopped their run to end
	// the worktree those tasks work in.
	holds map[string]bool
	// runSettled holds the channel of each live run, closed once the settle
	// write that records it landed, so a caller that stopped a run can wait
	// for exactly that run.
	runSettled map[string]runSettlement
}

// New opens (or creates) the Team state at path. A nil runner supports
// read-only use, such as the CLI status view.
func New(path string, cfg Config, runner Runner) (*Service, error) {
	// Stat before loading. A stamp older than the loaded record costs one
	// extra reload; a stamp newer than it would drop another process's
	// write on the first save. The load takes no lock, because the file is
	// replaced by rename and is never read half-written.
	stamp, _ := statState(path)
	state, err := loadState(path)
	if err != nil {
		return nil, err
	}
	if state.TeamID == "" {
		state.TeamID = fmt.Sprintf("team-%d", time.Now().UnixNano())
		state.CreatedAt = time.Now()
	}
	if state.Version == 0 {
		state.Version = 1
	}
	repairCounters(&state)
	return &Service{
		state:           state,
		path:            path,
		cfg:             cfg.withDefaults(),
		runner:          runner,
		runs:            make(map[string]Run),
		starting:        make(map[string]bool),
		claims:          make(map[string]dispatchClaim),
		done:            make(chan struct{}),
		changes:         make(chan struct{}),
		now:             time.Now,
		stamp:           stamp,
		mine:            make(map[string]bool),
		wrote:           make(map[string]bool),
		lockTimeout:     defaultLockTimeout,
		worktreeRefused: make(map[string]int),
		holds:           make(map[string]bool),
		runSettled:      make(map[string]runSettlement),
	}, nil
}

// TeamID returns the durable Team identifier.
func (s *Service) TeamID() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.state.TeamID
}

// SetRunner installs the runner after construction.
func (s *Service) SetRunner(runner Runner) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.runner = runner
}

// SetTaskCompletedHook installs a best-effort callback invoked after a task
// settles as completed. It receives the Lead's session ID and the task
// subject, and runs without the service lock.
func (s *Service) SetTaskCompletedHook(hook func(sessionID, subject string)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.taskCompletedHook = hook
}

// SetLeadNotifyHook installs a best-effort callback invoked when a teammate's
// report or message lands in the Lead's inbox. It receives the Lead's session
// ID and runs without the service lock, so the Lead can be woken to read it.
func (s *Service) SetLeadNotifyHook(hook func(sessionID string)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.leadNotifyHook = hook
}

// notifyLocked wakes every waiter. Callers must hold s.mu.
func (s *Service) notifyLocked() {
	close(s.changes)
	s.changes = make(chan struct{})
}

// writeMode says what a write does when another process holds the state lock
// for longer than the timeout.
type writeMode int

const (
	// refusable is a tool-facing write. It refuses with TEAM_STATE_BUSY
	// rather than risk losing another process's update.
	refusable writeMode = iota
	// mustApply records work that already happened, such as a settled run.
	// It falls back to an unlocked write.
	mustApply
)

// stateLocks holds one slot per state file, so Services in this process
// queue on a Go channel instead of spinning on the file lock.
var stateLocks sync.Map

// write runs fn on the freshest durable record. fn runs with s.mu held and
// reports whether it changed the record; a change is saved before the locks
// drop.
//
// The lock order is always the process mutex, then the file lock, then s.mu.
// Never call write with s.mu held, and never start a run, call a hook, write
// a report, or wait on anything else inside fn.
func (s *Service) write(mode writeMode, fn func() (bool, error)) error {
	release, err := s.lockState(mode)
	if err != nil {
		return err
	}
	defer release()
	s.mu.Lock()
	defer s.mu.Unlock()
	s.reloadLocked()
	changed, err := fn()
	if err == nil && changed {
		s.saveLocked()
	}
	return err
}

// lockState takes the in-process write slot and the cross-process state
// lock, and returns the release for both. A refusable write whose wait times
// out fails with TEAM_STATE_BUSY and changes nothing, so a retry is safe.
// Any other failure warns and continues without the file lock, but still
// takes turns with the other Services in this process, which is what Crush
// did before the file lock existed.
func (s *Service) lockState(mode writeMode) (func(), error) {
	if s.path == "" {
		return func() {}, nil
	}
	key := s.path
	if abs, err := filepath.Abs(s.path); err == nil {
		key = abs
	}
	slot, err := s.takeSlot(key, mode)
	if err != nil {
		return nil, err
	}
	release := func() { <-slot }
	if err := os.MkdirAll(filepath.Dir(s.path), 0o755); err != nil {
		// The save below reports this too, and it must not be skipped:
		// the record stays in memory until a later save succeeds.
		s.warnLockFailed(fmt.Errorf("create team state directory: %w", err))
		return release, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), s.lockTimeout)
	unlock, err := lock.File(ctx, lockPath(s.path))
	cancel()
	if err == nil {
		return func() {
			unlock()
			release()
		}, nil
	}
	if errors.Is(err, context.DeadlineExceeded) {
		if mode == refusable {
			release()
			return nil, newError(CodeStateBusy, "Team state is busy in another Crush process; retry")
		}
		slog.Warn("Wrote the Team state without its lock", "path", s.path, "error", err)
		return release, nil
	}
	s.warnLockFailed(err)
	return release, nil
}

// takeSlot waits for the one write slot of the state file at key. The wait
// is bounded by lockTimeout, so no write queues behind another for longer
// than that; a mustApply write waits it out, because the work it records has
// already happened.
func (s *Service) takeSlot(key string, mode writeMode) (chan struct{}, error) {
	value, _ := stateLocks.LoadOrStore(key, make(chan struct{}, 1))
	slot := value.(chan struct{})
	timer := time.NewTimer(s.lockTimeout)
	defer timer.Stop()
	select {
	case slot <- struct{}{}:
		return slot, nil
	case <-timer.C:
	}
	if mode == refusable {
		return nil, newError(CodeStateBusy, "Team state is busy in another Crush process; retry")
	}
	slot <- struct{}{}
	return slot, nil
}

// warnLockFailed reports an unusable state lock once per Service: a
// filesystem without advisory locks would otherwise log on every write.
func (s *Service) warnLockFailed(err error) {
	if s.lockWarned {
		return
	}
	s.lockWarned = true
	slog.Warn("Could not lock the shared Team state", "path", s.path, "error", err)
}

// reloadLocked adopts the record another process wrote since this one last
// read or wrote it. Callers must hold s.mu.
func (s *Service) reloadLocked() {
	if s.path == "" {
		return
	}
	if s.unsaved {
		// The in-memory record is newer than the file. A reload would drop
		// it, and the next successful save overwrites the file.
		return
	}
	stamp, statErr := statState(s.path)
	if statErr == nil && stamp.equal(s.stamp) {
		return
	}
	if statErr != nil && errors.Is(statErr, fs.ErrNotExist) {
		// The file is gone. Memory is the newest record this process has,
		// and the next save recreates the file.
		return
	}
	disk, err := loadState(s.path)
	if err != nil {
		slog.Warn("Could not read the shared Team state", "path", s.path, "error", err)
		return
	}
	if statErr == nil {
		s.stamp = stamp
	}
	s.mergeLocked(disk)
}

// mergeLocked takes disk as the record and puts back what only this process
// knows: the identity of a Team that was never written, and the members it
// runs, with their live status. Callers must hold s.mu.
func (s *Service) mergeLocked(disk State) {
	prev := s.state
	if disk.TeamID == "" {
		disk.TeamID = prev.TeamID
		disk.CreatedAt = prev.CreatedAt
		disk.Version = prev.Version
	}
	s.state = disk
	for name, run := range s.runs {
		for i := range s.state.Members {
			member := &s.state.Members[i]
			if member.Name != name {
				continue
			}
			member.SessionID = run.SessionID()
			member.Status = StatusRunning
			member.Failed = false
		}
	}
	for _, member := range prev.Members {
		if s.hasMemberLocked(member.Name) {
			continue
		}
		if s.runs[member.Name] == nil && !s.starting[member.Name] && !s.mine[member.Name] {
			continue
		}
		s.state.Members = append(s.state.Members, member)
	}
	repairCounters(&s.state)
}

// repairCounters lifts each id counter to the highest suffix its ids already
// use, so a file an older or buggy writer left behind cannot hand out an id
// twice. Ids themselves are never renumbered.
func repairCounters(state *State) {
	for _, member := range state.Members {
		state.NextMember = max(state.NextMember, idSuffix(member.ID, "member-"))
	}
	for _, task := range state.Tasks {
		state.NextTask = max(state.NextTask, idSuffix(task.ID, "task-"))
	}
	for _, message := range state.Messages {
		state.NextMessage = max(state.NextMessage, idSuffix(message.ID, "message-"))
	}
}

// idSuffix is the number in an id like message-12, or zero when id does not
// have that shape.
func idSuffix(id, prefix string) int {
	rest, ok := strings.CutPrefix(id, prefix)
	if !ok {
		return 0
	}
	number, err := strconv.Atoi(rest)
	if err != nil || number < 0 {
		return 0
	}
	return number
}

// hasMemberLocked reports whether name is on the durable roster. Callers
// must hold s.mu.
func (s *Service) hasMemberLocked(name string) bool {
	for _, member := range s.state.Members {
		if member.Name == name {
			return true
		}
	}
	return false
}

// saveLocked persists the current state and records the stamp of the file it
// wrote. Settled history is dropped first, so the file does not grow with
// every turn. Callers must hold s.mu.
func (s *Service) saveLocked() {
	if s.path == "" {
		return
	}
	s.pruneLocked()
	stamp, err := saveState(s.path, s.state)
	if err != nil {
		// Persistence is best effort: a failed write must not fail the tool
		// call that already changed in-memory state, and the record stays in
		// memory until a later save succeeds.
		slog.Warn("Could not save the shared Team state", "path", s.path, "error", err)
		s.unsaved = true
		return
	}
	s.stamp = stamp
	s.unsaved = false
}

func (s *Service) memberLocked(name string) (Member, bool) {
	if name == leadName {
		return Member{ID: leadName, Name: leadName, Role: RoleLead}, true
	}
	for _, member := range s.state.Members {
		if member.Name == name {
			return member, true
		}
	}
	return Member{}, false
}

// scopeRootLocked returns the Lead session that owns the caller's team: the
// caller's own session for the Lead, and the session that spawned the caller
// for a teammate. Callers must hold s.mu.
func (s *Service) scopeRootLocked(caller, sessionID string) string {
	if caller == leadName {
		return sessionID
	}
	member, ok := s.memberLocked(caller)
	if !ok {
		return ""
	}
	return member.ParentID
}

// scopeLocked returns the Lead sessions the caller may see. It starts at the
// caller's scope root and follows teammate spawn links, so a teammate spawned
// by a teammate stays in the same tree. An empty root yields a nil scope,
// which matches nothing: a call with no session must not see another
// session's team. Callers must hold s.mu.
func (s *Service) scopeLocked(caller, sessionID string) map[string]bool {
	root := s.scopeRootLocked(caller, sessionID)
	if root == "" {
		return nil
	}
	links := make([][2]string, 0, len(s.state.Members))
	for _, member := range s.state.Members {
		if member.ParentID != "" && member.SessionID != "" {
			links = append(links, [2]string{member.ParentID, member.SessionID})
		}
	}
	scope := map[string]bool{root: true}
	for {
		changed := false
		for _, link := range links {
			if scope[link[0]] && !scope[link[1]] {
				scope[link[1]] = true
				changed = true
			}
		}
		if !changed {
			return scope
		}
	}
}

// visibleMembersLocked returns the roster entries in scope, in creation
// order. Callers must hold s.mu.
func (s *Service) visibleMembersLocked(scope map[string]bool) []Member {
	if len(scope) == 0 {
		return nil
	}
	members := make([]Member, 0, len(s.state.Members))
	for _, member := range s.state.Members {
		if scope[member.ParentID] {
			members = append(members, member)
		}
	}
	return members
}

// memberVisibleLocked reports whether name is addressable from scope. The
// Lead is the root of every scope, so it is visible whenever the scope is
// non-empty. Callers must hold s.mu.
func (s *Service) memberVisibleLocked(scope map[string]bool, name string) bool {
	if len(scope) == 0 {
		return false
	}
	if name == leadName {
		return true
	}
	member, ok := s.memberLocked(name)
	return ok && scope[member.ParentID]
}

// taskVisibleLocked reports whether task belongs to scope. A task with no
// session predates session scoping; it is hidden from every scope rather
// than leaking into a session that did not create it.
func taskVisibleLocked(scope map[string]bool, task Task) bool {
	return task.SessionID != "" && scope[task.SessionID]
}

func (s *Service) statusLocked(name string) Status {
	if _, ok := s.runs[name]; ok {
		return StatusRunning
	}
	if s.starting[name] {
		return StatusRunning
	}
	member, ok := s.memberLocked(name)
	if !ok {
		return StatusFailed
	}
	if member.Failed {
		return StatusFailed
	}
	if !s.mine[name] {
		switch member.Status {
		case StatusRunning, StatusProvisioning, "":
			// Only the process that runs a member writes its status, and
			// no run survives a restart, so a busy status this process did
			// not write is stale.
			return StatusInactive
		}
	}
	if member.Status != "" {
		return member.Status
	}
	return StatusInactive
}

func (s *Service) viewLocked(member Member) MemberView {
	view := MemberView{
		Target:        member.Name,
		Role:          member.Role,
		Status:        s.statusLocked(member.Name),
		Description:   member.Description,
		Provider:      member.Provider,
		Context:       member.Context,
		Model:         member.Model,
		ModelProvider: member.ModelProvider,
		Reasoning:     member.Reasoning,
		RoleName:      member.RoleName,
		Diagnostics:   append([]string{}, member.Diagnostics...),
	}
	if view.Role == RoleLead {
		view.Status = StatusRunning
		view.Diagnostics = []string{}
	}
	return view
}

// ListMembers returns the Lead first, then the caller's teammates in creation
// order. A session only ever sees the team it spawned.
func (s *Service) ListMembers(caller, sessionID string) ([]MemberView, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.memberLocked(caller); !ok {
		return nil, newError(CodeNotMember, "agent %q is not a member of an active Agent Team", caller)
	}
	scope := s.scopeLocked(caller, sessionID)
	if len(scope) == 0 {
		return []MemberView{}, nil
	}
	views := []MemberView{s.viewLocked(Member{ID: leadName, Name: leadName, Role: RoleLead})}
	for _, member := range s.visibleMembersLocked(scope) {
		views = append(views, s.viewLocked(member))
	}
	return views, nil
}

var memberNamePattern = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)

// ValidateMemberName enforces the durable teammate naming rules.
func ValidateMemberName(name string) error {
	if !memberNamePattern.MatchString(name) || len(name) > 64 || name == leadName {
		return newError(CodeInvalidMemberName, "teammate name must be lower-kebab-case, at most 64 characters, and not %q", leadName)
	}
	return nil
}

// SpawnTeammate creates one durable teammate and starts its first turn.
func (s *Service) SpawnTeammate(ctx context.Context, caller string, req SpawnRequest) (MemberView, error) {
	if caller != leadName {
		return MemberView{}, newError(CodeLeadRequired, "only the Team Lead can create teammates")
	}
	if err := ValidateMemberName(req.Name); err != nil {
		return MemberView{}, err
	}
	if strings.TrimSpace(req.Prompt) == "" {
		return MemberView{}, newError(CodeInvalidArgument, "prompt is required")
	}
	description := strings.TrimSpace(req.Description)
	if description == "" {
		return MemberView{}, newError(CodeInvalidArgument, "description is required")
	}
	if len(description) > 200 {
		return MemberView{}, newError(CodeInvalidArgument, "description must be at most 200 characters")
	}
	mode := req.Context
	if mode == "" {
		mode = ContextFresh
	}
	if mode != ContextFresh && mode != ContextFork {
		return MemberView{}, newError(CodeInvalidArgument, "context must be fresh or fork")
	}

	var member Member
	err := s.write(refusable, func() (bool, error) {
		if _, exists := s.memberLocked(req.Name); exists {
			return false, newError(CodeInvalidMemberName, "teammate name %q is already used", req.Name)
		}
		// The limit bounds the teammates working at once, not the durable
		// roster: a workspace keeps every member it ever created, so
		// counting settled members would lock a new team out of the
		// workspace forever.
		if s.liveMembersLocked() >= s.cfg.MaxMembers {
			return false, newError(CodeMemberLimit, "Team member limit %d reached", s.cfg.MaxMembers)
		}
		s.state.NextMember++
		member = Member{
			ID:            fmt.Sprintf("member-%d", s.state.NextMember),
			Name:          req.Name,
			Role:          RoleTeammate,
			Description:   description,
			Provider:      req.Provider,
			Context:       mode,
			Model:         req.Model,
			ModelProvider: req.ModelProvider,
			Reasoning:     req.Reasoning,
			RoleName:      req.RoleName,
			ParentID:      req.ParentID,
			Status:        StatusProvisioning,
		}
		s.state.Members = append(s.state.Members, member)
		s.mine[member.Name] = true
		s.notifyLocked()
		return true, nil
	})
	if err != nil {
		return MemberView{}, err
	}

	view, err := s.startRun(ctx, member, req.Prompt)
	if err != nil {
		if errors.Is(err, errShutdown) {
			// Shutdown owns the Team now. Failing the member here would
			// write after Shutdown returned and leave a teammate a later
			// enable resumes as failed.
			return MemberView{}, err
		}
		s.failMember(member.Name, err)
		s.dispatch(ctx, req.ParentID)
		return s.viewFor(member.Name), nil
	}
	s.dispatch(ctx, req.ParentID)
	return view, nil
}

var (
	errNoRunner = errors.New("no teammate runner is configured")
	errShutdown = errors.New("agent team is shut down")
)

// startRun starts one turn and records the live run.
func (s *Service) startRun(ctx context.Context, member Member, prompt string) (MemberView, error) {
	return s.beginRun(ctx, member, prompt, nil)
}

// startMail starts the turn that delivers the messages a wake drained. Mail
// that loses the race to another start goes back to the inbox, so the turn
// already starting delivers it instead of losing it.
func (s *Service) startMail(ctx context.Context, member Member, messages []Message) (MemberView, error) {
	if len(messages) == 0 {
		return MemberView{}, nil
	}
	return s.beginRun(ctx, member, resumePrompt(messages), messages)
}

// beginRun marks member starting and starts its turn. requeue is the mail the
// prompt was built from, if any: a start that finds the member already
// starting puts it back, because that turn is the one that will read it.
func (s *Service) beginRun(ctx context.Context, member Member, prompt string, requeue []Message) (MemberView, error) {
	s.mu.Lock()
	runner := s.runner
	if runner == nil {
		s.mu.Unlock()
		return MemberView{}, errNoRunner
	}
	if s.starting[member.Name] {
		view := s.viewLocked(s.stateMemberLocked(member.Name))
		s.mu.Unlock()
		return view, s.requeueMail(ctx, member, requeue)
	}
	s.starting[member.Name] = true
	s.mu.Unlock()
	return s.launch(ctx, runner, member, prompt)
}

// requeueMail puts mail no turn will read back in the inbox, so the turn
// already starting for the member delivers it at its next step or when it
// settles. The start it lost to can end between that check and this write,
// which would leave the mail for a wake that already ran, so the member is
// woken here if it is idle again. Callers must not hold s.mu.
func (s *Service) requeueMail(ctx context.Context, member Member, messages []Message) error {
	if len(messages) == 0 {
		return nil
	}
	_ = s.write(mustApply, func() (bool, error) {
		changed := false
		for _, message := range messages {
			for i := range s.state.Messages {
				if s.state.Messages[i].ID != message.ID || !s.state.Messages[i].Delivered {
					continue
				}
				s.state.Messages[i].Delivered = false
				changed = true
			}
		}
		if changed {
			s.notifyLocked()
		}
		return changed, nil
	})
	return s.wakeIfIdle(ctx, member.Name)
}

// launch runs one turn for a member the caller already marked as starting,
// so the member reads as running from that mark until the run settles.
func (s *Service) launch(ctx context.Context, runner Runner, member Member, prompt string) (MemberView, error) {
	// A turned-off Team starts no work. Checking before the start also keeps
	// a refused turn from briefly running only to be cancelled below.
	s.mu.Lock()
	if s.closed {
		delete(s.starting, member.Name)
		s.mu.Unlock()
		return MemberView{}, errShutdown
	}
	s.mu.Unlock()

	var run Run
	err := errNoRunner
	if runner != nil {
		run, err = runner.Start(ctx, member, prompt)
	}
	if err != nil {
		s.mu.Lock()
		delete(s.starting, member.Name)
		s.mu.Unlock()
		return MemberView{}, err
	}
	var view MemberView
	tracked := false
	// The run already started, so this record must land: the member would
	// otherwise read as idle and its inbox would never be drained.
	_ = s.write(mustApply, func() (bool, error) {
		delete(s.starting, member.Name)
		if s.closed {
			// Shutdown took the live runs while this one was starting, so
			// it is not counted and must not outlive the wait below.
			return false, nil
		}
		// The run records the claim, so Shutdown has nothing left to
		// hand back for this member.
		delete(s.claims, member.Name)
		s.runs[member.Name] = run
		s.runSettled[member.Name] = runSettlement{run: run, done: make(chan struct{})}
		s.mine[member.Name] = true
		for i := range s.state.Members {
			if s.state.Members[i].Name != member.Name {
				continue
			}
			s.state.Members[i].SessionID = run.SessionID()
			s.state.Members[i].Failed = false
			s.state.Members[i].Status = StatusRunning
			// Recorded in the write that starts the run, so the next
			// start compares against the summary this turn was sent on.
			if reporter, ok := run.(contextSummaryRun); ok {
				if summary, sent := reporter.ContextSummary(); sent {
					s.state.Members[i].ContextSummary = summary
				}
			}
		}
		view = s.viewLocked(s.stateMemberLocked(member.Name))
		s.notifyLocked()
		// Counted under the lock Shutdown takes before it waits, so the
		// watcher is either counted before the wait starts or never started.
		s.watchers.Add(1)
		tracked = true
		return true, nil
	})
	if !tracked {
		run.Cancel()
		return MemberView{}, errShutdown
	}
	go func() {
		defer s.watchers.Done()
		s.watch(member.Name, run)
	}()
	return view, nil
}

func (s *Service) stateMemberLocked(name string) Member {
	for _, member := range s.state.Members {
		if member.Name == name {
			return member
		}
	}
	return Member{Name: name, Role: RoleTeammate}
}

// watch settles one run and resumes the member when messages are queued.
func (s *Service) watch(name string, run Run) {
	<-run.Done()

	// Write the full deliverable before taking the service lock: writing
	// the file is the only slow part of settling, and every other member's
	// tool call waits on that lock.
	output := run.Output()
	fullReport := ""
	if text := strings.TrimSpace(output); len(text) > maxReportInline {
		fullReport = s.writeReport(name, text)
	}

	runErr := run.Err()
	// A turn that ended can still have a background job writing in its
	// worktree. Stop it and let its scope check finish before the commit
	// below, so no out-of-scope change lands on the branch.
	settleCtx, settleCancel := gitContext()
	s.settleJobs(settleCtx, name)
	settleCancel()
	// Commit what the turn left in its worktrees before the settle decides
	// where that work goes; git runs with no lock held.
	uncommitted := s.commitHeldWork(name)
	var (
		member    Member
		pending   []Message
		runner    Runner
		hook      func(sessionID, subject string)
		complete  []string
		leadHook  func(sessionID string)
		merges    []mergeRequest
		held      bool
		wasClosed bool
	)
	// The run already happened, so its settlement must land even when
	// another process keeps the state lock.
	_ = s.write(mustApply, func() (bool, error) {
		// Closed in this write, so a caller waiting on the settle never
		// mistakes a later run of the same member for this one.
		defer s.settleRunLocked(name, run)
		if s.runs[name] == run {
			delete(s.runs, name)
		}
		if runErr != nil {
			for i := range s.state.Members {
				if s.state.Members[i].Name == name {
					s.state.Members[i].Diagnostics = append(
						s.state.Members[i].Diagnostics,
						runErr.Error(),
					)
				}
			}
		}
		for i := range s.state.Members {
			if s.state.Members[i].Name == name {
				s.state.Members[i].Status = StatusInactive
				s.touchMemberLocked(&s.state.Members[i])
			}
		}
		member = s.stateMemberLocked(name)
		// A turn that ended with mail waiting is resumed with it, and that
		// next turn owns whatever this one left in progress. Settling it
		// here would re-review or release work its owner is about to
		// resume on, before it has read the mail that explains why.
		held = s.takesHoldLocked(name)
		hold := held || (runErr == nil && !s.closed && s.hasPendingLocked(name, member.ParentID))
		settled, completed, toMerge := s.settleTasksLocked(member.ID, runErr, hold, uncommitted)
		complete = completed
		merges = toMerge
		s.appendMessageLocked(name, leadName, runReport(name, output, settled, runErr, fullReport))
		s.notifyLocked()
		hook = s.taskCompletedHook
		leadHook = s.leadNotifyHook
		wasClosed = s.closed
		if s.closed {
			// Shutdown owns the member now. Leave its inbox queued on disk
			// for a later Service instead of starting a turn that would
			// outlive the wait.
			return true, nil
		}
		if held {
			// The caller that stopped this run ends the work it held, so no
			// new turn starts on that work before it does. The mail stays
			// queued for the next wake.
			return true, nil
		}
		pending = s.drainLocked(name, member.ParentID)
		runner = s.runner
		if len(pending) > 0 {
			// Marked under the lock that took the messages, so the member
			// never reads as idle between losing its inbox and starting its
			// next turn.
			s.starting[name] = true
		}
		return true, nil
	})
	if hook != nil {
		for _, subject := range complete {
			hook(member.ParentID, subject)
		}
	}
	// The report just landed in the Lead's inbox. Wake an idle Lead so it
	// can act on it without waiting for a user prompt.
	if leadHook != nil && !wasClosed {
		leadHook(member.ParentID)
	}
	// Work the settle left for merging is merged now, outside every lock;
	// each merge dispatches what its task unblocked.
	for _, m := range merges {
		ctx, cancel := gitContext()
		s.mergeTask(ctx, m, name)
		cancel()
	}
	// The settle may have freed a member or finished a blocker.
	if !wasClosed {
		s.dispatch(context.Background(), member.ParentID)
	}
	if len(pending) == 0 {
		return
	}
	if _, err := s.launch(context.WithoutCancel(context.Background()), runner, member, resumePrompt(pending)); err != nil {
		if errors.Is(err, errShutdown) {
			// Shutdown took the member after this turn drained its inbox
			// and held its tasks for the resume. Hand both back in one
			// write, so a later Service delivers the mail and the tasks do
			// not stay in progress under a member nothing runs. Shutdown
			// waits for this write: the watcher is counted.
			_ = s.write(mustApply, func() (bool, error) {
				s.requeueLocked(pending)
				s.releaseHeldLocked(member.ID)
				s.notifyLocked()
				return true, nil
			})
			return
		}
		var (
			held       []string
			resumeHook func(sessionID string)
			closed     bool
		)
		// The held tasks were this turn's to finish, but the turn that
		// would have finished them never started. Settle them as a failed
		// turn in the same write that fails the member, so work a verdict
		// handed back does not stay in progress under a member that can
		// no longer run.
		_ = s.write(mustApply, func() (bool, error) {
			if s.closed {
				// Shutdown began while the refused start ran. It is not
				// this member's failure to record, but the mail and the
				// held tasks must not be stranded.
				closed = true
				s.requeueLocked(pending)
				s.releaseHeldLocked(member.ID)
				s.notifyLocked()
				return true, nil
			}
			for _, task := range s.state.Tasks {
				if task.OwnerID == member.ID && task.Status == TaskInProgress {
					held = append(held, task.ID)
				}
			}
			s.settleTasksLocked(member.ID, err, false, nil)
			s.failMemberLocked(name, err)
			s.appendMessageLocked(name, leadName, resumeFailedNotice(name, err, held, pending))
			s.notifyLocked()
			resumeHook = s.leadNotifyHook
			return true, nil
		})
		if closed {
			return
		}
		// The notice names the affected tasks, so wake the Lead after it
		// lands rather than before.
		wakeLeads(resumeHook, []string{member.ParentID})
		s.dispatch(context.Background(), member.ParentID)
	}
}

// resumeFailedNotice is the Lead message for a member whose resume start was
// refused. It names the tasks the refused turn would have finished, so the
// Lead knows what went back to the board.
func resumeFailedNotice(name string, err error, tasks []string, pending []Message) string {
	text := fmt.Sprintf("Could not resume %s: %s", name, err)
	if len(tasks) > 0 {
		text += fmt.Sprintf("\n\nTask(s) it left in progress: %s.", strings.Join(tasks, ", "))
	}
	return text + "\n\n" + resumePrompt(pending)
}

// releaseHeldLocked hands back the in-progress tasks memberID kept for a
// resume that will not run, without charging an attempt: the turn that
// would have finished them was stopped by shutdown, not by the work.
// Callers must hold s.mu.
func (s *Service) releaseHeldLocked(memberID string) {
	for i := range s.state.Tasks {
		task := &s.state.Tasks[i]
		if task.OwnerID != memberID || task.Status != TaskInProgress {
			continue
		}
		task.Status = TaskPending
		task.OwnerID = ""
		task.Revision++
	}
}

// runSettlement is a live run and the channel closed once the settle write
// that records it landed.
type runSettlement struct {
	run  Run
	done chan struct{}
}

// settleRunLocked closes the channel a caller may be waiting on for run, once
// its settle write landed, and forgets it. It runs inside that write, so a
// launch that follows cannot replace the record the waiter holds. Callers
// must hold s.mu.
func (s *Service) settleRunLocked(name string, run Run) {
	settlement, ok := s.runSettled[name]
	if !ok || settlement.run != run {
		return
	}
	delete(s.runSettled, name)
	close(settlement.done)
}

// wakeStoppedMember starts the next turn of a member a delete stopped, so the
// mail that waited for the delete is delivered now instead of at some later
// wake. It runs with no lock held and does nothing when no mail waits.
func (s *Service) wakeStoppedMember(member Member) {
	if member.Name == "" {
		return
	}
	if err := s.wakeIfIdle(context.Background(), member.Name); err != nil {
		slog.Warn("Could not wake a teammate a delete stopped", "member", member.Name, "error", err)
	}
}

// takesHoldLocked reports whether a caller stopped this member's run to end
// the worktree it worked in, and consumes the request, so it holds one settle
// at most. Callers must hold s.mu.
func (s *Service) takesHoldLocked(name string) bool {
	if !s.holds[name] {
		return false
	}
	delete(s.holds, name)
	return true
}

// requeueLocked marks drained mail pending again, so a later Service
// delivers it. Callers must hold s.mu.
func (s *Service) requeueLocked(messages []Message) {
	for _, message := range messages {
		for i := range s.state.Messages {
			if s.state.Messages[i].ID == message.ID {
				s.state.Messages[i].Delivered = false
			}
		}
	}
}

// settleTasksLocked closes out the tasks a finished teammate left in flight.
// A successful turn completes them, sends them to review when they are
// verified, or leaves them in review for a merge when they have a worktree;
// a verification task is never completed this way, because a verifier that
// never decides must not pass work by default. A failed or interrupted turn
// releases them back to the board so they never stay half-done forever, and
// so does a task whose worktree could not be committed (uncommitted). With
// hold set, the member is about to be resumed with pending mail, so its
// in-progress tasks are left as they are for that turn to finish. It returns
// the report labels, the subjects of the completed tasks and the merges to
// run once the write lands.
func (s *Service) settleTasksLocked(ownerID string, runErr error, hold bool, uncommitted map[string]error) (settled, completed []string, merges []mergeRequest) {
	if ownerID == "" || ownerID == leadName {
		return nil, nil, nil
	}
	if hold {
		return nil, nil, nil
	}
	var review []int
	for i := range s.state.Tasks {
		task := &s.state.Tasks[i]
		if task.OwnerID != ownerID || task.Status != TaskInProgress {
			continue
		}
		task.Revision++
		// Work that is not on its branch must not go to review or merge.
		taskErr := runErr
		if taskErr == nil {
			taskErr = uncommitted[task.ID]
		}
		switch {
		case task.Verifies != "" && !s.checkWantedLocked(*task):
			// Its task left review while the check was being reviewed, so
			// there is nothing left to decide. Released, it would bring a
			// verifier back for work the board moved on from, and escalate
			// against a verdict nobody needs.
			task.Status = TaskDeleted
			task.OwnerID = ""
			settled = append(settled, task.ID+" deleted, its task left review")
		case taskErr != nil:
			task.Status = TaskPending
			task.OwnerID = ""
			settled = append(settled, task.ID+" released")
			s.countFailedTurnLocked(task, taskErr)
		case task.Verifies != "":
			task.Status = TaskPending
			task.OwnerID = ""
			task.Attempts++
			settled = append(settled, task.ID+" released without a verdict")
			if task.Attempts >= maxTaskAttempts {
				task.Escalated = true
				s.noteLeadLocked(task.SessionID, fmt.Sprintf(
					"Task %s (%s) got no verdict from its verifier %d times. It is escalated; to continue, %s.",
					task.ID, task.Subject, task.Attempts, taskRecoveryActions(task.Status)))
			}
		case task.needsVerification():
			task.Status = TaskInReview
			settled = append(settled, task.ID+" in review")
			review = append(review, i)
		case task.Worktree != "":
			// Unverified work completes once its branch is merged.
			task.Status = TaskInReview
			settled = append(settled, task.ID+" merging")
			merges = append(merges, mergeRequestFor(*task))
		default:
			task.Status = TaskCompleted
			settled = append(settled, task.ID+" completed")
			completed = append(completed, task.Subject)
		}
	}
	// Appended after the loop: an append can move the slice, and the loop
	// holds a pointer into it.
	for _, i := range review {
		s.startReviewLocked(s.state.Tasks[i])
	}
	return settled, completed, merges
}

// countFailedTurnLocked charges a failed turn to a task the dispatcher owns,
// so a teammate whose every turn fails is not restarted forever. An
// interrupted turn is the Lead's decision, so it escalates at once instead
// of restarting. A shutdown cancels every run and counts nothing. Callers
// must hold s.mu.
func (s *Service) countFailedTurnLocked(task *Task, runErr error) {
	if task.Role == "" || s.closed {
		return
	}
	if errors.Is(runErr, context.Canceled) {
		task.Escalated = true
		s.noteLeadLocked(task.SessionID, fmt.Sprintf(
			"Task %s (%s) was interrupted. It is escalated; to continue, %s.",
			task.ID, task.Subject, taskRecoveryActions(task.Status)))
		return
	}
	task.Attempts++
	if task.Attempts >= maxTaskAttempts {
		task.Escalated = true
		s.noteLeadLocked(task.SessionID, escalationNote(*task, runErr.Error()))
	}
}

// appendMessageLocked adds one durable inbox message and records it as this
// process's, so only this process delivers it. Callers must hold s.mu.
func (s *Service) appendMessageLocked(from, to, text string) Message {
	text = strings.TrimSpace(text)
	if len(text) > s.cfg.MaxMessageBytes {
		text = truncateText(text, s.cfg.MaxMessageBytes)
	}
	s.state.NextMessage++
	message := Message{
		ID:        fmt.Sprintf("message-%d", s.state.NextMessage),
		From:      from,
		To:        to,
		Text:      text,
		CreatedAt: s.now(),
	}
	s.state.Messages = append(s.state.Messages, message)
	s.wrote[message.ID] = true
	return message
}

// maxReportInline is how much of a teammate's final message the automatic
// report carries. A teammate's final message is its deliverable, so anything
// past this cap is written to a file instead of being dropped.
const maxReportInline = 2000

const (
	// reportSubdir is where full reports are written, next to the team
	// state so the Lead can read one with the view tool.
	reportSubdir = "reports"
	// reportRetention is how long a written report outlives its turn. The
	// Lead may read a report later in the same session, so files are swept
	// by age instead of being deleted when the turn that wrote them ends.
	reportRetention = 7 * 24 * time.Hour
)

// writeReport writes the full report next to the team state and returns its
// path, or "" when it could not be written. The caller then falls back to the
// cut inline text: delivery must never depend on the file.
func (s *Service) writeReport(name, text string) string {
	if s.path == "" {
		// An in-memory Team has nowhere to put a file, and the process's
		// working directory is not ours to write to.
		return ""
	}
	dir := filepath.Join(filepath.Dir(s.path), reportSubdir)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		slog.Warn("Could not create the teammate report directory", "dir", dir, "error", err)
		return ""
	}
	sweepReports(dir, s.now())

	file, err := os.CreateTemp(dir, name+"-*.md")
	if err != nil {
		slog.Warn("Could not create a teammate report file", "dir", dir, "error", err)
		return ""
	}
	path := file.Name()
	if _, err := file.WriteString(text); err != nil {
		file.Close()    //nolint:errcheck
		os.Remove(path) //nolint:errcheck
		slog.Warn("Could not write a teammate report file", "path", path, "error", err)
		return ""
	}
	if err := file.Close(); err != nil {
		os.Remove(path) //nolint:errcheck
		slog.Warn("Could not close a teammate report file", "path", path, "error", err)
		return ""
	}
	return path
}

// sweepReports deletes reports older than reportRetention. It is best effort:
// a file that cannot be swept is not worth failing a report over.
func sweepReports(dir string, now time.Time) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	cutoff := now.Add(-reportRetention)
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".md") {
			// Only files this package writes are swept; anything else in the
			// directory is not ours to delete.
			continue
		}
		info, err := entry.Info()
		if err != nil || !info.ModTime().Before(cutoff) {
			continue
		}
		path := filepath.Join(dir, entry.Name())
		if err := os.Remove(path); err != nil {
			slog.Debug("Could not delete an old teammate report", "path", path, "error", err)
		}
	}
}

// runReport renders the automatic progress report a settled teammate sends
// the Lead. fullReport is the file holding the whole output when it did not
// fit, or empty when nothing was written.
//
// It stays pure so it can be tested on its own: the file is written by the
// caller, which reads the output anyway.
func runReport(
	name, output string,
	settled []string,
	runErr error,
	fullReport string,
) string {
	var sb strings.Builder
	if runErr != nil {
		fmt.Fprintf(&sb, "%s failed: %s.", name, runErr.Error())
	} else {
		fmt.Fprintf(&sb, "%s finished its turn.", name)
	}
	if len(settled) > 0 {
		fmt.Fprintf(&sb, " Tasks: %s.", strings.Join(settled, ", "))
	}
	if text := strings.TrimSpace(output); text != "" {
		if len(text) > maxReportInline {
			head := truncateText(text, maxReportInline)
			note := ""
			if fullReport != "" {
				// The head is measured, not assumed: a cut that lands
				// mid-rune keeps fewer bytes than the cap.
				note = fmt.Sprintf(
					"\n\n[Report cut: %d of %d bytes shown. Full report: %s]",
					len(head), len(text), fullReport,
				)
			}
			text = head + "…" + note
		}
		sb.WriteString("\n\n")
		sb.WriteString(text)
	}
	return sb.String()
}

// truncateText cuts s to at most n bytes without splitting a rune.
func truncateText(s string, n int) string {
	if len(s) <= n {
		return s
	}
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n]
}

// failMember records a creation failure. A failure that settles after
// Shutdown writes nothing, so a later enable does not resume the member as
// failed.
func (s *Service) failMember(name string, err error) {
	_ = s.write(mustApply, func() (bool, error) {
		if s.closed {
			return false, nil
		}
		s.failMemberLocked(name, err)
		s.notifyLocked()
		return true, nil
	})
}

// failMemberLocked records a creation failure on the durable roster. Callers
// must hold s.mu, so a caller that already holds a guarded write can land the
// failure with the work that caused it.
func (s *Service) failMemberLocked(name string, err error) {
	for i := range s.state.Members {
		if s.state.Members[i].Name != name {
			continue
		}
		s.state.Members[i].Failed = true
		s.state.Members[i].Status = StatusFailed
		s.touchMemberLocked(&s.state.Members[i])
		s.state.Members[i].Diagnostics = append(
			s.state.Members[i].Diagnostics,
			err.Error(),
		)
	}
}

// touchMemberLocked records now as a member's last activity, the clock the
// save path prunes an idle member by. Callers must hold s.mu.
func (s *Service) touchMemberLocked(member *Member) {
	now := s.now()
	member.LastActiveAt = &now
}

func (s *Service) viewFor(name string) MemberView {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.viewLocked(s.stateMemberLocked(name))
}

// SendMessage queues one direct message and wakes an inactive target. The
// target must belong to the caller's session tree.
func (s *Service) SendMessage(ctx context.Context, from, sessionID string, req SendRequest) error {
	if strings.TrimSpace(req.Message) == "" {
		return newError(CodeInvalidArgument, "message is required")
	}
	if len(req.Message) > s.cfg.MaxMessageBytes {
		return newError(CodeMessageTooLarge, "message exceeds %d bytes", s.cfg.MaxMessageBytes)
	}
	var (
		target      Member
		leadSession string
		leadHook    func(sessionID string)
	)
	err := s.write(refusable, func() (bool, error) {
		if _, ok := s.memberLocked(from); !ok {
			return false, newError(CodeNotMember, "agent %q is not a member of an active Agent Team", from)
		}
		if !s.memberVisibleLocked(s.scopeLocked(from, sessionID), req.Target) {
			return false, newError(CodeMemberNotFound, "Team member %q not found", req.Target)
		}
		target, _ = s.memberLocked(req.Target)
		s.appendMessageLocked(from, target.Name, req.Message)
		s.notifyLocked()
		// The Lead member is the root of the tree and carries no session of
		// its own; the session that owns this mail is the sender's scope root.
		leadSession = s.scopeRootLocked(from, sessionID)
		leadHook = s.leadNotifyHook
		return true, nil
	})
	if err != nil {
		return err
	}

	if target.Role == RoleLead {
		// Mail for the Lead is drained by its own turn. Wake an idle Lead
		// so a teammate's message is read without waiting for a user prompt.
		if leadHook != nil {
			leadHook(leadSession)
		}
		return nil
	}
	return s.wakeIfIdle(ctx, target.Name)
}

// wakeIfIdle starts the named member on the mail waiting for it. A member
// that is running or still starting reads the mail at its next step, so its
// inbox is left alone; the turn already starting is the one that delivers
// it. The Lead is not woken here: its own hook does that. It reports an
// error only when the start is refused.
func (s *Service) wakeIfIdle(ctx context.Context, name string) error {
	s.mu.Lock()
	target, ok := s.memberLocked(name)
	idle := ok && target.Role != RoleLead && s.statusLocked(name) != StatusRunning
	s.mu.Unlock()
	if !idle {
		return nil
	}
	pending := s.DrainInbox(target.Name, target.ParentID)
	if len(pending) == 0 {
		return nil
	}
	if _, err := s.startMail(ctx, target, pending); err != nil {
		// The member is no longer starting, so wake whoever reads it as
		// busy.
		s.mu.Lock()
		s.notifyLocked()
		s.mu.Unlock()
		return err
	}
	return nil
}

// noticeSender names the sender of a notice the runtime itself delivers, such
// as a finished background job, rather than a Team member. It fails
// ValidateMemberName, so no teammate can send mail under it.
const noticeSender = "Crush"

// NotifySession delivers a runtime notice to the teammate that owns
// sessionID and reports whether a teammate owns it. A running teammate gets
// it in its inbox; an inactive one is woken on its own run, and so on its own
// model. The caller must not wake the session itself when this reports true:
// the Lead's agent would run the teammate's session on the Lead's model.
func (s *Service) NotifySession(ctx context.Context, sessionID, text string) (bool, error) {
	if sessionID == "" || strings.TrimSpace(text) == "" {
		return false, nil
	}
	var (
		target  Member
		found   bool
		running bool
	)
	err := s.write(mustApply, func() (bool, error) {
		for _, member := range s.state.Members {
			if member.Role != RoleLead && member.SessionID == sessionID {
				target, found = member, true
				break
			}
		}
		if !found {
			return false, nil
		}
		s.appendMessageLocked(noticeSender, target.Name, text)
		s.notifyLocked()
		running = s.statusLocked(target.Name) == StatusRunning
		return true, nil
	})
	if err != nil || !found {
		return found, err
	}
	if running {
		return true, nil
	}
	pending := s.DrainInbox(target.Name, target.ParentID)
	if len(pending) == 0 {
		return true, nil
	}
	if _, err := s.startMail(ctx, target, pending); err != nil {
		s.mu.Lock()
		s.notifyLocked()
		s.mu.Unlock()
		return true, err
	}
	return true, nil
}

// DrainInbox returns and marks delivered every pending message for name that
// belongs to the caller's team.
func (s *Service) DrainInbox(name, sessionID string) []Message {
	// The team tools drain on every response, read-only ones included. With
	// an unchanged file and no mail waiting there is nothing to take and no
	// reason to wait for another process's lock. A missing state file is
	// quiet too: nothing has been saved yet, so there is no mail on disk and
	// no reason to create the directory and the lock file.
	s.mu.Lock()
	stamp, statErr := statState(s.path)
	unchanged := (statErr == nil && stamp.equal(s.stamp)) || errors.Is(statErr, fs.ErrNotExist)
	quiet := unchanged && !s.hasPendingLocked(name, sessionID)
	s.mu.Unlock()
	if quiet {
		return nil
	}
	var pending []Message
	// Mail that is read has already been handed over, so it must reach the
	// file even when another process holds the state lock.
	_ = s.write(mustApply, func() (bool, error) {
		pending = s.drainLocked(name, sessionID)
		return len(pending) > 0, nil
	})
	return pending
}

// hasPendingLocked reports whether any message is waiting for name in the
// caller's scope. Callers must hold s.mu.
func (s *Service) hasPendingLocked(name, sessionID string) bool {
	scope := s.scopeLocked(name, sessionID)
	if len(scope) == 0 {
		return false
	}
	for i := range s.state.Messages {
		if s.inboxPendingLocked(scope, &s.state.Messages[i], name) {
			return true
		}
	}
	return false
}

// drainLocked takes the messages name may read: those a member of the
// caller's scope wrote. Callers must hold s.mu.
func (s *Service) drainLocked(name, sessionID string) []Message {
	scope := s.scopeLocked(name, sessionID)
	if len(scope) == 0 {
		return nil
	}
	var pending []Message
	for i := range s.state.Messages {
		message := &s.state.Messages[i]
		if !s.inboxPendingLocked(scope, message, name) {
			continue
		}
		message.Delivered = true
		pending = append(pending, *message)
	}
	return pending
}

// inboxPendingLocked reports whether message is waiting for name in scope.
// Every Lead session in a workspace answers to "lead", so mail for the Lead
// counts only when a teammate of this scope wrote it: the sender is what says
// which session the message belongs to. Callers must hold s.mu.
func (s *Service) inboxPendingLocked(scope map[string]bool, message *Message, name string) bool {
	if message.To != name || message.Delivered {
		return false
	}
	if name == leadName {
		if message.From == noticeSender {
			return message.SessionID != "" && scope[message.SessionID]
		}
		member, ok := s.memberLocked(message.From)
		return ok && scope[member.ParentID]
	}
	return message.From == noticeSender || s.memberVisibleLocked(scope, message.From)
}

// WaitForChange waits for the next roster, message, or task change.
func (s *Service) WaitForChange(ctx context.Context, caller, sessionID string, timeout time.Duration) (WaitResult, error) {
	s.mu.Lock()
	if _, ok := s.memberLocked(caller); !ok {
		s.mu.Unlock()
		return WaitResult{}, newError(CodeNotMember, "agent %q is not a member of an active Agent Team", caller)
	}
	ch := s.changes
	s.mu.Unlock()
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case <-ch:
		return s.waitResult(false, caller, sessionID), nil
	case <-timer.C:
		return s.waitResult(true, caller, sessionID), nil
	case <-ctx.Done():
		return s.waitResult(true, caller, sessionID), nil
	}
}

// waitResult snapshots the caller's roster and live task board.
func (s *Service) waitResult(timedOut bool, caller, sessionID string) WaitResult {
	s.mu.Lock()
	defer s.mu.Unlock()
	return WaitResult{TimedOut: timedOut, Progress: s.progressLocked(s.scopeLocked(caller, sessionID))}
}

// Progress returns the caller's roster and live task board.
func (s *Service) Progress(caller, sessionID string) Progress {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.memberLocked(caller); !ok {
		return Progress{}
	}
	return s.progressLocked(s.scopeLocked(caller, sessionID))
}

// progressLocked builds the progress snapshot. Callers must hold s.mu.
func (s *Service) progressLocked(scope map[string]bool) Progress {
	progress := Progress{Members: []MemberView{}}
	if len(scope) == 0 {
		return progress
	}
	progress.Members = append(progress.Members, s.viewLocked(Member{ID: leadName, Name: leadName, Role: RoleLead}))
	for _, member := range s.visibleMembersLocked(scope) {
		progress.Members = append(progress.Members, s.viewLocked(member))
	}
	const maxTasks = 50
	for _, task := range s.state.Tasks {
		if !taskVisibleLocked(scope, task) {
			continue
		}
		if task.Status == TaskDeleted || task.Status == TaskCompleted {
			continue
		}
		if len(progress.Tasks) == maxTasks {
			break
		}
		view := projectTaskView(s.state, task)
		progress.Tasks = append(progress.Tasks, ProgressTask{
			ID:        view.ID,
			Subject:   view.Subject,
			Status:    view.Status,
			OwnerName: view.OwnerName,
			Ready:     view.Ready,
		})
	}
	return progress
}

// Interrupt stops one teammate's current turn. The Lead may only interrupt a
// teammate in its own session tree.
func (s *Service) Interrupt(caller, sessionID, target string) (Status, error) {
	if caller != leadName {
		return "", newError(CodeLeadRequired, "only the Team Lead can interrupt a teammate")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if target == leadName {
		return "", newError(CodeInvalidArgument, "the Team Lead cannot interrupt itself")
	}
	if !s.memberVisibleLocked(s.scopeLocked(caller, sessionID), target) {
		return "", newError(CodeMemberNotFound, "Team member %q not found", target)
	}
	run, ok := s.runs[target]
	if !ok {
		return StatusInactive, nil
	}
	run.Cancel()
	return StatusRunning, nil
}

// HasActivePeer reports whether another member of the caller's team is running
// or provisioning.
func (s *Service) HasActivePeer(caller, sessionID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, member := range s.visibleMembersLocked(s.scopeLocked(caller, sessionID)) {
		if member.Name == caller {
			continue
		}
		switch s.statusLocked(member.Name) {
		case StatusRunning, StatusProvisioning:
			return true
		}
	}
	return false
}

// TreeStatus is what the Team service knows about the team one Lead
// session started.
type TreeStatus struct {
	// Sessions are the sessions of the tree's teammates that have run.
	Sessions []string
	// Active counts the teammates running, being started or about to be
	// started again.
	Active int
	// UnreadByTeammates counts messages written by this process to the
	// tree's teammates that they have not received yet.
	UnreadByTeammates int
	// UnreadByLead counts messages from the tree's teammates, their reports
	// included, that the Lead has not read.
	UnreadByLead int
}

// Tree reports the state of the team that sessionID leads. The run command
// reads it to decide whether delegated work is still in flight.
func (s *Service) Tree(sessionID string) TreeStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	var tree TreeStatus
	scope := s.scopeLocked(leadName, sessionID)
	members := make(map[string]bool)
	for _, member := range s.visibleMembersLocked(scope) {
		members[member.Name] = true
		if member.SessionID != "" {
			tree.Sessions = append(tree.Sessions, member.SessionID)
		}
		switch s.statusLocked(member.Name) {
		case StatusRunning, StatusProvisioning:
			tree.Active++
		}
	}
	for i := range s.state.Messages {
		msg := &s.state.Messages[i]
		switch {
		case msg.Delivered:
		// A failed member never drains its inbox on its own, so its
		// waiting messages would hold the tree busy for good. Sending to
		// it restarts it and drains the inbox, and that sender's own turn
		// is counted while it runs. It stays in members so a report it
		// already wrote still counts below.
		case members[msg.To] && s.wrote[msg.ID] && s.statusLocked(msg.To) != StatusFailed:
			tree.UnreadByTeammates++
		// Mail counts only when this tree's Lead may drain it, so
		// another Lead session reading a report cannot make it vanish
		// from the count of the Lead that never saw it.
		case s.inboxPendingLocked(scope, msg, leadName):
			tree.UnreadByLead++
		}
	}
	return tree
}

// CancelTree cancels the running turns of the team that sessionID leads.
// The members stay on the roster; each turn settles and reports as usual.
func (s *Service) CancelTree(sessionID string) {
	s.mu.Lock()
	var runs []Run
	for _, member := range s.visibleMembersLocked(s.scopeLocked(leadName, sessionID)) {
		if run, ok := s.runs[member.Name]; ok {
			runs = append(runs, run)
		}
	}
	s.mu.Unlock()
	for _, run := range runs {
		run.Cancel()
	}
}

// Changed returns a channel that is closed at the next change to the
// roster, a member's status, a queued message or the task board. Draining
// an inbox does not close it. Take it before reading the state it guards,
// so a change made after the read cannot be missed.
func (s *Service) Changed() <-chan struct{} {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.changes
}

// Shutdown cancels this process's live teammate runs, releases the claims
// whose start it refuses, and marks its members inactive. It waits for every
// settling run to write the state, so no write lands after it returns. Other
// processes run their own members and keep doing so, and the durable state is
// kept so a later enable resumes the same Team.
func (s *Service) Shutdown() {
	var runs []Run
	_ = s.write(mustApply, func() (bool, error) {
		if !s.closed {
			s.closed = true
			// Released here so a pass waiting to retry ends at once, and
			// under the lock Shutdown holds before it waits, so it is
			// either seen by the waiter or never waited at all.
			close(s.done)
		}
		changed := false
		for name, run := range s.runs {
			runs = append(runs, run)
			delete(s.runs, name)
			changed = true
		}
		// A recorded claim whose start Shutdown refuses has no run to
		// settle it, and dispatchFailed cannot write the refusal back once
		// the Team is closed, so the claim is handed back here: pending,
		// unowned and uncharged, for a later Service to start. A member
		// with a run settles through its watcher instead. Only the claim
		// the dispatcher recorded is released, and only while the task
		// still matches it, so a Lead's reassign is left to its owner.
		for name, claim := range s.claims {
			member, ok := s.memberLocked(name)
			if !ok {
				continue
			}
			for i := range s.state.Tasks {
				task := &s.state.Tasks[i]
				if task.ID != claim.taskID || task.Revision != claim.revision {
					continue
				}
				if task.OwnerID != member.ID || task.Status != TaskInProgress {
					continue
				}
				task.Status = TaskPending
				task.OwnerID = ""
				task.Revision++
				changed = true
			}
		}
		for i := range s.state.Members {
			if !s.mine[s.state.Members[i].Name] {
				continue
			}
			if s.state.Members[i].Status != StatusInactive {
				changed = true
			}
			s.state.Members[i].Status = StatusInactive
			s.touchMemberLocked(&s.state.Members[i])
		}
		s.notifyLocked()
		return changed, nil
	})
	for _, run := range runs {
		run.Cancel()
	}
	s.watchers.Wait()
}

// CreateTask adds one unowned pending task to the caller's team board.
func (s *Service) CreateTask(caller, sessionID string, req CreateTaskRequest) (TaskView, error) {
	var view TaskView
	err := s.write(refusable, func() (bool, error) {
		member, ok := s.memberLocked(caller)
		if !ok {
			return false, newError(CodeNotMember, "agent %q is not a member of an active Agent Team", caller)
		}
		// Verify decides whether finished work is checked, so only the Lead
		// sets it; a teammate may name a role but never its own check.
		if member.Role != RoleLead && req.Verify != nil {
			return false, newError(CodeLeadRequired, "only the Team Lead can set a task's verify setting")
		}
		root := s.scopeRootLocked(caller, sessionID)
		if root == "" {
			return false, newError(CodeNotMember, "agent %q has no session to own a team task", caller)
		}
		scope := s.scopeLocked(caller, sessionID)
		// A verification task is created by the service, not by the model,
		// so it never uses up the caller's task budget: one implementer task
		// stays one task when its check appears.
		active := 0
		for _, task := range s.state.Tasks {
			if task.Status == TaskDeleted || task.Verifies != "" || !taskVisibleLocked(scope, task) {
				continue
			}
			active++
		}
		if active >= s.cfg.MaxTasks {
			return false, newError(CodeTaskLimit, "Team task limit %d reached", s.cfg.MaxTasks)
		}
		subject, err := requiredText(req.Subject, "subject", maxTaskSubject)
		if err != nil {
			return false, err
		}
		description, err := requiredText(req.Description, "description", 16384)
		if err != nil {
			return false, err
		}
		role, err := normalizeTaskRole(req.Role)
		if err != nil {
			return false, err
		}
		s.state.NextTask++
		task := Task{
			ID:          fmt.Sprintf("task-%d", s.state.NextTask),
			Revision:    1,
			Subject:     subject,
			Description: description,
			Status:      TaskPending,
			BlockedBy:   []string{},
			WriteScopes: []string{},
			SessionID:   root,
			Role:        role,
		}
		if req.Verify != nil {
			task.Verify = new(*req.Verify)
		}
		if req.BlockedBy != nil {
			blockedBy, err := s.dependenciesLocked(scope, req.BlockedBy, task.ID)
			if err != nil {
				s.state.NextTask--
				return false, err
			}
			task.BlockedBy = blockedBy
		}
		if req.WriteScopes != nil {
			scopes, err := normalizeWriteScopes(req.WriteScopes)
			if err != nil {
				s.state.NextTask--
				return false, err
			}
			task.WriteScopes = scopes
		}
		if err := assertTaskGraph(s.state.Tasks, task); err != nil {
			s.state.NextTask--
			return false, err
		}
		s.state.Tasks = append(s.state.Tasks, task)
		view = projectTaskView(s.state, task)
		s.notifyLocked()
		return true, nil
	})
	if err != nil {
		return TaskView{}, err
	}
	s.dispatch(context.Background(), view.SessionID)
	return view, nil
}

// GetTask returns one task view from the caller's team board.
func (s *Service) GetTask(caller, sessionID, id string) (TaskView, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.memberLocked(caller); !ok {
		return TaskView{}, newError(CodeNotMember, "agent %q is not a member of an active Agent Team", caller)
	}
	_, task, ok := s.taskIndexLocked(s.scopeLocked(caller, sessionID), id)
	if !ok {
		return TaskView{}, newError(CodeTaskNotFound, "team task %q not found", id)
	}
	return projectTaskView(s.state, task), nil
}

// ClaimedWriteScopes returns the union of the write scopes of the tasks
// member owns in progress, in task order. The Lead and unknown members have
// none, so their calls are never scope-gated. A task in review is not
// counted: its files are no longer being written, and a failed verification
// puts the task back in progress before the owner writes again.
func (s *Service) ClaimedWriteScopes(member string) []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	owner, ok := s.memberLocked(member)
	if !ok || owner.Role == RoleLead {
		return nil
	}
	seen := map[string]bool{}
	var scopes []string
	for _, task := range s.state.Tasks {
		if task.OwnerID != owner.ID || task.Status != TaskInProgress {
			continue
		}
		for _, scope := range task.WriteScopes {
			if !seen[scope] {
				seen[scope] = true
				scopes = append(scopes, scope)
			}
		}
	}
	return scopes
}

// ListTasks returns a filtered page of the caller's shared tasks.
func (s *Service) ListTasks(caller, sessionID string, filter TaskFilter) (TaskList, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.memberLocked(caller); !ok {
		return TaskList{}, newError(CodeNotMember, "agent %q is not a member of an active Agent Team", caller)
	}
	scope := s.scopeLocked(caller, sessionID)
	cursor := filter.Cursor
	limit := filter.Limit
	if limit == 0 {
		limit = 50
	}
	if cursor < 0 {
		return TaskList{}, newError(CodeInvalidArgument, "cursor must be a non-negative safe integer")
	}
	if limit < 1 || limit > 100 {
		return TaskList{}, newError(CodeInvalidArgument, "limit must be an integer from 1 through 100")
	}
	var filtered []TaskView
	for _, task := range s.state.Tasks {
		if !taskVisibleLocked(scope, task) {
			continue
		}
		view := projectTaskView(s.state, task)
		if filter.Status != nil && view.Status != *filter.Status {
			continue
		}
		if filter.Owner != "" {
			if filter.Owner == "unowned" {
				if view.OwnerName != "" {
					continue
				}
			} else if view.OwnerName != filter.Owner {
				continue
			}
		}
		if filter.Ready != nil && view.Ready != *filter.Ready {
			continue
		}
		filtered = append(filtered, view)
	}
	result := TaskList{Tasks: []TaskView{}}
	if cursor < len(filtered) {
		end := min(cursor+limit, len(filtered))
		result.Tasks = filtered[cursor:end]
		if end < len(filtered) {
			result.NextCursor = end
		}
	}
	return result, nil
}

// taskUpdate is one applied task transition and what the caller must report
// once the write lands.
type taskUpdate struct {
	view             TaskView
	parentSessionID  string
	completedSubject string
	// wake names members to start once the write lands, such as the owner a
	// failed verification hands its task back to.
	wake []string
	// taskID names the task the update applied to, so a failed wake can
	// tell the Lead which task is now stranded.
	taskID string
	// leadSessions are the Lead sessions a notice was written for.
	leadSessions []string
	// place is set for a claim or assignment that needs its worktree
	// created once the write lands.
	place bool
	// removal is a worktree to remove once the write lands.
	removal *worktreeRemoval
	// merges are task branches to merge once the write lands.
	merges []mergeRequest
}

// UpdateTask applies one compare-and-set task transition. Git work runs
// with no lock held: before the write, in-progress work is committed to its
// branch and in-review work the Lead accepts is merged; after it, a claim
// gets its worktree, branches left for merging are merged, and a deleted or
// accepted task loses its worktree.
func (s *Service) UpdateTask(caller string, req UpdateTaskRequest) (TaskView, error) {
	var accepted *mergeRequest
	if req.Action == "complete" {
		merged, err := s.runCompletePrep(caller, req)
		if err != nil {
			return TaskView{}, err
		}
		accepted = merged
	}
	// A delete removes a worktree, so a run still working in it stops first
	// and its settle commits what the turn left there, before the write ends
	// the task. The interrupted member's in-progress tasks are held for that
	// settle, so it changes nothing but the commit.
	stopped, stoppedMember := s.stopDeleteRun(caller, req)
	var (
		applied  taskUpdate
		hook     func(sessionID, subject string)
		leadHook func(sessionID string)
	)
	// A claim decides about worktrees under the lock, so the repository is
	// resolved once, here, with no lock held.
	if req.Action == "claim" || req.Action == "reassign" {
		s.repo()
	}
	err := s.write(refusable, func() (bool, error) {
		next, err := s.applyTaskUpdateLocked(caller, req)
		if err != nil {
			return false, err
		}
		applied = next
		hook = s.taskCompletedHook
		leadHook = s.leadNotifyHook
		s.notifyLocked()
		return true, nil
	})
	if err != nil {
		if stopped {
			// The write refused, so nothing ends the work the stopped turn
			// left: hand its held tasks back and let its mail start the next
			// turn before returning.
			s.releaseStoppedWork(stoppedMember)
			s.wakeStoppedMember(stoppedMember)
		}
		if accepted != nil {
			s.noteMergeStays(*accepted, err)
		}
		return TaskView{}, err
	}
	if stopped {
		// The settle held every in-progress task of the stopped member for
		// this delete, but the delete ends only the one task. Hand the rest
		// back, so nothing stays in progress under a member nothing runs.
		s.releaseStoppedWork(stoppedMember)
	}
	// A claim that needs a worktree gets it before anything else reacts to
	// the claim, so the teammate's next tool call already runs there.
	if applied.place {
		view, err := s.placeClaim(applied.view)
		if err != nil {
			return TaskView{}, err
		}
		applied.view = view
	}
	// The hooks run outside every lock, and only once the record is durable.
	if applied.completedSubject != "" && hook != nil {
		hook(applied.parentSessionID, applied.completedSubject)
	}
	wakeLeads(leadHook, applied.leadSessions)
	// Only the verdict path fills wake, so this is the failed-verification
	// wake; the log stays generic in case another path ever does.
	for _, name := range applied.wake {
		if err := s.wakeIfIdle(context.Background(), name); err != nil {
			slog.Warn("Could not wake a teammate", "member", name, "error", err)
			// The verdict handed the task back, but nobody runs to fix
			// it. A Warn log is invisible to the Lead, so say it in its
			// inbox, outside every lock, unless the Team is shut down.
			_ = s.write(mustApply, func() (bool, error) {
				if s.closed {
					return false, nil
				}
				s.noteLeadLocked(applied.parentSessionID, fmt.Sprintf(
					"Could not start %s to fix task %s after a failed verification: %s. The task stays in progress with nobody running it; to continue, %s.",
					name, applied.taskID, err, taskRecoveryActions(TaskInProgress)))
				s.notifyLocked()
				return true, nil
			})
			wakeLeads(leadHook, []string{applied.parentSessionID})
		}
	}
	ctx, cancel := gitContext()
	defer cancel()
	for _, m := range applied.merges {
		s.mergeTask(ctx, m, caller)
	}
	if applied.removal != nil {
		s.removeTaskWorktree(ctx, *applied.removal, caller, stopped)
	}
	if len(applied.merges) > 0 {
		applied.view = s.refreshView(applied.view)
	}
	if stopped {
		// The mail that waited for the delete starts the member's next turn
		// now, once the worktree is gone and no lock is held.
		s.wakeStoppedMember(stoppedMember)
	}
	s.dispatch(context.Background(), applied.parentSessionID)
	return applied.view, nil
}

// applyTaskUpdateLocked validates and applies one task transition to the
// in-memory record. Callers must hold s.mu and must save the record when it
// returns without an error.
func (s *Service) applyTaskUpdateLocked(caller string, req UpdateTaskRequest) (taskUpdate, error) {
	var completedSubject, parentSessionID string
	member, ok := s.memberLocked(caller)
	if !ok {
		return taskUpdate{}, newError(CodeNotMember, "agent %q is not a member of an active Agent Team", caller)
	}
	parentSessionID = member.ParentID
	if parentSessionID == "" {
		parentSessionID = req.SessionID
	}
	scope := s.scopeLocked(caller, req.SessionID)
	index, current, ok := s.taskIndexLocked(scope, req.TaskID)
	if !ok {
		return taskUpdate{}, newError(CodeTaskNotFound, "team task %q not found", req.TaskID)
	}
	if current.Revision != req.ExpectedRevision {
		return taskUpdate{}, newError(CodeTaskStaleRevision,
			"stale team task %q revision %d; current revision is %d",
			current.ID, req.ExpectedRevision, current.Revision)
	}
	if current.Status == TaskDeleted {
		return taskUpdate{}, newError(CodeTaskDeleted, "team task %q is deleted", current.ID)
	}
	lead := member.Role == RoleLead
	owner := current.OwnerID == member.ID
	authorizeOwner := func() error {
		if !lead && !owner {
			return newError(CodeTaskUnauthorized, "task mutation requires its owner or Team Lead")
		}
		return nil
	}

	next := current
	var (
		review  bool
		merge   bool
		verdict string
		notes   string
		place   bool
		removal *worktreeRemoval
	)
	switch req.Action {
	case "claim":
		if current.OwnerID != "" && current.OwnerID != member.ID {
			return taskUpdate{}, newError(CodeTaskAlreadyClaimed, "team task %q is owned by another member", current.ID)
		}
		if current.Status != TaskPending || !taskReady(s.state, current) {
			return taskUpdate{}, newError(CodeTaskBlocked, "team task %q is not ready to claim", current.ID)
		}
		if !lead && s.verifiesOwnWorkLocked(scope, current, member) {
			return taskUpdate{}, newError(CodeTaskUnauthorized,
				"an agent cannot claim the verification task of its own work")
		}
		if !lead && current.wantsWorktree() && s.holdsWorktreeLocked(member.ID, current.ID) {
			return taskUpdate{}, newError(CodeTaskInvalidTransition,
				"you already hold a task with its own git worktree; finish or release it before claiming another task with write scopes")
		}
		next.Status = TaskInProgress
		next.OwnerID = member.ID
		place = !lead && current.wantsWorktree()
	case "release":
		if err := authorizeOwner(); err != nil {
			return taskUpdate{}, err
		}
		if current.Status != TaskInProgress {
			return taskUpdate{}, newError(CodeTaskInvalidTransition, "only an in-progress task can be released")
		}
		next.Status = TaskPending
		next.OwnerID = ""
	case "edit":
		if err := authorizeOwner(); err != nil {
			return taskUpdate{}, err
		}
		// Role and verify decide whether finished work is checked, so an
		// owning teammate must not change them to pass its own work.
		if !lead && (req.Role != nil || req.Verify != nil) {
			return taskUpdate{}, newError(CodeLeadRequired, "only the Team Lead can change a task's role or verify setting")
		}
		if req.Subject == "" && req.Description == "" && req.WriteScopes == nil && req.Role == nil && req.Verify == nil {
			return taskUpdate{}, newError(CodeInvalidArgument, "task edit requires subject, description, write_scopes, role, or verify")
		}
		if req.Subject != "" {
			subject, err := requiredText(req.Subject, "subject", maxTaskSubject)
			if err != nil {
				return taskUpdate{}, err
			}
			next.Subject = subject
		}
		if req.Description != "" {
			description, err := requiredText(req.Description, "description", 16384)
			if err != nil {
				return taskUpdate{}, err
			}
			next.Description = description
		}
		if req.WriteScopes != nil {
			scopes, err := normalizeWriteScopes(req.WriteScopes)
			if err != nil {
				return taskUpdate{}, err
			}
			next.WriteScopes = scopes
		}
		if req.Role != nil {
			role, err := normalizeTaskRole(*req.Role)
			if err != nil {
				return taskUpdate{}, err
			}
			if role != next.Role {
				next.RoleReported = false
			}
			next.Role = role
		}
		if req.Verify != nil {
			next.Verify = new(*req.Verify)
		}
		if lead {
			// The Lead rewrote the task, so the old verdict no longer
			// describes it.
			next.LastFailure = ""
		}
	case "set_dependencies":
		if err := authorizeOwner(); err != nil {
			return taskUpdate{}, err
		}
		if req.BlockedBy == nil {
			return taskUpdate{}, newError(CodeInvalidArgument, "set_dependencies requires blocked_by")
		}
		blockedBy, err := s.dependenciesLocked(scope, req.BlockedBy, current.ID)
		if err != nil {
			return taskUpdate{}, err
		}
		next.BlockedBy = blockedBy
	case "complete":
		// Accepting work as is is the Lead's call: a teammate cannot
		// complete the task a verifier is still deciding, but the Lead
		// can close escalated work without a verdict.
		if current.Status == TaskInReview {
			if !lead {
				return taskUpdate{}, newError(CodeLeadRequired, "only the Team Lead can complete an in-review task")
			}
			if current.Verifies != "" {
				return taskUpdate{}, newError(CodeTaskInvalidTransition,
					"a verification task records its verdict with action pass, or fail with notes")
			}
			next.Status = TaskCompleted
			completedSubject = next.Subject
			// Accepting the work ends the failure the task still records,
			// as a pass does.
			next.LastFailure = ""
			if current.Worktree != "" {
				// The branch was merged before this write, so the worktree
				// and branch go, and a later reopen starts a fresh one.
				removal = &worktreeRemoval{taskID: current.ID, sessionID: current.SessionID, path: current.Worktree, branch: current.Branch}
				next.Worktree, next.Branch = "", ""
			}
			break
		}
		if err := authorizeOwner(); err != nil {
			return taskUpdate{}, err
		}
		if current.Status != TaskInProgress {
			return taskUpdate{}, newError(CodeTaskInvalidTransition, "only an in-progress or in-review task can complete")
		}
		if current.Verifies != "" {
			return taskUpdate{}, newError(CodeTaskInvalidTransition,
				"a verification task records its verdict with action pass, or fail with notes")
		}
		if current.needsVerification() {
			next.Status = TaskInReview
			review = true
			break
		}
		if current.Worktree != "" {
			// Unverified work completes once its branch is merged; until
			// then it waits in review, where a refused merge leaves it for
			// the Lead.
			next.Status = TaskInReview
			merge = true
			break
		}
		next.Status = TaskCompleted
		completedSubject = next.Subject
	case "pass", "fail":
		if current.Verifies == "" {
			return taskUpdate{}, newError(CodeTaskInvalidTransition, "only a verification task takes %s", req.Action)
		}
		if !owner {
			return taskUpdate{}, newError(CodeTaskUnauthorized, "only the owner of verification task %q can record its verdict", current.ID)
		}
		if !lead && s.verifiesOwnWorkLocked(scope, current, member) {
			return taskUpdate{}, newError(CodeTaskUnauthorized,
				"an agent cannot record a verdict on the verification task of its own work")
		}
		if current.Status != TaskInProgress {
			return taskUpdate{}, newError(CodeTaskInvalidTransition, "a verdict needs the verification task in progress")
		}
		notes = strings.TrimSpace(req.Notes)
		if req.Action == "fail" && notes == "" {
			return taskUpdate{}, newError(CodeInvalidArgument, "fail requires notes describing what failed")
		}
		next.Status = TaskCompleted
		verdict = req.Action
	case "reopen":
		// A verdict is final. Reusing an old check for a later revision
		// would let it decide work it never saw.
		if current.Verifies != "" {
			return taskUpdate{}, newError(CodeTaskInvalidTransition,
				"a verification task records one verdict and cannot reopen")
		}
		// An in-review task is the one a verifier is deciding, so only the
		// Lead takes it back: an owner reopening its own escalated work
		// would restart the review loop.
		if current.Status == TaskInReview && !lead {
			return taskUpdate{}, newError(CodeLeadRequired, "only the Team Lead can reopen an in-review task")
		}
		if err := authorizeOwner(); err != nil {
			return taskUpdate{}, err
		}
		if current.Status != TaskCompleted && current.Status != TaskInReview {
			return taskUpdate{}, newError(CodeTaskInvalidTransition, "only a completed or in-review task can reopen")
		}
		next.Status = TaskPending
		next.OwnerID = ""
	case "reassign":
		if !lead {
			return taskUpdate{}, newError(CodeLeadRequired, "only the Team Lead can reassign tasks")
		}
		if current.Status != TaskPending && current.Status != TaskInProgress {
			return taskUpdate{}, newError(CodeTaskInvalidTransition, "only a pending or in-progress task can be reassigned")
		}
		if strings.TrimSpace(req.Owner) == "" {
			next.Status = TaskPending
			next.OwnerID = ""
			break
		}
		if !taskReady(s.state, current) {
			return taskUpdate{}, newError(CodeTaskBlocked, "team task %q is blocked", current.ID)
		}
		assignee, ok := s.memberLocked(req.Owner)
		if !ok || !s.memberVisibleLocked(scope, req.Owner) {
			return taskUpdate{}, newError(CodeMemberNotFound, "Team member %q not found", req.Owner)
		}
		teammate := assignee.Role != RoleLead
		if teammate && current.wantsWorktree() && s.holdsWorktreeLocked(assignee.ID, current.ID) {
			return taskUpdate{}, newError(CodeTaskInvalidTransition,
				"%s already holds a task with its own git worktree; it must finish or release it before taking this one", req.Owner)
		}
		next.Status = TaskInProgress
		next.OwnerID = assignee.ID
		place = teammate && current.wantsWorktree()
	case "delete":
		if err := authorizeOwner(); err != nil {
			return taskUpdate{}, err
		}
		for _, task := range s.state.Tasks {
			if task.Status != TaskDeleted && task.ID != current.ID && slices.Contains(task.BlockedBy, current.ID) {
				return taskUpdate{}, newError(CodeTaskHasDependents,
					"team task %q still blocks %q", current.ID, task.ID)
			}
		}
		next.Status = TaskDeleted
		if current.Worktree != "" {
			// The removal carries the path, so the deleted task keeps no
			// record of the worktree or the branch it no longer holds.
			removal = &worktreeRemoval{
				taskID: current.ID, sessionID: current.SessionID,
				path: current.Worktree, branch: current.Branch, forceBranch: true,
			}
			next.Worktree, next.Branch = "", ""
		}
	default:
		return taskUpdate{}, newError(CodeInvalidArgument, "unsupported task action %q", req.Action)
	}

	next.Revision = current.Revision + 1
	// The Lead acting on a task takes it back from escalation: the
	// dispatcher may try it again from a clean count.
	if lead && (req.Action == "edit" || req.Action == "reassign" || req.Action == "reopen") {
		next.Escalated = false
		next.Attempts = 0
	}
	// Accepting an in-review task ends its escalation too, without putting
	// it back on the board.
	if lead && current.Status == TaskInReview && req.Action == "complete" {
		next.Escalated = false
	}
	if err := assertTaskGraph(s.state.Tasks, next); err != nil {
		return taskUpdate{}, err
	}
	// Written by index: an old file may hold the same id twice, and the
	// copy the caller acted on is the one in its scope.
	s.state.Tasks[index] = next
	update := taskUpdate{
		parentSessionID:  parentSessionID,
		completedSubject: completedSubject,
		taskID:           current.ID,
		place:            place,
		removal:          removal,
	}
	if merge {
		update.merges = append(update.merges, mergeRequestFor(next))
	}
	if review {
		s.startReviewLocked(next)
	}
	if verdict != "" {
		result := s.applyVerdictLocked(scope, next, member, verdict, notes)
		if result.completedSubject != "" {
			update.completedSubject = result.completedSubject
		}
		update.wake = result.wake
		update.leadSessions = result.leads
		if result.wakeTask != "" {
			update.taskID = result.wakeTask
		}
		if result.merge != nil {
			update.merges = append(update.merges, *result.merge)
		}
	}
	if current.Status == TaskInReview {
		switch req.Action {
		case "reopen", "delete":
			// Work that left review needs no verdict, so a pending check
			// goes with it. A check already in progress stays with its
			// verifier.
			s.closeChecksLocked(current.ID, false)
		case "complete":
			// Accepted work keeps no check, so a verifier still deciding
			// it is finished too and its late verdict is refused.
			s.closeChecksLocked(current.ID, true)
		}
	}
	update.view = projectTaskView(s.state, next)
	return update, nil
}

// taskIndexLocked finds id in the caller's scope and returns its index, so a
// writer can replace that copy. An old file may hold one id twice, and the
// first copy visible in scope is the caller's. Callers must hold s.mu.
func (s *Service) taskIndexLocked(scope map[string]bool, id string) (int, Task, bool) {
	for i, task := range s.state.Tasks {
		if task.ID == id && taskVisibleLocked(scope, task) {
			return i, task, true
		}
	}
	return -1, Task{}, false
}

func (s *Service) dependenciesLocked(scope map[string]bool, ids []string, self string) ([]string, error) {
	seen := make(map[string]bool, len(ids))
	result := make([]string, 0, len(ids))
	for _, id := range ids {
		if id == self {
			return nil, newError(CodeTaskDependencyCycle, "a team task cannot block itself")
		}
		if seen[id] {
			return nil, newError(CodeInvalidArgument, "duplicate blocker %q", id)
		}
		_, task, ok := s.taskIndexLocked(scope, id)
		if !ok || task.Status == TaskDeleted {
			return nil, newError(CodeTaskNotFound, "blocker task %q not found", id)
		}
		seen[id] = true
		result = append(result, id)
	}
	return result, nil
}

func requiredText(value, field string, maxLength int) (string, error) {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return "", newError(CodeInvalidArgument, "%s is required", field)
	}
	if len([]rune(trimmed)) > maxLength {
		return "", newError(CodeInvalidArgument, "%s must be at most %d characters", field, maxLength)
	}
	return trimmed, nil
}

// Roles the pipeline treats specially, and the subject limit every task
// shares.
const (
	implementerRole = "implementer"
	verifierRole    = "verifier"
	maxTaskSubject  = 200
)

// needsVerification reports whether finished work on t goes to a verifier
// before it completes. A verification task is never verified itself.
func (t Task) needsVerification() bool {
	if t.Verifies != "" {
		return false
	}
	if t.Verify != nil {
		return *t.Verify
	}
	return t.Role == implementerRole
}

// wantsWorktree reports whether t gets its own git worktree when a teammate
// takes it: it has write scopes and is not a verification task, which runs
// in the worktree of the work it checks.
func (t Task) wantsWorktree() bool {
	return len(t.WriteScopes) > 0 && t.Verifies == ""
}

// normalizeTaskRole validates a task role. The tool layer already checked
// that the role exists; this keeps the stored name a valid member-name stem,
// short enough that "<role>-<n>" stays within the 64-byte name limit.
func normalizeTaskRole(value string) (string, error) {
	role := strings.TrimSpace(value)
	if role == "" {
		return "", nil
	}
	if !memberNamePattern.MatchString(role) || len(role) > 60 {
		return "", newError(CodeInvalidArgument, "role %q must be a lower-kebab-case role name of at most 60 characters", value)
	}
	return role, nil
}

// normalizeWriteScopes validates workspace-relative prefixes.
func normalizeWriteScopes(values []string) ([]string, error) {
	seen := make(map[string]bool, len(values))
	result := make([]string, 0, len(values))
	for _, value := range values {
		normalized := strings.ReplaceAll(value, "\\", "/")
		normalized = strings.TrimPrefix(normalized, "./")
		normalized = strings.TrimRight(normalized, "/")
		segments := strings.Split(normalized, "/")
		if normalized == "" || strings.HasPrefix(normalized, "/") ||
			isWindowsDrive(normalized) ||
			slices.ContainsFunc(segments, func(segment string) bool {
				return segment == "" || segment == "." || segment == ".."
			}) {
			return nil, newError(CodeInvalidWriteScope, "invalid workspace-relative write scope %q", value)
		}
		if seen[normalized] {
			continue
		}
		seen[normalized] = true
		result = append(result, normalized)
	}
	return result, nil
}

func isWindowsDrive(path string) bool {
	if len(path) < 2 || path[1] != ':' {
		return false
	}
	first := path[0]
	return first >= 'a' && first <= 'z' || first >= 'A' && first <= 'Z'
}

// taskReady reports whether every current blocker completed.
func taskReady(state State, task Task) bool {
	for _, id := range task.BlockedBy {
		blocker, ok := findTask(state, id)
		if !ok || blocker.Status != TaskCompleted {
			return false
		}
	}
	return true
}

func findTask(state State, id string) (Task, bool) {
	for _, task := range state.Tasks {
		if task.ID == id {
			return task, true
		}
	}
	return Task{}, false
}

// scopesOverlap reports whether two normalized prefixes overlap on path
// components.
func scopesOverlap(left, right string) bool {
	return left == right ||
		strings.HasPrefix(left, right+"/") ||
		strings.HasPrefix(right, left+"/")
}

// projectTaskView derives owner name, readiness, and write overlaps.
func projectTaskView(state State, task Task) TaskView {
	view := TaskView{
		ID:          task.ID,
		Revision:    task.Revision,
		Subject:     task.Subject,
		Description: task.Description,
		Status:      task.Status,
		OwnerID:     task.OwnerID,
		BlockedBy:   append([]string{}, task.BlockedBy...),
		WriteScopes: append([]string{}, task.WriteScopes...),
		Ready:       task.Status == TaskPending && taskReady(state, task),
		SessionID:   task.SessionID,
		Role:        task.Role,
		Verify:      task.needsVerification(),
		Verifies:    task.Verifies,
		Attempts:    task.Attempts,
		Escalated:   task.Escalated,
		Worktree:    task.Worktree,
		Branch:      task.Branch,
	}
	if task.OwnerID != "" {
		if task.OwnerID == leadName {
			view.OwnerName = leadName
		} else {
			for _, member := range state.Members {
				if member.ID == task.OwnerID {
					view.OwnerName = member.Name
				}
			}
		}
	}
	warnings := map[string]bool{}
	for _, other := range state.Tasks {
		if other.ID == task.ID || other.Status != TaskInProgress {
			continue
		}
		for _, left := range task.WriteScopes {
			for _, right := range other.WriteScopes {
				if scopesOverlap(left, right) {
					warnings[fmt.Sprintf("write scopes overlap with %s", other.ID)] = true
				}
			}
		}
	}
	view.WriteScopeWarnings = make([]string, 0, len(warnings))
	for warning := range warnings {
		view.WriteScopeWarnings = append(view.WriteScopeWarnings, warning)
	}
	slices.Sort(view.WriteScopeWarnings)
	return view
}

// TaskViews derives model-facing views for every stored task.
func TaskViews(state State) []TaskView {
	views := make([]TaskView, 0, len(state.Tasks))
	for _, task := range state.Tasks {
		views = append(views, projectTaskView(state, task))
	}
	return views
}

// assertTaskGraph rejects dependency cycles introduced by candidate.
func assertTaskGraph(tasks []Task, candidate Task) error {
	graph := make(map[string][]string, len(tasks)+1)
	for _, task := range tasks {
		if task.ID == candidate.ID {
			continue
		}
		if task.Status == TaskDeleted {
			continue
		}
		graph[task.ID] = task.BlockedBy
	}
	graph[candidate.ID] = candidate.BlockedBy
	state := make(map[string]int, len(graph))
	var visit func(string) bool
	visit = func(id string) bool {
		switch state[id] {
		case 1:
			return false
		case 2:
			return true
		}
		state[id] = 1
		for _, next := range graph[id] {
			if _, ok := graph[next]; !ok {
				continue
			}
			if !visit(next) {
				return false
			}
		}
		state[id] = 2
		return true
	}
	for id := range graph {
		if !visit(id) {
			return newError(CodeTaskDependencyCycle, "team task dependency cycle")
		}
	}
	return nil
}

// resumePrompt renders queued peer messages for a teammate turn.
func resumePrompt(messages []Message) string {
	var sb strings.Builder
	sb.WriteString("New messages from your Team:\n")
	for _, message := range messages {
		fmt.Fprintf(&sb, "\n%s: %s\n", message.From, message.Text)
	}
	return sb.String()
}
