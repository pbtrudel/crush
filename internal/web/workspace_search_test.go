package web

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/charmbracelet/crush/internal/fsext"
	"github.com/stretchr/testify/require"
)

// newTestSearchWalk builds a walk of root the way searchWorkspace does,
// so a test can hand it the directory entry a listing saw.
func newTestSearchWalk(t *testing.T, root string) *searchWalk {
	t.Helper()
	dir, err := os.OpenRoot(root)
	require.NoError(t, err)
	t.Cleanup(func() { _ = dir.Close() })
	return &searchWalk{
		ctx:     t.Context(),
		dir:     dir,
		walker:  fsext.NewFastGlobWalker(root),
		root:    root,
		needle:  "parser",
		limit:   10,
		visits:  100,
		matches: []workspaceMatch{},
	}
}

// dirEntryNamed returns the entry a listing of dir gives name, so a test
// can hold what a walk would see before the name changes under it.
func dirEntryNamed(t *testing.T, dir, name string) fs.DirEntry {
	t.Helper()
	entries, err := os.ReadDir(dir)
	require.NoError(t, err)
	for _, entry := range entries {
		if entry.Name() == name {
			return entry
		}
	}
	t.Fatalf("no entry %q in %s", name, dir)
	return nil
}

// errNoInfo is what a fake entry answers when something stats it.
var errNoInfo = errors.New("no info")

// endlessDir answers every read with fresh entries, the way a directory
// that never ends would.
type endlessDir struct {
	name string
	// read counts the entries handed out.
	read int
}

func (e *endlessDir) ReadDir(n int) ([]fs.DirEntry, error) {
	out := make([]fs.DirEntry, n)
	for i := range out {
		out[i] = endlessEntry{name: fmt.Sprintf("%s-%d", e.name, e.read+i)}
	}
	e.read += n
	return out, nil
}

// endlessEntry is one entry of an endlessDir; nothing stats it.
type endlessEntry struct{ name string }

func (e endlessEntry) Name() string               { return e.name }
func (e endlessEntry) IsDir() bool                { return false }
func (e endlessEntry) Type() fs.FileMode          { return 0 }
func (e endlessEntry) Info() (fs.FileInfo, error) { return nil, errNoInfo }

// failingDir answers one batch and then fails.
type failingDir struct{}

func (failingDir) ReadDir(int) ([]fs.DirEntry, error) {
	return []fs.DirEntry{endlessEntry{name: "a"}, endlessEntry{name: "b"}}, errors.New("read failed")
}

// searchRoute asks the search route and decodes a 200 answer.
func searchRoute(t *testing.T, g *Gateway, c *http.Client, q string) (int, workspaceSearch, string) {
	t.Helper()
	rsp, body := doJSON(t, c, http.MethodGet, workspaceURL(g, "search", "q", q), "")
	rsp.Body.Close()
	var out workspaceSearch
	if rsp.StatusCode == http.StatusOK {
		require.NoError(t, json.Unmarshal(body, &out))
	}
	return rsp.StatusCode, out, string(body)
}

// searchTree writes the tree the name tests search.
func searchTree(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "internal", "parser", "parser.go"), "package parser\n")
	writeFile(t, filepath.Join(root, "internal", "parser", "Parser_test.go"), "package parser\n")
	writeFile(t, filepath.Join(root, "docs", "parser notes.md"), "# Notes\n")
	writeFile(t, filepath.Join(root, "README.md"), "# Parser\n")
	writeFile(t, filepath.Join(root, ".gitignore"), "build/\n")
	writeFile(t, filepath.Join(root, "build", "parser.txt"), "ignored\n")
	return root
}

func TestWorkspaceSearchMatchesNamesWithoutCase(t *testing.T) {
	t.Parallel()
	g, _ := startTestAt(t, searchTree(t))

	status, out, body := searchRoute(t, g, authedClient(t, g), "PARSER")
	require.Equal(t, http.StatusOK, status, body)
	require.Equal(t, "PARSER", out.Query)
	require.False(t, out.Truncated)
	require.Equal(t, []workspaceMatch{
		{Path: "docs/parser notes.md", Type: entryFile},
		{Path: "internal/parser", Type: entryDirectory},
		{Path: "internal/parser/Parser_test.go", Type: entryFile},
		{Path: "internal/parser/parser.go", Type: entryFile},
	}, out.Matches, "the ignored build directory is not searched")
}

