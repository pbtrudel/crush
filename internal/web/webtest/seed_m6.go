package webtest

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
	"path/filepath"
	"strings"
	"time"

	"github.com/charmbracelet/crush/internal/agent/tools/mcp"
	"github.com/charmbracelet/crush/internal/agentrun"
	"github.com/charmbracelet/crush/internal/agentteam"
	"github.com/charmbracelet/crush/internal/lock"
	"github.com/charmbracelet/crush/internal/lsp"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/session"
	"github.com/charmbracelet/crush/internal/shell"
	"github.com/charmbracelet/crush/internal/skills"
	"github.com/charmbracelet/crush/internal/workspace"
)

const (
	// PanelSession is the session the M6 browser specs open: it leads the
	// team, runs a job and has subagents of its own.
	PanelSession = "s-m6-panel"
	panelMessage = PanelSession + "-a"
	panelCall    = "m6-tc-agent"
	panelFailed  = "m6-tc-agent-2"
	s1Call       = "s1-m6-tc-agent"
	// PanelChild is the running subagent the panel session's first agent
	// call started. Its id joins the message and the call, the way the
	// coordinator names a child, so the panel can jump to that call.
	PanelChild = panelMessage + "$$" + panelCall
	// PanelFailed is the second subagent: its call finished with an error,
	// and its run failed.
	PanelFailed = panelMessage + "$$" + panelFailed
	// S1Call is the agent call the s1 subagent starts from, so a spec that
	// opens s1 rather than the panel session can jump to a call too.
	S1Call = "s1-m6-agent"
	// S1Child is the s1 subagent, named by its message and call. Its call has
	// an id of its own: two subagents never share a call id.
	S1Child = S1Call + "$$" + s1Call
	// M6FailChildEnv names the file whose appearance asks the fake to fail
	// PanelFailed's prompt, publishing the web_error frame its row reads.
	M6FailChildEnv = "WEBFAKE_M6_FAIL_CHILD_ON_FILE"
)

