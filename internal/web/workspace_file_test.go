package web

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

// onePixelPNG is a valid 1x1 PNG.
const onePixelPNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="

// workspaceAnswer is one answer from the file route: its status, its
// headers and its bytes.
type workspaceAnswer struct {
	status int
	header http.Header
	body   []byte
}

// readWorkspace asks for one file's bytes.
func readWorkspace(t *testing.T, g *Gateway, c *http.Client, path string) workspaceAnswer {
	t.Helper()
	rsp, body := doJSON(t, c, http.MethodGet, workspaceURL(g, "file", "path", path), "")
	rsp.Body.Close()
	return workspaceAnswer{status: rsp.StatusCode, header: rsp.Header, body: body}
}

func pngBytes(t *testing.T) []byte {
	t.Helper()
	data, err := base64.StdEncoding.DecodeString(onePixelPNG)
	require.NoError(t, err)
	return data
}

// requireInertPolicy pins the headers that keep a file's bytes inert even
// if a browser rendered the answer as a document.
func requireInertPolicy(t *testing.T, h http.Header, path string) {
	t.Helper()
	require.Equal(t, fileCSP, h.Get("Content-Security-Policy"), path)
	require.Equal(t, "attachment", h.Get("Content-Disposition"), path)
	require.Equal(t, "nosniff", h.Get("X-Content-Type-Options"), path)
	require.Equal(t, "no-store", h.Get("Cache-Control"), path)
}

func TestWorkspaceFileServesTextAndImages(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "docs", "guide.md"), "# Guide\n")
	png := pngBytes(t)
	require.NoError(t, os.WriteFile(filepath.Join(root, "logo.png"), png, 0o644))
	writeFile(t, filepath.Join(root, "empty.txt"), "")
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)

	answer := readWorkspace(t, g, c, "docs/guide.md")
	require.Equal(t, http.StatusOK, answer.status, string(answer.body))
	require.Equal(t, "text/plain; charset=utf-8", answer.header.Get("Content-Type"))
	require.Equal(t, "# Guide\n", string(answer.body))

	answer = readWorkspace(t, g, c, "logo.png")
	require.Equal(t, http.StatusOK, answer.status)
	require.Equal(t, "image/png", answer.header.Get("Content-Type"))
	require.Equal(t, png, answer.body)

	answer = readWorkspace(t, g, c, "empty.txt")
	require.Equal(t, http.StatusOK, answer.status)
	require.Equal(t, "text/plain; charset=utf-8", answer.header.Get("Content-Type"))
	require.Empty(t, answer.body)
}

// TestWorkspaceFileAnswersCarryTheirOwnPolicy pins the headers that keep a
// file's bytes inert even if a browser rendered them as a document, and
// that every refusal carries the same policy.
func TestWorkspaceFileAnswersCarryTheirOwnPolicy(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "page.html"), "<script>alert(1)</script>\n")
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)

	answer := readWorkspace(t, g, c, "page.html")
	require.Equal(t, http.StatusOK, answer.status, string(answer.body))
	require.Equal(t, "text/plain; charset=utf-8", answer.header.Get("Content-Type"), "HTML is served as text")
	requireInertPolicy(t, answer.header, "page.html")

	for _, path := range []string{"missing.txt", "page.html/x"} {
		answer = readWorkspace(t, g, c, path)
		require.NotEqual(t, http.StatusOK, answer.status, path)
		requireInertPolicy(t, answer.header, path)
	}
}

