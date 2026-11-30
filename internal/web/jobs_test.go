package web

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/charmbracelet/crush/internal/session"
	"github.com/charmbracelet/crush/internal/shell"
	"github.com/charmbracelet/crush/internal/web/webtest"
	"github.com/charmbracelet/crush/internal/workspace"
	"github.com/stretchr/testify/require"
)

// startTestWorkspace starts a gateway over ws, for the tests that need a
// workspace other than the fake startTest builds.
func startTestWorkspace(t *testing.T, ws workspace.Workspace) *Gateway {
	t.Helper()
	g, err := Start(t.Context(), Options{
		Workspace:          ws,
		DockerMCPAvailable: func() bool { return false },
	})
	require.NoError(t, err)
	// t.Context is already cancelled when cleanups run, which would make
	// Shutdown return without draining.
	t.Cleanup(func() { _ = g.Shutdown(context.Background()) })
	return g
}

// jobsFixture starts a gateway whose fake holds four jobs: one of s1, one
// of a subagent of s1, one of s2 and one with no session.
func jobsFixture(t *testing.T) (*Gateway, *webtest.Fake) {
	t.Helper()
	g, fake := startTest(t)
	at := time.Unix(1_800_000_000, 0)
	fake.AddSession(session.Session{ID: "s2", Title: "Other"})
	fake.AddSession(session.Session{ID: "s1-child", ParentSessionID: "s1", Title: "Sub"})
	fake.SetJob(shell.BackgroundShellInfo{ID: "A", Command: "npm run dev", SessionID: "s1", StartedAt: at}, "listening on 5173\n", "")
	fake.SetJob(shell.BackgroundShellInfo{
		ID: "B", Command: "go test ./...", Description: "tests", SessionID: "s1-child",
		StartedAt: at.Add(time.Second), CompletedAt: at.Add(5 * time.Second), Done: true, ExitCode: 2,
	}, "FAIL\n", "exit status 2\n")
	fake.SetJob(shell.BackgroundShellInfo{ID: "C", Command: "sleep 99", SessionID: "s2", StartedAt: at}, "", "")
	fake.SetJob(shell.BackgroundShellInfo{ID: "D", Command: "orphan", StartedAt: at}, "", "")
	return g, fake
}

func listJobs(t *testing.T, g *Gateway, c *http.Client, sid string) (int, jobList) {
	t.Helper()
	rsp, body := doJSON(t, c, http.MethodGet, g.URL()+"/api/sessions/"+sid+"/jobs", "")
	rsp.Body.Close()
	var list jobList
	if rsp.StatusCode == http.StatusOK {
		require.NoError(t, json.Unmarshal(body, &list))
	}
	return rsp.StatusCode, list
}

func TestJobsListOnlyTheSessionsOwn(t *testing.T) {
	t.Parallel()
	g, _ := jobsFixture(t)
	c := authedClient(t, g)

	status, list := listJobs(t, g, c, "s1")
	require.Equal(t, http.StatusOK, status)
	require.True(t, list.Available)
	require.Equal(t, []jobInfo{
		{
			ID: "B", Command: "go test ./...", Description: "tests", SessionID: "s1-child",
			StartedAt: 1_800_000_001, FinishedAt: 1_800_000_005, Done: true, ExitCode: 2,
		},
		{ID: "A", Command: "npm run dev", SessionID: "s1", StartedAt: 1_800_000_000},
	}, list.Jobs, "the session's own and its subagents', newest first")

	status, list = listJobs(t, g, c, "s2")
	require.Equal(t, http.StatusOK, status)
	require.Len(t, list.Jobs, 1)
	require.Equal(t, "C", list.Jobs[0].ID)

	status, _ = listJobs(t, g, c, "missing")
	require.Equal(t, http.StatusNotFound, status)
}

