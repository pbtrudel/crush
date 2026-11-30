package web

import (
	"cmp"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/charmbracelet/crush/internal/fsext"
)

const (
	// maxListEntries bounds one directory answer. A larger directory
	// answers its first entries in order and says it was cut.
	maxListEntries = 2000
	// maxListScan bounds the entries one listing reads before it sorts,
	// so a directory of a million files costs a bounded read. A directory
	// larger than this answers a sorted share of what was read.
	maxListScan = 20_000
)

// Entry types the workspace routes report. A symlink reports what it
// resolves to inside the working directory; one that resolves outside
// it, or nowhere, and any special file, is other: listed, never opened.
const (
	entryFile      = "file"
	entryDirectory = "directory"
	entryOther     = "other"
)

var (
	// errBadPath reports a path no file can have: one with a NUL byte.
	errBadPath = errors.New("web: bad workspace path")
	// errOutsideWorkspace reports a path that leaves the working
	// directory: absolute, climbing out with .., or resolving through a
	// symlink to somewhere else.
	errOutsideWorkspace = errors.New("web: path outside the working directory")
	// errWorkspaceUnavailable reports a failure of the workspace rather
	// than of the path: a root that will not open, a handle that will not
	// stat, or an access refusal on something the path rules allow. It
	// answers a 500, never a 404 that would read as a missing path.
	errWorkspaceUnavailable = errors.New("web: workspace unavailable")
)

// workspaceEntry is one entry of a directory listing. Size is the
// file's size in bytes, and 0 for anything else.
type workspaceEntry struct {
	Name    string `json:"name"`
	Type    string `json:"type"`
	Size    int64  `json:"size"`
	Ignored bool   `json:"ignored"`
}

// workspaceListing is one directory level of the working directory. Path
// is the directory as the tab asked for it, slash-separated, "" for the
// root.
type workspaceListing struct {
	Path      string           `json:"path"`
	Entries   []workspaceEntry `json:"entries"`
	Truncated bool             `json:"truncated"`
}

// workspaceTarget is a path inside the working directory with every
// symlink resolved: root is the resolved working directory and rel the
// target relative to it, "." for the root itself.
type workspaceTarget struct {
	root string
	rel  string
}

// registerWorkspaceRoutes installs the read-only workspace routes the
// side panel browses with. Like every API route they register through
// g.route, so the auth test walks them.
func (g *Gateway) registerWorkspaceRoutes(api *http.ServeMux) {
	g.route(api, "GET /api/workspace/file", g.handleWorkspaceFile)
	g.route(api, "GET /api/workspace/files", g.handleWorkspaceFiles)
	g.route(api, "GET /api/workspace/search", g.handleWorkspaceSearch)
}

// cleanWorkspacePath turns a path the browser sent into a clean relative
// path. Empty and "." name the root. A NUL byte is a bad path; an
// absolute path, a volume name or a .. that climbs out is outside the
// workspace.
//
// Windows spellings are refused on every platform, not only where they
// would be separators: a backslash, a drive letter with its colon and a
// UNC prefix never name a path inside the workspace, so a path that is
// absolute on the host that sent it cannot slip through this one.
func cleanWorkspacePath(p string) (string, error) {
	if strings.ContainsRune(p, 0) {
		return "", errBadPath
	}
	if p == "" {
		return ".", nil
	}
	if strings.ContainsRune(p, '\\') || hasWindowsVolume(p) ||
		strings.HasPrefix(p, "/") || filepath.IsAbs(filepath.FromSlash(p)) {
		return "", errOutsideWorkspace
	}
	rel := filepath.Clean(filepath.FromSlash(p))
	if rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", errOutsideWorkspace
	}
	return rel, nil
}

// hasWindowsVolume reports whether p opens with a drive letter and a
// colon, the way Windows spells a volume or a rooted path.
func hasWindowsVolume(p string) bool {
	if len(p) < 2 || p[1] != ':' {
		return false
	}
	c := p[0]
	return ('a' <= c && c <= 'z') || ('A' <= c && c <= 'Z')
}

// resolveWorkspacePath resolves a cleaned relative path against the
// resolved working directory. Every symlink on the way is followed, and
// the result must stay inside the root: a link that leads out is
// errOutsideWorkspace, like a .. path. A path that cannot be resolved
// answers the resolver's error, which the caller words as not found
// unless the operating system refused an access, which is the
// workspace's own failure.
func resolveWorkspacePath(realRoot, rel string) (workspaceTarget, error) {
	resolved, err := filepath.EvalSymlinks(filepath.Join(realRoot, rel))
	if err != nil {
		return workspaceTarget{}, openRefusal(err)
	}
	if !insideRoot(realRoot, resolved) {
		return workspaceTarget{}, errOutsideWorkspace
	}
	target, err := filepath.Rel(realRoot, resolved)
	if err != nil {
		return workspaceTarget{}, errOutsideWorkspace
	}
	return workspaceTarget{root: realRoot, rel: target}, nil
}

