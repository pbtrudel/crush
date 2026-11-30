package webtest

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/charmbracelet/crush/internal/history"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/charmbracelet/crush/internal/session"
)

// ReviewSession is the session the M5 browser specs review.
const ReviewSession = "s-m5-review"

const (
	// m5SVG carries a script that must never run: the preview draws an
	// SVG only as an image source, so the page title stays what it was.
	m5SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">` +
		`<script>document.title='pwned'</script>` +
		`<rect width="64" height="64" fill="#4d6bfe"/></svg>` + "\n"
	// m5MarkSVG has a viewBox and no size, the shape a drawn fit measures
	// from the image's own pixels (Ruling R22).
	m5MarkSVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">` +
		`<circle cx="12" cy="12" r="10" fill="#4d6bfe"/></svg>` + "\n"
	// m5Guide carries every Markdown block the preview draws: a fence, a
	// table, display math, raw HTML and a relative link and image.
	m5Guide = "# Guide\n\n" +
		"The parser reads **one** token stream. A pass costs $O(n)$ overall.\n\n" +
		"```go\nfunc Parse() error { return nil }\n```\n\n" +
		"| Step | Input |\n| --- | --- |\n| Lex | bytes |\n| Parse | tokens |\n\n" +
		"$$O(n)$$\n\n" +
		"<div>Raw HTML is text here.</div>\n\n" +
		"[The parser](../internal/parser/parser.go) and its ![logo](../assets/logo.png) " +
		"sit next to this guide.\n"
	// m5ParserV1 is the review's first edit of the parser: the before
	// version is the one SeedComposer writes.
	m5ParserV1 = "package parser\n\n// Parse reads one token stream.\nfunc Parse() error { return nil }\n"
	// m5ParserV2 is the edit PlayM5Edit makes while a spec watches.
	m5ParserV2 = m5ParserV1 + "\nfunc tokenize(src string) []string { return nil }\n"
	// m5ConfigV1 and m5ConfigV2 differ by one line, the one-line edit the
	// review lists after the session's older files.
	m5ConfigV1 = "package config\n\n// Timeout is the parser's budget.\nconst Timeout = 5 * time.Second\n"
	m5ConfigV2 = "package config\n\n// Timeout is the parser's budget.\nconst Timeout = 10 * time.Second\n"
	// m5HugeBytes is over the preview route's 32 MiB cap. The file is
	// sparse, so it costs no disk.
	m5HugeBytes = 33 << 20
	// m5GeneratedLines is the size of the file the session creates: over
	// the 1 MiB diff answer cap, so its diff is cut (unified_cut).
	m5GeneratedLines = 15_000
	// m5SearchFiles is over the search route's 200-match cap, so a spec
	// searching these names sees a truncated answer.
	m5SearchFiles = 240
)

