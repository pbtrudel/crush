package server

import (
	"errors"
	"net"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// TestListenRefusesNonLoopbackTCP pins that the unauthenticated API is
// never served on an interface the whole network can reach.
func TestListenRefusesNonLoopbackTCP(t *testing.T) {
	t.Parallel()

	for _, addr := range []string{
		"0.0.0.0:8080",
		":8080",
		"192.168.1.10:8080",
		"devbox.example:8080",
		"[::]:8080",
	} {
		srv := NewServer(nil, "tcp", addr)
		err := srv.ListenAndServe()
		require.Error(t, err, "address %q must be refused", addr)
		require.Contains(t, err.Error(), "loopback", "address %q", addr)
	}
}

// TestListenAcceptsLoopbackTCP proves the refusal does not close the door
// on the loopback addresses clients and containers actually use.
func TestListenAcceptsLoopbackTCP(t *testing.T) {
	t.Parallel()

	for _, addr := range []string{"127.0.0.1:0", "localhost:0", "[::1]:0"} {
		srv := NewServer(nil, "tcp", addr)
		require.NoError(t, CheckListenAddress("tcp", addr), "address %q", addr)
		srv.Close()
	}

	// A Unix socket path has no interface to expose and is left alone.
	require.NoError(t, CheckListenAddress("unix", "/tmp/crush-test.sock"))
}

// TestListenRefusesAbstractUnixSocket pins that a Linux abstract socket (a
// name starting with '@') is refused: it has no file to chmod, so any local
// process can reach the unauthenticated API.
func TestListenRefusesAbstractUnixSocket(t *testing.T) {
	t.Parallel()

	for _, network := range []string{"unix", "unixpacket"} {
		err := CheckListenAddress(network, "@crush-test")
		require.Error(t, err, network)
		require.Contains(t, err.Error(), "abstract", network)
	}
	// A path socket is unaffected.
	require.NoError(t, CheckListenAddress("unix", "/tmp/crush-test.sock"))
}

// TestServerSetsReadHeaderTimeout keeps a stalled client from holding a
// connection open for good.
func TestServerSetsReadHeaderTimeout(t *testing.T) {
	t.Parallel()

	srv := NewServer(nil, "tcp", "127.0.0.1:0")
	t.Cleanup(func() { srv.Close() })
	require.Equal(t, 10*time.Second, srv.h.ReadHeaderTimeout)
}

// TestListenRefusesNonLoopbackSocketFamilies pins that the tcp4 and tcp6
// network names are covered too. They reach the same sockets as tcp, so a
// check keyed on the exact string "tcp" let them bind every interface.
func TestListenRefusesNonLoopbackSocketFamilies(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ network, addr string }{
		{"tcp4", "0.0.0.0:8080"},
		{"tcp4", ":8080"},
		{"tcp4", "192.168.1.10:8080"},
		{"tcp6", "[::]:8080"},
		{"tcp6", "2001:db8::1:8080"},
	} {
		// The gate itself is checked rather than ListenAndServe: a
		// regression here would bind and then block, hanging the test
		// instead of failing it.
		err := CheckListenAddress(tc.network, tc.addr)
		require.Error(t, err, "%s %q must be refused", tc.network, tc.addr)
		require.Contains(t, err.Error(), "loopback", "%s %q", tc.network, tc.addr)
	}
}

// TestListenAcceptsLoopbackSocketFamilies is the other half: tcp4 and tcp6
// on a loopback address still bind.
func TestListenAcceptsLoopbackSocketFamilies(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ network, addr string }{
		{"tcp4", "127.0.0.1:0"},
		{"tcp4", "localhost:0"},
		{"tcp6", "[::1]:0"},
	} {
		require.NoError(t, CheckListenAddress(tc.network, tc.addr), "%s %q", tc.network, tc.addr)
	}
}

// TestCheckListenAddressResolvesLocalhost pins that a hosts entry pointing
// localhost somewhere else is refused rather than trusted by name.
func TestCheckListenAddressResolvesLocalhost(t *testing.T) {
	// Not parallel: the resolver is stubbed.
	orig := lookupIP
	t.Cleanup(func() { lookupIP = orig })

	lookupIP = func(string) ([]net.IP, error) {
		return []net.IP{net.IPv4(127, 0, 0, 1), net.IPv6loopback}, nil
	}
	require.NoError(t, CheckListenAddress("tcp", "localhost:8080"))

	lookupIP = func(string) ([]net.IP, error) {
		return []net.IP{net.IPv4(127, 0, 0, 1), net.IPv4(10, 1, 2, 3)}, nil
	}
	err := CheckListenAddress("tcp", "localhost:8080")
	require.Error(t, err)
	require.Contains(t, err.Error(), "loopback")

	lookupIP = func(string) ([]net.IP, error) {
		return nil, errors.New("no resolver")
	}
	err = CheckListenAddress("tcp", "localhost:8080")
	require.Error(t, err, "an unresolvable localhost must not be trusted by name")
}