// SeedM6 adds what the M6 browser surfaces show: the panel session with its
// two subagents, the team it leads and the runs the panel lists (written
// into teamDir over SeedHolodeck's files), three background jobs, the LSP
// and MCP servers the Systems page lists, two skills, and a project that
// needs initializing. Call it before the gateway starts: the server maps
// are read without a lock. Times that the browser counts a duration from
// are taken from the wall clock, because the run registry prunes by it;
// everything the browser shows as a value is fixed.
//
// Two things are on demand, because the fake has to be deterministic for as
// long as it runs and for any number of page loads (Ruling R30):
//
//   - The failed subagent's error is a frame, not a bootstrap field: the
//     gateway publishes web_error when PanelFailed's prompt is refused, and
//     only a tab connected at that moment shows it. The fake fails the
//     prompt when the file named by [M6FailChildEnv] (WEBFAKE_M6_FAIL_CHILD_ON_FILE)
//     appears, and again each time the file changes ([PlayM6ChildFailure]).
//     A spec touches it once its row is on screen, and touches it again for
//     every later page load that wants the error.
//   - The registry drops a finished run two minutes after it finished, so
//     [KeepM6RunsFresh] moves the finished runs' window forward for as long
//     as the fake lives. A finished run keeps the seeded 15-second duration,
//     so the elapsed time its row shows is the same however late the page
//     opens.
func SeedM6(f *Fake, teamDir string, clock time.Time) error {
	at := clock.Unix()
	f.AddSession(session.Session{ID: PanelSession, Title: "Run the parser team", CreatedAt: at, UpdatedAt: at + 4})
	f.AddSession(session.Session{ID: PanelChild, ParentSessionID: PanelSession, Title: "Map the tokenizer", CreatedAt: at + 1, UpdatedAt: at + 2})
	f.AddSession(session.Session{ID: PanelFailed, ParentSessionID: PanelSession, Title: "Read the grammar", CreatedAt: at + 1, UpdatedAt: at + 3})
	f.AddMessage(message.Message{
		ID: panelMessage + "-u", SessionID: PanelSession, Role: message.User, CreatedAt: at, UpdatedAt: at,
		Parts: []message.ContentPart{message.TextContent{Text: "Split the parser work across the team"}},
	})
	// One assistant turn starts both subagents, so each child's id names a
	// call in this message.
	f.AddMessage(message.Message{
		ID: panelMessage, SessionID: PanelSession, Role: message.Assistant, CreatedAt: at + 1, UpdatedAt: at + 1,
		Model: "claude-sonnet", Provider: "anthropic",
		Parts: []message.ContentPart{
			message.TextContent{Text: "Two subagents take the tokenizer and the grammar while alice ports the parser."},
			message.ToolCall{ID: panelCall, Name: "agent", Input: `{"prompt":"Map the tokenizer entry points"}`, Finished: true},
			message.ToolCall{ID: panelFailed, Name: "agent", Input: `{"prompt":"Read the grammar file"}`, Finished: true},
			message.Finish{Reason: message.FinishReasonToolUse, Time: at + 1},
		},
	})
	f.AddMessage(message.Message{
		ID: panelMessage + "-t", SessionID: PanelSession, Role: message.Tool, CreatedAt: at + 2, UpdatedAt: at + 2,
		Parts: []message.ContentPart{
			message.ToolResult{ToolCallID: panelCall, Name: "agent", Content: "The tokenizer starts in lexer.go."},
			message.ToolResult{ToolCallID: panelFailed, Name: "agent", Content: "grammar.go has no readable rule table", IsError: true},
		},
	})
	f.AddMessage(message.Message{
		ID: PanelChild + "-a", SessionID: PanelChild, Role: message.Assistant, CreatedAt: at + 1, UpdatedAt: at + 1,
		Model: "claude-haiku", Provider: "anthropic",
		Parts: []message.ContentPart{message.TextContent{Text: "Scanning lexer.go for the entry points."}},
	})
	f.AddMessage(message.Message{
		ID: PanelFailed + "-a", SessionID: PanelFailed, Role: message.Assistant, CreatedAt: at + 1, UpdatedAt: at + 1,
		Model: "claude-haiku", Provider: "anthropic",
		Parts: []message.ContentPart{message.TextContent{Text: "Opening grammar.go."}},
	})
	// A teammate's session is a child session too: the viewer watches it the
	// way it watches a subagent's, and this one has a message to read.
	f.AddSession(session.Session{ID: "team-m6-alice", ParentSessionID: PanelSession, Title: "alice", CreatedAt: at + 1, UpdatedAt: at + 2})
	f.AddMessage(message.Message{
		ID: "team-m6-alice-a", SessionID: "team-m6-alice", Role: message.Assistant, CreatedAt: at + 1, UpdatedAt: at + 1,
		Model: "claude-sonnet", Provider: "anthropic",
		Parts: []message.ContentPart{message.TextContent{Text: "Porting Parse onto the token stream."}},
	})
	// The s1 jump: a real agent call in s1, named by the subagent's id.
	f.AddMessage(message.Message{
		ID: S1Call, SessionID: "s1", Role: message.Assistant, CreatedAt: at + 2, UpdatedAt: at + 2,
		Model: "claude-sonnet", Provider: "anthropic",
		Parts: []message.ContentPart{
			message.TextContent{Text: "Mapping the parser entry points in a subagent."},
			message.ToolCall{ID: s1Call, Name: "agent", Input: `{"prompt":"Map the parser entry points"}`, Finished: true},
			message.Finish{Reason: message.FinishReasonToolUse, Time: at + 2},
		},
	})

	// The jobs carry real times: the panel counts their elapsed time from
	// the browser's clock.
	now := time.Now()
	f.SetJob(shell.BackgroundShellInfo{
		ID: "m6-dev", Command: "npm run dev", Description: "dev server", SessionID: PanelSession,
		StartedAt: now.Add(-90 * time.Second),
	}, "VITE ready in 312 ms\n  Local: http://localhost:5173/\n", "")
	f.SetJob(shell.BackgroundShellInfo{
		ID: "m6-test", Command: "go test ./internal/parser/...", SessionID: PanelChild,
		StartedAt: now.Add(-60 * time.Second), CompletedAt: now.Add(-48 * time.Second), Done: true, ExitCode: 1,
	}, "--- FAIL: TestTokenize (0.00s)\nFAIL\n", "exit status 1\n")
	f.SetJob(shell.BackgroundShellInfo{
		ID: "m6-other", Command: "sleep 600", SessionID: "s1", StartedAt: now.Add(-30 * time.Second),
	}, "", "")

	f.LSP = map[string]workspace.LSPClientInfo{
		"gopls":    {Name: "gopls", State: lsp.StateReady, DiagnosticCount: 2},
		"tsserver": {Name: "tsserver", State: lsp.StateError, Error: errors.New(`exec: "typescript-language-server": executable file not found in $PATH`)},
	}
	f.LSPDiagnostics = map[string]lsp.DiagnosticCounts{"gopls": {Error: 1, Warning: 1}}
	f.MCP = map[string]mcp.ClientInfo{
		"fs":     {Name: "fs", State: mcp.StateConnected, Counts: mcp.Counts{Tools: 3, Prompts: 1}},
		"github": {Name: "github", State: mcp.StateNeedsAuth},
		"old":    {Name: "old", State: mcp.StateDisabled},
	}
	f.MCPPending = []mcp.PendingAuthServer{{Name: "github"}}
	f.AuthURL = "https://github.com/login/oauth/authorize?client_id=crush-m6"

	f.AddSkill(skills.CatalogEntry{
		ID: "parser-notes", Name: "parser-notes", Description: "Write up the parser package for the next reader",
		Label: "user:parser-notes", Source: skills.SourceProject, UserInvocable: true,
	}, "# Parser notes\n\nSummarize the parser package.\n")
	f.AddSkill(skills.CatalogEntry{
		ID: "bench", Name: "bench", Description: "Run the parser benchmarks and compare them",
		Label: "user:bench", Source: skills.SourceProject, UserInvocable: true,
	}, "# Benchmarks\n\nRun the parser benchmarks.\n")
	// One skill is off for this repository, so the Config page offers both
	// states.
	if err := f.SkillSetDisabled(context.Background(), "bench", true); err != nil {
		return err
	}

	f.SetProjectNeedsInit(true, nil)
	return writePanelTeam(teamDir, clock, now)
}