// TestWorkspaceFileTypesFollowTheBytes pins the type rules: an image only
// when its name and its bytes agree, SVG only when it is text, and a
// binary refused.
func TestWorkspaceFileTypesFollowTheBytes(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	svg := `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`
	writeFile(t, filepath.Join(root, "logo.svg"), svg)
	writeFile(t, filepath.Join(root, "fake.png"), "<html>not an image</html>\n")
	require.NoError(t, os.WriteFile(filepath.Join(root, "data.bin"), []byte{0, 1, 2, 0xff}, 0o644))
	require.NoError(t, os.WriteFile(filepath.Join(root, "pic.txt"), pngBytes(t), 0o644))
	require.NoError(t, os.WriteFile(filepath.Join(root, "latin1.svg"), []byte("<svg>\xe9\xff</svg>"), 0o644))
	// A Latin-1 byte the sniff window never reaches: the answer carries the
	// whole file, so the whole file decides, and a preview of it would draw
	// the byte wrong.
	writeFile(t, filepath.Join(root, "late.txt"), strings.Repeat("a", sniffBytes)+"\xe9\n")
	writeFile(t, filepath.Join(root, "late-utf8.txt"), strings.Repeat("a", sniffBytes)+"é\n")
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)

	answer := readWorkspace(t, g, c, "logo.svg")
	require.Equal(t, http.StatusOK, answer.status)
	require.Equal(t, "image/svg+xml", answer.header.Get("Content-Type"))
	require.Equal(t, svg, string(answer.body))

	answer = readWorkspace(t, g, c, "fake.png")
	require.Equal(t, http.StatusOK, answer.status)
	require.Equal(t, "text/plain; charset=utf-8", answer.header.Get("Content-Type"), "the bytes say text, whatever the name says")

	for _, p := range []string{"data.bin", "pic.txt", "latin1.svg"} {
		answer = readWorkspace(t, g, c, p)
		require.Equal(t, http.StatusUnsupportedMediaType, answer.status, p)
		require.Contains(t, string(answer.body), "unsupported_type", p)
	}

	answer = readWorkspace(t, g, c, "late.txt")
	require.Equal(t, http.StatusUnsupportedMediaType, answer.status, "a Latin-1 byte past the sniff window is binary")
	require.Contains(t, string(answer.body), "unsupported_type")

	answer = readWorkspace(t, g, c, "late-utf8.txt")
	require.Equal(t, http.StatusOK, answer.status, "valid UTF-8 past the window is still text")
	require.Equal(t, "text/plain; charset=utf-8", answer.header.Get("Content-Type"))
}

func TestWorkspaceFileRefusesOutsideAndSpecialPaths(t *testing.T) {
	t.Parallel()
	outside := t.TempDir()
	writeFile(t, filepath.Join(outside, "secret.txt"), "top secret\n")
	root := t.TempDir()
	require.NoError(t, os.Symlink(filepath.Join(outside, "secret.txt"), filepath.Join(root, "leak.txt")))
	require.NoError(t, os.Symlink(outside, filepath.Join(root, "elsewhere")))
	require.NoError(t, os.Mkdir(filepath.Join(root, "docs"), 0o755))
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)

	for _, p := range []string{"../secret.txt", "/etc/passwd", filepath.Join(outside, "secret.txt"), "leak.txt", "elsewhere/secret.txt"} {
		answer := readWorkspace(t, g, c, p)
		require.Equal(t, http.StatusForbidden, answer.status, p)
		require.Contains(t, string(answer.body), "outside_workspace", p)
		require.NotContains(t, string(answer.body), "top secret", p)
	}
	for p, code := range map[string]string{"docs": "not_a_file", "": "not_a_file", "a\x00b": "bad_path"} {
		answer := readWorkspace(t, g, c, p)
		require.Equal(t, http.StatusBadRequest, answer.status, p)
		require.Contains(t, string(answer.body), code, p)
	}
	answer := readWorkspace(t, g, c, "missing.txt")
	require.Equal(t, http.StatusNotFound, answer.status)
	require.Contains(t, string(answer.body), "not_found")
}

// TestWorkspaceFileCapsTheFileSize pins the 32 MiB rule from both sides:
// one byte over is refused unread, and a file exactly at the cap is read
// and answered by its own type (here binary, so a 415 rather than a 413).
func TestWorkspaceFileCapsTheFileSize(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeSparseFile(t, filepath.Join(root, "huge.log"), maxWorkspaceFileBytes+1)
	writeSparseFile(t, filepath.Join(root, "exact.bin"), maxWorkspaceFileBytes)
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)

	answer := readWorkspace(t, g, c, "huge.log")
	require.Equal(t, http.StatusRequestEntityTooLarge, answer.status)
	require.Contains(t, string(answer.body), "file_too_large")

	answer = readWorkspace(t, g, c, "exact.bin")
	require.Equal(t, http.StatusUnsupportedMediaType, answer.status, "a file at the cap is read, so the type decides")
	require.Contains(t, string(answer.body), "unsupported_type")
	require.NotContains(t, string(answer.body), "file_too_large")
}

