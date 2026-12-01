package session

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"sync"

	"github.com/charmbracelet/crush/internal/db"
	"github.com/charmbracelet/crush/internal/event"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/google/uuid"
	"github.com/zeebo/xxh3"
)

type TodoStatus string

const (
	TodoStatusPending    TodoStatus = "pending"
	TodoStatusInProgress TodoStatus = "in_progress"
	TodoStatusCompleted  TodoStatus = "completed"
)

// HashID returns the XXH3 hash of a session ID (UUID) as a hex string.
func HashID(id string) string {
	h := xxh3.New()
	h.WriteString(id)
	return fmt.Sprintf("%x", h.Sum(nil))
}

// StepUsage is one agent step's contribution to a session's totals.
// PromptTokens and CompletionTokens are the step's snapshot of the current
// context size; the other fields are increments applied on top of whatever
// the row already holds, so parallel writers cannot lose each other's work.
type StepUsage struct {
	PromptTokens     int64
	CompletionTokens int64
	CacheReadTokens  int64
	ContextTokens    int64
	Cost             float64
	Estimated        bool
}

type Todo struct {
	Content    string     `json:"content"`
	Status     TodoStatus `json:"status"`
	ActiveForm string     `json:"active_form"`
}

// HasIncompleteTodos returns true if there are any non-completed todos.
func HasIncompleteTodos(todos []Todo) bool {
	for _, todo := range todos {
		if todo.Status != TodoStatusCompleted {
			return true
		}
	}
	return false
}

type Session struct {
	ID                   string
	ParentSessionID      string
	Title                string
	MessageCount         int64
	PromptTokens         int64
	CompletionTokens     int64
	TotalCacheReadTokens int64
	TotalContextTokens   int64
	EstimatedUsage       bool
	SummaryMessageID     string
	SummaryCutMessageID  string
	Cost                 float64
	Todos                []Todo
	Channel              string
	Archived             bool
	CreatedAt            int64
	UpdatedAt            int64
}

type Service interface {
	pubsub.Subscriber[Session]
	Create(ctx context.Context, title string) (Session, error)
	CreateTitleSession(ctx context.Context, parentSessionID string) (Session, error)
	CreateTaskSession(ctx context.Context, toolCallID, parentSessionID, title string) (Session, error)
	Get(ctx context.Context, id string) (Session, error)
	GetLast(ctx context.Context) (Session, error)
	List(ctx context.Context) ([]Session, error)
	// ListChildren returns the sessions parentID spawned (subagent,
	// teammate and helper sessions), oldest first. Archived children are
	// included: archiving hides a session from pickers, not its edits.
	ListChildren(ctx context.Context, parentID string) ([]Session, error)
	Save(ctx context.Context, session Session) (Session, error)
	SetChannel(ctx context.Context, sessionID, channel string) (Session, error)
	// SetArchived keeps a session out of the session lists without deleting
	// it, which is how a scripted or CI run hides itself from the pickers.
	SetArchived(ctx context.Context, sessionID string, archived bool) (Session, error)
	// AddSessionUsage accumulates usage on a session and, when the session is a
	// child, on its parent too: a parent's totals cover every agent below it.
	AddSessionUsage(ctx context.Context, sessionID string, cacheReadTokens, contextTokens int64, cost float64) error
	// AddStepUsage records one agent step's usage in a single statement:
	// the prompt/completion snapshots are replaced with the step's values
	// while the cache, context, and cost totals increment. Use it instead
	// of a fetch-modify-save, which costs two round trips per step and can
	// clobber a concurrent sub-agent's totals.
	AddStepUsage(ctx context.Context, sessionID string, usage StepUsage) (Session, error)
	// ApplyCompaction adopts a compaction summary, writing only the fields a
	// compaction owns: the summary pointers, the reset context snapshot, and
	// the estimate flag. The usage totals are written by the incrementing
	// queries, so a fetch-modify-save here would erase a rollup that landed
	// while the summary was being written.
	ApplyCompaction(ctx context.Context, sessionID, summaryMessageID, cutMessageID string, completionTokens int64, estimated bool) (Session, error)
	UpdateTodos(ctx context.Context, sessionID string, todos []Todo) error
	SetTitleIfUnchanged(ctx context.Context, sessionID, expectedTitle, title string) error
	Rename(ctx context.Context, id string, title string) error
	Delete(ctx context.Context, id string) error
	MCPDisabledServers(ctx context.Context) ([]string, error)
	SetMCPServerDisabled(ctx context.Context, name string, disabled bool) error
	MCPServersEnabled(ctx context.Context) ([]string, error)
	SkillsDisabled(ctx context.Context) ([]string, error)
	SetSkillDisabled(ctx context.Context, name string, disabled, configDisabled bool) error
	SkillsEnabled(ctx context.Context) ([]string, error)

	// Agent tool session management
	CreateAgentToolSessionID(messageID, toolCallID string) string
	ParseAgentToolSessionID(sessionID string) (messageID string, toolCallID string, ok bool)
	IsAgentToolSession(sessionID string) bool
}

