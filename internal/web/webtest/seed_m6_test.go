package webtest

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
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

	// The s1 jump: the same, over a real agent call in s1, with a call id of
	// its own rather than the panel's.
	require.NotEqual(t, callOf(t, PanelChild), callOf(t, S1Child), "two subagents never share a call id")
	s1, err := f.ListMessages(t.Context(), "s1")
	require.NoError(t, err)
	s1Calls := map[string]bool{}
	for _, msg := range s1 {
		for _, part := range msg.Parts {
			if call, ok := part.(message.ToolCall); ok && msg.ID == S1Call {
				s1Calls[call.ID] = true
			}
		}
	}
	require.True(t, s1Calls[callOf(t, S1Child)], "the s1 subagent names a call in its own message")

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

// TestPlayM6ChildFailureFailsTheChildOnEveryTouch pins the on-demand seam the
// M6 spec drives: a web_error frame only reaches a tab that is connected when
// the gateway publishes it, so the fake fails the child's prompt each time
// the spec touches the file, once per page load.
func TestPlayM6ChildFailureFailsTheChildOnEveryTouch(t *testing.T) {
	t.Parallel()
	var (
		mu    sync.Mutex
		posts []postRecord
	)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rec := postRecord{method: r.Method, path: r.URL.Path, auth: r.Header.Get("Authorization")}
		if err := r.ParseMultipartForm(1 << 20); err == nil {
			rec.prompt = r.FormValue("prompt")
		}
		mu.Lock()
		posts = append(posts, rec)
		mu.Unlock()
		w.WriteHeader(http.StatusAccepted)
	}))
	defer server.Close()
	gateway := testGateway{url: server.URL, launch: server.URL + "/#t=tok"}

	file := filepath.Join(t.TempDir(), "fail-child")
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() {
		defer close(done)
		PlayM6ChildFailure(ctx, gateway, file)
	}()
	touch := func(offset time.Duration) {
		require.NoError(t, os.WriteFile(file, []byte("fail"), 0o644))
		at := time.Now().Add(offset)
		require.NoError(t, os.Chtimes(file, at, at))
	}
	count := func() int {
		mu.Lock()
		defer mu.Unlock()
		return len(posts)
	}
	touch(0)
	require.Eventually(t, func() bool { return count() == 1 }, 2*time.Second, 5*time.Millisecond,
		"the first touch fails the child")
	touch(time.Second)
	require.Eventually(t, func() bool { return count() == 2 }, 2*time.Second, 5*time.Millisecond,
		"a second touch fails the child again for the next page load")
	cancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("the watcher outlived its context")
	}
	mu.Lock()
	defer mu.Unlock()
	require.Len(t, posts, 2)
	want := postRecord{
		method: http.MethodPost,
		path:   "/api/sessions/" + PanelFailed + "/prompt",
		auth:   "Bearer tok",
		prompt: "Read the grammar file",
	}
	require.Equal(t, want, posts[0])
	require.Equal(t, want, posts[1])
}

// TestPostM6ChildFailureReportsARefusal keeps a gateway that turns the prompt
// down visible instead of silent.
func TestPostM6ChildFailureReportsARefusal(t *testing.T) {
	t.Parallel()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer server.Close()
	err := PostM6ChildFailure(t.Context(), server.URL, "tok")
	require.Error(t, err)
	require.Contains(t, err.Error(), "500")
}

// TestRefreshM6RunsKeepsFinishedRunsInsideTheGrace pins R30: the registry
// drops a finished run two minutes after it finished, and the fake has to
// outlive that. The refresh keeps each finished run's seeded duration, so the
// elapsed time the row shows does not depend on when the page opens.
func TestRefreshM6RunsKeepsFinishedRunsInsideTheGrace(t *testing.T) {
	t.Parallel()
	f := NewFake()
	dir := t.TempDir()
	require.NoError(t, SeedM6(f, dir, time.Unix(1_800_000_000, 0)))
	path := filepath.Join(dir, "agents.json")

	// Two and a half minutes on, the registry would drop both finished runs.
	ageFinishedRuns(t, path, 150*time.Second)
	require.Empty(t, finishedRuns(agentrun.Load(path)), "the aged runs are pruned")

	// A refused prompt records a run that finished as it started; the
	// seeded duration covers it.
	var file runFile
	data, err := os.ReadFile(path)
	require.NoError(t, err)
	require.NoError(t, json.Unmarshal(data, &file))
	for i, run := range file.Runs {
		if run.ID == "m6-done" {
			file.Runs[i].StartedAt = run.FinishedAt.Add(-200 * time.Millisecond)
		}
	}
	data, err = json.Marshal(file)
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(path, data, 0o644))

	now := time.Now()
	require.NoError(t, RefreshM6Runs(dir, now))
	runs := agentrun.Load(path)
	require.Len(t, runs, 5)
	for _, run := range runs {
		if run.Status == agentrun.StatusRunning {
			continue
		}
		require.WithinDuration(t, now.Add(-5*time.Second), run.FinishedAt, time.Second, run.ID)
		require.Equal(t, 15*time.Second, run.FinishedAt.Sub(run.StartedAt), run.ID)
	}
}

// TestKeepM6RunsFreshRefreshesOnEveryTick drives the ticker with a short
// interval rather than waiting out the fake's thirty seconds.
func TestKeepM6RunsFreshRefreshesOnEveryTick(t *testing.T) {
	t.Parallel()
	f := NewFake()
	dir := t.TempDir()
	require.NoError(t, SeedM6(f, dir, time.Unix(1_800_000_000, 0)))
	path := filepath.Join(dir, "agents.json")
	ageFinishedRuns(t, path, 150*time.Second)

	ctx, cancel := context.WithCancel(t.Context())
	stopped := make(chan struct{})
	// The refresher must stop writing before TempDir's cleanup removes the
	// directory, or the cleanup finds a file written after it started.
	t.Cleanup(func() {
		cancel()
		<-stopped
	})
	go func() {
		defer close(stopped)
		KeepM6RunsFresh(ctx, dir, 20*time.Millisecond)
	}()
	require.Eventually(t, func() bool {
		return len(finishedRuns(agentrun.Load(path))) == 2
	}, 2*time.Second, 10*time.Millisecond)
}

// testGateway is a gateway's two addresses without a gateway.
type testGateway struct{ url, launch string }

func (g testGateway) URL() string       { return g.url }
func (g testGateway) LaunchURL() string { return g.launch }

// postRecord is one prompt the watcher sent.
type postRecord struct{ method, path, auth, prompt string }

// ageFinishedRuns rewinds the finished runs' window, as wall-clock time would.
func ageFinishedRuns(t *testing.T, path string, by time.Duration) {
	t.Helper()
	var file runFile
	data, err := os.ReadFile(path)
	require.NoError(t, err)
	require.NoError(t, json.Unmarshal(data, &file))
	for i, run := range file.Runs {
		if run.Status == agentrun.StatusRunning {
			continue
		}
		file.Runs[i].StartedAt = run.StartedAt.Add(-by)
		file.Runs[i].FinishedAt = run.FinishedAt.Add(-by)
	}
	data, err = json.Marshal(file)
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(path, data, 0o644))
}

// finishedRuns answers the runs that are no longer running.
func finishedRuns(runs []agentrun.Run) []agentrun.Run {
	var out []agentrun.Run
	for _, run := range runs {
		if run.Status != agentrun.StatusRunning {
			out = append(out, run)
		}
	}
	return out
}
