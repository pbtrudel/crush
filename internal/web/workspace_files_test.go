package web

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"
)

// workspaceURL builds a workspace route URL with its one query parameter.
func workspaceURL(g *Gateway, route, key, value string) string {
	return g.URL() + "/api/workspace/" + route + "?" + url.Values{key: {value}}.Encode()
}

// listWorkspace asks for one directory level and decodes a 200 answer.
func listWorkspace(t *testing.T, g *Gateway, c *http.Client, path string) (int, workspaceListing, string) {
	t.Helper()
	rsp, body := doJSON(t, c, http.MethodGet, workspaceURL(g, "files", "path", path), "")
	rsp.Body.Close()
	var listing workspaceListing
	if rsp.StatusCode == http.StatusOK {
		require.NoError(t, json.Unmarshal(body, &listing))
	}
	return rsp.StatusCode, listing, string(body)
}

func TestWorkspaceFilesListsOneLevel(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "b.go"), "package b\n")
	writeFile(t, filepath.Join(root, "A.md"), "# A\n")
	writeFile(t, filepath.Join(root, "internal", "parser", "parser.go"), "package parser\n")
	require.NoError(t, os.Mkdir(filepath.Join(root, "docs"), 0o755))
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)

	status, listing, body := listWorkspace(t, g, c, "")
	require.Equal(t, http.StatusOK, status, body)
	require.Equal(t, "", listing.Path)
	require.False(t, listing.Truncated)
	// Directories first, then names without regard to case.
	require.Equal(t, []workspaceEntry{
		{Name: "docs", Type: entryDirectory},
		{Name: "internal", Type: entryDirectory},
		{Name: "A.md", Type: entryFile, Size: 4},
		{Name: "b.go", Type: entryFile, Size: 10},
	}, listing.Entries)

	status, listing, body = listWorkspace(t, g, c, ".")
	require.Equal(t, http.StatusOK, status, body)
	require.Equal(t, "", listing.Path, "the root answers as the empty path")

	status, listing, body = listWorkspace(t, g, c, "internal/parser")
	require.Equal(t, http.StatusOK, status, body)
	require.Equal(t, "internal/parser", listing.Path)
	require.Equal(t, []workspaceEntry{{Name: "parser.go", Type: entryFile, Size: 15}}, listing.Entries)
}

// TestWorkspaceFilesMarksIgnoredEntries pins the greyed rows: what the
// agent's own glob skips is listed but marked.
func TestWorkspaceFilesMarksIgnoredEntries(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, ".gitignore"), "build/\n*.log\n")
	writeFile(t, filepath.Join(root, "build", "out.txt"), "x\n")
	writeFile(t, filepath.Join(root, "run.log"), "x\n")
	writeFile(t, filepath.Join(root, "main.go"), "package main\n")
	require.NoError(t, os.Mkdir(filepath.Join(root, ".git"), 0o755))
	g, _ := startTestAt(t, root)

	status, listing, body := listWorkspace(t, g, authedClient(t, g), "")
	require.Equal(t, http.StatusOK, status, body)
	ignored := map[string]bool{}
	for _, entry := range listing.Entries {
		ignored[entry.Name] = entry.Ignored
	}
	require.True(t, ignored[".git"])
	require.True(t, ignored["build"])
	require.True(t, ignored["run.log"])
	require.False(t, ignored["main.go"])
}

// TestWorkspaceFilesMarksNestedGitignore pins the hierarchical ignore
// rules: a .gitignore in a subdirectory marks what is below it, and
// nothing above it. The pattern is one the common rules do not already
// ignore, so only the nested file can mark the entry.
func TestWorkspaceFilesMarksNestedGitignore(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "generated.gen"), "x\n")
	writeFile(t, filepath.Join(root, "internal", ".gitignore"), "*.gen\n")
	writeFile(t, filepath.Join(root, "internal", "generated.gen"), "x\n")
	writeFile(t, filepath.Join(root, "internal", "main.go"), "package internal\n")
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)

	ignored := func(path string) map[string]bool {
		status, listing, body := listWorkspace(t, g, c, path)
		require.Equal(t, http.StatusOK, status, body)
		out := map[string]bool{}
		for _, entry := range listing.Entries {
			out[entry.Name] = entry.Ignored
		}
		return out
	}
	require.False(t, ignored("")["generated.gen"], "the root has no rule for it")
	require.True(t, ignored("internal")["generated.gen"], "the nested rule marks it")
	require.False(t, ignored("internal")["main.go"])
}

