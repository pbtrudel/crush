package webtest

import (
	"bytes"
	"image/png"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/charmbracelet/crush/internal/filepathext"
	"github.com/charmbracelet/crush/internal/fsext"
	"github.com/charmbracelet/crush/internal/history"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/stretchr/testify/require"
)

// mustRead reads path or fails the test.
func mustRead(t *testing.T, path string) []byte {
	t.Helper()
	data, err := os.ReadFile(path)
	require.NoError(t, err)
	return data
}

// pngSize decodes path's header and returns its pixel size, so a fixture
// that stops being a decodable image fails here rather than in a browser.
func pngSize(t *testing.T, path string) [2]int {
	t.Helper()
	file, err := os.Open(path)
	require.NoError(t, err)
	defer file.Close()
	config, err := png.DecodeConfig(file)
	require.NoError(t, err)
	return [2]int{config.Width, config.Height}
}

// TestSeedM5WritesTheFixturesAndTheReview pins every fixture the M5
// browser specs browse: the files, their shapes, the ignored and refused
// names, and the review session's history keyed like the tools key it.
func TestSeedM5WritesTheFixturesAndTheReview(t *testing.T) {
	t.Parallel()
	f := NewFake()
	f.WorkDir = t.TempDir()
	clock := time.Unix(1_800_000_000, 0)
	require.NoError(t, SeedComposer(f, clock))
	require.NoError(t, SeedM5(f, clock))

	logo := filepath.Join(f.WorkDir, "assets", "logo.png")
	require.True(t, bytes.HasPrefix(mustRead(t, logo), []byte("\x89PNG")), "logo.png is a PNG")
	require.Equal(t, [2]int{1, 1}, pngSize(t, logo), "logo.png is the tiny one")
	require.Equal(t, [2]int{4000, 2000}, pngSize(t, filepath.Join(f.WorkDir, "assets", "wide.png")))

	svg := string(mustRead(t, filepath.Join(f.WorkDir, "assets", "logo.svg")))
	require.Contains(t, svg, "<script>")
	require.Contains(t, svg, `width="64"`)
	require.True(t, strings.HasSuffix(svg, "\n"), "the SVG ends with a line break")
	mark := string(mustRead(t, filepath.Join(f.WorkDir, "assets", "mark.svg")))
	require.Contains(t, mark, "viewBox=")
	require.NotContains(t, mark, `width=`, "a viewBox-only SVG names no size")

	// The 2 MiB log is over the preview's 5,000-line cap, and the sparse
	// one is over the route's 32 MiB cap.
	big := mustRead(t, filepath.Join(f.WorkDir, "logs", "big.log"))
	require.Greater(t, len(big), 2<<20)
	require.Greater(t, strings.Count(string(big), "\n"), 5000)
	huge, err := os.Stat(filepath.Join(f.WorkDir, "logs", "huge.log"))
	require.NoError(t, err)
	require.Greater(t, huge.Size(), int64(32<<20))

	binary := mustRead(t, filepath.Join(f.WorkDir, "assets", "data.bin"))
	require.False(t, utf8.Valid(binary), "data.bin is not text")
	require.Contains(t, string(binary), "\x00")
	require.False(t, utf8.Valid(mustRead(t, filepath.Join(f.WorkDir, "docs", "latin1.txt"))), "latin1.txt is not UTF-8")

	long := mustRead(t, filepath.Join(f.WorkDir, "docs", "long-line.txt"))
	require.Greater(t, len(long), 100_000)
	require.Equal(t, 1, strings.Count(string(long), "\n"), "one line and its break")
	handbook, err := os.Stat(filepath.Join(f.WorkDir, "docs", "handbook.md"))
	require.NoError(t, err)
	require.Greater(t, handbook.Size(), int64(512<<10))

	guide := string(mustRead(t, filepath.Join(f.WorkDir, "docs", "guide.md")))
	for _, want := range []string{"# Guide", "```go", "| Step |", "$$O(n)$$", "<div>", "](../internal/parser/parser.go)", "](../assets/logo.png)"} {
		require.Contains(t, guide, want)
	}
	// A directory several levels deep and the unicode names the tree draws.
	require.FileExists(t, filepath.Join(f.WorkDir, "internal", "parser", "token", "lexer", "lexer.go"))
	require.FileExists(t, filepath.Join(f.WorkDir, "web", "src", "components", "right", "panel.tsx"))
	require.FileExists(t, filepath.Join(f.WorkDir, "docs", "résumé.md"))
	require.FileExists(t, filepath.Join(f.WorkDir, "docs", "日本語.md"))

	// Ignored entries are listed greyed, so the same walker the gateway
	// greys with must skip the fixture.
	wiki := string(mustRead(t, filepath.Join(f.WorkDir, ".gitignore")))
	for _, want := range []string{"build/", "dist/", "*.tmp"} {
		require.Contains(t, wiki, want)
	}
	require.FileExists(t, filepath.Join(f.WorkDir, "build", "out.txt"))
	require.FileExists(t, filepath.Join(f.WorkDir, "dist", "bundle.js"))
	require.FileExists(t, filepath.Join(f.WorkDir, "scratch.tmp"))
	walker := fsext.NewFastGlobWalker(f.WorkDir)
	require.True(t, walker.ShouldSkipDir(filepath.Join(f.WorkDir, "build")))
	require.True(t, walker.ShouldSkipDir(filepath.Join(f.WorkDir, "dist")))
	require.True(t, walker.ShouldSkip(filepath.Join(f.WorkDir, "scratch.tmp")))
	require.False(t, walker.ShouldSkip(filepath.Join(f.WorkDir, "docs", "guide.md")))

	// More than the 200-match cap, so a search truncates.
	entries, err := os.ReadDir(filepath.Join(f.WorkDir, "fixtures", "search"))
	require.NoError(t, err)
	require.Len(t, entries, m5SearchFiles)

	if runtime.GOOS != "windows" {
		// Names Windows reads as paths are legal here and refused by every
		// workspace route (Ruling R9): two files and a folder, so the tree
		// draws a refused directory beside them (Ruling R18).
		require.FileExists(t, filepath.Join(f.WorkDir, "C:notes.txt"))
		require.FileExists(t, filepath.Join(f.WorkDir, "docs", "notes\\draft.md"))
		require.FileExists(t, filepath.Join(f.WorkDir, "docs", "old\\drafts", "a.md"))
	}

	target, err := os.Readlink(filepath.Join(f.WorkDir, "elsewhere"))
	require.NoError(t, err)
	require.Equal(t, string(filepath.Separator), target)

	// The review's history is keyed exactly like the tools key it.
	parser := filepathext.SmartJoin(f.WorkDir, "internal/parser/parser.go")
	guidePath := filepathext.SmartJoin(f.WorkDir, "docs/guide.md")
	generated := filepathext.SmartJoin(f.WorkDir, "gen/token_table.txt")
	configPath := filepathext.SmartJoin(f.WorkDir, "internal/config/config.go")
	outside := filepath.Join(filepath.Dir(f.WorkDir), "m5-outside", "notes.md")

	records, err := f.ListSessionHistory(t.Context(), ReviewSession)
	require.NoError(t, err)
	require.Len(t, records, 9)
	byPath := map[string][]history.File{}
	for _, record := range records {
		byPath[record.Path] = append(byPath[record.Path], record)
	}

	require.Equal(t, []history.File{
		{ID: "m5-h0", SessionID: ReviewSession, Path: parser, Content: composerFiles["internal/parser/parser.go"], Version: 0, CreatedAt: clock.Unix(), UpdatedAt: clock.Unix()},
		{ID: "m5-h1", SessionID: ReviewSession, Path: parser, Content: m5ParserV1, Version: 1, CreatedAt: clock.Unix() + 2, UpdatedAt: clock.Unix() + 2},
	}, byPath[parser])
	require.Len(t, byPath[guidePath], 2)
	require.Equal(t, m5Guide, byPath[guidePath][1].Content)
	// The review's latest version is the file on disk, so a preview of the
	// parser reads what the review shows.
	require.Equal(t, m5ParserV1, string(mustRead(t, filepath.Join(f.WorkDir, "internal", "parser", "parser.go"))))
	require.Len(t, byPath[outside], 1)
	require.NotContains(t, outside, f.WorkDir+string(filepath.Separator), "the outside file lives above the working directory")

	// A file the session created: an empty baseline then its content, the
	// way the write tool records one, over the 1 MiB diff answer cap.
	require.Len(t, byPath[generated], 2)
	require.Empty(t, byPath[generated][0].Content)
	require.Greater(t, len(byPath[generated][1].Content), 1<<20)
	require.Equal(t, byPath[generated][1].Content, string(mustRead(t, filepath.Join(f.WorkDir, "gen", "token_table.txt"))))

	// A one-line edit: one row replaced, so +1 −1, both versions on disk
	// with the file as it is now.
	require.Len(t, byPath[configPath], 2)
	require.Equal(t, 2, changedLines(byPath[configPath][0].Content, byPath[configPath][1].Content))
	require.Contains(t, byPath[configPath][1].Content, "Timeout = 10 * time.Second")
	require.Equal(t, byPath[configPath][1].Content, string(mustRead(t, filepath.Join(f.WorkDir, "internal", "config", "config.go"))))

	// The review lists files newest first (internal/web/files.go), so the
	// browser spec reaches the outside file at index 2.
	latest := func(path string) int64 {
		versions := byPath[path]
		return versions[len(versions)-1].UpdatedAt
	}
	require.Greater(t, latest(parser), latest(guidePath))
	require.Greater(t, latest(guidePath), latest(outside))
	require.Greater(t, latest(outside), latest(generated))
	require.Greater(t, latest(generated), latest(configPath))

	session, err := f.GetSession(t.Context(), ReviewSession)
	require.NoError(t, err)
	require.Equal(t, "Review the parser edit", session.Title)
	msgs, err := f.ListMessages(t.Context(), ReviewSession)
	require.NoError(t, err)
	require.Len(t, msgs, 3)
	require.Contains(t, editCallNames(t, msgs), "edit")
}

