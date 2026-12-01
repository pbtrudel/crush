package model

import (
	"context"
	"fmt"
	"log/slog"
	"path/filepath"
	"slices"
	"strings"

	tea "charm.land/bubbletea/v2"
	"charm.land/lipgloss/v2"
	"github.com/charmbracelet/crush/internal/agent"
	"github.com/charmbracelet/crush/internal/diff"
	"github.com/charmbracelet/crush/internal/fsext"
	"github.com/charmbracelet/crush/internal/history"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/session"
	"github.com/charmbracelet/crush/internal/ui/common"
	"github.com/charmbracelet/crush/internal/ui/styles"
	"github.com/charmbracelet/crush/internal/ui/util"
	"github.com/charmbracelet/crush/internal/workspace"
	"github.com/charmbracelet/x/ansi"
)

// loadSessionMsg is a message indicating that a session and its files have
// been loaded.
type loadSessionMsg struct {
	session   *session.Session
	files     []SessionFile
	readFiles []string
	messages  []message.Message

	// evidence holds the nested transcripts and dispatch busy answers the
	// load command read, so Update never probes the workspace.
	evidence sessionEvidence
}

// lspFilePaths returns deduplicated file paths from both modified and read
// files for starting LSP servers.
func (msg loadSessionMsg) lspFilePaths() []string {
	seen := make(map[string]struct{}, len(msg.files)+len(msg.readFiles))
	paths := make([]string, 0, len(msg.files)+len(msg.readFiles))
	for _, f := range msg.files {
		p := f.LatestVersion.Path
		if _, ok := seen[p]; ok {
			continue
		}
		seen[p] = struct{}{}
		paths = append(paths, p)
	}
	for _, p := range msg.readFiles {
		if _, ok := seen[p]; ok {
			continue
		}
		seen[p] = struct{}{}
		paths = append(paths, p)
	}
	return paths
}

// SessionFile tracks the first and latest versions of a file in a session,
// along with the total additions and deletions.
type SessionFile struct {
	FirstVersion  history.File
	LatestVersion history.File
	Additions     int
	Deletions     int
}

// selectSession opens sessionID the way picking it in the sessions dialog
// does: another session's agent viewer closes and the session loads.
func (m *UI) selectSession(sessionID string) []tea.Cmd {
	if sessionID == "" {
		return nil
	}
	return []tea.Cmd{m.closeAgentViewerForSession(sessionID), m.loadSession(sessionID)}
}

// loadSession loads the session along with its associated files and computes
// the diff statistics (additions and deletions) for each file in the session.
// It returns a tea.Cmd that, when executed, fetches the session data and
// returns a sessionFilesLoadedMsg containing the processed session files.
//
// The returned batch also reports the new current-session selection to
// the workspace so the server can update its per-client presence map.
// That report is fire-and-forget: errors are logged at debug and the
// UI never blocks on the call.
func (m *UI) loadSession(sessionID string) tea.Cmd {
	load := func() tea.Msg {
		ctx, cancel := common.WorkspaceOpContext()
		defer cancel()
		session, err := m.com.Workspace.GetSession(ctx, sessionID)
		if err != nil {
			return util.ReportError(err)
		}

		sessionFiles, err := m.loadSessionFiles(ctx, sessionID)
		if err != nil {
			return util.ReportError(err)
		}

		readFiles, err := m.com.Workspace.FileTrackerListReadFiles(ctx, sessionID)
		if err != nil {
			slog.Error("Failed to load read files for session", "error", err)
		}

		// Read the transcript here, not in Update: a long session is tens
		// of megabytes and would freeze the event loop while it loads.
		messages, err := m.com.Workspace.ListMessages(ctx, sessionID)
		if err != nil {
			return util.ReportError(err)
		}

		// Nested subagent transcripts and the dispatch busy probes are
		// workspace reads too, so they belong here for the same reason.
		nested := loadNestedTranscripts(m.com.Workspace, messages)
		busy := loadDispatchBusySessions(m.com.Workspace, messages, nested)

		return loadSessionMsg{
			session:   &session,
			files:     sessionFiles,
			readFiles: readFiles,
			messages:  messages,
			evidence: sessionEvidence{
				nested:       nested,
				dispatchBusy: busy,
			},
		}
	}
	return tea.Batch(load, m.refreshSkillOverrides(), m.reportCurrentSession(sessionID))
}

// loadDispatchBusySessions probes [workspace.Workspace.AgentIsSessionBusy] for
// every dispatch that is still the latest under its label and open, so
// [replayDispatchReports] can settle dispatch items without blocking the
// Update goroutine on the probe.
func loadDispatchBusySessions(ws workspace.Workspace, root []message.Message, nested map[string][]message.Message) map[string]bool {
	transcripts := make([][]message.Message, 0, len(nested)+1)
	transcripts = append(transcripts, root)
	for _, msgs := range nested {
		transcripts = append(transcripts, msgs)
	}

	open := make(map[string]struct{})
	for _, msgs := range transcripts {
		ptrs := make([]*message.Message, len(msgs))
		for i := range msgs {
			ptrs[i] = &msgs[i]
		}
		for _, state := range agent.LatestDispatches(ptrs) {
			if state.Open {
				open[state.CallID] = struct{}{}
			}
		}
	}

	busy := make(map[string]bool, len(open))
	for _, msgs := range transcripts {
		for i := range msgs {
			for _, call := range msgs[i].ToolCalls() {
				if _, ok := open[call.ID]; !ok {
					continue
				}
				sessionID := ws.CreateAgentToolSessionID(msgs[i].ID, call.ID)
				busy[sessionID] = ws.AgentIsSessionBusy(sessionID)
				delete(open, call.ID)
			}
		}
	}
	return busy
}

