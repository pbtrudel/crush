package web

import (
	"bytes"
	"errors"
	"io"
	"net/http"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

const (
	// maxWorkspaceFileBytes is the largest file the preview route answers
	// (spec: 32 MiB). A larger one is refused from its stat, unread.
	maxWorkspaceFileBytes = 32 << 20
	// sniffBytes is how much of a file decides whether its bytes are an
	// image. Text is decided from every byte the answer carries.
	sniffBytes = 8 << 10
	// maxConcurrentFileReads bounds the file reads every tab makes at
	// once: each holds its file in memory until it is written.
	maxConcurrentFileReads = 4
	// fileCSP is the policy a raw file answer carries instead of the
	// page's: nothing in it may run or load anything, even if a browser
	// were to render it as a document.
	fileCSP = "default-src 'none'; sandbox"
)

// previewImages maps the image extensions the preview draws to the type
// their bytes must sniff as. A file whose bytes do not match its name is
// not served as an image.
var previewImages = map[string]string{
	".png":  "image/png",
	".jpg":  "image/jpeg",
	".jpeg": "image/jpeg",
	".gif":  "image/gif",
	".webp": "image/webp",
	".bmp":  "image/bmp",
	".ico":  "image/x-icon",
}

// fileContentType decides how the preview may use a file's bytes: an
// image the name and the bytes agree on, an SVG that is text, or UTF-8
// text. Anything else is binary, and ok is false. The image names are
// decided from the sniff window; text is decided from every byte the
// answer carries, because the bytes are already in memory and a Latin-1
// byte past the window would still be drawn wrong.
func fileContentType(name string, data []byte) (string, bool) {
	ext := strings.ToLower(filepath.Ext(name))
	head := data[:min(len(data), sniffBytes)]
	if want, ok := previewImages[ext]; ok && http.DetectContentType(head) == want {
		return want, true
	}
	if !isText(data) {
		return "", false
	}
	if ext == ".svg" {
		return "image/svg+xml", true
	}
	return "text/plain; charset=utf-8", true
}

// isText reports whether data reads as text: no NUL byte and valid UTF-8
// all the way through.
func isText(data []byte) bool {
	return bytes.IndexByte(data, 0) < 0 && utf8.Valid(data)
}

// readWorkspaceFile reads at most limit bytes of a file whose stat said
// size, sizing its buffer from that stat so a 32 MiB read does not double
// while it grows. It answers like readMentionData: a file over the limit
// answers false, with no data. A file that grew after its stat may grow
// the buffer several times, and its capacity may pass limit+1 through the
// growth, but the bytes read never do: the one byte over the limit is
// what tells a grown file from a cut one.
func readWorkspaceFile(r io.Reader, size, limit int64) ([]byte, bool, error) {
	data := make([]byte, 0, min(size, limit)+1)
	bounded := io.LimitReader(r, limit+1)
	for {
		if len(data) == cap(data) {
			data = slices.Grow(data, 1)
		}
		n, err := bounded.Read(data[len(data):cap(data)])
		data = data[:len(data)+n]
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, false, err
		}
	}
	if int64(len(data)) > limit {
		return nil, false, nil
	}
	return data, true, nil
}

// handleWorkspaceFile answers the bytes of one regular file inside the
// working directory. The type comes from the bytes and the resolved
// file's name, by the rules of fileContentType, and the answer carries
// its own inert policy.
func (g *Gateway) handleWorkspaceFile(w http.ResponseWriter, r *http.Request) {
	// Every answer this route gives, refusal or bytes, carries the
	// policy that keeps a file's content inert: a browser that rendered
	// one as a document runs nothing in it and loads nothing from it.
	h := w.Header()
	h.Set("Content-Security-Policy", fileCSP)
	h.Set("Content-Disposition", "attachment")

	target, _, ok := g.resolveRequest(w, r, "read_workspace")
	if !ok {
		return
	}
	// The read slot comes before the open: a request that queues for one
	// holds no file descriptor while it waits.
	release, err := g.fileReads.acquire(r.Context())
	if err != nil {
		// The client went away while the request waited for a slot.
		return
	}
	defer release()

	f, info, err := openWorkspace(target)
	if err != nil {
		writeWorkspaceOpenError(w, "read_workspace", err)
		return
	}
	defer f.Close()
	// The handle's own Stat decides, so a path swapped after the open
	// cannot change what the answer describes. A FIFO, a device or a
	// directory is refused before a byte is read.
	if !info.Mode().IsRegular() {
		writeError(w, http.StatusBadRequest, "not_a_file", "the path is not a regular file")
		return
	}
	if info.Size() > maxWorkspaceFileBytes {
		writeError(w, http.StatusRequestEntityTooLarge, "file_too_large", "the file is over the 32 MiB preview cap")
		return
	}
	// The read is sized from the stat, and a file that grew after it is
	// cut at the cap rather than read whole, so a growing file cannot
	// cost more than the cap allows.
	data, within, err := readWorkspaceFile(f, info.Size(), maxWorkspaceFileBytes)
	if err != nil {
		writeInternal(w, "read_workspace", err)
		return
	}
	if !within {
		writeError(w, http.StatusRequestEntityTooLarge, "file_too_large", "the file is over the 32 MiB preview cap")
		return
	}
	// The type follows the file the link leads to, not the name the tab
	// asked for: a link called .svg to an HTML page is served as text.
	typ, ok := fileContentType(target.rel, data)
	if !ok {
		writeError(w, http.StatusUnsupportedMediaType, "unsupported_type", "the file is binary and has no preview")
		return
	}
	h.Set("Content-Type", typ)
	h.Set("Content-Length", strconv.Itoa(len(data)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}
