package server

import (
	"errors"
	"fmt"
	"io/fs"
	"net"
	"os"
	"syscall"
)

// IsStaleSocketErr reports whether err indicates that a Unix-domain
// socket file exists on disk but no process is listening on it (a stale
// or orphaned socket). It returns false for nil and for timeout errors.
//
// The classification is cross-platform: ECONNREFUSED and fs.ErrNotExist
// are defined on every supported OS, so callers on Windows can use the
// same helper even though stale-socket recovery only applies to Unix
// sockets in practice.
func IsStaleSocketErr(err error) bool {
	if err == nil {
		return false
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return false
	}
	return errors.Is(err, syscall.ECONNREFUSED) || errors.Is(err, fs.ErrNotExist)
}

// RemoveStaleSocketFile removes path only when it is a Unix socket file,
// so a --host that names some other file cannot delete it. A path that is
// already gone counts as clean. Callers should have classified the node as
// stale first.
func RemoveStaleSocketFile(path string) error {
	fi, err := os.Lstat(path)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil
		}
		return err
	}
	if fi.Mode()&os.ModeSocket == 0 {
		return fmt.Errorf("%q exists and is not a socket", path)
	}
	if err := os.Remove(path); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}
