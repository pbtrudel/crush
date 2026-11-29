package web

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"testing"
	"time"

	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/web/webtest"
	"github.com/stretchr/testify/require"
)

// startTestAt starts a gateway whose workspace root is dir. The root is
// set before Start, so no request can race the write.
func startTestAt(t *testing.T, dir string) (*Gateway, *webtest.Fake) {
	t.Helper()
	fake := webtest.NewFake()
	fake.WorkDir = dir
	g, err := Start(t.Context(), Options{
		Workspace:          fake,
		DockerMCPAvailable: func() bool { return false },
	})
	require.NoError(t, err)
	t.Cleanup(func() { _ = g.Shutdown(context.Background()) })
	return g, fake
}

func writeFile(t *testing.T, path, content string) {
	t.Helper()
	require.NoError(t, os.MkdirAll(filepath.Dir(path), 0o755))
	require.NoError(t, os.WriteFile(path, []byte(content), 0o644))
}

// writeSparseFile creates a file of size bytes without writing them, so
// a test can name an over-cap file for free.
func writeSparseFile(t *testing.T, path string, size int64) {
	t.Helper()
	f, err := os.Create(path)
	require.NoError(t, err)
	require.NoError(t, f.Truncate(size))
	require.NoError(t, f.Close())
}

// mentionChunks writes n sparse files of size bytes each and returns the
// mentions naming them, so a test reaches the byte cap without writing
// that many bytes to disk.
func mentionChunks(t *testing.T, root string, n int, size int64) []string {
	t.Helper()
	mentions := make([]string, n)
	for i := range mentions {
		name := "chunk-" + strconv.Itoa(i) + ".bin"
		writeSparseFile(t, filepath.Join(root, name), size)
		mentions[i] = name
	}
	return mentions
}

func TestMentionAttachmentsReadsFilesInsideTheRoot(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "internal", "parser", "parser.go"), "package parser\n")
	writeFile(t, filepath.Join(root, "README.md"), "# Parser\n")
	require.NoError(t, os.Mkdir(filepath.Join(root, "docs"), 0o755))

	atts, skipped, err := mentionAttachments(root, []string{
		"internal/parser/parser.go",
		"README.md",
		"./README.md",    // The same file twice attaches once.
		"docs",           // A directory is skipped.
		"missing.go",     // A missing file is skipped.
		"internal\\x.go", // A backslash is a name character on Unix: missing, skipped.
	}, 0)
	require.NoError(t, err)
	require.Len(t, atts, 2)
	require.Equal(t, "parser.go", atts[0].FileName)
	require.Equal(t, "internal/parser/parser.go", atts[0].FilePath)
	require.Equal(t, "package parser\n", string(atts[0].Content))
	require.Contains(t, atts[0].MimeType, "text/plain")
	require.Equal(t, "README.md", atts[1].FileName)
	require.Equal(t, "README.md", atts[1].FilePath)
	require.Equal(t, []mentionSkip{
		{Path: "docs", Reason: mentionNotAFile},
		{Path: "missing.go", Reason: mentionMissing},
		{Path: `internal\x.go`, Reason: mentionMissing},
	}, skipped)
}

// TestMentionAttachmentsAttachesAnInsideSymlink pins the other half of
// the path rule: a link that stays inside the working directory is read
// like the file it names.
func TestMentionAttachmentsAttachesAnInsideSymlink(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "real", "file.txt"), "inside\n")
	require.NoError(t, os.Symlink("real", filepath.Join(root, "linkdir")))
	require.NoError(t, os.Symlink("real/file.txt", filepath.Join(root, "link.txt")))

	atts, skipped, err := mentionAttachments(root, []string{"link.txt", "linkdir/file.txt"}, 0)
	require.NoError(t, err)
	require.Empty(t, skipped)
	require.Len(t, atts, 2)
	require.Equal(t, "link.txt", atts[0].FilePath)
	require.Equal(t, "link.txt", atts[0].FileName)
	require.Equal(t, "inside\n", string(atts[0].Content))
	require.Equal(t, "linkdir/file.txt", atts[1].FilePath)
	require.Equal(t, "file.txt", atts[1].FileName)
	require.Equal(t, "inside\n", string(atts[1].Content))
}