// TestWorkspaceFilesRefusesPathsOutside pins the confinement: a path that
// leaves the working directory, by itself or through a symlink, is a 403
// and lists nothing.
func TestWorkspaceFilesRefusesPathsOutside(t *testing.T) {
	t.Parallel()
	outside := t.TempDir()
	writeFile(t, filepath.Join(outside, "secret.txt"), "secret\n")
	root := t.TempDir()
	require.NoError(t, os.Symlink(outside, filepath.Join(root, "elsewhere")))
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)
	for _, p := range []string{
		"..", "../", "a/../..", "/etc", outside, "elsewhere", "elsewhere/",
		// Windows spellings are refused on every platform, so a path
		// from a Windows host never slips into the tree.
		`C:\Windows\System32\drivers\etc\hosts`, "C:/Windows", `\\server\share`, `..\..\etc`,
		`a\..\..\etc`,
	} {
		status, _, body := listWorkspace(t, g, c, p)
		require.Equal(t, http.StatusForbidden, status, p)
		require.Contains(t, body, "outside_workspace", p)
		require.NotContains(t, body, "secret.txt", p)
	}
}

func TestWorkspaceFilesAnswersMissingFilesAndBadPaths(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "main.go"), "package main\n")
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)

	status, _, body := listWorkspace(t, g, c, "missing")
	require.Equal(t, http.StatusNotFound, status)
	require.Contains(t, body, "not_found")

	status, _, body = listWorkspace(t, g, c, "main.go")
	require.Equal(t, http.StatusBadRequest, status)
	require.Contains(t, body, "not_a_directory")

	status, _, body = listWorkspace(t, g, c, "bad\x00path")
	require.Equal(t, http.StatusBadRequest, status)
	require.Contains(t, body, "bad_path")
}

// TestWorkspaceFilesSpeaksFixedSentences pins the words of every refusal:
// the answer names the rule and never a path or an operating-system
// message.
func TestWorkspaceFilesSpeaksFixedSentences(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "main.go"), "package main\n")
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)
	for _, tc := range []struct {
		path   string
		status int
		want   string
	}{
		{"a\x00b", http.StatusBadRequest, `{"error":"the path is not a valid workspace path","code":"bad_path"}`},
		{"../x", http.StatusForbidden, `{"error":"the path is outside the working directory","code":"outside_workspace"}`},
		{"missing", http.StatusNotFound, `{"error":"no such file or directory in the working directory","code":"not_found"}`},
		{"main.go", http.StatusBadRequest, `{"error":"the path is not a directory","code":"not_a_directory"}`},
	} {
		rsp, body := doJSON(t, c, http.MethodGet, workspaceURL(g, "files", "path", tc.path), "")
		rsp.Body.Close()
		require.Equal(t, tc.status, rsp.StatusCode, tc.path)
		require.JSONEq(t, tc.want, string(body), tc.path)
	}
}

// TestWorkspaceFilesFollowsInsideSymlinks pins what a link reports: what
// it leads to inside the working directory, and other when it leads out
// or nowhere.
func TestWorkspaceFilesFollowsInsideSymlinks(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "real", "file.txt"), "inside\n")
	require.NoError(t, os.Symlink("real", filepath.Join(root, "linkdir")))
	require.NoError(t, os.Symlink("real/file.txt", filepath.Join(root, "link.txt")))
	require.NoError(t, os.Symlink(t.TempDir(), filepath.Join(root, "away")))
	require.NoError(t, os.Symlink("missing", filepath.Join(root, "dangling")))
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)

	status, listing, body := listWorkspace(t, g, c, "")
	require.Equal(t, http.StatusOK, status, body)
	require.Equal(t, []workspaceEntry{
		{Name: "linkdir", Type: entryDirectory},
		{Name: "real", Type: entryDirectory},
		{Name: "away", Type: entryOther},
		{Name: "dangling", Type: entryOther},
		{Name: "link.txt", Type: entryFile, Size: 7},
	}, listing.Entries)

	status, listing, body = listWorkspace(t, g, c, "linkdir")
	require.Equal(t, http.StatusOK, status, body)
	require.Equal(t, "linkdir", listing.Path, "the answer names the path the tab asked for")
	require.Equal(t, []workspaceEntry{{Name: "file.txt", Type: entryFile, Size: 7}}, listing.Entries)
}