// TestJobsWithoutASessionAreNeverListed pins the carry from the Task 1
// review: a foreground command still inside its window has no session yet,
// so it belongs to no conversation and no list shows it.
func TestJobsWithoutASessionAreNeverListed(t *testing.T) {
	t.Parallel()
	g, _ := jobsFixture(t)
	c := authedClient(t, g)
	for _, sid := range []string{"s1", "s2"} {
		status, list := listJobs(t, g, c, sid)
		require.Equal(t, http.StatusOK, status)
		for _, job := range list.Jobs {
			require.NotEqual(t, "D", job.ID, "session %s lists the session-less job", sid)
			require.NotEmpty(t, job.SessionID, "session %s lists a job of no session", sid)
		}
	}
	rsp, body := doJSON(t, c, http.MethodPost, g.URL()+"/api/sessions/s1/jobs/D/kill", "")
	rsp.Body.Close()
	require.Equal(t, http.StatusNotFound, rsp.StatusCode, "a session-less job cannot be stopped under a session")
	require.Contains(t, string(body), "unknown_job")
}

func TestJobsRefuseAnotherSessionsJob(t *testing.T) {
	t.Parallel()
	g, fake := jobsFixture(t)
	c := authedClient(t, g)
	for _, target := range []string{
		"/api/sessions/s1/jobs/C/output",
		"/api/sessions/s1/jobs/D/output",
		"/api/sessions/s1/jobs/nope/output",
	} {
		rsp, body := doJSON(t, c, http.MethodGet, g.URL()+target, "")
		rsp.Body.Close()
		require.Equal(t, http.StatusNotFound, rsp.StatusCode, target)
		require.Contains(t, string(body), "unknown_job", target)
	}
	rsp, body := doJSON(t, c, http.MethodPost, g.URL()+"/api/sessions/s1/jobs/C/kill", "")
	rsp.Body.Close()
	require.Equal(t, http.StatusNotFound, rsp.StatusCode)
	require.Contains(t, string(body), "unknown_job")
	require.NotContains(t, fake.CallLog(), "KillBackgroundJob:C", "another session's job is never touched")
}

func TestJobOutputAnswersTheJobsText(t *testing.T) {
	t.Parallel()
	g, _ := jobsFixture(t)
	c := authedClient(t, g)
	rsp, body := doJSON(t, c, http.MethodGet, g.URL()+"/api/sessions/s1/jobs/B/output", "")
	rsp.Body.Close()
	require.Equal(t, http.StatusOK, rsp.StatusCode)
	require.JSONEq(t, `{"output":"FAIL\n\n[stderr]\nexit status 2\n","truncated":false,"done":true}`, string(body))
}

// TestJobOutputReadsDoneAfterTheText pins the Task 2 review fold-in: the
// done flag is read after the output, so a job that finishes between the
// two reads still answers done with the text that read left.
func TestJobOutputReadsDoneAfterTheText(t *testing.T) {
	t.Parallel()
	g, fake := jobsFixture(t)
	at := time.Unix(1_800_000_000, 0)
	fake.SetJob(shell.BackgroundShellInfo{ID: "E", Command: "make", SessionID: "s1", StartedAt: at}, "running\n", "")
	fake.OnJobOutput = func() {
		fake.SetJob(shell.BackgroundShellInfo{
			ID: "E", Command: "make", SessionID: "s1", StartedAt: at,
			CompletedAt: at.Add(2 * time.Second), Done: true, ExitCode: 1,
		}, "running\n", "")
	}
	c := authedClient(t, g)
	rsp, body := doJSON(t, c, http.MethodGet, g.URL()+"/api/sessions/s1/jobs/E/output", "")
	rsp.Body.Close()
	require.Equal(t, http.StatusOK, rsp.StatusCode)
	require.JSONEq(t, `{"output":"running\n","truncated":false,"done":true}`, string(body))
}

// TestJobOutputReadsDoneWhenTheJobVanishes pins the reaped case: a job the
// manager drops between the output read and the state read was stopped or
// pruned after it ended, so its output answers done, never a stale false.
func TestJobOutputReadsDoneWhenTheJobVanishes(t *testing.T) {
	t.Parallel()
	g, fake := jobsFixture(t)
	at := time.Unix(1_800_000_000, 0)
	fake.SetJob(shell.BackgroundShellInfo{ID: "F", Command: "make", SessionID: "s1", StartedAt: at}, "last words\n", "")
	fake.OnJobOutput = func() { _ = fake.KillBackgroundJob(context.Background(), "F") }
	c := authedClient(t, g)
	rsp, body := doJSON(t, c, http.MethodGet, g.URL()+"/api/sessions/s1/jobs/F/output", "")
	rsp.Body.Close()
	require.Equal(t, http.StatusOK, rsp.StatusCode)
	require.JSONEq(t, `{"output":"last words\n","truncated":false,"done":true}`, string(body))
}

