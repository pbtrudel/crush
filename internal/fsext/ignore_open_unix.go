//go:build unix

package fsext

import "syscall"

// ignoreOpenFlag adds O_NONBLOCK to the ignore file open, so a FIFO a
// cloned repository names .gitignore returns a handle at once instead of
// waiting for a writer; the handle's own stat then refuses it as not a
// regular file.
const ignoreOpenFlag = syscall.O_NONBLOCK
