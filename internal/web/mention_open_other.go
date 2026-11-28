//go:build !unix

package web

// mentionOpenFlag adds nothing where O_NONBLOCK is not defined. A FIFO
// cannot be created there, and a special file that fails to open is
// skipped like a missing one.
const mentionOpenFlag = 0