func TestMentionAttachmentsSkipsAFileOverTheCap(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	big := make([]byte, maxMentionBytes+1)
	require.NoError(t, os.WriteFile(filepath.Join(root, "big.bin"), big, 0o644))
	atts, skipped, err := mentionAttachments(root, []string{"big.bin"}, 0)
	require.NoError(t, err)
	require.Empty(t, atts)
	require.Equal(t, []mentionSkip{{Path: "big.bin", Reason: mentionTooLarge}}, skipped)
}

// TestMentionAttachmentsRefusesMoreThanTheFormCap pins the request-wide
// cap: the files a prompt mentions may not add up to more than the
// multipart body cap, so one prompt cannot hold an unbounded transcript
// in the gateway.
func TestMentionAttachmentsRefusesMoreThanTheFormCap(t *testing.T) {
	t.Parallel()
	const chunk = 3 << 20
	root := t.TempDir()
	mentions := mentionChunks(t, root, int(maxPromptBytes/chunk)+1, chunk)
	_, _, err := mentionAttachments(root, mentions, 0)
	require.ErrorIs(t, err, errMentionsTooLarge)
}

// TestMentionAttachmentsCountsTheUploads pins the combined budget: the
// bytes a prompt already carries as attachments count toward the same
// maxPromptBytes cap as the files its mentions add, so the two together
// cannot take the run past the request cap.
func TestMentionAttachmentsCountsTheUploads(t *testing.T) {
	t.Parallel()
	const chunk = 3 << 20
	root := t.TempDir()
	mentions := mentionChunks(t, root, 1, chunk)

	// The uploads leave one byte less than the mention needs: the pair is
	// refused, not sent over the cap.
	_, _, err := mentionAttachments(root, mentions, maxPromptBytes-chunk+1)
	require.ErrorIs(t, err, errMentionsTooLarge)

	// With the whole chunk left, the same mention fits.
	atts, skipped, err := mentionAttachments(root, mentions, maxPromptBytes-chunk)
	require.NoError(t, err)
	require.Empty(t, skipped)
	require.Len(t, atts, 1)
	require.Equal(t, "chunk-0.bin", atts[0].FileName)
}

// TestReadMentionDataRefusesAFileThatGrewPastTheLimit pins the bounded
// read: a file that outgrew the size seen at stat is skipped, never cut
// at the cap and attached short. The small limit stands in for
// maxMentionBytes so the test need not write five megabytes.
func TestReadMentionDataRefusesAFileThatGrewPastTheLimit(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "grew.txt")
	require.NoError(t, os.WriteFile(path, []byte("0123456789"), 0o644))

	f, err := os.Open(path)
	require.NoError(t, err)
	data, ok, err := readMentionData(f, 4)
	f.Close()
	require.NoError(t, err)
	require.False(t, ok, "a file over the limit is skipped, not truncated")
	require.Nil(t, data)

	f, err = os.Open(path)
	require.NoError(t, err)
	data, ok, err = readMentionData(f, 10)
	f.Close()
	require.NoError(t, err)
	require.True(t, ok)
	require.Equal(t, "0123456789", string(data))
}

func TestMentionAttachmentsRefusesEscapes(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	outside := t.TempDir()
	writeFile(t, filepath.Join(root, "inside.txt"), "inside")
	writeFile(t, filepath.Join(outside, "secret.txt"), "secret")
	require.NoError(t, os.Symlink(filepath.Join(outside, "secret.txt"), filepath.Join(root, "link.txt")))
	require.NoError(t, os.Symlink(outside, filepath.Join(root, "linkdir")))

	for _, m := range []string{
		"../" + filepath.Base(outside) + "/secret.txt",
		"../../etc/passwd",
		filepath.Join(outside, "secret.txt"),
		filepath.Join(root, "inside.txt"), // Absolute, even inside the root.
		"/etc/passwd",
		"link.txt",
		"linkdir/secret.txt",
		"a\x00b",
		"",
	} {
		_, _, err := mentionAttachments(root, []string{m}, 0)
		require.ErrorIs(t, err, errBadMention, "mention %q", m)
	}
}

func TestMentionAttachmentsCapsTheCount(t *testing.T) {
	t.Parallel()
	mentions := make([]string, maxMentions+1)
	for i := range mentions {
		mentions[i] = "f" + strconv.Itoa(i) + ".go"
	}
	_, _, err := mentionAttachments(t.TempDir(), mentions, 0)
	require.ErrorIs(t, err, errTooManyMentions)
}