// openWorkspace opens a resolved target through an os.Root of the
// resolved working directory, so a path swapped for a symlink after the
// resolve cannot lead the open outside it: os.Root refuses a link that
// points out, and the resolve above only decides between a refusal and a
// not found. A refused open is resolved once more, so a link swapped in
// after the check answers the same outside-workspace refusal a link
// that was outside all along answers. O_NONBLOCK keeps a FIFO from
// waiting for a writer; the caller decides from the handle's own Stat.
func openWorkspace(t workspaceTarget) (*os.File, os.FileInfo, error) {
	root, f, info, err := openWorkspaceRoot(t)
	if root != nil {
		root.Close()
	}
	return f, info, err
}

// openWorkspaceRoot is openWorkspace without closing the root behind the
// open, so a directory listing can stat its entries through the same
// handle it reads them from. The caller owns both.
func openWorkspaceRoot(t workspaceTarget) (*os.Root, *os.File, os.FileInfo, error) {
	root, err := os.OpenRoot(t.root)
	if err != nil {
		// The working directory itself will not open: a failure of the
		// workspace, not of the path.
		return nil, nil, nil, unavailable(err)
	}
	f, err := root.OpenFile(t.rel, os.O_RDONLY|mentionOpenFlag, 0)
	if err != nil {
		root.Close()
		if resolvesOutside(t.root, t.rel) {
			return nil, nil, nil, errOutsideWorkspace
		}
		return nil, nil, nil, openRefusal(err)
	}
	info, err := f.Stat()
	if err != nil {
		f.Close()
		root.Close()
		return nil, nil, nil, unavailable(err)
	}
	return root, f, info, nil
}

// unavailable marks a failure that is about the workspace and not about
// the path. The wrapped error is kept for the log; the answer never shows
// it.
func unavailable(err error) error {
	return fmt.Errorf("%w: %w", errWorkspaceUnavailable, err)
}

// openRefusal words an open or a resolve the operating system refused.
// A permission refusal is the workspace's, because the path rules allow
// it; anything else is the path's own answer, which the caller words as
// not found.
func openRefusal(err error) error {
	if errors.Is(err, fs.ErrPermission) {
		return unavailable(err)
	}
	return err
}

// resolvesOutside reports whether rel now resolves outside the resolved
// working directory, after an open through the root refused it: a link
// that was swapped in after the resolve. A path that is simply gone
// resolves to an error and keeps the opener's answer.
func resolvesOutside(realRoot, rel string) bool {
	resolved, err := filepath.EvalSymlinks(filepath.Join(realRoot, rel))
	return err == nil && !insideRoot(realRoot, resolved)
}

// writeWorkspaceOpenError answers a workspace open that failed. A
// failure of the workspace itself answers 500 through writeInternal,
// which logs the detail; anything else is the path's own 400, 403 or 404.
func writeWorkspaceOpenError(w http.ResponseWriter, code string, err error) {
	if errors.Is(err, errWorkspaceUnavailable) {
		writeInternal(w, code, err)
		return
	}
	writeWorkspacePathError(w, err)
}

// writeWorkspacePathError answers a path that could not be cleaned,
// resolved or opened. The answer names the rule, never the path or the
// operating system's message.
func writeWorkspacePathError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, errBadPath):
		writeError(w, http.StatusBadRequest, "bad_path", "the path is not a valid workspace path")
	case errors.Is(err, errOutsideWorkspace):
		writeError(w, http.StatusForbidden, "outside_workspace", "the path is outside the working directory")
	default:
		writeError(w, http.StatusNotFound, "not_found", "no such file or directory in the working directory")
	}
}

// resolveRequest cleans and resolves the request's path parameter. It
// answers a refusal itself, and ok is false once it has; code names the
// route for a workspace failure. rel is the cleaned path as the tab named
// it, before symlinks.
func (g *Gateway) resolveRequest(w http.ResponseWriter, r *http.Request, code string) (target workspaceTarget, rel string, ok bool) {
	rel, err := cleanWorkspacePath(r.URL.Query().Get("path"))
	if err != nil {
		writeWorkspacePathError(w, err)
		return workspaceTarget{}, "", false
	}
	realRoot, err := filepath.EvalSymlinks(g.ws.WorkingDir())
	if err != nil {
		writeInternal(w, "workspace_root", err)
		return workspaceTarget{}, "", false
	}
	target, err = resolveWorkspacePath(realRoot, rel)
	if err != nil {
		writeWorkspaceOpenError(w, code, err)
		return workspaceTarget{}, "", false
	}
	return target, rel, true
}

