package webtest

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/charmbracelet/crush/internal/agentrun"
	"github.com/charmbracelet/crush/internal/agentteam"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/stretchr/testify/require"
)

// TestSeedM6FillsEveryPanelAndPage pins the scenario the M6 browser specs
// drive: every panel section has a row, and every Settings page has a
// server or a value to show.
func TestSeedM6FillsEveryPanelAndPage(t *testing.T) {
	t.Parallel()
	f := NewFake()
	teamDir := t.TempDir()
	clock := time.Unix(1_800_000_000, 0)
	require.NoError(t, SeedM6(f, teamDir, clock))

	// The session the specs open and its two subagents, each named by the
	// call that started it so the panel can jump to that call.
	lead, err := f.GetSession(t.Context(), PanelSession)
	require.NoError(t, err)
	require.Equal(t, "Run the parser team", lead.Title)
	for _, child := range []string{PanelChild, PanelFailed} {
		sess, err := f.GetSession(t.Context(), child)
		require.NoError(t, err, child)
		require.Equal(t, PanelSession, sess.ParentSessionID, child)
		require.NotEmpty(t, callOf(t, child), "a subagent is named by its message and call")
	}

	// One assistant turn starts both, so each call the children name is in
	// the log the panel opens.
	msgs, err := f.ListMessages(t.Context(), PanelSession)
	require.NoError(t, err)
	require.Len(t, msgs, 3)
	calls := map[string]bool{}
	for _, msg := range msgs {
		for _, part := range msg.Parts {
			if call, ok := part.(message.ToolCall); ok {
				calls[call.ID] = true
			}
		}
	}
	for _, child := range []string{PanelChild, PanelFailed} {
		require.True(t, calls[callOf(t, child)], "the call %s that started %s is in the log", callOf(t, child), child)
	}

	// The s1 jump: the same, over a real agent call in s1.
	s1, err := f.ListMessages(t.Context(), "s1")
	require.NoError(t, err)
	found := false
	for _, msg := range s1 {
		if msg.ID == S1Call {
			found = true
		}
	}
	require.True(t, found, "the s1 subagent names a message in s1")

	// Three jobs: the session's, its subagent's, and another session's,
	// which the panel must not show.
	jobs := f.BackgroundJobs()
	require.Len(t, jobs, 3)
	sessions := map[string]string{}
	done := map[string]bool{}
	for _, job := range jobs {
		sessions[job.ID] = job.SessionID
		done[job.ID] = job.Done
	}
	require.Equal(t, map[string]string{"m6-dev": PanelSession, "m6-test": PanelChild, "m6-other": "s1"}, sessions)
	require.Equal(t, map[string]bool{"m6-dev": false, "m6-test": true, "m6-other": false}, done,
		"one job runs, one failed, one belongs to another session")

	// The board: four states, one of each, on the panel session, with a
	// teammate to interrupt and an idle one to message.
	var team agentteam.State
	data, err := os.ReadFile(filepath.Join(teamDir, "team.json"))
	require.NoError(t, err)
	require.NoError(t, json.Unmarshal(data, &team))
	require.Len(t, team.Tasks, 4)
	for _, task := range team.Tasks {
		require.Equal(t, PanelSession, task.SessionID, task.ID)
	}
	require.Equal(t, agentteam.TaskInProgress, taskStatus(t, team, "m6-task-1"))
	require.Equal(t, agentteam.TaskPending, taskStatus(t, team, "m6-task-2"))
	require.Equal(t, agentteam.TaskCompleted, taskStatus(t, team, "m6-task-3"))
	require.Equal(t, agentteam.TaskPending, taskStatus(t, team, "m6-task-4"))
	require.Equal(t, []string{"m6-task-1"}, taskBlockers(t, team, "m6-task-4"), "the blocked task waits on the running one")
	teammates := map[string]agentteam.Status{}
	for _, member := range team.Members {
		if member.Role == agentteam.RoleTeammate {
			require.Equal(t, PanelSession, member.ParentID, member.Name)
			teammates[member.Name] = member.Status
		}
	}
	require.Equal(t, map[string]agentteam.Status{"alice": agentteam.StatusRunning, "bob": agentteam.StatusInactive}, teammates,
		"one teammate to interrupt and one to message")

	// The runs: a running, a failed and a finished subagent for the panel
	// session, the s1 subagent the jump case opens, and alice.
	runs, err := agentrun.LoadErr(filepath.Join(teamDir, "agents.json"))
	require.NoError(t, err)
	require.Len(t, runs, 5)
	bySession := map[string]agentrun.Run{}
	for _, run := range runs {
		bySession[run.SessionID] = run
	}
	require.Equal(t, agentrun.StatusRunning, bySession[PanelChild].Status)
	require.Equal(t, agentrun.StatusFailed, bySession[PanelFailed].Status)
	require.Equal(t, agentrun.StatusDone, bySession["m6-done"].Status)
	require.Equal(t, "s1", bySession[S1Child].ParentSessionID, "the jump case opens s1")

	// The Systems page: a ready server and a failed one, a connected MCP
	// server, one waiting for a sign-in with an address, and a disabled one.
	for _, name := range []string{"gopls", "tsserver"} {
		require.Contains(t, f.LSP, name)
	}
	for _, name := range []string{"fs", "github", "old"} {
		require.Contains(t, f.MCP, name)
	}
	require.Len(t, f.MCPPending, 1)
	require.Equal(t, "github", f.MCPPending[0].Name)
	require.NotEmpty(t, f.AuthURL)

	// The Config page: two skills, one off for this repository, and a
	// project that still needs initializing.
	catalog, err := f.ListSkills(t.Context())
	require.NoError(t, err)
	require.Len(t, catalog, 2)
	disabled, err := f.SkillsDisabled(t.Context())
	require.NoError(t, err)
	require.Equal(t, []string{"bench"}, disabled)
	needs, err := f.ProjectNeedsInitialization()
	require.NoError(t, err)
	require.True(t, needs)
}

// callOf answers the call id a subagent's session id names.
func callOf(t *testing.T, sessionID string) string {
	t.Helper()
	for i := 0; i+1 < len(sessionID); i++ {
		if sessionID[i] == '$' && sessionID[i+1] == '$' {
			return sessionID[i+2:]
		}
	}
	return ""
}

func taskStatus(t *testing.T, team agentteam.State, id string) agentteam.TaskStatus {
	t.Helper()
	for _, task := range team.Tasks {
		if task.ID == id {
			return task.Status
		}
	}
	require.Failf(t, "missing task", "no task %s", id)
	return ""
}

func taskBlockers(t *testing.T, team agentteam.State, id string) []string {
	t.Helper()
	for _, task := range team.Tasks {
		if task.ID == id {
			return task.BlockedBy
		}
	}
	require.Failf(t, "missing task", "no task %s", id)
	return nil
}