type service struct {
	*pubsub.Broker[Session]
	db *sql.DB
	q  *db.Queries

	// Estimated usage stays in memory so fetch-modify-save paths (e.g.,
	// updating todos or parent-session cost) do not rebuild a session from
	// SQLite and incorrectly clear the UI "~" marker.
	estimatedUsageMu sync.RWMutex
	estimatedUsage   map[string]bool
}

func (s *service) Create(ctx context.Context, title string) (Session, error) {
	dbSession, err := s.q.CreateSession(ctx, db.CreateSessionParams{
		ID:    uuid.New().String(),
		Title: title,
	})
	if err != nil {
		return Session{}, err
	}
	session := s.fromDBItem(dbSession)
	s.Publish(pubsub.CreatedEvent, session)
	event.SessionCreated()
	return session, nil
}

func (s *service) CreateTaskSession(ctx context.Context, toolCallID, parentSessionID, title string) (Session, error) {
	dbSession, err := s.q.CreateSession(ctx, db.CreateSessionParams{
		ID:              toolCallID,
		ParentSessionID: sql.NullString{String: parentSessionID, Valid: true},
		Title:           title,
	})
	if err != nil {
		return Session{}, err
	}
	session := s.fromDBItem(dbSession)
	s.Publish(pubsub.CreatedEvent, session)
	return session, nil
}

func (s *service) CreateTitleSession(ctx context.Context, parentSessionID string) (Session, error) {
	dbSession, err := s.q.CreateSession(ctx, db.CreateSessionParams{
		ID:              "title-" + parentSessionID,
		ParentSessionID: sql.NullString{String: parentSessionID, Valid: true},
		Title:           "Generate a title",
	})
	if err != nil {
		return Session{}, err
	}
	session := s.fromDBItem(dbSession)
	s.Publish(pubsub.CreatedEvent, session)
	return session, nil
}

func (s *service) Delete(ctx context.Context, id string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("beginning transaction: %w", err)
	}
	defer tx.Rollback() //nolint:errcheck

	qtx := s.q.WithTx(tx)

	dbSession, err := qtx.GetSessionByID(ctx, id)
	if err != nil {
		return err
	}
	// The sessions a parent spawned — subagents, teammates, title helpers —
	// are linked only by parent_session_id, which carries no foreign key, so
	// nothing cascades and the whole tree has to be collected by hand.
	ids, err := qtx.ListSessionTree(ctx, dbSession.ID)
	if err != nil {
		return fmt.Errorf("listing session tree: %w", err)
	}
	for _, sessionID := range ids {
		if err = qtx.DeleteSessionMessages(ctx, sessionID); err != nil {
			return fmt.Errorf("deleting session messages: %w", err)
		}
		if err = qtx.DeleteSessionFiles(ctx, sessionID); err != nil {
			return fmt.Errorf("deleting session files: %w", err)
		}
		if err = qtx.DeleteSession(ctx, sessionID); err != nil {
			return fmt.Errorf("deleting session: %w", err)
		}
	}
	if err = tx.Commit(); err != nil {
		return fmt.Errorf("committing transaction: %w", err)
	}

	for _, sessionID := range ids {
		s.clearEstimatedUsageState(sessionID)
	}
	session := s.fromDBItem(dbSession)
	s.Publish(pubsub.DeletedEvent, session)
	event.SessionDeleted()
	return nil
}

