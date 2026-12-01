package cmd

import (
	"testing"

	"github.com/charmbracelet/crush/internal/session"
	"github.com/stretchr/testify/require"
)

// TestMatchSessionsByHashPrefix guards the prefix lookup shared by every
// command that accepts a session ID from `crush session list`.
func TestMatchSessionsByHashPrefix(t *testing.T) {
	t.Parallel()

	sessions := []session.Session{{ID: "alpha"}, {ID: "beta"}, {ID: "gamma"}}
	byID := func(s session.Session) string { return s.ID }

	matches := matchSessionsByHashPrefix(session.HashID("beta"), sessions, byID)
	require.Len(t, matches, 1)
	require.Equal(t, "beta", matches[0].ID)

	matches = matchSessionsByHashPrefix(session.HashID("beta")[:4], sessions, byID)
	require.Len(t, matches, 1)
	require.Equal(t, "beta", matches[0].ID)

	require.Empty(t, matchSessionsByHashPrefix("zzzzzz", sessions, byID))

	// An empty prefix matches every session, which callers report as
	// ambiguous.
	require.Len(t, matchSessionsByHashPrefix("", sessions, byID), len(sessions))
}
