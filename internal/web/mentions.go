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

var (
	// errBadMention reports a mention that is not a path inside the
	// working directory: absolute, escaping with .., or resolving
	// through a symlink to somewhere else.
	errBadMention = errors.New("web: mention outside the working directory")
	// errTooManyMentions reports more than maxMentions mentions.
	errTooManyMentions = errors.New("web: too many mentions")
	// errMentionsTooLarge reports mentions whose files add up to more
	// than maxPromptBytes, the multipart body cap.
	errMentionsTooLarge = errors.New("web: mentioned files exceed the form cap")
)

// mentionAttachments reads the files a prompt's @ mentions name, the way
// the TUI attaches a file it completes. Each mention is a slash-separated
// path relative to root. A path that leaves root, directly or through a
// symlink, refuses the whole prompt; a missing file, a directory or a
// file over maxMentionBytes is skipped. Duplicates attach once, in the
// order first named. Files that add up to more than maxPromptBytes, the
// multipart body cap, refuse the prompt rather than send part of them.
func mentionAttachments(root string, mentions []string) ([]message.Attachment, error) {
	if len(mentions) > maxMentions {
		return nil, errTooManyMentions
	}
	if len(mentions) == 0 {
		return nil, nil
	}
	realRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		return nil, fmt.Errorf("resolve working directory: %w", err)
	}
	seen := make(map[string]struct{}, len(mentions))
	total := 0
	var out []message.Attachment
	for _, mention := range mentions {
		rel, err := cleanMention(mention)
		if err != nil {
			return nil, err
		}
		if _, dup := seen[rel]; dup {
			continue
		}
		seen[rel] = struct{}{}
		att, ok, err := readMention(root, realRoot, rel)
		if err != nil {
			return nil, err
		}
		if !ok {
			continue
		}
		total += len(att.Content)
		if total > maxPromptBytes {
			return nil, errMentionsTooLarge
		}
		out = append(out, att)
	}
	return out, nil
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
// a .. path. It reports false for a file it skips.
func readMention(root, realRoot, rel string) (message.Attachment, bool, error) {
	path := filepath.Join(root, rel)
	resolved, err := filepath.EvalSymlinks(path)
	if err != nil {
		// A missing path, a path through a regular file and a symlink
		// loop are all the agent's to sort out.
		return message.Attachment{}, false, nil
	}
	if !insideRoot(realRoot, resolved) {
		return message.Attachment{}, false, errBadMention
	}
	info, err := os.Stat(resolved)
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxMentionBytes {
		return message.Attachment{}, false, nil
	}
	data, ok, err := readMentionData(resolved, maxMentionBytes)
	if err != nil || !ok {
		return message.Attachment{}, false, nil
	}
	return message.Attachment{
		FilePath: path,
		FileName: filepath.Base(rel),
		MimeType: attachmentMime(data),
		Content:  data,
	}, true, nil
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

// readMentionData reads path through a reader bounded to limit+1 bytes,
// so a file that grew after its stat cannot use more memory than the cap
// allows. It reports false, with no data, when the file is longer than
// limit: the file is skipped rather than attached cut short.
func readMentionData(path string, limit int64) ([]byte, bool, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, false, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err != nil {
		return nil, false, err
	}
	if int64(len(data)) > limit {
		return nil, false, nil
	}
	return data, true, nil
}