func (s *service) Get(ctx context.Context, id string) (Session, error) {
	dbSession, err := s.q.GetSessionByID(ctx, id)
	if err != nil {
		return Session{}, err
	}
	session := s.fromDBItem(dbSession)
	s.applyEstimatedUsageState(&session)
	return session, nil
}

func (s *service) GetLast(ctx context.Context) (Session, error) {
	dbSession, err := s.q.GetLastSession(ctx)
	if err != nil {
		return Session{}, err
	}
	session := s.fromDBItem(dbSession)
	s.applyEstimatedUsageState(&session)
	return session, nil
}

func (s *service) Save(ctx context.Context, session Session) (Session, error) {
	todosJSON, err := marshalTodos(session.Todos)
	if err != nil {
		return Session{}, err
	}

	dbSession, err := s.q.UpdateSession(ctx, db.UpdateSessionParams{
		ID:                   session.ID,
		Title:                session.Title,
		PromptTokens:         session.PromptTokens,
		CompletionTokens:     session.CompletionTokens,
		TotalCacheReadTokens: session.TotalCacheReadTokens,
		TotalContextTokens:   session.TotalContextTokens,
		SummaryMessageID: sql.NullString{
			String: session.SummaryMessageID,
			Valid:  session.SummaryMessageID != "",
		},
		SummaryCutMessageID: sql.NullString{
			String: session.SummaryCutMessageID,
			Valid:  session.SummaryCutMessageID != "",
		},
		Cost: session.Cost,
		Todos: sql.NullString{
			String: todosJSON,
			Valid:  todosJSON != "",
		},
	})
	if err != nil {
		return Session{}, err
	}
	estimatedUsage := session.EstimatedUsage
	s.setEstimatedUsageState(session.ID, estimatedUsage)
	session = s.fromDBItem(dbSession)
	session.EstimatedUsage = estimatedUsage
	s.Publish(pubsub.UpdatedEvent, session)
	return session, nil
}

func (s *service) SetChannel(ctx context.Context, sessionID, channel string) (Session, error) {
	dbSession, err := s.q.SetSessionChannel(ctx, db.SetSessionChannelParams{
		ID: sessionID,
		Channel: sql.NullString{
			String: channel,
			Valid:  channel != "",
		},
	})
	if err != nil {
		return Session{}, err
	}
	session := s.fromDBItem(dbSession)
	s.applyEstimatedUsageState(&session)
	s.Publish(pubsub.UpdatedEvent, session)
	return session, nil
}

func (s *service) SetArchived(ctx context.Context, sessionID string, archived bool) (Session, error) {
	flag := int64(0)
	if archived {
		flag = 1
	}
	dbSession, err := s.q.SetSessionArchived(ctx, db.SetSessionArchivedParams{
		ID:       sessionID,
		Archived: flag,
	})
	if err != nil {
		return Session{}, err
	}
	session := s.fromDBItem(dbSession)
	s.applyEstimatedUsageState(&session)
	s.Publish(pubsub.UpdatedEvent, session)
	return session, nil
}

// AddStepUsage implements [Service].
func (s *service) AddStepUsage(ctx context.Context, sessionID string, usage StepUsage) (Session, error) {
	dbSession, err := s.q.AddStepUsage(ctx, db.AddStepUsageParams{
		ID:                   sessionID,
		PromptTokens:         usage.PromptTokens,
		CompletionTokens:     usage.CompletionTokens,
		TotalCacheReadTokens: usage.CacheReadTokens,
		TotalContextTokens:   usage.ContextTokens,
		Cost:                 usage.Cost,
	})
	if err != nil {
		return Session{}, err
	}
	s.setEstimatedUsageState(sessionID, usage.Estimated)
	session := s.fromDBItem(dbSession)
	session.EstimatedUsage = usage.Estimated
	s.Publish(pubsub.UpdatedEvent, session)
	s.rollupUsageToParent(ctx, sessionID, session.ParentSessionID, usage.CacheReadTokens, usage.ContextTokens, usage.Cost)
	return session, nil
}