// TestWorkspaceFileAnswersAnUnreadableFileAsItsOwnFailure pins the
// permission fold-in: a file the path rules allow but the operating
// system refuses is a 500, never a 404 that reads as a missing file.
func TestWorkspaceFileAnswersAnUnreadableFileAsItsOwnFailure(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	locked := filepath.Join(root, "locked.txt")
	writeFile(t, locked, "top secret\n")
	require.NoError(t, os.Chmod(locked, 0o000))
	if _, err := os.Open(locked); err == nil {
		t.Skip("this host does not enforce file permissions")
	}
	g, _ := startTestAt(t, root)

	answer := readWorkspace(t, g, authedClient(t, g), "locked.txt")
	require.Equal(t, http.StatusInternalServerError, answer.status, string(answer.body))
	require.Contains(t, string(answer.body), "read_workspace")
	require.NotContains(t, string(answer.body), "not_found")
	require.NotContains(t, string(answer.body), "top secret")
}

// TestWorkspaceFileAnswersABlockedDirectoryAsItsOwnFailure pins the
// other permission case: a directory on the way that the operating system
// refuses to traverse is the workspace's failure while the path is
// resolved, so it answers 500 rather than a 404.
func TestWorkspaceFileAnswersABlockedDirectoryAsItsOwnFailure(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	blocked := filepath.Join(root, "blocked")
	writeFile(t, filepath.Join(blocked, "secret.txt"), "top secret\n")
	require.NoError(t, os.Chmod(blocked, 0o000))
	t.Cleanup(func() { _ = os.Chmod(blocked, 0o755) })
	if _, err := os.Lstat(filepath.Join(blocked, "secret.txt")); err == nil {
		t.Skip("this host does not enforce directory permissions")
	}
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)

	answer := readWorkspace(t, g, c, "blocked/secret.txt")
	require.Equal(t, http.StatusInternalServerError, answer.status, string(answer.body))
	require.Contains(t, string(answer.body), "read_workspace")
	require.NotContains(t, string(answer.body), "not_found")
	require.NotContains(t, string(answer.body), "top secret")

	status, _, body := listWorkspace(t, g, c, "blocked/deeper")
	require.Equal(t, http.StatusInternalServerError, status, body)
	require.Contains(t, body, "list_workspace")
}

// TestWorkspaceFileTypesFollowTheResolvedName pins that the type is
// decided from the file a link leads to, so a link named .svg to an HTML
// page is text and a link named .txt to an SVG is an image.
func TestWorkspaceFileTypesFollowTheResolvedName(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "page.html"), "<script>alert(1)</script>\n")
	svg := `<svg xmlns="http://www.w3.org/2000/svg"></svg>`
	writeFile(t, filepath.Join(root, "logo.svg"), svg)
	require.NoError(t, os.Symlink("page.html", filepath.Join(root, "looks.svg")))
	require.NoError(t, os.Symlink("logo.svg", filepath.Join(root, "looks.txt")))
	require.NoError(t, os.Symlink("logo.svg", filepath.Join(root, "also.png")))
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)

	answer := readWorkspace(t, g, c, "looks.svg")
	require.Equal(t, http.StatusOK, answer.status, string(answer.body))
	require.Equal(t, "text/plain; charset=utf-8", answer.header.Get("Content-Type"), "the resolved name is HTML, so it is text")

	answer = readWorkspace(t, g, c, "looks.txt")
	require.Equal(t, http.StatusOK, answer.status, string(answer.body))
	require.Equal(t, "image/svg+xml", answer.header.Get("Content-Type"), "the resolved name is SVG")

	answer = readWorkspace(t, g, c, "also.png")
	require.Equal(t, http.StatusOK, answer.status, string(answer.body))
	require.Equal(t, "image/svg+xml", answer.header.Get("Content-Type"), "the resolved name is SVG, whatever the link is called")
}

// countingReader counts the bytes a reader delivers.
type countingReader struct {
	r io.Reader
	n int64
}

