//go:build unix

package web

import "syscall"

// mentionOpenFlag adds O_NONBLOCK to the read-only open, so a FIFO a
// mention names returns a handle at once instead of waiting for a
// writer; f.Stat then refuses it as not a regular file.
const mentionOpenFlag = syscall.O_NONBLOCK