// ApplyCompaction adopts a compaction summary without touching the usage
// totals: those are written by the incrementing queries, and a
// fetch-modify-save here would overwrite whatever landed while the summary
// was being written.
func (s *service) ApplyCompaction(ctx context.Context, sessionID, summaryMessageID, cutMessageID string, completionTokens int64, estimated bool) (Session, error) {
	dbSession, err := s.q.ApplyCompaction(ctx, db.ApplyCompactionParams{
		ID: sessionID,
		SummaryMessageID: sql.NullString{
			String: summaryMessageID,
			Valid:  summaryMessageID != "",
		},
		SummaryCutMessageID: sql.NullString{
			String: cutMessageID,
			Valid:  cutMessageID != "",
		},
		CompletionTokens: completionTokens,
	})
	if err != nil {
		return Session{}, err
	}
	s.setEstimatedUsageState(sessionID, estimated)
	session := s.fromDBItem(dbSession)
	session.EstimatedUsage = estimated
	s.Publish(pubsub.UpdatedEvent, session)
	return session, nil
}

// AddSessionUsage atomically accumulates usage totals on a session.
// Unlike Save, which writes absolute values read earlier, this cannot
// lose a concurrent usage update (sub-agent rollup, title generation).
func (s *service) AddSessionUsage(ctx context.Context, sessionID string, cacheReadTokens, contextTokens int64, cost float64) error {
	if err := s.q.AddSessionUsage(ctx, db.AddSessionUsageParams{
		ID:                   sessionID,
		TotalCacheReadTokens: cacheReadTokens,
		TotalContextTokens:   contextTokens,
		Cost:                 cost,
	}); err != nil {
		return err
	}
	s.publishSessionUpdate(ctx, sessionID)
	// This statement has no RETURNING row, so the parent has to be read
	// back. A session that cannot be read must not fail the usage write
	// that already landed.
	if dbSession, err := s.q.GetSessionByID(ctx, sessionID); err != nil {
		slog.Debug("Failed to read session for usage rollup", "error", err, "sessionID", sessionID)
	} else {
		s.rollupUsageToParent(ctx, sessionID, dbSession.ParentSessionID.String, cacheReadTokens, contextTokens, cost)
	}
	return nil
}

// rollupUsageToParent adds one agent's usage to its parent session.
//
// The parent's totals are the aggregation contract: they carry the parent's
// own steps plus every child agent's steps, which is what the sidebar's
// cache-hit percentage and the Discord metrics line read. Rolling up at the
// end of a sub-agent leaves those surfaces stale for the whole run, so every
// usage write rolls up here as it happens.
//
// The hop goes through AddSessionUsage on the parent rather than the query
// directly, so a parent that is itself a sub-agent performs its own next hop
// and a grandchild's tokens still reach the root. Each level is written
// exactly once and the chain ends at the root, which has no parent.
func (s *service) rollupUsageToParent(ctx context.Context, sessionID, parentSessionID string, cacheReadTokens, contextTokens int64, cost float64) {
	if parentSessionID == "" || parentSessionID == sessionID {
		return
	}
	if cacheReadTokens == 0 && contextTokens == 0 && cost == 0 {
		return
	}
	if err := s.AddSessionUsage(ctx, parentSessionID, cacheReadTokens, contextTokens, cost); err != nil {
		slog.Debug("Failed to roll usage into parent session", "error", err, "sessionID", sessionID, "parentSessionID", parentSessionID)
	}
}

// UpdateTodos replaces the session's todo list without touching any
// other column, so concurrent usage or title writes are not clobbered.
func (s *service) UpdateTodos(ctx context.Context, sessionID string, todos []Todo) error {
	todosJSON, err := marshalTodos(todos)
	if err != nil {
		return err
	}
	if err := s.q.UpdateSessionTodos(ctx, db.UpdateSessionTodosParams{
		ID:    sessionID,
		Todos: sql.NullString{String: todosJSON, Valid: todosJSON != ""},
	}); err != nil {
		return err
	}
	s.publishSessionUpdate(ctx, sessionID)
	return nil
}

// SetTitleIfUnchanged sets the session title only when the current
// title still equals expectedTitle, so a user rename made while title
// generation was in flight is not clobbered.
func (s *service) SetTitleIfUnchanged(ctx context.Context, sessionID, expectedTitle, title string) error {
	if err := s.q.UpdateSessionTitleIfCurrent(ctx, db.UpdateSessionTitleIfCurrentParams{
		ID:      sessionID,
		Title:   title,
		Title_2: expectedTitle,
	}); err != nil {
		return err
	}
	s.publishSessionUpdate(ctx, sessionID)
	return nil
}