func TestWorkspaceSearchMatchesPathsWithASlash(t *testing.T) {
	t.Parallel()
	g, _ := startTestAt(t, searchTree(t))

	status, out, body := searchRoute(t, g, authedClient(t, g), "parser/par")
	require.Equal(t, http.StatusOK, status, body)
	require.Equal(t, []workspaceMatch{
		{Path: "internal/parser/Parser_test.go", Type: entryFile},
		{Path: "internal/parser/parser.go", Type: entryFile},
	}, out.Matches)
}

func TestWorkspaceSearchEmptyAndBadQueries(t *testing.T) {
	t.Parallel()
	g, _ := startTestAt(t, searchTree(t))
	c := authedClient(t, g)

	for _, q := range []string{"", "   "} {
		status, out, body := searchRoute(t, g, c, q)
		require.Equal(t, http.StatusOK, status, body)
		require.Empty(t, out.Matches)
		require.Contains(t, body, `"matches":[]`, "an empty answer is still a list")
	}
	for _, q := range []string{strings.Repeat("a", maxSearchQuery+1), "a\x00"} {
		status, _, body := searchRoute(t, g, c, q)
		require.Equal(t, http.StatusBadRequest, status)
		require.Contains(t, body, "bad_query")
	}
}

func TestWorkspaceSearchCapsResults(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	for i := range maxSearchResults + 3 {
		writeFile(t, filepath.Join(root, fmt.Sprintf("hit-%03d.txt", i)), "")
	}
	g, _ := startTestAt(t, root)

	status, out, body := searchRoute(t, g, authedClient(t, g), "hit")
	require.Equal(t, http.StatusOK, status, body)
	require.True(t, out.Truncated)
	require.Len(t, out.Matches, maxSearchResults)
}

// TestWorkspaceSearchNeverFollowsSymlinks pins the walk's confinement: a
// link is matched by its own name, and nothing behind it is searched.
func TestWorkspaceSearchNeverFollowsSymlinks(t *testing.T) {
	t.Parallel()
	outside := t.TempDir()
	writeFile(t, filepath.Join(outside, "secret-parser.go"), "package secret\n")
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "parser.go"), "package parser\n")
	require.NoError(t, os.Symlink(outside, filepath.Join(root, "elsewhere")))
	require.NoError(t, os.Symlink(outside, filepath.Join(root, "parser-link")))
	// A relative link out is the spelling an os.Root refuses on its own,
	// so the walk must not follow it either.
	rel, err := filepath.Rel(root, outside)
	require.NoError(t, err)
	require.NoError(t, os.Symlink(rel, filepath.Join(root, "parser-relative")))
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)

	status, out, body := searchRoute(t, g, c, "parser")
	require.Equal(t, http.StatusOK, status, body)
	require.Equal(t, []workspaceMatch{
		{Path: "parser-link", Type: entryOther},
		{Path: "parser-relative", Type: entryOther},
		{Path: "parser.go", Type: entryFile},
	}, out.Matches)

	status, out, body = searchRoute(t, g, c, "secret")
	require.Equal(t, http.StatusOK, status, body)
	require.Empty(t, out.Matches)
	require.Contains(t, body, `"matches":[]`, "an empty answer is still a list")
}

// TestWorkspaceSearchDoesNotDescendIntoLinks pins that a link is never
// followed, even one that stays inside the working directory: its target
// is not searched twice.
func TestWorkspaceSearchDoesNotDescendIntoLinks(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "real", "parser.go"), "package parser\n")
	// The link is relative, so an os.Root would follow it: only the
	// walk's own rule against descending into links keeps it out.
	require.NoError(t, os.Symlink("real", filepath.Join(root, "alias")))
	g, _ := startTestAt(t, root)

	status, out, body := searchRoute(t, g, authedClient(t, g), "parser")
	require.Equal(t, http.StatusOK, status, body)
	require.Equal(t, []workspaceMatch{
		{Path: "real/parser.go", Type: entryFile},
	}, out.Matches, "the link's target is searched once, under its own name")
}

// TestSearchWalkRefusesADirectorySwappedForALink pins the same-file
// check: a directory the listing saw that is a link by the time the walk
// opens it is refused, even when the link stays inside the root.
func TestSearchWalkRefusesADirectorySwappedForALink(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "sub", "parser.go"), "package parser\n")
	writeFile(t, filepath.Join(root, "other", "parser.go"), "package parser\n")
	sub := dirEntryNamed(t, root, "sub")
	require.True(t, sub.IsDir())
	require.NoError(t, os.RemoveAll(filepath.Join(root, "sub")))
	require.NoError(t, os.Symlink("other", filepath.Join(root, "sub")))

	w := newTestSearchWalk(t, root)
	w.walk("sub", sub)
	require.Empty(t, w.matches, "nothing behind the swapped name is searched")
	require.False(t, w.truncated)
}