// classifyEntry reports what one directory entry is, and a file's size.
// A symlink is resolved first: one that leads out of the working
// directory, or nowhere, is other. A link inside it is then statted
// through the open root by its resolved path, so a component swapped in
// between the resolve and the stat cannot reach outside, and an absolute
// target inside the directory counts like a relative one. Any special
// file is other too.
func classifyEntry(root *os.Root, rel string, d fs.DirEntry) (string, int64) {
	mode := d.Type()
	switch {
	case mode.IsDir():
		return entryDirectory, 0
	case mode.IsRegular():
		info, err := d.Info()
		if err != nil {
			return entryOther, 0
		}
		return entryFile, info.Size()
	case mode&fs.ModeSymlink != 0:
		realRoot := root.Name()
		resolved, err := filepath.EvalSymlinks(filepath.Join(realRoot, rel, d.Name()))
		if err != nil || !insideRoot(realRoot, resolved) {
			return entryOther, 0
		}
		target, err := filepath.Rel(realRoot, resolved)
		if err != nil {
			return entryOther, 0
		}
		info, err := root.Stat(target)
		if err != nil {
			return entryOther, 0
		}
		if info.IsDir() {
			return entryDirectory, 0
		}
		if info.Mode().IsRegular() {
			return entryFile, info.Size()
		}
	}
	return entryOther, 0
}

// handleWorkspaceFiles answers one directory level of the working
// directory. The path is confined before anything is opened, and the
// open then goes through an os.Root, so a link swapped in after the
// check cannot lead it outside.
func (g *Gateway) handleWorkspaceFiles(w http.ResponseWriter, r *http.Request) {
	target, rel, ok := g.resolveRequest(w, r, "list_workspace")
	if !ok {
		return
	}
	root, f, info, err := openWorkspaceRoot(target)
	if err != nil {
		writeWorkspaceOpenError(w, "list_workspace", err)
		return
	}
	defer root.Close()
	defer f.Close()
	if !info.IsDir() {
		writeError(w, http.StatusBadRequest, "not_a_directory", "the path is not a directory")
		return
	}
	requested := filepath.ToSlash(rel)
	if requested == "." {
		requested = ""
	}
	listing, err := listWorkspaceDir(root, f, target, requested)
	if err != nil {
		writeInternal(w, "list_workspace", err)
		return
	}
	writeJSON(w, http.StatusOK, listing)
}

// listWorkspaceDir reads one directory level through its open handle,
// directories first, then by name without regard to case, then by name,
// so the order is stable. Only the first maxListEntries are answered.
func listWorkspaceDir(root *os.Root, f *os.File, target workspaceTarget, requested string) (workspaceListing, error) {
	dirents, err := f.ReadDir(maxListScan)
	if err != nil && !errors.Is(err, io.EOF) {
		return workspaceListing{}, err
	}
	truncated := false
	if len(dirents) == maxListScan {
		if more, _ := f.ReadDir(1); len(more) > 0 {
			truncated = true
		}
	}
	dirAbs := filepath.Join(target.root, target.rel)
	walker := fsext.NewFastGlobWalker(target.root)
	entries := make([]workspaceEntry, 0, len(dirents))
	for _, d := range dirents {
		typ, size := classifyEntry(root, target.rel, d)
		abs := filepath.Join(dirAbs, d.Name())
		ignored := walker.ShouldSkip(abs)
		if typ == entryDirectory {
			ignored = walker.ShouldSkipDir(abs)
		}
		entries = append(entries, workspaceEntry{Name: d.Name(), Type: typ, Size: size, Ignored: ignored})
	}
	slices.SortFunc(entries, func(a, b workspaceEntry) int {
		return cmp.Or(
			cmp.Compare(entryRank(a.Type), entryRank(b.Type)),
			cmp.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name)),
			cmp.Compare(a.Name, b.Name),
		)
	})
	if len(entries) > maxListEntries {
		entries, truncated = entries[:maxListEntries], true
	}
	return workspaceListing{Path: requested, Entries: entries, Truncated: truncated}, nil
}

// entryRank puts directories before everything else.
func entryRank(typ string) int {
	if typ == entryDirectory {
		return 0
	}
	return 1
}