// Rename updates only the title of a session without touching updated_at or
// usage fields.
func (s *service) Rename(ctx context.Context, id string, title string) error {
	if err := s.q.RenameSession(ctx, db.RenameSessionParams{
		ID:    id,
		Title: title,
	}); err != nil {
		return err
	}
	s.publishSessionUpdate(ctx, id)
	return nil
}

func (s *service) List(ctx context.Context) ([]Session, error) {
	dbSessions, err := s.q.ListSessions(ctx)
	if err != nil {
		return nil, err
	}
	sessions := make([]Session, len(dbSessions))
	for i, dbSession := range dbSessions {
		sessions[i] = s.fromDBItem(dbSession)
		s.applyEstimatedUsageState(&sessions[i])
	}
	return sessions, nil
}

func (s *service) ListChildren(ctx context.Context, parentID string) ([]Session, error) {
	rows, err := s.q.ListChildSessions(ctx, sql.NullString{String: parentID, Valid: true})
	if err != nil {
		return nil, err
	}
	out := make([]Session, len(rows))
	for i, row := range rows {
		out[i] = s.fromDBItem(row)
		s.applyEstimatedUsageState(&out[i])
	}
	return out, nil
}

// publishSessionUpdate re-fetches a session and publishes an UpdatedEvent so
// that UI subscribers reflect title or usage changes.
func (s *service) publishSessionUpdate(ctx context.Context, sessionID string) {
	session, err := s.Get(ctx, sessionID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			// A child session can outlive its parent (parent_session_id has no
			// foreign key), and a usage rollup into a deleted parent is still a
			// successful write, so a vanished row is not an error.
			slog.Debug("Session is gone before its update could be published", "sessionID", sessionID)
			return
		}
		slog.Error("Failed to re-fetch session for event publish", "error", err, "sessionID", sessionID)
		return
	}
	s.Publish(pubsub.UpdatedEvent, session)
}

func (s *service) applyEstimatedUsageState(session *Session) {
	s.estimatedUsageMu.RLock()
	session.EstimatedUsage = s.estimatedUsage[session.ID]
	s.estimatedUsageMu.RUnlock()
}

func (s *service) setEstimatedUsageState(sessionID string, estimatedUsage bool) {
	s.estimatedUsageMu.Lock()
	defer s.estimatedUsageMu.Unlock()
	if estimatedUsage {
		s.estimatedUsage[sessionID] = true
		return
	}
	delete(s.estimatedUsage, sessionID)
}

func (s *service) clearEstimatedUsageState(sessionID string) {
	s.estimatedUsageMu.Lock()
	delete(s.estimatedUsage, sessionID)
	s.estimatedUsageMu.Unlock()
}

func (s *service) fromDBItem(item db.Session) Session {
	todos, err := unmarshalTodos(item.Todos.String)
	if err != nil {
		slog.Error("Failed to unmarshal todos", "session_id", item.ID, "error", err)
	}
	return Session{
		ID:                   item.ID,
		ParentSessionID:      item.ParentSessionID.String,
		Title:                item.Title,
		MessageCount:         item.MessageCount,
		PromptTokens:         item.PromptTokens,
		CompletionTokens:     item.CompletionTokens,
		TotalCacheReadTokens: item.TotalCacheReadTokens,
		TotalContextTokens:   item.TotalContextTokens,
		SummaryMessageID:     item.SummaryMessageID.String,
		SummaryCutMessageID:  item.SummaryCutMessageID.String,
		Cost:                 item.Cost,
		Todos:                todos,
		Channel:              item.Channel.String,
		Archived:             item.Archived != 0,
		CreatedAt:            item.CreatedAt,
		UpdatedAt:            item.UpdatedAt,
	}
}

func marshalTodos(todos []Todo) (string, error) {
	if len(todos) == 0 {
		return "", nil
	}
	data, err := json.Marshal(todos)
	if err != nil {
		return "", err
	}
	return string(data), nil
}

func unmarshalTodos(data string) ([]Todo, error) {
	if data == "" {
		return []Todo{}, nil
	}
	var todos []Todo
	if err := json.Unmarshal([]byte(data), &todos); err != nil {
		return []Todo{}, err
	}
	return todos, nil
}