// TestJobsRefuseAnUnknownSession pins the other Task 2 review fold-in: a
// session the store cannot read answers unknown_session on every jobs
// route, the same as the list does, and the job is never touched.
func TestJobsRefuseAnUnknownSession(t *testing.T) {
	t.Parallel()
	g, fake := jobsFixture(t)
	c := authedClient(t, g)

	status, _ := listJobs(t, g, c, "missing")
	require.Equal(t, http.StatusNotFound, status)

	rsp, body := doJSON(t, c, http.MethodGet, g.URL()+"/api/sessions/missing/jobs/A/output", "")
	rsp.Body.Close()
	require.Equal(t, http.StatusNotFound, rsp.StatusCode)
	require.Contains(t, string(body), "unknown_session")
	require.NotContains(t, string(body), `"output"`, "another session's output never reaches the tab")

	rsp, body = doJSON(t, c, http.MethodPost, g.URL()+"/api/sessions/missing/jobs/A/kill", "")
	rsp.Body.Close()
	require.Equal(t, http.StatusNotFound, rsp.StatusCode)
	require.Contains(t, string(body), "unknown_session")
	require.NotContains(t, fake.CallLog(), "KillBackgroundJob:A", "an unknown session never reaches a job")
}

func TestJobOutputKeepsTheTailOnARuneBoundary(t *testing.T) {
	t.Parallel()
	text, truncated := jobOutputText("out", "")
	require.Equal(t, "out", text)
	require.False(t, truncated)
	text, _ = jobOutputText("", "boom")
	require.Equal(t, "[stderr]\nboom", text)
	text, _ = jobOutputText("out\n", "err")
	require.Equal(t, "out\n\n[stderr]\nerr", text)

	// "a" then two-byte runes: the plain cut would land on the second byte
	// of the first rune, which must move forward to the next rune start.
	long := "a" + strings.Repeat("é", maxJobOutput/2) + "b"
	text, truncated = jobOutputText(long, "")
	require.True(t, truncated)
	require.True(t, utf8.ValidString(text))
	require.True(t, strings.HasSuffix(text, "éb"))
	require.LessOrEqual(t, len(text), maxJobOutput)
}

func TestJobKillAnswersEachOutcome(t *testing.T) {
	t.Parallel()
	g, fake := jobsFixture(t)
	c := authedClient(t, g)
	kill := func(id string) (int, string) {
		rsp, body := doJSON(t, c, http.MethodPost, g.URL()+"/api/sessions/s1/jobs/"+id+"/kill", "")
		rsp.Body.Close()
		return rsp.StatusCode, string(body)
	}

	status, _ := kill("A")
	require.Equal(t, http.StatusNoContent, status)
	require.Contains(t, fake.CallLog(), "KillBackgroundJob:A")
	_, list := listJobs(t, g, c, "s1")
	require.Len(t, list.Jobs, 1, "a stopped job leaves the list")

	status, body := kill("A")
	require.Equal(t, http.StatusNotFound, status, "a job already gone answers 404")
	require.Contains(t, body, "unknown_job")

	fake.SetKillErr(errors.New("kill signal sent, process may still be exiting"))
	status, body = kill("B")
	require.Equal(t, http.StatusAccepted, status)
	require.JSONEq(t, `{"stopping":true}`, body)
}

// noJobs hides the fake's jobs capability: only the Workspace methods are
// promoted through the embedded interface, as for a client/server
// workspace.
type noJobs struct{ workspace.Workspace }