// writeFixture writes one file under root unless it exists, so pointing
// the fake at a real directory never overwrites its files.
func writeFixture(root, rel string, data []byte) error {
	path := filepath.Join(root, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	file, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if errors.Is(err, os.ErrExist) {
		return nil
	}
	if err != nil {
		return err
	}
	_, err = file.Write(data)
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	return err
}

// writeSparse makes a file of size bytes without writing them, unless it
// exists.
func writeSparse(root, rel string, size int64) error {
	path := filepath.Join(root, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	file, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if errors.Is(err, os.ErrExist) {
		return nil
	}
	if err != nil {
		return err
	}
	err = file.Truncate(size)
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	return err
}

// writeReviewContent puts a version the review shows on disk, so a preview
// reads what the review tab diffs: the latest reviewed content when the seed
// runs, the edit's new content when a turn edits. A file holding anything
// but the version it starts from is left alone: the fake may browse a real
// directory, whose files the seed never overwrites. A missing file is
// written, because the seed creates the fixtures it browses.
func writeReviewContent(root, rel, before, after string) error {
	path := filepath.Join(root, filepath.FromSlash(rel))
	current, err := os.ReadFile(path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if err == nil && string(current) != before {
		return nil
	}
	return os.WriteFile(path, []byte(after), 0o644)
}

// pngFixture encodes a solid image of the given size, so a large preview
// fixture costs no committed blob and no large file in the tree.
func pngFixture(width, height int) ([]byte, error) {
	img := image.NewPaletted(image.Rect(0, 0, width, height), color.Palette{color.RGBA{R: 0x4d, G: 0x6b, B: 0xfe, A: 0xff}})
	var out bytes.Buffer
	if err := png.Encode(&out, img); err != nil {
		return nil, fmt.Errorf("encode %dx%d png: %w", width, height, err)
	}
	return out.Bytes(), nil
}

// m5GeneratedContent is the file the session creates: long lines, so the
// unified diff of its creation is over the 1 MiB answer cap.
func m5GeneratedContent() []byte {
	var out strings.Builder
	out.Grow(m5GeneratedLines * 81)
	for i := range m5GeneratedLines {
		fmt.Fprintf(&out, "// generated %05d: the parser fixture keeps its line long enough for the cut\n", i)
	}
	return []byte(out.String())
}

// m5Handbook is a Markdown file over the preview's 512 KiB read cap and
// its 32 KiB render cap, with far fewer than 5,000 lines.
func m5Handbook() []byte {
	section := "## Section\n\n" +
		strings.Repeat("The parser keeps one token stream and one file for every run. ", 32) + "\n\n"
	return []byte(strings.Repeat(section, 300))
}

// m5Fixtures is every file the M5 side panel browses. A binary and a
// non-UTF-8 file are written as bytes, so their content is decided here
// rather than by a source encoding.
func m5Fixtures() (map[string][]byte, error) {
	logo, err := pngFixture(1, 1)
	if err != nil {
		return nil, err
	}
	wide, err := pngFixture(4000, 2000)
	if err != nil {
		return nil, err
	}
	generated := m5GeneratedContent()
	fixtures := map[string][]byte{
		".gitignore":                           []byte("build/\ndist/\n*.tmp\n"),
		"docs/guide.md":                        []byte(m5Guide),
		"docs/handbook.md":                     m5Handbook(),
		"docs/long-line.txt":                   []byte(strings.Repeat("lorem ipsum dolor sit amet ", 8000) + "\n"),
		"docs/latin1.txt":                      []byte("caf\xe9\n"),
		"docs/résumé.md":                       []byte("# Résumé\n"),
		"docs/日本語.md":                          []byte("# 日本語\n"),
		"assets/logo.png":                      logo,
		"assets/wide.png":                      wide,
		"assets/logo.svg":                      []byte(m5SVG),
		"assets/mark.svg":                      []byte(m5MarkSVG),
		"assets/data.bin":                      {0x00, 0x01, 0x02, 0x03, 0xff, 0xfe},
		"logs/big.log":                         []byte(strings.Repeat("a log line\n", 200_000)),
		"build/out.txt":                        []byte("ignored output\n"),
		"dist/bundle.js":                       []byte("// ignored build output\n"),
		"scratch.tmp":                          []byte("ignored scratch\n"),
		"internal/parser/token/lexer/lexer.go": []byte("package lexer\n\n// Lex splits one token stream.\nfunc Lex(src string) []string { return nil }\n"),
		"web/src/components/right/panel.tsx":   []byte("export const panel = null\n"),
		"gen/token_table.txt":                  generated,
		"internal/config/config.go":            []byte(m5ConfigV2),
	}
	if runtime.GOOS != "windows" {
		// A backslash and a leading volume spelling are legal file names
		// here and refused by every workspace route (Ruling R9). The folder
		// draws a refused directory beside the refused files (Ruling R18).
		fixtures["C:notes.txt"] = []byte("a name the gateway refuses\n")
		fixtures["docs/notes\\draft.md"] = []byte("a name the gateway refuses\n")
		fixtures["docs/old\\drafts/a.md"] = []byte("a folder the gateway refuses\n")
	}
	for i := range m5SearchFiles {
		fixtures[fmt.Sprintf("fixtures/search/match-%03d.txt", i)] = []byte("match\n")
	}
	return fixtures, nil
}

// SeedM5 adds what the M5 browser surfaces show: the side panel's
// fixtures under f.WorkDir and the review session. Call it after
// SeedComposer, whose files the tree shows too. A fixture that already
// exists is left alone, like SeedComposer's.
func SeedM5(f *Fake, clock time.Time) error {
	fixtures, err := m5Fixtures()
	if err != nil {
		return err
	}
	for rel, data := range fixtures {
		if err := writeFixture(f.WorkDir, rel, data); err != nil {
			return err
		}
	}
	if err := writeSparse(f.WorkDir, "logs/huge.log", m5HugeBytes); err != nil {
		return err
	}
	// The review's latest parser version is the one to preview: the edit's
	// content sits on disk, not only in the history.
	if err := writeReviewContent(
		f.WorkDir,
		"internal/parser/parser.go",
		composerFiles["internal/parser/parser.go"],
		m5ParserV1,
	); err != nil {
		return err
	}
	// A link out of the working directory: the tree lists it greyed, and
	// every route refuses a path through it.
	link := filepath.Join(f.WorkDir, "elsewhere")
	if _, err := os.Lstat(link); errors.Is(err, os.ErrNotExist) {
		if err := os.Symlink(string(filepath.Separator), link); err != nil {
			return err
		}
	}
	f.seedReview(clock)
	return nil
}

// seedReview adds the review session: one edit of the parser with its
// tool row, and history for the parser (newest), the guide, a file
// outside the working directory, a file the session created and a
// one-line edit. The paths are keyed the way the tools key them, so the
// chat's rows and the review tab find the same history.
//
// The list is newest first (internal/web/files.go), so a spec reaches the
// outside file, index 2, after the parser and the guide, and the two
// older files after it.
func (f *Fake) seedReview(clock time.Time) {
	at := clock.Unix()
	parser := filepath.Join(f.WorkDir, "internal", "parser", "parser.go")
	guide := filepath.Join(f.WorkDir, "docs", "guide.md")
	outside := filepath.Join(filepath.Dir(f.WorkDir), "m5-outside", "notes.md")
	generated := filepath.Join(f.WorkDir, "gen", "token_table.txt")
	config := filepath.Join(f.WorkDir, "internal", "config", "config.go")
	before := composerFiles["internal/parser/parser.go"]
	input, err := json.Marshal(map[string]string{
		"file_path": parser, "old_string": "func Parse() {}", "new_string": "func Parse() error { return nil }",
	})
	if err != nil {
		panic(err)
	}
	f.AddSession(session.Session{ID: ReviewSession, Title: "Review the parser edit", CreatedAt: at, UpdatedAt: at + 3})
	f.AddMessage(message.Message{
		ID: ReviewSession + "-u", SessionID: ReviewSession, Role: message.User, CreatedAt: at, UpdatedAt: at,
		Parts: []message.ContentPart{message.TextContent{Text: "Make Parse return an error"}},
	})
	f.AddMessage(message.Message{
		ID: ReviewSession + "-a", SessionID: ReviewSession, Role: message.Assistant, CreatedAt: at + 1, UpdatedAt: at + 1,
		Model: "claude-sonnet", Provider: "anthropic",
		Parts: []message.ContentPart{
			message.TextContent{Text: "Parse now returns an error."},
			message.ToolCall{ID: "m5-tc-edit", Name: "edit", Input: string(input), Finished: true},
			message.Finish{Reason: message.FinishReasonToolUse, Time: at + 1},
		},
	})
	f.AddMessage(message.Message{
		ID: ReviewSession + "-t", SessionID: ReviewSession, Role: message.Tool, CreatedAt: at + 2, UpdatedAt: at + 2,
		Parts: []message.ContentPart{message.ToolResult{
			ToolCallID: "m5-tc-edit", Name: "edit", Content: "Content replaced in file: " + parser,
			Metadata: metadata(map[string]any{"additions": 1, "removals": 1, "old_content": before, "new_content": m5ParserV1}),
		}},
	})
	for _, h := range []history.File{
		{ID: "m5-h0", SessionID: ReviewSession, Path: parser, Content: before, Version: 0, CreatedAt: at, UpdatedAt: at},
		{ID: "m5-h1", SessionID: ReviewSession, Path: parser, Content: m5ParserV1, Version: 1, CreatedAt: at + 2, UpdatedAt: at + 2},
		{ID: "m5-h2", SessionID: ReviewSession, Path: guide, Content: "# Guide\n", Version: 0, CreatedAt: at, UpdatedAt: at},
		{ID: "m5-h3", SessionID: ReviewSession, Path: guide, Content: m5Guide, Version: 1, CreatedAt: at + 1, UpdatedAt: at + 1},
		{ID: "m5-h4", SessionID: ReviewSession, Path: outside, Content: "outside\n", Version: 0, CreatedAt: at, UpdatedAt: at},
		// A created file records its empty baseline first, as the write
		// tool does, then its content.
		{ID: "m5-h5", SessionID: ReviewSession, Path: generated, Content: "", Version: 0, CreatedAt: at - 2, UpdatedAt: at - 2},
		{ID: "m5-h6", SessionID: ReviewSession, Path: generated, Content: string(m5GeneratedContent()), Version: 1, CreatedAt: at - 1, UpdatedAt: at - 1},
		{ID: "m5-h7", SessionID: ReviewSession, Path: config, Content: m5ConfigV1, Version: 0, CreatedAt: at - 4, UpdatedAt: at - 4},
		{ID: "m5-h8", SessionID: ReviewSession, Path: config, Content: m5ConfigV2, Version: 1, CreatedAt: at - 3, UpdatedAt: at - 3},
	} {
		f.AddHistory(h)
	}
}

// PlayM5Edit edits the parser again in the review session, the way a
// running turn would: a new version, the file event the tab follows and
// the new content on disk, so a preview after a Reload reads it.
func PlayM5Edit(f *Fake) {
	parser := filepath.Join(f.WorkDir, "internal", "parser", "parser.go")
	// The write is the tool's, and it holds the same guard as the seed: a
	// parser.go that no longer holds the reviewed version is somebody else's
	// file. A failure leaves the preview on the old content while the
	// history still records the edit.
	_ = writeReviewContent(f.WorkDir, "internal/parser/parser.go", m5ParserV1, m5ParserV2)
	version, at := f.nextHistory(parser)
	h := history.File{
		ID: f.nextID("m5-h"), SessionID: ReviewSession, Path: parser, Content: m5ParserV2,
		Version: version, CreatedAt: at, UpdatedAt: at,
	}
	f.AddHistory(h)
	f.Emit(pubsub.Event[history.File]{Type: pubsub.CreatedEvent, Payload: h})
}