func (c *countingReader) Read(p []byte) (int, error) {
	n, err := c.r.Read(p)
	c.n += int64(n)
	return n, err
}

// TestReadWorkspaceFileSizesItsBufferFromTheStat pins the read behind the
// route: the buffer is allocated once from the handle's stat, so a 32 MiB
// file does not double while it grows, and the read stops at the cap plus
// one byte like readMentionData.
func TestReadWorkspaceFileSizesItsBufferFromTheStat(t *testing.T) {
	t.Parallel()
	payload := bytes.Repeat([]byte("a"), 100_000)
	data, within, err := readWorkspaceFile(bytes.NewReader(payload), int64(len(payload)), maxWorkspaceFileBytes)
	require.NoError(t, err)
	require.True(t, within)
	require.Equal(t, payload, data)
	require.Equal(t, len(payload)+1, cap(data), "the buffer is grown from the stat, not doubled while reading")

	counter := &countingReader{r: bytes.NewReader(bytes.Repeat([]byte("b"), 64))}
	data, within, err = readWorkspaceFile(counter, 64, 8)
	require.NoError(t, err)
	require.False(t, within)
	require.Nil(t, data)
	require.Equal(t, int64(9), counter.n, "the read stops at the cap plus one")
}

// TestWorkspaceFileFailureAnswersAreNotNotFound pins the wording of the
// failures that are about the workspace rather than the path: a root that
// will not open, or a handle that will not stat, answers 500 through
// writeInternal. A path that is merely gone or outside keeps its own
// answer.
func TestWorkspaceFileFailureAnswersAreNotNotFound(t *testing.T) {
	t.Parallel()
	gone := filepath.Join(t.TempDir(), "gone")
	root, f, info, err := openWorkspaceRoot(workspaceTarget{root: gone, rel: "file.txt"})
	require.Nil(t, root)
	require.Nil(t, f)
	require.Nil(t, info)
	require.ErrorIs(t, err, errWorkspaceUnavailable, "a root that will not open is the workspace's failure")

	statFailure := fmt.Errorf("%w: %w", errWorkspaceUnavailable, errors.New("statat: input/output error"))
	for _, tc := range []struct {
		name   string
		err    error
		status int
		code   string
	}{
		{"root open", err, http.StatusInternalServerError, "read_workspace"},
		{"handle stat", statFailure, http.StatusInternalServerError, "read_workspace"},
		{"missing", fs.ErrNotExist, http.StatusNotFound, "not_found"},
		{"outside", errOutsideWorkspace, http.StatusForbidden, "outside_workspace"},
	} {
		rec := httptest.NewRecorder()
		writeWorkspaceOpenError(rec, "read_workspace", tc.err)
		require.Equal(t, tc.status, rec.Code, tc.name)
		require.Contains(t, rec.Body.String(), tc.code, tc.name)
	}
}

// TestOpenWorkspaceRefusesALinkSwappedInAfterTheCheck pins the os.Root
// guard: the resolve saw a plain name, and a link that replaced it
// before the open still cannot lead the read outside.
func TestOpenWorkspaceRefusesALinkSwappedInAfterTheCheck(t *testing.T) {
	t.Parallel()
	outside := t.TempDir()
	writeFile(t, filepath.Join(outside, "secret.txt"), "top secret\n")
	root := t.TempDir()
	realRoot, err := filepath.EvalSymlinks(root)
	require.NoError(t, err)
	require.NoError(t, os.Symlink(filepath.Join(outside, "secret.txt"), filepath.Join(realRoot, "swapped.txt")))

	f, _, err := openWorkspace(workspaceTarget{root: realRoot, rel: "swapped.txt"})
	if f != nil {
		f.Close()
	}
	require.ErrorIs(t, err, errOutsideWorkspace, "a link swapped in after the check answers the outside refusal, not not-found")
}

func TestIsText(t *testing.T) {
	t.Parallel()
	require.True(t, isText([]byte("plain\n")))
	require.True(t, isText([]byte("caf\xc3\xa9")), "valid UTF-8")
	require.False(t, isText([]byte("caf\xc3")), "a rune cut short is not text: the answer carries the whole file")
	require.False(t, isText([]byte("a\x00b")))
	require.False(t, isText([]byte("\xff\xfe")))
}