func TestJobsAnswerUnavailableWithoutTheCapability(t *testing.T) {
	t.Parallel()
	fake := webtest.NewFake()
	fake.SetJob(shell.BackgroundShellInfo{ID: "A", SessionID: "s1"}, "", "")
	g := startTestWorkspace(t, noJobs{fake})
	c := authedClient(t, g)

	rsp, body := doJSON(t, c, http.MethodGet, g.URL()+"/api/sessions/s1/jobs", "")
	rsp.Body.Close()
	require.Equal(t, http.StatusOK, rsp.StatusCode)
	require.JSONEq(t, `{"available":false,"jobs":[]}`, string(body))
	rsp, _ = doJSON(t, c, http.MethodGet, g.URL()+"/api/sessions/s1/jobs/A/output", "")
	rsp.Body.Close()
	require.Equal(t, http.StatusNotFound, rsp.StatusCode)
	rsp, _ = doJSON(t, c, http.MethodPost, g.URL()+"/api/sessions/s1/jobs/A/kill", "")
	rsp.Body.Close()
	require.Equal(t, http.StatusNotFound, rsp.StatusCode)
}

// TestJobsCapabilityReachesTheGatewayInProcess pins the production wiring:
// cmd/root.go builds the concrete *workspace.AppWorkspace and hands it to
// web.NewController, which passes that same value to Start, so the
// gateway's jobSource assertion sees the in-process workspace and never a
// wrapper.
func TestJobsCapabilityReachesTheGatewayInProcess(t *testing.T) {
	t.Parallel()
	inProcess := workspace.NewAppWorkspace(nil, nil)
	require.Implements(t, (*jobSource)(nil), inProcess, "the in-process workspace answers the jobs routes")
	require.Same(t, workspace.Workspace(inProcess), NewController(inProcess).ws,
		"the controller starts the gateway with the workspace the terminal built")

	_, ok := any((*workspace.ClientWorkspace)(nil)).(jobSource)
	require.False(t, ok, "a client/server workspace runs its jobs in the server")

	g, fake := startTest(t)
	require.Same(t, fake, g.ws, "Start keeps the workspace it is handed, so the capability survives")
}

// TestJobStampsWholeSecondsNeverBackwards pins the wire contract of the
// timestamps: they are Unix seconds cut to whole seconds, so a job that
// starts and finishes inside one second gets equal stamps and a tab that
// subtracts them never reads a negative duration.
func TestJobStampsWholeSecondsNeverBackwards(t *testing.T) {
	t.Parallel()
	at := time.Unix(1_800_000_000, 0)
	info := jobInfoFrom(shell.BackgroundShellInfo{
		ID: "A", SessionID: "s1", Done: true,
		StartedAt:   at.Add(900 * time.Millisecond),
		CompletedAt: at.Add(950 * time.Millisecond),
	})
	require.Equal(t, int64(1_800_000_000), info.StartedAt)
	require.Equal(t, int64(1_800_000_000), info.FinishedAt)
	require.GreaterOrEqual(t, info.FinishedAt, info.StartedAt)
}

// countingSessions counts GetSession reads per session ID, so a read of a
// session a test did not name cannot change the number it asserts.
type countingSessions struct {
	*webtest.Fake
	mu    sync.Mutex
	count map[string]int
}

func (c *countingSessions) GetSession(ctx context.Context, id string) (session.Session, error) {
	c.mu.Lock()
	c.count[id]++
	c.mu.Unlock()
	return c.Fake.GetSession(ctx, id)
}

// reads reports how often GetSession answered id.
func (c *countingSessions) reads(id string) int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.count[id]
}

// TestJobsResolveEachSessionOncePerRequest pins Ruling R6d: three jobs of
// a session the store cannot find cost one failed walk, not three. It
// counts reads per session ID, so a read of any other session cannot
// flake it.
func TestJobsResolveEachSessionOncePerRequest(t *testing.T) {
	t.Parallel()
	fake := webtest.NewFake()
	ws := &countingSessions{Fake: fake, count: map[string]int{}}
	g := startTestWorkspace(t, ws)
	c := authedClient(t, g)
	at := time.Unix(1_800_000_000, 0)
	for _, id := range []string{"G1", "G2", "G3"} {
		fake.SetJob(shell.BackgroundShellInfo{ID: id, Command: "sleep 9", SessionID: "ghost", StartedAt: at}, "", "")
	}
	status, list := listJobs(t, g, c, "s1")
	require.Equal(t, http.StatusOK, status)
	require.Empty(t, list.Jobs, "a job whose session cannot be read belongs to nobody")
	require.Equal(t, 1, ws.reads("s1"), "one read for s1 itself")
	require.Equal(t, 1, ws.reads("ghost"), "one failed walk for ghost, not one per job")
}
