package fsext

import (
	"io"
	"os"
)

// maxIgnoreFileBytes bounds what one ignore file contributes. Rules are
// lines, so a mebibyte is far more than any real ignore file holds, and a
// file that grew without end cannot exhaust the memory of a walk.
const maxIgnoreFileBytes = 1 << 20

// readIgnoreFile reads one directory's ignore file when it is safe to
// read it: a regular file reached without a symlink, opened without
// blocking, and at most maxIgnoreFileBytes of it. Anything else
// contributes no patterns. A cloned repository can carry a .gitignore
// that is a FIFO, a link to a device that never ends or a symlink
// anywhere on the host, and none of those may hang or exhaust a walk.
func readIgnoreFile(path string) []byte {
	// Lstat, not Stat: a symlinked ignore file is skipped, as git checks
	// links out of a cloned repository.
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() {
		return nil
	}
	f, err := os.OpenFile(path, os.O_RDONLY|ignoreOpenFlag, 0)
	if err != nil {
		return nil
	}
	defer f.Close()
	return readIgnoreHandle(f)
}

// readIgnoreHandle reads an open ignore file at most maxIgnoreFileBytes
// when it is a regular file. The name can be swapped for something else
// between the lstat and the open, so the handle's own stat and the
// bounded read decide again.
func readIgnoreHandle(f *os.File) []byte {
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return nil
	}
	data, err := io.ReadAll(io.LimitReader(f, maxIgnoreFileBytes))
	if err != nil {
		return nil
	}
	return data
}