// writePanelTeam writes the team the panel session leads and the runs the
// Subagents section lists.
func writePanelTeam(teamDir string, clock, now time.Time) error {
	team := agentteam.State{
		Version: 1, TeamID: "team-m6", CreatedAt: clock,
		Members: []agentteam.Member{
			{ID: "lead", Name: agentteam.LeadName, Role: agentteam.RoleLead, SessionID: PanelSession},
			{
				ID: "m6-alice", Name: "alice", Role: agentteam.RoleTeammate, Description: "Ports the parser",
				SessionID: "team-m6-alice", ParentID: PanelSession, Status: agentteam.StatusRunning,
				Model: "claude-sonnet", ModelProvider: "anthropic",
			},
			{
				ID: "m6-bob", Name: "bob", Role: agentteam.RoleTeammate, Description: "Writes the parser tests",
				SessionID: "team-m6-bob", ParentID: PanelSession, Status: agentteam.StatusInactive,
				Model: "claude-haiku", ModelProvider: "anthropic",
			},
		},
		Tasks: []agentteam.Task{
			{ID: "m6-task-1", Revision: 2, Subject: "Port the tokenizer", Description: "Move Parse onto the token stream.", Status: agentteam.TaskInProgress, OwnerID: "m6-alice", BlockedBy: []string{}, WriteScopes: []string{"internal/parser"}, SessionID: PanelSession},
			{ID: "m6-task-2", Revision: 1, Subject: "Write parser tests", Description: "Cover the token stream end to end.", Status: agentteam.TaskPending, BlockedBy: []string{}, WriteScopes: []string{}, SessionID: PanelSession},
			{ID: "m6-task-3", Revision: 3, Subject: "Map the parser", Description: "List the entry points.", Status: agentteam.TaskCompleted, BlockedBy: []string{}, WriteScopes: []string{}, SessionID: PanelSession},
			{ID: "m6-task-4", Revision: 1, Subject: "Benchmark the tokenizer", Description: "Compare the token stream with the old parser.", Status: agentteam.TaskPending, BlockedBy: []string{"m6-task-1"}, WriteScopes: []string{}, SessionID: PanelSession},
		},
	}
	runs := map[string]any{"version": 1, "runs": []agentrun.Run{
		{ID: PanelChild, Kind: agentrun.KindSubagent, Name: "Map the tokenizer", SessionID: PanelChild, ParentSessionID: PanelSession, Status: agentrun.StatusRunning, StartedAt: now.Add(-40 * time.Second)},
		{ID: PanelFailed, Kind: agentrun.KindSubagent, Name: "Read the grammar", SessionID: PanelFailed, ParentSessionID: PanelSession, Status: agentrun.StatusFailed, StartedAt: now.Add(-70 * time.Second), FinishedAt: now.Add(-55 * time.Second)},
		{ID: "m6-done", Kind: agentrun.KindSubagent, Name: "Collect the parser todos", SessionID: "m6-done", ParentSessionID: PanelSession, Status: agentrun.StatusDone, StartedAt: now.Add(-65 * time.Second), FinishedAt: now.Add(-50 * time.Second)},
		{ID: S1Child, Kind: agentrun.KindSubagent, Name: "Map the parser", SessionID: S1Child, ParentSessionID: "s1", Status: agentrun.StatusRunning, StartedAt: now.Add(-30 * time.Second)},
		{ID: "team-m6-alice", Kind: agentrun.KindTeammate, Name: "alice", SessionID: "team-m6-alice", ParentSessionID: PanelSession, Status: agentrun.StatusRunning, StartedAt: now.Add(-80 * time.Second)},
	}}
	if err := os.MkdirAll(teamDir, 0o755); err != nil {
		return err
	}
	for name, v := range map[string]any{"team.json": team, "agents.json": runs} {
		data, err := json.Marshal(v)
		if err != nil {
			return err
		}
		if err := writeFileAtomic(filepath.Join(teamDir, name), data); err != nil {
			return err
		}
	}
	return nil
}

