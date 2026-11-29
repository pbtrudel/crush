package web

import (
	"cmp"
	"context"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/charmbracelet/crush/internal/fsext"
)

const (
	// maxSearchResults bounds one search answer.
	maxSearchResults = 200
	// maxSearchVisits bounds the entries one search walks, so a huge
	// tree answers a truncated share instead of walking for minutes.
	maxSearchVisits = 200_000
	// maxSearchQuery bounds the query, in characters.
	maxSearchQuery = 256
	// searchTimeout bounds one search's walk.
	searchTimeout = 3 * time.Second
	// maxConcurrentSearches bounds the walks every tab runs at once.
	maxConcurrentSearches = 2
	// searchBatch is how many entries one directory read takes, so the
	// walk checks its deadline and its visit cap between batches of a
	// huge directory instead of inside one unbounded listing.
	searchBatch = 256
)

// workspaceMatch is one entry a search matched: its slash-separated path
// relative to the working directory, and its type.
type workspaceMatch struct {
	Path string `json:"path"`
	Type string `json:"type"`
}

// workspaceSearch is a search answer, matches in walk order.
type workspaceSearch struct {
	Query     string           `json:"query"`
	Matches   []workspaceMatch `json:"matches"`
	Truncated bool             `json:"truncated"`
}

// handleWorkspaceSearch answers the entries of the working directory
// whose name, or relative path when the query holds a slash, contains the
// query without regard to case. The walk holds one of the two search
// slots from before it starts until it ends, the client's departure
// included, and every answer is a list, empty when nothing matched.
func (g *Gateway) handleWorkspaceSearch(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if strings.ContainsRune(q, 0) || utf8.RuneCountInString(q) > maxSearchQuery {
		writeError(w, http.StatusBadRequest, "bad_query", "the search is not a file name")
		return
	}
	out := workspaceSearch{Query: q, Matches: []workspaceMatch{}}
	if q == "" {
		writeJSON(w, http.StatusOK, out)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), searchTimeout)
	defer cancel()
	// The slot is taken before the walk starts, so a queued request
	// holds no directory handle while it waits, and released however
	// the walk ends, the client leaving included.
	release, err := g.searches.acquire(ctx)
	if err != nil {
		if r.Context().Err() != nil {
			// The client went away while it queued: nobody reads the
			// answer.
			return
		}
		// Every slot stayed busy past the deadline: the answer is
		// empty and says it was cut.
		out.Truncated = true
		writeJSON(w, http.StatusOK, out)
		return
	}
	defer release()
	realRoot, err := filepath.EvalSymlinks(g.ws.WorkingDir())
	if err != nil {
		writeInternal(w, "workspace_root", err)
		return
	}
	out.Matches, out.Truncated = searchWorkspace(ctx, realRoot, q, maxSearchResults, maxSearchVisits)
	writeJSON(w, http.StatusOK, out)
}

// searchWalk is one search in progress: the root every directory is
// opened through, the ignore rules the agent's glob uses, and what the
// walk has matched so far.
type searchWalk struct {
	ctx       context.Context
	dir       *os.Root
	walker    *fsext.FastGlobWalker
	root      string
	needle    string
	byPath    bool
	limit     int
	visits    int
	seen      int
	matches   []workspaceMatch
	truncated bool
}

// searchWorkspace walks root and collects the entries whose name, or
// relative path when the query holds a slash, contains the query without
// regard to case, in walk order. Every directory is opened through an
// os.Root of the working directory, so a directory swapped for a symlink
// that leads out is refused rather than followed, and a link entry is
// never followed at all: it is matched and classified by its own name.
// What the agent's glob skips is not searched. The walk stops at limit
// matches, at visits entries or when ctx is done; any of those makes the
// answer truncated.
func searchWorkspace(ctx context.Context, root, query string, limit, visits int) ([]workspaceMatch, bool) {
	w := &searchWalk{
		ctx:     ctx,
		walker:  fsext.NewFastGlobWalker(root),
		root:    root,
		needle:  strings.ToLower(query),
		byPath:  strings.Contains(query, "/"),
		limit:   limit,
		visits:  visits,
		matches: []workspaceMatch{},
	}
	dir, err := os.OpenRoot(root)
	if err != nil {
		// A working directory that will not open answers nothing, and
		// says the answer is cut rather than complete.
		return w.matches, true
	}
	defer dir.Close()
	w.dir = dir
	w.walk(".")
	return w.matches, w.truncated
}

// walk searches one directory of the working directory and, as it meets
// them, the directories it holds, so the matches come out in walk order.
func (s *searchWalk) walk(rel string) {
	if s.ctx.Err() != nil {
		s.truncated = true
		return
	}
	f, err := s.dir.Open(rel)
	if err != nil {
		// A directory that will not open, or one swapped for a link that
		// leads out after the resolve, is left alone: the rest of the
		// walk goes on.
		return
	}
	defer f.Close()
	for _, d := range s.list(f) {
		if !s.enter(rel, d) {
			return
		}
	}
}

// list reads one directory's entries in batches of searchBatch, checking
// the deadline and the visit budget between batches, then puts them in
// name order. It reads no more than the budget and one batch over, so a
// directory of a million entries costs a bounded read; entries it leaves
// unread make the answer truncated.
func (s *searchWalk) list(f *os.File) []fs.DirEntry {
	var dirents []fs.DirEntry
	for {
		if s.ctx.Err() != nil {
			s.truncated = true
			return nil
		}
		budget := s.visits - s.seen
		if budget <= 0 {
			// No visit is left: one more entry means the answer was cut.
			if more, _ := f.ReadDir(1); len(more) > 0 {
				s.truncated = true
			}
			break
		}
		batch, err := f.ReadDir(searchBatch)
		dirents = append(dirents, batch...)
		if len(dirents) > budget {
			// More entries wait than the visit cap allows: the answer is
			// cut and the rest of the directory is left unread.
			s.truncated = true
			break
		}
		if err != nil {
			// The listing is drained; err is io.EOF.
			break
		}
	}
	slices.SortFunc(dirents, func(a, b fs.DirEntry) int {
		return cmp.Compare(a.Name(), b.Name())
	})
	return dirents
}

// enter counts one directory entry, matches it, and descends into it when
// it is a directory. It reports false once the walk must stop: the
// deadline passed, or the visit cap or the result cap was reached.
func (s *searchWalk) enter(parent string, d fs.DirEntry) bool {
	if s.ctx.Err() != nil {
		s.truncated = true
		return false
	}
	s.seen++
	if s.seen > s.visits {
		s.truncated = true
		return false
	}
	rel := filepath.Join(parent, d.Name())
	abs := filepath.Join(s.root, rel)
	isDir := d.IsDir()
	// A skipped directory is not searched and its entries are not
	// matched; a skipped file is passed over.
	if isDir {
		if s.walker.ShouldSkipDir(abs) {
			return true
		}
	} else if s.walker.ShouldSkip(abs) {
		return true
	}
	hay := d.Name()
	if s.byPath {
		hay = filepath.ToSlash(rel)
	}
	if strings.Contains(strings.ToLower(hay), s.needle) {
		if len(s.matches) >= s.limit {
			s.truncated = true
			return false
		}
		typ, _ := classifyEntry(s.dir, parent, d)
		s.matches = append(s.matches, workspaceMatch{Path: filepath.ToSlash(rel), Type: typ})
	}
	if !isDir {
		// A link is never followed: it is matched by its own name and
		// classified by its target, and nothing behind it is searched.
		return true
	}
	s.walk(rel)
	return !s.truncated
}