// reportCurrentSession returns a fire-and-forget tea.Cmd that
// informs the workspace which session this client is currently
// viewing. In client/server mode the report scopes the event stream:
// permission and question prompts are only delivered to clients
// viewing the session that raised them. Errors are logged at debug
// only; the call is best-effort, not correctness-critical state.
func (m *UI) reportCurrentSession(sessionID string) tea.Cmd {
	return func() tea.Msg {
		ctx, cancel := common.WorkspaceOpContext()
		defer cancel()
		if err := m.com.Workspace.SetCurrentSession(ctx, sessionID); err != nil {
			slog.Debug("Failed to report current session", "session_id", sessionID, "error", err)
		}
		return nil
	}
}

func (m *UI) loadSessionFiles(ctx context.Context, sessionID string) ([]SessionFile, error) {
	files, err := m.com.Workspace.ListSessionHistory(ctx, sessionID)
	if err != nil {
		return nil, err
	}

	filesByPath := make(map[string][]history.File)
	for _, f := range files {
		filesByPath[f.Path] = append(filesByPath[f.Path], f)
	}
	sessionFiles := make([]SessionFile, 0, len(filesByPath))
	for _, versions := range filesByPath {
		if len(versions) == 0 {
			continue
		}

		first := versions[0]
		last := versions[0]
		for _, v := range versions {
			if v.Version < first.Version {
				first = v
			}
			if v.Version > last.Version {
				last = v
			}
		}

		_, additions, deletions := diff.GenerateDiff(first.Content, last.Content, first.Path)

		sessionFiles = append(sessionFiles, SessionFile{
			FirstVersion:  first,
			LatestVersion: last,
			Additions:     additions,
			Deletions:     deletions,
		})
	}

	slices.SortFunc(sessionFiles, func(a, b SessionFile) int {
		if a.LatestVersion.UpdatedAt > b.LatestVersion.UpdatedAt {
			return -1
		}
		if a.LatestVersion.UpdatedAt < b.LatestVersion.UpdatedAt {
			return 1
		}
		return 0
	})
	return sessionFiles, nil
}

// handleFileEvent processes file change events and updates the session file
// list with new or updated file information.
func (m *UI) handleFileEvent(file history.File) tea.Cmd {
	if m.session == nil || file.SessionID != m.session.ID {
		return nil
	}
	// Capture the session: the command runs off the Update goroutine, where
	// a new session may already have replaced this one.
	sessionID := m.session.ID

	return func() tea.Msg {
		ctx, cancel := common.WorkspaceOpContext()
		defer cancel()
		sessionFiles, err := m.loadSessionFiles(ctx, sessionID)
		// could not load session files
		if err != nil {
			return util.NewErrorMsg(err)
		}

		return sessionFilesUpdatesMsg{
			sessionID:    sessionID,
			sessionFiles: sessionFiles,
		}
	}
}

// filesInfo renders the modified files section for the sidebar, showing files
// with their addition/deletion counts.
func (m *UI) filesInfo(cwd string, width, maxItems int, isSection bool) string {
	t := m.com.Styles

	title := t.Files.SectionTitle.Render("▮ Modified Files")
	if isSection {
		title = common.Section(t, "▮ Modified Files", width)
	}
	list := t.Files.EmptyMessage.Render("None")
	var filesWithChanges []SessionFile
	for _, f := range m.sessionFiles {
		if f.Additions == 0 && f.Deletions == 0 {
			continue
		}
		filesWithChanges = append(filesWithChanges, f)
	}
	if len(filesWithChanges) > 0 {
		list = fileList(t, cwd, filesWithChanges, width, maxItems)
	}

	return lipgloss.NewStyle().Width(width).Render(fmt.Sprintf("%s\n\n%s", title, list))
}

// fileList renders a list of files with their diff statistics, truncating to
// maxItems and showing a "...and N more" message if needed.
func fileList(t *styles.Styles, cwd string, filesWithChanges []SessionFile, width, maxItems int) string {
	var renderedFiles []string

	for _, f := range filesWithChanges {
		// Build stats string with colors
		var statusParts []string
		if f.Additions > 0 {
			statusParts = append(statusParts, t.Files.Additions.Render(fmt.Sprintf("+%d", f.Additions)))
		}
		if f.Deletions > 0 {
			statusParts = append(statusParts, t.Files.Deletions.Render(fmt.Sprintf("-%d", f.Deletions)))
		}
		extraContent := strings.Join(statusParts, " ")

		// Format file path
		filePath := f.FirstVersion.Path
		if rel, err := filepath.Rel(cwd, filePath); err == nil {
			filePath = rel
		}
		filePath = fsext.DirTrim(filePath, 2)
		suffix := ""
		if extraContent != "" {
			suffix = " " + extraContent
		}
		maxPathWidth := max(width-lipgloss.Width(suffix), 0)
		filePath = ansi.Truncate(filePath, maxPathWidth, "…")

		line := t.Files.Path.Render(filePath)
		if extraContent != "" {
			line = fmt.Sprintf("%s %s", line, extraContent)
		}

		renderedFiles = append(renderedFiles, line)
	}

	return lipgloss.JoinVertical(lipgloss.Left, truncateRows(renderedFiles, maxItems, t.Files.TruncationHint)...)
}

// startLSPs starts LSP servers for the given file paths.
func (m *UI) startLSPs(paths []string) tea.Cmd {
	if len(paths) == 0 {
		return nil
	}

	return func() tea.Msg {
		ctx, cancel := common.WorkspaceOpContext()
		defer cancel()
		for _, path := range paths {
			m.com.Workspace.LSPStart(ctx, path)
		}
		return nil
	}
}