// TestSearchWalkListStopsAtTheBatchBound pins the read bound: an endless
// directory is read no more than its visit budget and one batch, and the
// answer says it was cut.
func TestSearchWalkListStopsAtTheBatchBound(t *testing.T) {
	t.Parallel()
	f := &endlessDir{name: "f"}
	w := &searchWalk{ctx: t.Context(), visits: 10, matches: []workspaceMatch{}}
	dirents := w.list(f)
	require.True(t, w.truncated)
	require.NotEmpty(t, dirents)
	require.LessOrEqual(t, f.read, w.visits+searchBatch)
}

// TestSearchWalkListTruncatesOnAReadError pins that a read that fails is
// not read as a directory that simply ended.
func TestSearchWalkListTruncatesOnAReadError(t *testing.T) {
	t.Parallel()
	w := &searchWalk{ctx: t.Context(), visits: 100, matches: []workspaceMatch{}}
	dirents := w.list(failingDir{})
	require.Len(t, dirents, 2)
	require.True(t, w.truncated)
}

// TestWorkspaceSearchReleasesItsSlot pins that a search gives its slot
// back however it answers: with every slot taken by a search that never
// released one, the third search would wait past the deadline.
func TestWorkspaceSearchReleasesItsSlot(t *testing.T) {
	t.Parallel()
	g, _ := startTestAt(t, searchTree(t))
	c := authedClient(t, g)
	for i := range maxConcurrentSearches + 2 {
		status, out, body := searchRoute(t, g, c, "parser")
		require.Equal(t, http.StatusOK, status, body)
		require.False(t, out.Truncated, "search %d waited on a slot no search gave back", i)
		require.NotEmpty(t, out.Matches)
	}
	require.Empty(t, g.searches.ch, "no slot is left held")
}

// TestWorkspaceSearchReleasesItsSlotWhenTheClientLeaves pins that a slot
// taken by a request whose client went away is given back too, so a tab
// that abandons a search cannot starve the next one.
func TestWorkspaceSearchReleasesItsSlotWhenTheClientLeaves(t *testing.T) {
	t.Parallel()
	g, _ := startTestAt(t, searchTree(t))
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	req := httptest.NewRequestWithContext(ctx, http.MethodGet, "/api/workspace/search?q=parser", nil)
	g.handleWorkspaceSearch(httptest.NewRecorder(), req)
	require.Empty(t, g.searches.ch, "no slot is left held")
}

func TestSearchWorkspaceStopsAtTheVisitCap(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	for i := range 20 {
		writeFile(t, filepath.Join(root, fmt.Sprintf("f-%02d.txt", i)), "")
	}
	matches, truncated := searchWorkspace(t.Context(), root, "zzz", 10, 5)
	require.True(t, truncated)
	require.Empty(t, matches)
}

// TestSearchWorkspaceStopsInsideOneLargeDirectory pins the cap between
// batches: a directory larger than the visit cap is cut by the walk, not
// listed whole, and the answer holds exactly the entries the cap allows,
// in name order.
func TestSearchWorkspaceStopsInsideOneLargeDirectory(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	n := searchBatch + 50
	for i := range n {
		writeFile(t, filepath.Join(root, fmt.Sprintf("f-%03d.txt", i)), "")
	}
	// The cap is one whole batch, so the walk has to notice between
	// batches that a further entry waits.
	matches, truncated := searchWorkspace(t.Context(), root, "f-", n, searchBatch)
	require.True(t, truncated)
	require.Len(t, matches, searchBatch)
	require.Equal(t, "f-000.txt", matches[0].Path)
	require.Equal(t, fmt.Sprintf("f-%03d.txt", searchBatch-1), matches[searchBatch-1].Path)
}

// TestSearchWorkspaceStopsInsideOneBatch pins the other half of the cap:
// a directory read in one batch stops at the visit cap, in name order,
// and reports the answer cut.
func TestSearchWorkspaceStopsInsideOneBatch(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	for i := range 60 {
		writeFile(t, filepath.Join(root, fmt.Sprintf("f-%02d.txt", i)), "")
	}
	matches, truncated := searchWorkspace(t.Context(), root, "f-", 1000, 10)
	require.True(t, truncated)
	require.Len(t, matches, 10)
	require.Equal(t, "f-00.txt", matches[0].Path)
	require.Equal(t, "f-09.txt", matches[9].Path)
}

func TestSearchWorkspaceStopsWhenTheContextEnds(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "parser.go"), "package parser\n")
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	matches, truncated := searchWorkspace(ctx, root, "parser", 10, 100)
	require.True(t, truncated)
	require.Empty(t, matches)
}
