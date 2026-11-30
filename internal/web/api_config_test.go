package web

import (
	"context"
	"errors"
	"io"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/charmbracelet/crush/internal/config"
	"github.com/charmbracelet/crush/internal/web/webtest"
	"github.com/stretchr/testify/require"
)

func TestConfigGetAnswersAgentTeams(t *testing.T) {
	t.Parallel()
	fake := webtest.NewFake()
	off := false
	fake.Cfg = &config.Config{Options: &config.Options{AgentTeams: &off}}
	g, err := Start(t.Context(), Options{Workspace: fake})
	require.NoError(t, err)
	t.Cleanup(func() { _ = g.Shutdown(context.Background()) })
	rsp, body := doJSON(t, authedClient(t, g), http.MethodGet, g.URL()+"/api/config", "")
	rsp.Body.Close()
	require.Equal(t, http.StatusOK, rsp.StatusCode)
	require.JSONEq(t, `{"agent_teams":false,"project_needs_init":false}`, string(body))
}

// readConfig returns the body a GET /api/config answers.
// getConfig answers one config request's status, body and error. A test that
// makes its requests in parallel collects them here and asserts after the
// wait, so no require runs in a goroutine.
func getConfig(t *testing.T, c *http.Client, g *Gateway) (int, string, error) {
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, g.URL()+"/api/config", nil)
	if err != nil {
		return 0, "", err
	}
	rsp, err := c.Do(req)
	if err != nil {
		return 0, "", err
	}
	defer rsp.Body.Close()
	body, err := io.ReadAll(rsp.Body)
	return rsp.StatusCode, string(body), err
}

func readConfig(t *testing.T, c *http.Client, g *Gateway) string {
	t.Helper()
	rsp, body := doJSON(t, c, http.MethodGet, g.URL()+"/api/config", "")
	rsp.Body.Close()
	require.Equal(t, http.StatusOK, rsp.StatusCode)
	return string(body)
}

// TestConfigGetAnswersProjectInit pins Ruling R14: the key is present only
// when the read answered. A failed read hides the hint, never the page: the
// button still works and the terminal decides.
func TestConfigGetAnswersProjectInit(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	c := authedClient(t, g)
	fake.SetProjectNeedsInit(true, nil)
	require.JSONEq(t, `{"agent_teams":false,"project_needs_init":true}`, readConfig(t, c, g))
	fake.SetProjectNeedsInit(false, nil)
	require.JSONEq(t, `{"agent_teams":false,"project_needs_init":false}`, readConfig(t, c, g),
		"a false the read really said is sent")
	fake.SetProjectNeedsInit(true, errors.New("stat failed"))
	require.JSONEq(t, `{"agent_teams":false}`, readConfig(t, c, g),
		"an unknown answer is left out")
}

// TestConfigGetSharesOneProjectRead pins the single-flight rule: while a
// read is in flight, every request waits on that same read instead of
// starting another, so a stalled stat leaves one goroutine behind, not one
// per request.
func TestConfigGetSharesOneProjectRead(t *testing.T) {
	t.Parallel()
	const timeout = 50 * time.Millisecond
	fake := webtest.NewFake()
	fake.SetProjectNeedsInit(true, nil)
	release := fake.HoldProjectNeedsInit()
	t.Cleanup(release)
	g, err := Start(t.Context(), Options{
		Workspace:          fake,
		DockerMCPAvailable: func() bool { return false },
		projectInitTimeout: timeout,
	})
	require.NoError(t, err)
	t.Cleanup(func() { _ = g.Shutdown(context.Background()) })
	c := authedClient(t, g)

	// The requests run in goroutines, so each keeps its status, body and
	// error and nothing asserts off the test goroutine: a require there
	// would call FailNow from a goroutine that is not the test's.
	var wg sync.WaitGroup
	statuses := make([]int, 8)
	bodies := make([]string, 8)
	errs := make([]error, 8)
	for i := range bodies {
		wg.Go(func() {
			statuses[i], bodies[i], errs[i] = getConfig(t, c, g)
		})
	}
	wg.Wait()
	require.Equal(t, 1, fake.ProjectNeedsInitCalls(), "one read serves every request")
	for i := range bodies {
		require.NoError(t, errs[i])
		require.Equal(t, http.StatusOK, statuses[i])
		require.JSONEq(t, `{"agent_teams":false}`, bodies[i], "a held read answers unknown, not false")
	}

	// The read that answered leaves the slot, so the next request reads
	// again rather than reusing the first answer for the gateway's life.
	release()
	require.Eventually(t, func() bool {
		g.projectMu.Lock()
		defer g.projectMu.Unlock()
		return g.projectRead == nil
	}, time.Second, 5*time.Millisecond)
	require.JSONEq(t, `{"agent_teams":false,"project_needs_init":true}`, readConfig(t, c, g))
	require.Equal(t, 2, fake.ProjectNeedsInitCalls())
}

// TestConfigGetDoesNotWaitOnASlowProjectRead pins Ruling R11: a project
// read that hangs (a stat on a dead network mount) costs the page its hint,
// never the page.
func TestConfigGetDoesNotWaitOnASlowProjectRead(t *testing.T) {
	t.Parallel()
	const timeout = 50 * time.Millisecond
	fake := webtest.NewFake()
	fake.SetProjectNeedsInit(true, nil)
	release := fake.HoldProjectNeedsInit()
	t.Cleanup(release)
	g, err := Start(t.Context(), Options{
		Workspace:          fake,
		DockerMCPAvailable: func() bool { return false },
		projectInitTimeout: timeout,
	})
	require.NoError(t, err)
	t.Cleanup(func() { _ = g.Shutdown(context.Background()) })

	started := time.Now()
	body := readConfig(t, authedClient(t, g), g)
	require.JSONEq(t, `{"agent_teams":false}`, body, "a read that ran out of time is left out")
	require.Less(t, time.Since(started), timeout+time.Second)
	require.Equal(t, 2*time.Second, projectInitTimeout, "the production deadline is 2 s, whatever a test overrides")
}

// TestConfigWriteRoutesAreGone pins the M0 removal of the display write
// routes: a cached tab gets a 404, not the old key_not_allowed error.
func TestConfigWriteRoutesAreGone(t *testing.T) {
	t.Parallel()
	g, _ := startTest(t)
	c := authedClient(t, g)
	for _, path := range []string{"/api/config/set", "/api/config/remove"} {
		rsp, body := doJSON(t, c, http.MethodPost, g.URL()+path,
			`{"key":"options.web_display.theme","value":"solid"}`)
		rsp.Body.Close()
		require.Equal(t, http.StatusNotFound, rsp.StatusCode, path)
		require.NotContains(t, string(body), "key_not_allowed", path)
	}
}