// editCallNames lists the tool names the review's messages call.
func editCallNames(t *testing.T, msgs []message.Message) []string {
	t.Helper()
	var names []string
	for _, msg := range msgs {
		for _, part := range msg.Parts {
			if call, ok := part.(message.ToolCall); ok {
				names = append(names, call.Name)
			}
		}
	}
	return names
}

// changedLines counts the rows a difference of two contents adds and
// removes, so a fixture meant to be a one-line edit is pinned as one.
func changedLines(before, after string) int {
	beforeLines := strings.Split(strings.TrimSuffix(before, "\n"), "\n")
	afterLines := strings.Split(strings.TrimSuffix(after, "\n"), "\n")
	common := 0
	for common < len(beforeLines) && common < len(afterLines) && beforeLines[common] == afterLines[common] {
		common++
	}
	return (len(beforeLines) - common) + (len(afterLines) - common)
}

func TestSeedM5LeavesExistingFilesAlone(t *testing.T) {
	t.Parallel()
	f := NewFake()
	f.WorkDir = t.TempDir()
	require.NoError(t, os.MkdirAll(filepath.Join(f.WorkDir, "docs"), 0o755))
	require.NoError(t, os.MkdirAll(filepath.Join(f.WorkDir, "internal", "parser"), 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(f.WorkDir, "docs", "guide.md"), []byte("mine\n"), 0o644))
	// A parser the review does not start from is the repository's, not the
	// seed's: the seed must not write its reviewed version over it.
	require.NoError(t, os.WriteFile(filepath.Join(f.WorkDir, "internal", "parser", "parser.go"), []byte("package other\n"), 0o644))
	clock := time.Unix(1_800_000_000, 0)
	require.NoError(t, SeedM5(f, clock))
	again := NewFake()
	again.WorkDir = f.WorkDir
	require.NoError(t, SeedM5(again, clock), "a second run finds every fixture and the link in place")
	data, err := os.ReadFile(filepath.Join(f.WorkDir, "docs", "guide.md"))
	require.NoError(t, err)
	require.Equal(t, "mine\n", string(data))
	parser, err := os.ReadFile(filepath.Join(f.WorkDir, "internal", "parser", "parser.go"))
	require.NoError(t, err)
	require.Equal(t, "package other\n", string(parser))
}