// MCPDisabledServers returns the MCP servers disabled for this
// repository. The database is scoped to the project, so the override set
// is shared by every session in the repository, including subagent
// sessions. New repositories start empty and follow the config.
func (s *service) MCPDisabledServers(ctx context.Context) ([]string, error) {
	return s.q.ListMCPDisabledServers(ctx)
}

// SetMCPServerDisabled adds or removes a repository-scoped MCP override.
// Enabling a config-disabled server also records an enabled override so the
// runtime start survives a restart; the override is removed when the server
// is disabled again.
func (s *service) SetMCPServerDisabled(ctx context.Context, name string, disabled bool) error {
	var err error
	if disabled {
		err = s.q.InsertMCPDisabledServer(ctx, name)
	} else {
		err = s.q.DeleteMCPDisabledServer(ctx, name)
	}
	if err != nil {
		return err
	}
	if disabled {
		return s.q.DeleteMCPEnabledServer(ctx, name)
	}
	return s.q.InsertMCPEnabledServer(ctx, name)
}

// MCPServersEnabled returns the MCP servers with a repository-scoped
// enabled override: config-disabled servers the user enabled for this
// repository. Startup force-starts them so the override survives restarts.
func (s *service) MCPServersEnabled(ctx context.Context) ([]string, error) {
	return s.q.ListMCPEnabledServers(ctx)
}

// HasMCPOverride reports whether the named MCP server has a
// repository-scoped override, which takes precedence over the config.
func HasMCPOverride(ctx context.Context, s Service, name string) (bool, error) {
	disabled, err := s.MCPDisabledServers(ctx)
	if err != nil {
		return false, err
	}
	enabled, err := s.MCPServersEnabled(ctx)
	if err != nil {
		return false, err
	}
	return slices.Contains(disabled, name) || slices.Contains(enabled, name), nil
}

// SkillsDisabled returns the skills disabled for this repository.
// Same semantics as MCPDisabledServers: project-scoped, shared by every
// session in the repository.
func (s *service) SkillsDisabled(ctx context.Context) ([]string, error) {
	return s.q.ListSkillsDisabled(ctx)
}

// SetSkillDisabled adds or removes a repository-scoped skill override.
// Enabling a config-disabled skill records an enabled override so it
// stays enabled across restarts. Enabling a skill the config does not
// disable records none, so a later config disable still applies here.
func (s *service) SetSkillDisabled(ctx context.Context, name string, disabled, configDisabled bool) error {
	var err error
	if disabled {
		err = s.q.InsertSkillsDisabled(ctx, name)
	} else {
		err = s.q.DeleteSkillsDisabled(ctx, name)
	}
	if err != nil {
		return err
	}
	if !disabled && configDisabled {
		return s.q.InsertSkillsEnabled(ctx, name)
	}
	return s.q.DeleteSkillsEnabled(ctx, name)
}

// SkillsEnabled returns the skills with a repository-scoped enabled
// override: config-disabled skills the user enabled for this repository.
func (s *service) SkillsEnabled(ctx context.Context) ([]string, error) {
	return s.q.ListSkillsEnabled(ctx)
}

func NewService(q *db.Queries, conn *sql.DB) Service {
	broker := pubsub.NewBroker[Session]()
	return &service{
		Broker:         broker,
		db:             conn,
		q:              q,
		estimatedUsage: make(map[string]bool),
	}
}

// CreateAgentToolSessionID creates a session ID for agent tool sessions using the format "messageID$$toolCallID"
func (s *service) CreateAgentToolSessionID(messageID, toolCallID string) string {
	return fmt.Sprintf("%s$$%s", messageID, toolCallID)
}

// ParseAgentToolSessionID parses an agent tool session ID into its components
func (s *service) ParseAgentToolSessionID(sessionID string) (messageID string, toolCallID string, ok bool) {
	parts := strings.Split(sessionID, "$$")
	if len(parts) != 2 {
		return "", "", false
	}
	return parts[0], parts[1], true
}

// IsAgentToolSession checks if a session ID follows the agent tool session format
func (s *service) IsAgentToolSession(sessionID string) bool {
	_, _, ok := s.ParseAgentToolSessionID(sessionID)
	return ok
}