const (
	// m6FinishedAgo places a finished run's window just inside the
	// registry's two-minute grace.
	m6FinishedAgo = 5 * time.Second
	// m6FinishedDuration is the duration a finished run keeps when the seed
	// wrote none.
	m6FinishedDuration = 15 * time.Second
	// m6RefreshEvery is how often the fake moves the runs' window: often
	// enough that a refused prompt's run reads the seeded duration again
	// before a spec can look twice.
	m6RefreshEvery = 5 * time.Second
	// m6RunningLimit is when a running run's clock is reset: well inside the
	// registry's thirty-five-minute bound.
	m6RunningLimit = 20 * time.Minute
	// m6RunningAge is the clock a running run is reset to.
	m6RunningAge = 40 * time.Second
	// m6LockTimeout bounds the wait for the gateway's run lock.
	m6LockTimeout = 2 * time.Second
)

// runFile is the runs as the registry writes them.
type runFile struct {
	Version int            `json:"version"`
	Runs    []agentrun.Run `json:"runs"`
}

// RefreshM6Runs moves the seeded runs' window to now, so the fake keeps
// showing them however long it runs: the registry drops a finished run two
// minutes after it finished. A finished run's duration is kept, so the
// elapsed time the panel shows on its row does not depend on when the page
// opens.
func RefreshM6Runs(teamDir string, now time.Time) error {
	path := filepath.Join(teamDir, "agents.json")
	// The gateway writes the same file under this lock, so a refresh cannot
	// drop the run a refused prompt just recorded.
	ctx, cancel := context.WithTimeout(context.Background(), m6LockTimeout)
	defer cancel()
	release, err := lock.File(ctx, path+".lock")
	if err != nil {
		return err
	}
	defer release()

	data, err := os.ReadFile(path)
	if err != nil {
		return fmt.Errorf("read agent runs: %w", err)
	}
	var file runFile
	if err := json.Unmarshal(data, &file); err != nil {
		return fmt.Errorf("decode agent runs: %w", err)
	}
	for i, run := range file.Runs {
		if run.Status == agentrun.StatusRunning {
			if now.Sub(run.StartedAt) > m6RunningLimit {
				file.Runs[i].StartedAt = now.Add(-m6RunningAge)
			}
			continue
		}
		// A refused prompt records a run that finished the moment it
		// started; the seeded duration keeps every finished row's value
		// fixed, whatever the run's own clock was.
		kept := run.FinishedAt.Sub(run.StartedAt)
		if kept < time.Second {
			kept = m6FinishedDuration
		}
		file.Runs[i].FinishedAt = now.Add(-m6FinishedAgo)
		file.Runs[i].StartedAt = file.Runs[i].FinishedAt.Add(-kept)
	}
	data, err = json.Marshal(file)
	if err != nil {
		return err
	}
	return writeFileAtomic(path, data)
}

