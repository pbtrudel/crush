package callback

import (
	"net"
	"net/http"
	"strings"
)

// LoopbackOnly rejects any request whose Host is not a loopback name or
// address.
//
// The OAuth callback servers listen on loopback and are unauthenticated, so
// a request that arrives addressed to some other host was not sent by the
// browser following the redirect: it is a DNS rebinding attempt or a
// confused proxy. Refusing it keeps a hostile page from reading the
// handoff page or settling a sign-in it does not own.
func LoopbackOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !isLoopbackHost(r.Host) {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// isLoopbackHost reports whether host is a loopback name or address,
// ignoring any port.
func isLoopbackHost(host string) bool {
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	host = strings.Trim(host, "[]")
	if ip := net.ParseIP(host); ip != nil {
		return ip.IsLoopback()
	}
	return strings.EqualFold(host, "localhost")
}
