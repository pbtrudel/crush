package callback

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestLoopbackOnly(t *testing.T) {
	t.Parallel()

	next := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	handler := LoopbackOnly(next)

	cases := []struct {
		host string
		code int
	}{
		{"localhost:1455", http.StatusOK},
		{"127.0.0.1:1455", http.StatusOK},
		{"127.0.0.5:1455", http.StatusOK},
		{"[::1]:1455", http.StatusOK},
		{"evil.example.com:1455", http.StatusForbidden},
		{"attacker.test", http.StatusForbidden},
		{"192.168.1.10:1455", http.StatusForbidden},
		{"0.0.0.0:1455", http.StatusForbidden},
		{"", http.StatusForbidden},
	}
	for _, tc := range cases {
		rec := httptest.NewRecorder()
		req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/auth/callback", nil)
		req.Host = tc.host
		handler.ServeHTTP(rec, req)
		require.Equal(t, tc.code, rec.Code, "host %q", tc.host)
	}
}
