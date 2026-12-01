package lsp

import (
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/charmbracelet/crush/internal/csync"
	powernapconfig "github.com/charmbracelet/x/powernap/pkg/config"
	"github.com/stretchr/testify/require"
)

func TestUnavailableBackoff(t *testing.T) {
	t.Parallel()

	base := time.Date(2026, 3, 26, 0, 0, 0, 0, time.UTC)
	now := base

	manager := &Manager{
		unavailable: csync.NewMap[string, time.Time](),
		now:         func() time.Time { return now },
	}

	require.False(t, manager.recentlyUnavailable("gopls"))

	manager.markUnavailable("gopls")
	require.True(t, manager.recentlyUnavailable("gopls"))

	now = now.Add(unavailableRetryDelay + time.Second)
	require.False(t, manager.recentlyUnavailable("gopls"))
	_, exists := manager.unavailable.Get("gopls")
	require.False(t, exists)

	manager.markUnavailable("gopls")
	manager.clearUnavailable("gopls")
	require.False(t, manager.recentlyUnavailable("gopls"))
}

func TestCanAutoStartFiltersBeforeLookingUpCommand(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		server  *powernapconfig.ServerConfig
		want    bool
		lookups int
	}{
		{
			name: "unhandled file type",
			server: &powernapconfig.ServerConfig{
				Command:   "typescript-language-server",
				FileTypes: []string{"typescript"},
			},
		},
		{
			name: "generic command",
			server: &powernapconfig.ServerConfig{
				Command:   "node",
				FileTypes: []string{"go"},
			},
		},
		{
			name: "handled file type",
			server: &powernapconfig.ServerConfig{
				Command:   "gopls",
				FileTypes: []string{"go"},
			},
			want:    true,
			lookups: 1,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			lookups := 0
			manager := &Manager{
				unavailable: csync.NewMap[string, time.Time](),
				now:         time.Now,
				lookPath: func(string) (string, error) {
					lookups++
					return "/usr/local/bin/gopls", nil
				},
			}

			got := manager.canAutoStart("test", "main.go", t.TempDir(), tt.server)

			require.Equal(t, tt.want, got)
			require.Equal(t, tt.lookups, lookups)
		})
	}
}

func TestCanAutoStartCachesMissingCommand(t *testing.T) {
	t.Parallel()

	lookups := 0
	manager := &Manager{
		unavailable: csync.NewMap[string, time.Time](),
		now:         time.Now,
		lookPath: func(string) (string, error) {
			lookups++
			return "", errors.New("not found")
		},
	}
	server := &powernapconfig.ServerConfig{
		Command:   "gopls",
		FileTypes: []string{"go"},
	}

	require.False(t, manager.canAutoStart("gopls", "main.go", t.TempDir(), server))
	require.False(t, manager.canAutoStart("gopls", "main.go", t.TempDir(), server))
	require.Equal(t, 1, lookups)
}

// TestReserveClientCreatesOneClientForConcurrentStarts pins that a burst of
// starts for the same server spawns one client: the loser of the race must
// share the reserved client instead of replacing it, which would leave its
// process running with nothing pointing at it.
func TestReserveClientCreatesOneClientForConcurrentStarts(t *testing.T) {
	t.Parallel()

	manager := &Manager{clients: csync.NewMap[string, *Client]()}

	var creations atomic.Int32
	const starts = 8
	type result struct {
		client   *Client
		reserved bool
		err      error
	}
	results := make([]result, starts)
	var wg sync.WaitGroup
	for i := range starts {
		wg.Go(func() {
			results[i].client, results[i].reserved, results[i].err = manager.reserveClient("gopls", func() (*Client, error) {
				// Widen the window a process spawn leaves open.
				time.Sleep(10 * time.Millisecond)
				creations.Add(1)
				return NewForTest("gopls"), nil
			})
		})
	}
	wg.Wait()

	require.Equal(t, int32(1), creations.Load(), "concurrent starts must create one client, not one each")
	stored, ok := manager.clients.Get("gopls")
	require.True(t, ok, "the created client must be stored under its name")
	created := 0
	for _, r := range results {
		require.NoError(t, r.err)
		require.Same(t, stored, r.client, "every caller must get the reserved client")
		if !r.reserved {
			created++
		}
	}
	require.Equal(t, 1, created, "exactly one caller creates the client")
}

// TestReserveClientReusesARunningClient pins that a start after the client
// is up creates nothing at all.
func TestReserveClientReusesARunningClient(t *testing.T) {
	t.Parallel()

	manager := &Manager{clients: csync.NewMap[string, *Client]()}
	running := NewForTest("gopls")
	running.SetServerState(StateReady)
	manager.clients.Set("gopls", running)

	client, reserved, err := manager.reserveClient("gopls", func() (*Client, error) {
		return nil, errors.New("must not create another client")
	})
	require.NoError(t, err)
	require.True(t, reserved)
	require.Same(t, running, client)
}
