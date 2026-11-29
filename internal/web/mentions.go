package web

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/charmbracelet/crush/internal/message"
)

const (
	// maxMentions bounds the files one prompt may attach by mention.
	maxMentions = 20
	// maxMentionBytes is the largest file a mention attaches. A larger
	// one is skipped: the prompt still names it, and the agent can read
	// it in parts.
	maxMentionBytes = 5 << 20
)

// Reasons a mention is skipped, reported in the prompt answer.
const (
	// mentionTooLarge marks a file over maxMentionBytes.
	mentionTooLarge = "too_large"
	// mentionMissing marks a mention that could not be opened or read.
	mentionMissing = "missing"
	// mentionNotAFile marks a path that is not a regular file: a
	// directory, a FIFO, a device or a socket.
	mentionNotAFile = "not_a_file"
)

var (
	// errBadMention reports a mention that is not a path inside the
	// working directory: absolute, escaping with .., or resolving
	// through a symlink to somewhere else.
	errBadMention = errors.New("web: mention outside the working directory")
	// errTooManyMentions reports more than maxMentions mentions.
	errTooManyMentions = errors.New("web: too many mentions")
	// errMentionsTooLarge reports mentions whose files, added to the
	// bytes the prompt already carries as uploads, add up to more than
	// maxPromptBytes, the multipart body cap.
	errMentionsTooLarge = errors.New("web: mentioned files exceed the form cap")
)

// mentionSkip is a mention the gateway did not attach. Path is the
// mention as the browser sent it, root-relative and never absolute, and
// Reason is one of the generic mention reasons.
type mentionSkip struct {
	Path   string `json:"path"`
	Reason string `json:"reason"`
}

// mentionAttachments reads the files a prompt's @ mentions name, the way
// the TUI attaches a file it completes. Each mention is a slash-separated
// path relative to root. A path that leaves root, directly or through a
// symlink, refuses the whole prompt; a missing file, a directory, a
// special file or a file over maxMentionBytes is skipped and named in the
// answer. Duplicates attach once, in the order first named. uploaded is
// the number of bytes the prompt already carries as attachments; the
// files, together with uploaded, may not add up to more than
// maxPromptBytes, the multipart body cap, so one prompt cannot hold an
// unbounded payload in the gateway. The mention files are refused rather
// than sent over it.
//
// The files are opened through an os.Root, so a path swapped for a
// symlink after the check cannot lead the read outside the working
// directory: the resolve below only decides between a refusal and a
// skip.
func mentionAttachments(root string, mentions []string, uploaded int) ([]message.Attachment, []mentionSkip, error) {
	if len(mentions) > maxMentions {
		return nil, nil, errTooManyMentions
	}
	if len(mentions) == 0 {
		return nil, nil, nil
	}
	realRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		return nil, nil, fmt.Errorf("resolve working directory: %w", err)
	}
	dir, err := os.OpenRoot(root)
	if err != nil {
		return nil, nil, fmt.Errorf("open working directory: %w", err)
	}
	defer dir.Close()
	seen := make(map[string]struct{}, len(mentions))
	total := uploaded
	var out []message.Attachment
	var skipped []mentionSkip
	for _, mention := range mentions {
		rel, err := cleanMention(mention)
		if err != nil {
			return nil, nil, err
		}
		if _, dup := seen[rel]; dup {
			continue
		}
		seen[rel] = struct{}{}
		att, reason, err := readMention(dir, realRoot, rel, mention)
		if err != nil {
			return nil, nil, err
		}
		if reason != "" {
			skipped = append(skipped, mentionSkip{Path: mention, Reason: reason})
			continue
		}
		total += len(att.Content)
		if total > maxPromptBytes {
			return nil, nil, errMentionsTooLarge
		}
		out = append(out, att)
	}
	return out, skipped, nil
}

// cleanMention turns a mention into a clean relative path, refusing an
// empty one, an absolute one, a NUL byte and any .. that climbs out.
func cleanMention(mention string) (string, error) {
	if mention == "" || strings.ContainsRune(mention, 0) {
		return "", errBadMention
	}
	native := filepath.FromSlash(mention)
	if filepath.IsAbs(native) || filepath.VolumeName(native) != "" {
		return "", errBadMention
	}
	rel := filepath.Clean(native)
	if rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", errBadMention
	}
	return rel, nil
}

// readMention reads one cleaned mention. The resolved path must stay
// inside the resolved root, so a symlink that points out is refused like
// a .. path; the open through dir then refuses one swapped in later. It
// returns the reason a file is skipped, empty when it attached.
func readMention(dir *os.Root, realRoot, rel, sent string) (message.Attachment, string, error) {
	resolved, err := filepath.EvalSymlinks(filepath.Join(dir.Name(), rel))
	if err != nil {
		// A missing path, a path through a regular file and a symlink
		// loop are all the agent's to sort out.
		return message.Attachment{}, mentionMissing, nil
	}
	if !insideRoot(realRoot, resolved) {
		return message.Attachment{}, "", errBadMention
	}
	// Open the resolved target by its path relative to the root. os.Root
	// refuses an absolute symlink even when it stays inside the
	// workspace, so the original link would be skipped as missing; the
	// resolved path is a real file there, and a link swapped after the
	// check cannot lead this read outside the working directory.
	target, err := filepath.Rel(realRoot, resolved)
	if err != nil {
		return message.Attachment{}, mentionMissing, nil
	}
	// O_NONBLOCK keeps a FIFO from waiting for a writer; f.Stat refuses
	// it right after.
	f, err := dir.OpenFile(target, os.O_RDONLY|mentionOpenFlag, 0)
	if err != nil {
		return message.Attachment{}, openSkipReason(dir, target), nil
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return message.Attachment{}, mentionMissing, nil
	}
	if !info.Mode().IsRegular() {
		return message.Attachment{}, mentionNotAFile, nil
	}
	if info.Size() > maxMentionBytes {
		return message.Attachment{}, mentionTooLarge, nil
	}
	data, ok, err := readMentionData(f, maxMentionBytes)
	if err != nil {
		return message.Attachment{}, mentionMissing, nil
	}
	if !ok {
		return message.Attachment{}, mentionTooLarge, nil
	}
	return message.Attachment{
		FilePath: sent,
		FileName: filepath.Base(rel),
		MimeType: attachmentMime(data),
		Content:  data,
	}, "", nil
}

// openSkipReason names why a mention that would not open is skipped. A
// stat through the same root tells a directory or other special file
// from a path that is simply not there; either way nothing is attached.
func openSkipReason(dir *os.Root, rel string) string {
	info, err := dir.Stat(rel)
	if err == nil && !info.Mode().IsRegular() {
		return mentionNotAFile
	}
	return mentionMissing
}

// insideRoot reports whether path, with its symlinks resolved, lies
// inside root.
func insideRoot(root, path string) bool {
	rel, err := filepath.Rel(root, path)
	if err != nil {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// readMentionData reads r through a reader bounded to limit+1 bytes, so
// a file that grew after its stat cannot use more memory than the cap
// allows. It reports false, with no data, when the reader is longer than
// limit: the file is skipped rather than attached cut short.
func readMentionData(r io.Reader, limit int64) ([]byte, bool, error) {
	data, err := io.ReadAll(io.LimitReader(r, limit+1))
	if err != nil {
		return nil, false, err
	}
	if int64(len(data)) > limit {
		return nil, false, nil
	}
	return data, true, nil
}
