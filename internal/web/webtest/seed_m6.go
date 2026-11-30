package webtest

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"time"

	"github.com/charmbracelet/crush/internal/agent/tools/mcp"
	"github.com/charmbracelet/crush/internal/agentrun"
	"github.com/charmbracelet/crush/internal/agentteam"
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
	// S1Child is the s1 subagent, named by its message and call.
	S1Child = S1Call + "$$" + panelCall
)

// SeedM6 adds what the M6 browser surfaces show: the panel session with its
// two subagents, the team it leads and the runs the panel lists (written
// into teamDir over SeedHolodeck's files), three background jobs, the LSP
// and MCP servers the Systems page lists, two skills, and a project that
// needs initializing. Call it before the gateway starts: the server maps
// are read without a lock. Times that the browser counts a duration from
// are taken from the wall clock, because the run registry prunes by it;
// everything the browser shows as a value is fixed.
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
	// The s1 jump: a real agent call in s1, named by the subagent's id.
	f.AddMessage(message.Message{
		ID: S1Call, SessionID: "s1", Role: message.Assistant, CreatedAt: at + 2, UpdatedAt: at + 2,
		Model: "claude-sonnet", Provider: "anthropic",
		Parts: []message.ContentPart{
			message.TextContent{Text: "Mapping the parser entry points in a subagent."},
			message.ToolCall{ID: panelCall, Name: "agent", Input: `{"prompt":"Map the parser entry points"}`, Finished: true},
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