// KeepM6RunsFresh refreshes the runs every interval until ctx ends, so the
// panel's finished rows stay visible for as long as the fake runs.
func KeepM6RunsFresh(ctx context.Context, teamDir string, every time.Duration) {
	ticker := time.NewTicker(every)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := RefreshM6Runs(teamDir, time.Now()); err != nil {
				fmt.Fprintln(os.Stderr, "Webtest failed to refresh the M6 runs:", err)
				return
			}
		}
	}
}

// M6Gateway is the gateway the on-demand seam posts to: the address a browser
// opens and the token that address carries.
type M6Gateway interface {
	URL() string
	LaunchURL() string
}

// LaunchToken answers the token a gateway's launch address carries in its
// fragment.
func LaunchToken(launch string) string {
	at := strings.LastIndex(launch, "#t=")
	if at < 0 {
		return ""
	}
	return launch[at+len("#t="):]
}

// PlayM6ChildFailure fails the panel's failed subagent each time the file at
// path changes, until ctx ends: a page load after an earlier failure shows no
// child error, because a bootstrap clears it, so a spec touches the file
// again for every page load that wants the error. A file that already exists
// when the watcher starts fails the prompt once, for a worker-scoped fake
// whose trigger a spec wrote earlier.
func PlayM6ChildFailure(ctx context.Context, g M6Gateway, path string) {
	token := LaunchToken(g.LaunchURL())
	var last time.Time
	var size int64
	seen := false
	for {
		if info, err := os.Stat(path); err == nil {
			if !seen || !info.ModTime().Equal(last) || info.Size() != size {
				seen, last, size = true, info.ModTime(), info.Size()
				if err := PostM6ChildFailure(ctx, g.URL(), token); err != nil {
					fmt.Fprintln(os.Stderr, "Webtest failed the panel child's prompt:", err)
				}
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(20 * time.Millisecond):
		}
	}
}

// PostM6ChildFailure asks the gateway to run the failed subagent's prompt.
// The fake's workspace refuses it, so the gateway publishes the web_error
// frame the child's row reads.
func PostM6ChildFailure(ctx context.Context, base, token string) error {
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	if err := form.WriteField("prompt", "Read the grammar file"); err != nil {
		return err
	}
	if err := form.Close(); err != nil {
		return err
	}
	target := base + "/api/sessions/" + url.PathEscape(PanelFailed) + "/prompt"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, target, &body)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", form.FormDataContentType())
	req.Header.Set("Origin", base)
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