// TestPlayM5EditLeavesAForeignParserAlone pins the edit's write guard: a
// parser.go the seed did not write is never overwritten, while the history
// still records the edit the tab follows.
func TestPlayM5EditLeavesAForeignParserAlone(t *testing.T) {
	t.Parallel()
	f := NewFake()
	f.WorkDir = t.TempDir()
	require.NoError(t, SeedM5(f, time.Unix(1_800_000_000, 0)))
	parser := filepath.Join(f.WorkDir, "internal", "parser", "parser.go")
	require.NoError(t, os.WriteFile(parser, []byte("package mine\n"), 0o644))
	PlayM5Edit(f)
	require.Equal(t, "package mine\n", string(mustRead(t, parser)))
	records, err := f.ListSessionHistory(t.Context(), ReviewSession)
	require.NoError(t, err)
	require.Len(t, records, 10)
}

func TestPlayM5EditAddsAVersion(t *testing.T) {
	t.Parallel()
	f := NewFake()
	f.WorkDir = t.TempDir()
	require.NoError(t, SeedM5(f, time.Unix(1_800_000_000, 0)))
	events := f.SubscribeEvents(t.Context())
	PlayM5Edit(f)
	records, err := f.ListSessionHistory(t.Context(), ReviewSession)
	require.NoError(t, err)
	require.Len(t, records, 10)
	last := records[len(records)-1]
	require.Equal(t, filepathext.SmartJoin(f.WorkDir, "internal/parser/parser.go"), last.Path)
	require.Equal(t, int64(2), last.Version)
	require.Contains(t, last.Content, "func tokenize")
	// The preview reads the file on disk, so the edit writes its content
	// there too.
	require.Equal(t, m5ParserV2, string(mustRead(t, filepath.Join(f.WorkDir, "internal", "parser", "parser.go"))))
	// The review tab and the tree follow history events, so the edit
	// publishes the new version the way the agent's tool would.
	select {
	case event := <-events:
		created, ok := event.(pubsub.Event[history.File])
		require.True(t, ok, "got %T", event)
		require.Equal(t, pubsub.CreatedEvent, created.Type)
		require.Equal(t, last, created.Payload)
	case <-time.After(2 * time.Second):
		t.Fatal("the edit published no history event")
	}
}