// TestPromptAttachesMentions pins the route: uploads first, then the
// mentioned files, and the prompt text unchanged.
func TestPromptAttachesMentions(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "parser.go"), "package parser\n")
	g, fake := startTestAt(t, root)
	got := make(chan []message.Attachment, 1)
	fake.OnRun = func(_ context.Context, _, _ string, att []message.Attachment) error {
		got <- att
		return nil
	}
	rsp := postPrompt(t, g, "s1", "Fix @parser.go", "parser.go")
	body, err := io.ReadAll(rsp.Body)
	rsp.Body.Close()
	require.NoError(t, err)
	require.Equal(t, http.StatusAccepted, rsp.StatusCode)
	var answer struct {
		Accepted bool          `json:"accepted"`
		Skipped  []mentionSkip `json:"skipped"`
	}
	require.NoError(t, json.Unmarshal(body, &answer))
	require.True(t, answer.Accepted)
	require.Empty(t, answer.Skipped)
	select {
	case att := <-got:
		require.Len(t, att, 1)
		require.Equal(t, "parser.go", att[0].FileName)
		require.Equal(t, "parser.go", att[0].FilePath)
	case <-time.After(2 * time.Second):
		t.Fatal("AgentRun not called")
	}
	require.Contains(t, fake.CallLog(), "AgentRun:s1:Fix @parser.go")
}

// TestPromptReportsSkippedMentions pins the 202 body: a mention the
// gateway leaves for the agent comes back by the path the browser sent
// and a generic reason, and the run still starts.
func TestPromptReportsSkippedMentions(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "ok.go"), "package ok\n")
	require.NoError(t, os.Mkdir(filepath.Join(root, "docs"), 0o755))
	writeSparseFile(t, filepath.Join(root, "big.bin"), maxMentionBytes+1)
	g, fake := startTestAt(t, root)
	got := make(chan []message.Attachment, 1)
	fake.OnRun = func(_ context.Context, _, _ string, att []message.Attachment) error {
		got <- att
		return nil
	}
	rsp := postPrompt(t, g, "s1", "see @ok.go", "ok.go", "docs", "missing.go", "big.bin")
	body, err := io.ReadAll(rsp.Body)
	rsp.Body.Close()
	require.NoError(t, err)
	require.Equal(t, http.StatusAccepted, rsp.StatusCode)
	var answer struct {
		Accepted bool          `json:"accepted"`
		Skipped  []mentionSkip `json:"skipped"`
	}
	require.NoError(t, json.Unmarshal(body, &answer))
	require.True(t, answer.Accepted)
	require.Equal(t, []mentionSkip{
		{Path: "docs", Reason: mentionNotAFile},
		{Path: "missing.go", Reason: mentionMissing},
		{Path: "big.bin", Reason: mentionTooLarge},
	}, answer.Skipped)
	for _, s := range answer.Skipped {
		require.False(t, filepath.IsAbs(s.Path), "skipped path must stay relative")
	}
	select {
	case att := <-got:
		require.Len(t, att, 1)
		require.Equal(t, "ok.go", att[0].FilePath)
	case <-time.After(2 * time.Second):
		t.Fatal("AgentRun not called")
	}
	require.Contains(t, fake.CallLog(), "AgentRun:s1:see @ok.go")
}

// TestPromptRefusesEscapingMentions pins the security answer at the
// route: a refused mention starts no run at all.
func TestPromptRefusesEscapingMentions(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	g, fake := startTestAt(t, root)
	for _, m := range []string{"../../etc/passwd", "/etc/passwd"} {
		rsp := postPrompt(t, g, "s1", "read it", m)
		body, err := io.ReadAll(rsp.Body)
		rsp.Body.Close()
		require.NoError(t, err)
		require.Equal(t, http.StatusBadRequest, rsp.StatusCode)
		var envelope struct {
			Code string `json:"code"`
		}
		require.NoError(t, json.Unmarshal(body, &envelope))
		require.Equal(t, "bad_mention", envelope.Code)
	}
	require.NotContains(t, fake.CallLog(), "AgentRun:s1:read it")
}

