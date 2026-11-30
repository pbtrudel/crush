package web

import (
	"context"
	"errors"
	"net/http"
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

func TestConfigGetAnswersProjectInit(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	c := authedClient(t, g)
	read := func() string {
		rsp, body := doJSON(t, c, http.MethodGet, g.URL()+"/api/config", "")
		rsp.Body.Close()
		require.Equal(t, http.StatusOK, rsp.StatusCode)
		return string(body)
	}
	fake.SetProjectNeedsInit(true, nil)
	require.JSONEq(t, `{"agent_teams":false,"project_needs_init":true}`, read())
	// A failed read hides the hint, never the page: the button still
	// works and the terminal decides.
	fake.SetProjectNeedsInit(true, errors.New("stat failed"))
	require.JSONEq(t, `{"agent_teams":false,"project_needs_init":false}`, read())
}

// TestConfigGetDoesNotWaitOnASlowProjectRead pins Ruling R11: a project
// read that hangs (a stat on a dead network mount) costs the page its
// hint after 2 s, never the page.
func TestConfigGetDoesNotWaitOnASlowProjectRead(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	c := authedClient(t, g)
	fake.SetProjectNeedsInit(true, nil)
	release := fake.HoldProjectNeedsInit()
	t.Cleanup(release)
	started := time.Now()
	rsp, body := doJSON(t, c, http.MethodGet, g.URL()+"/api/config", "")
	rsp.Body.Close()
	require.Equal(t, http.StatusOK, rsp.StatusCode)
	require.JSONEq(t, `{"agent_teams":false,"project_needs_init":false}`, string(body))
	require.Less(t, time.Since(started), projectInitTimeout+time.Second)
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