// TestWorkspaceFilesClassifiesLinksByTheirTarget pins how an entry's type
// is decided: a link is resolved and refused as other when it leads out of
// the working directory, and otherwise statted through the open root by
// the resolved path inside it. An absolute target inside the directory
// therefore counts like a relative one.
func TestWorkspaceFilesClassifiesLinksByTheirTarget(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	realRoot, err := filepath.EvalSymlinks(root)
	require.NoError(t, err)
	outside := t.TempDir()
	writeFile(t, filepath.Join(realRoot, "real.txt"), "inside\n")
	writeFile(t, filepath.Join(outside, "secret.txt"), "top secret\n")
	require.NoError(t, os.Symlink(filepath.Join(realRoot, "real.txt"), filepath.Join(realRoot, "abs.txt")))
	require.NoError(t, os.Symlink(filepath.Join(outside, "secret.txt"), filepath.Join(realRoot, "leak.txt")))
	g, _ := startTestAt(t, realRoot)

	status, listing, body := listWorkspace(t, g, authedClient(t, g), "")
	require.Equal(t, http.StatusOK, status, body)
	require.Equal(t, []workspaceEntry{
		{Name: "abs.txt", Type: entryFile, Size: 7},
		{Name: "leak.txt", Type: entryOther},
		{Name: "real.txt", Type: entryFile, Size: 7},
	}, listing.Entries)
}

func TestWorkspaceFilesCapsADirectory(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	for i := range maxListEntries + 5 {
		writeFile(t, filepath.Join(root, fmt.Sprintf("f-%05d", i)), "")
	}
	g, _ := startTestAt(t, root)

	status, listing, body := listWorkspace(t, g, authedClient(t, g), "")
	require.Equal(t, http.StatusOK, status, body)
	require.True(t, listing.Truncated)
	require.Len(t, listing.Entries, maxListEntries)
	require.Equal(t, "f-00000", listing.Entries[0].Name)
	require.Equal(t, fmt.Sprintf("f-%05d", maxListEntries-1), listing.Entries[maxListEntries-1].Name)
}

// TestOpenWorkspaceRefusesADirectorySwappedForAnOutsideLink pins the
// check-then-open race on the listing's open: the resolve passes, the
// directory is then replaced by a link that leads out, and the open
// through os.Root neither lists the outside directory nor words the
// refusal as a missing path.
func TestOpenWorkspaceRefusesADirectorySwappedForAnOutsideLink(t *testing.T) {
	t.Parallel()
	outside := t.TempDir()
	writeFile(t, filepath.Join(outside, "secret.txt"), "secret\n")
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "sub", "inside.txt"), "inside\n")
	realRoot, err := filepath.EvalSymlinks(root)
	require.NoError(t, err)
	target, err := resolveWorkspacePath(realRoot, "sub")
	require.NoError(t, err)

	// The swap happens after the check, before the open.
	require.NoError(t, os.RemoveAll(filepath.Join(realRoot, "sub")))
	require.NoError(t, os.Symlink(outside, filepath.Join(realRoot, "sub")))

	f, _, err := openWorkspace(target)
	if f != nil {
		f.Close()
	}
	require.ErrorIs(t, err, errOutsideWorkspace)
}

func TestCleanWorkspacePath(t *testing.T) {
	t.Parallel()
	for in, want := range map[string]string{"": ".", ".": ".", "a/b/": "a/b", "a/./b": "a/b", "a/../b": "b"} {
		got, err := cleanWorkspacePath(in)
		require.NoError(t, err, in)
		require.Equal(t, filepath.FromSlash(want), got, in)
	}
	for _, in := range []string{
		"..", "../x", "a/../../x", "/etc/passwd",
		// Windows volume names, UNC paths and backslash separators
		// are refused whatever the host.
		`C:\Windows`, "C:/Windows", "C:", `\\server\share`, `..\..\x`, `a\..\..\x`,
	} {
		_, err := cleanWorkspacePath(in)
		require.ErrorIs(t, err, errOutsideWorkspace, in)
	}
	_, err := cleanWorkspacePath("a\x00b")
	require.ErrorIs(t, err, errBadPath)
}