// TestPromptRefusesTooManyMentionBytes pins the route answer for the
// request-wide cap: a clear code and no run.
func TestPromptRefusesTooManyMentionBytes(t *testing.T) {
	t.Parallel()
	const chunk = 3 << 20
	root := t.TempDir()
	mentions := mentionChunks(t, root, int(maxPromptBytes/chunk)+1, chunk)
	g, fake := startTestAt(t, root)
	rsp := postPrompt(t, g, "s1", "read them", mentions...)
	body, err := io.ReadAll(rsp.Body)
	rsp.Body.Close()
	require.NoError(t, err)
	require.Equal(t, http.StatusBadRequest, rsp.StatusCode)
	var envelope struct {
		Code string `json:"code"`
	}
	require.NoError(t, json.Unmarshal(body, &envelope))
	require.Equal(t, "mentions_too_large", envelope.Code)
	require.NotContains(t, fake.CallLog(), "AgentRun:s1:read them")
}

// TestPromptCountsUploadsAgainstTheFormCap pins the route total: the bytes
// a prompt uploads reach mentionAttachments, so the uploads and the files
// its mentions add share one maxPromptBytes budget. Ten 3 MiB mentions plus
// a 2 MiB upload land exactly on the cap and the run starts; one more byte
// of mentioned file refuses the prompt.
func TestPromptCountsUploadsAgainstTheFormCap(t *testing.T) {
	t.Parallel()
	const chunk = 3 << 20
	root := t.TempDir()
	mentions := mentionChunks(t, root, 10, chunk) // 30 MiB
	writeFile(t, filepath.Join(root, "one.bin"), "x")
	g, fake := startTestAt(t, root)
	upload := make([]byte, 2<<20)

	exactly := postPromptAttachment(t, g, "s1", "read these", "upload.bin", upload, mentions...)
	exactly.Body.Close()
	require.Equal(t, http.StatusAccepted, exactly.StatusCode)
	require.Eventually(t, func() bool {
		return slices.Contains(fake.CallLog(), "AgentRun:s1:read these")
	}, 2*time.Second, 10*time.Millisecond, "the run on the cap must start")

	over := append(append([]string{}, mentions...), "one.bin")
	rsp := postPromptAttachment(t, g, "s1", "read over", "upload.bin", upload, over...)
	body, err := io.ReadAll(rsp.Body)
	rsp.Body.Close()
	require.NoError(t, err)
	require.Equal(t, http.StatusBadRequest, rsp.StatusCode)
	var envelope struct {
		Code string `json:"code"`
	}
	require.NoError(t, json.Unmarshal(body, &envelope))
	require.Equal(t, "mentions_too_large", envelope.Code)
	require.NotContains(t, fake.CallLog(), "AgentRun:s1:read over")
}

// TestPromptRefusesTooManyMentions pins the count cap at the route.
func TestPromptRefusesTooManyMentions(t *testing.T) {
	t.Parallel()
	g, fake := startTestAt(t, t.TempDir())
	mentions := make([]string, maxMentions+1)
	for i := range mentions {
		mentions[i] = "f" + strconv.Itoa(i) + ".go"
	}
	rsp := postPrompt(t, g, "s1", "read them", mentions...)
	body, err := io.ReadAll(rsp.Body)
	rsp.Body.Close()
	require.NoError(t, err)
	require.Equal(t, http.StatusBadRequest, rsp.StatusCode)
	var envelope struct {
		Code string `json:"code"`
	}
	require.NoError(t, json.Unmarshal(body, &envelope))
	require.Equal(t, "too_many_mentions", envelope.Code)
	require.NotContains(t, fake.CallLog(), "AgentRun:s1:read them")
}

// TestMentionAttachmentsAttachesAnInsideAbsoluteSymlink pins the case an
// os.Root refuses on its own: a link whose target is written as an
// absolute path. The resolve already proved the target stays inside, so
// the read goes through the resolved path relative to the root instead of
// the link.
func TestMentionAttachmentsAttachesAnInsideAbsoluteSymlink(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "real", "file.txt"), "inside\n")
	require.NoError(t, os.Symlink(filepath.Join(root, "real", "file.txt"), filepath.Join(root, "link.txt")))

	atts, skipped, err := mentionAttachments(root, []string{"link.txt"}, 0)
	require.NoError(t, err)
	require.Empty(t, skipped)
	require.Len(t, atts, 1)
	require.Equal(t, "link.txt", atts[0].FilePath)
	require.Equal(t, "link.txt", atts[0].FileName)
	require.Equal(t, "inside\n", string(atts[0].Content))
}
