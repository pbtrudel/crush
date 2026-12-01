package tools

import (
	"context"
	_ "embed"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"charm.land/fantasy"
	"github.com/charmbracelet/crush/internal/diff"
	"github.com/charmbracelet/crush/internal/filepathext"
	"github.com/charmbracelet/crush/internal/filetracker"
	"github.com/charmbracelet/crush/internal/fsext"
	"github.com/charmbracelet/crush/internal/history"
	"github.com/charmbracelet/crush/internal/home"

	"github.com/charmbracelet/crush/internal/lsp"
	"github.com/charmbracelet/crush/internal/permission"
)

type EditParams struct {
	FilePath   string `json:"file_path" description:"The absolute path to the file to modify"`
	OldString  string `json:"old_string" description:"The text to replace"`
	NewString  string `json:"new_string" description:"The text to replace it with"`
	ReplaceAll bool   `json:"replace_all,omitempty" description:"Replace all occurrences of old_string (default false)"`
}

type EditPermissionsParams struct {
	FilePath   string `json:"file_path"`
	OldContent string `json:"old_content,omitempty"`
	NewContent string `json:"new_content,omitempty"`
}

type EditResponseMetadata struct {
	Additions  int    `json:"additions"`
	Removals   int    `json:"removals"`
	OldContent string `json:"old_content,omitempty"`
	NewContent string `json:"new_content,omitempty"`
	// UnreadEdit marks an edit applied to a file the read guard refused.
	UnreadEdit bool `json:"unread_edit,omitempty"`
}

const EditToolName = "edit"

//go:embed edit.md
var editDescription string

type editContext struct {
	ctx         context.Context
	permissions permission.Service
	files       history.Service
	filetracker filetracker.Service
	workingDir  string
	// callID is the tool call running the edit, recorded with the version
	// that holds its output.
	callID string
	// withoutRead is the edit_without_read option: an exact, unique match
	// applies to a file the read guard refuses.
	withoutRead bool
}

func NewEditTool(
	lspManager *lsp.Manager,
	permissions permission.Service,
	files history.Service,
	filetracker filetracker.Service,
	workingDir string,
	editWithoutRead bool,
) fantasy.AgentTool {
	return fantasy.NewAgentTool(
		EditToolName,
		editDescription,
		func(ctx context.Context, params EditParams, call fantasy.ToolCall) (fantasy.ToolResponse, error) {
			workingDir := WorkingDirFrom(ctx, workingDir)
			if params.FilePath == "" {
				return fantasy.NewTextErrorResponse("file_path is required"), nil
			}

			params.FilePath = filepathext.SmartJoin(workingDir, home.Long(params.FilePath))

			var response fantasy.ToolResponse
			var err error

			editCtx := editContext{
				ctx:         ctx,
				permissions: permissions,
				files:       files,
				filetracker: filetracker,
				workingDir:  workingDir,
				callID:      call.ID,
				withoutRead: editWithoutRead,
			}

			if params.OldString == "" {
				response, err = createNewFile(editCtx, params.FilePath, params.NewString, call)
			} else if params.NewString == "" {
				response, err = deleteContent(editCtx, params.FilePath, params.OldString, params.ReplaceAll, call)
			} else {
				response, err = replaceContent(editCtx, params.FilePath, params.OldString, params.NewString, params.ReplaceAll, call)
			}

			if err != nil {
				return response, err
			}
			if response.IsError {
				// Return early if there was an error during content replacement
				// This prevents unnecessary LSP diagnostics processing
				return response, nil
			}

			notifyLSPs(ctx, lspManager, params.FilePath)

			text := fmt.Sprintf("<result>\n%s\n</result>\n", response.Content)
			text += getActionableDiagnostics(params.FilePath, lspManager)
			response.Content = text
			return response, nil
		},
	)
}

func createNewFile(edit editContext, filePath, content string, call fantasy.ToolCall) (fantasy.ToolResponse, error) {
	fileInfo, err := os.Stat(filePath)
	if err == nil {
		if fileInfo.IsDir() {
			return fantasy.NewTextErrorResponse(fmt.Sprintf("path is a directory, not a file: %s", filePath)), nil
		}
		return fantasy.NewTextErrorResponse(fmt.Sprintf("file already exists: %s", filePath)), nil
	} else if !os.IsNotExist(err) {
		return fantasy.NewTextErrorResponse(fmt.Sprintf("Failed to access file: %s", err)), nil
	}

	sessionID := GetSessionFromContext(edit.ctx)
	if sessionID == "" {
		return fantasy.ToolResponse{}, fmt.Errorf("session ID is required for creating a new file")
	}

	_, additions, removals := diff.GenerateDiff(
		"",
		content,
		strings.TrimPrefix(filePath, edit.workingDir),
	)
	p, err := edit.permissions.Request(
		edit.ctx,
		permission.CreatePermissionRequest{
			SessionID:   sessionID,
			Path:        fsext.PathOrPrefix(filePath, edit.workingDir),
			ToolCallID:  call.ID,
			ToolName:    EditToolName,
			Action:      "write",
			Description: fmt.Sprintf("Create file %s", filePath),
			Params: EditPermissionsParams{
				FilePath:   filePath,
				OldContent: "",
				NewContent: content,
			},
		},
	)
	if err != nil {
		return fantasy.ToolResponse{}, err
	}
	if !p {
		return permissionDeniedWithMetadata(EditResponseMetadata{
			OldContent: "",
			NewContent: content,
			Additions:  additions,
			Removals:   removals,
		}), nil
	}

	if fileChangedSinceLoad(filePath, "", false) {
		return staleWriteError(filePath), nil
	}

	if err = writeFileWithParents(filePath, []byte(content)); err != nil {
		return fantasy.NewTextErrorResponse(fmt.Sprintf("Failed to write file: %s", err)), nil
	}

	// File can't be in the history so we create a new file history
	_, err = edit.files.Create(edit.ctx, sessionID, filePath, "")
	if err != nil {
		slog.Error("Error creating file history", "error", err)
	}

	// Add the new content to the file history
	_, err = edit.files.CreateVersion(history.WithToolCallID(edit.ctx, edit.callID), sessionID, filePath, content)
	if err != nil {
		// Log error but don't fail the operation
		slog.Error("Error creating file history version", "error", err)
	}

	edit.filetracker.RecordRead(edit.ctx, sessionID, filePath)

	return fantasy.WithResponseMetadata(
		fantasy.NewTextResponse("File created: "+filePath),
		EditResponseMetadata{
			OldContent: "",
			NewContent: content,
			Additions:  additions,
			Removals:   removals,
		},
	), nil
}

// findAndReplace performs a find-and-replace on content. When replaceAll is
// false it requires exactly one match. If an exact match fails, it falls back
// to whitespace-normalized matching and, failing that, returns a diagnostic
// hint describing why the replacement could not be made. The returned boolean
// reports whether the replacement relied on the whitespace-normalized
// fallback rather than an exact match.
func findAndReplace(content, old, new string, replaceAll bool) (string, bool, error) {
	if replaceAll {
		if strings.Contains(content, old) {
			return strings.ReplaceAll(content, old, new), false, nil
		}
	} else {
		index := strings.Index(content, old)
		switch {
		case index == -1:
			// Fall through to the fuzzy fallback below.
		case index != strings.LastIndex(content, old):
			return "", false, &editMatchError{kind: ErrorKindMultipleMatches, msg: multipleMatchesMessage(content, old)}
		default:
			return content[:index] + new + content[index+len(old):], false, nil
		}
	}

	if result, ok := normalizedReplace(content, old, new, replaceAll); ok {
		return result, true, nil
	}
	return "", false, notFoundError(content, old)
}

// maxListedMatches bounds how many match lines an error message names.
const maxListedMatches = 10

// multipleMatchesMessage reports the "several matches" failure along with
// the number of matches and the lines they start on, so the model can add
// the context it needs on its next call instead of guessing again.
func multipleMatchesMessage(content, old string) string {
	msg := "old_string appears multiple times in the file. Please provide more context to ensure a unique match, or set replace_all to true"
	if old == "" {
		return msg
	}
	var lines []string
	count := 0
	for offset := 0; offset <= len(content); {
		index := strings.Index(content[offset:], old)
		if index == -1 {
			break
		}
		index += offset
		count++
		if len(lines) < maxListedMatches {
			lines = append(lines, strconv.Itoa(1+strings.Count(content[:index], "\n")))
		}
		offset = index + len(old)
	}
	if count < 2 {
		return msg
	}
	// The two sentences read as one paragraph, so the first has to end
	// before the count starts.
	sep := " "
	if !strings.HasSuffix(msg, ".") {
		sep = ". "
	}
	if count > len(lines) {
		return fmt.Sprintf("%s%sIt matches %d times, the first %d on lines %s.", msg, sep, count, len(lines), humanList(lines))
	}
	return fmt.Sprintf("%s%sIt matches %d times, starting on lines %s.", msg, sep, count, humanList(lines))
}

// humanList formats a short list the way the error messages read, as in
// "12, 40 and 77".
func humanList(items []string) string {
	if len(items) <= 2 {
		return strings.Join(items, " and ")
	}
	return strings.Join(items[:len(items)-1], ", ") + " and " + items[len(items)-1]
}

// withWhitespaceNote appends the whitespace auto-correction note to a tool
// response message when the edit did not match the file byte-for-byte.
func withWhitespaceNote(message string, whitespaceCorrected bool) string {
	if !whitespaceCorrected {
		return message
	}
	return message + "\n" + whitespaceCorrectedNote
}

// notFoundError builds the "old_string not found" error, appending a
// diagnostic hint when one is available to help the caller self-correct.
func notFoundError(content, old string) error {
	msg := "old_string not found in file. Make sure it matches exactly, including whitespace and line breaks"
	if hint := diagnoseMismatch(content, old); hint != "" {
		msg += "\n\n" + hint
	}
	return &editMatchError{kind: ErrorKindTextNotFound, msg: msg}
}

// alreadyApplied reports a resend of an edit the file already carries:
// old_string is gone and new_string is there exactly once, so the wanted
// text is present and the call needs no change. It answers false for every
// other failure, which keeps a genuinely missing old_string an error.
func alreadyApplied(content, newString string, err error) (fantasy.ToolResponse, bool) {
	if errorKindOf(err) != ErrorKindTextNotFound || !editedTextProvesItself(newString) {
		return fantasy.ToolResponse{}, false
	}
	if strings.Count(content, newString) != 1 {
		return fantasy.ToolResponse{}, false
	}
	return fantasy.NewTextResponse("No change needed: this call changed nothing because the file already contains new_string once and no longer contains old_string."), true
}

// editedTextProvesItself reports whether new_string is specific enough that
// finding it once means the edit is already applied. A short single-line
// string such as "return nil" turns up in most files, so the old_string is
// more likely stale than the edit done; a long string or one spanning several
// lines is the edit itself.
func editedTextProvesItself(newString string) bool {
	return utf8.RuneCountInString(newString) >= 20 || strings.Contains(newString, "\n")
}

// editMatchError is a find-and-replace that could not be applied. The
// message is what the model reads; the kind is what the session log
// records, so a report never has to match the wording.
type editMatchError struct {
	kind ErrorKind
	msg  string
}

func (e *editMatchError) Error() string { return e.msg }

// errorKindOf returns the kind of a failed edit, or "" for a failure the
// session log does not classify.
func errorKindOf(err error) ErrorKind {
	if matchErr, ok := errors.AsType[*editMatchError](err); ok {
		return matchErr.kind
	}
	return ""
}

// editErrorResponse turns a failed edit into its response, recording the
// failure's kind when it has one.
func editErrorResponse(err error) fantasy.ToolResponse {
	resp := fantasy.NewTextErrorResponse(err.Error())
	if kind := errorKindOf(err); kind != "" {
		resp = withErrorKind(resp, kind)
	}
	return resp
}

// commitFileChange writes newContent to filePath, updates the file history,
// and records the read in the file tracker. It skips the read record when
// recordRead is false, which is what an edit to a file not read first does:
// the model never read the file and the record must not claim it did.
// Callers must convert line endings before calling this function.
func commitFileChange(edit editContext, sessionID, filePath, oldContent, newContent string, recordRead bool) error {
	if err := os.WriteFile(filePath, []byte(newContent), 0o644); err != nil {
		return fmt.Errorf("failed to write file: %w", err)
	}

	file, err := edit.files.GetByPathAndSession(edit.ctx, filePath, sessionID)
	if err != nil {
		_, err = edit.files.Create(edit.ctx, sessionID, filePath, oldContent)
		if err != nil {
			slog.Error("Error creating file history", "error", err)
		}
	}
	if file.Content != oldContent {
		// User manually changed the content; store an intermediate version.
		if _, err := edit.files.CreateVersion(edit.ctx, sessionID, filePath, oldContent); err != nil {
			slog.Error("Error creating file history version", "error", err)
		}
	}
	if _, err := edit.files.CreateVersion(history.WithToolCallID(edit.ctx, edit.callID), sessionID, filePath, newContent); err != nil {
		slog.Error("Error creating file history version", "error", err)
	}

	if recordRead {
		edit.filetracker.RecordRead(edit.ctx, sessionID, filePath)
	}
	return nil
}

// existingFile is a file an edit tool opened: its content, and what the read
// guard says about reading it first.
type existingFile struct {
	sessionID string
	// content has Unix line endings.
	content string
	// raw is the content exactly as it was read, so a write can tell
	// whether the file changed while the permission prompt was open.
	raw    string
	isCrlf bool
	guard  readGuard
}

// fileChangedSinceLoad reports whether filePath no longer holds content, the
// bytes read before the permission prompt. A file that did not exist then and
// does now counts as changed, because writing it would erase what was
// created meanwhile.
func fileChangedSinceLoad(filePath, content string, existed bool) bool {
	current, err := os.ReadFile(filePath)
	if err != nil {
		return existed
	}
	return !existed || string(current) != content
}

// staleWriteError is the response for a write whose file changed on disk
// while the prompt was open: the write would erase that change, so it stops
// and asks for a new read instead.
func staleWriteError(filePath string) fantasy.ToolResponse {
	return withErrorKind(
		fantasy.NewTextErrorResponse(fmt.Sprintf("file %s changed while awaiting permission; read it again", filePath)),
		ErrorKindChangedSinceRead,
	)
}

// loadExistingFile opens a file for an edit. With the option off, a file the
// read guard refuses is refused here, before the content is read, exactly as
// it was before the option existed. With the option on, the content comes
// back with the guard, and the caller decides whether an exact, unique match
// lets the edit apply.
func loadExistingFile(edit editContext, filePath, sessionError string, oldStrings ...string) (existingFile, fantasy.ToolResponse, error) {
	fileInfo, err := os.Stat(filePath)
	if err != nil {
		if os.IsNotExist(err) {
			return existingFile{}, fantasy.NewTextErrorResponse(fmt.Sprintf("file not found: %s", filePath)), nil
		}
		return existingFile{}, fantasy.NewTextErrorResponse(fmt.Sprintf("Failed to access file: %s", err)), nil
	}

	if fileInfo.IsDir() {
		return existingFile{}, fantasy.NewTextErrorResponse(fmt.Sprintf("path is a directory, not a file: %s", filePath)), nil
	}

	sessionID := GetSessionFromContext(edit.ctx)
	if sessionID == "" {
		return existingFile{}, fantasy.ToolResponse{}, fmt.Errorf("%s", sessionError)
	}

	var guard readGuard
	lastRead := edit.filetracker.LastReadTime(edit.ctx, sessionID, filePath)
	// The tracked read has millisecond resolution, so the modification time
	// is compared at the same resolution: a file this call's own write
	// touched a fraction of a millisecond after the read is not a change.
	modTime := fileInfo.ModTime().Truncate(time.Millisecond)
	switch {
	case lastRead.IsZero():
		guard = readGuard{kind: ErrorKindNotRead, text: "you must read the file before editing it. Use the View tool first"}
	case modTime.After(lastRead):
		guard = readGuard{kind: ErrorKindChangedSinceRead, text: fmt.Sprintf(
			"file %s has been modified since it was last read (mod time: %s, last read: %s)",
			filePath, modTime.Format(time.RFC3339), lastRead.Format(time.RFC3339),
		)}
	}

	if guard.refused() && !editWithoutReadEnabled(edit.withoutRead) {
		var oldString string
		if len(oldStrings) > 0 {
			oldString = oldStrings[0]
		}
		return existingFile{}, edit.refuseWithContent(guard, filePath, oldString, false), nil
	}

	content, err := os.ReadFile(filePath)
	if err != nil {
		return existingFile{}, fantasy.NewTextErrorResponse(fmt.Sprintf("Failed to read file: %s", err)), nil
	}

	file := existingFile{sessionID: sessionID, guard: guard, raw: string(content)}
	file.content, file.isCrlf = fsext.ToUnixLineEndings(string(content))
	return file, fantasy.ToolResponse{}, nil
}

func deleteContent(edit editContext, filePath, oldString string, replaceAll bool, call fantasy.ToolCall) (fantasy.ToolResponse, error) {
	file, resp, err := loadExistingFile(edit, filePath, "session ID is required for deleting content", oldString)
	if err != nil {
		return fantasy.ToolResponse{}, err
	}
	if resp.Content != "" || resp.IsError {
		return resp, nil
	}
	sessionID, oldContent, isCrlf := file.sessionID, file.content, file.isCrlf

	newContent, whitespaceCorrected, err := findAndReplace(oldContent, oldString, "", replaceAll)
	if err != nil {
		return editErrorResponse(err), nil
	}
	degraded, refused := edit.mayEditUnread(file.guard, replaceAll, whitespaceCorrected)
	if refused {
		return edit.refuseWithContent(file.guard, filePath, oldString, true), nil
	}

	_, additions, removals := diff.GenerateDiff(
		oldContent,
		newContent,
		strings.TrimPrefix(filePath, edit.workingDir),
	)

	p, err := edit.permissions.Request(
		edit.ctx,
		permission.CreatePermissionRequest{
			SessionID:   sessionID,
			Path:        fsext.PathOrPrefix(filePath, edit.workingDir),
			ToolCallID:  call.ID,
			ToolName:    EditToolName,
			Action:      "write",
			Description: fmt.Sprintf("Delete content from file %s", filePath),
			Params: EditPermissionsParams{
				FilePath:   filePath,
				OldContent: oldContent,
				NewContent: newContent,
			},
		},
	)
	if err != nil {
		return fantasy.ToolResponse{}, err
	}
	if !p {
		return permissionDeniedWithMetadata(EditResponseMetadata{
			OldContent: oldContent,
			NewContent: newContent,
			Additions:  additions,
			Removals:   removals,
		}), nil
	}

	if fileChangedSinceLoad(filePath, file.raw, true) {
		return staleWriteError(filePath), nil
	}

	writeContent := newContent
	if isCrlf {
		writeContent, _ = fsext.ToWindowsLineEndings(writeContent)
	}

	if err := commitFileChange(edit, sessionID, filePath, oldContent, writeContent, !degraded); err != nil {
		return fantasy.NewTextErrorResponse(fmt.Sprintf("Failed to write file: %s", err)), nil
	}

	message := withWhitespaceNote("Content deleted from file: "+filePath, whitespaceCorrected)
	if degraded {
		message += "\n" + unreadEditNote
	}
	return fantasy.WithResponseMetadata(
		fantasy.NewTextResponse(message),
		EditResponseMetadata{
			OldContent: oldContent,
			NewContent: writeContent,
			Additions:  additions,
			Removals:   removals,
			UnreadEdit: degraded,
		},
	), nil
}

func replaceContent(edit editContext, filePath, oldString, newString string, replaceAll bool, call fantasy.ToolCall) (fantasy.ToolResponse, error) {
	file, resp, err := loadExistingFile(edit, filePath, "session ID is required for editing a file", oldString)
	if err != nil {
		return fantasy.ToolResponse{}, err
	}
	if resp.Content != "" || resp.IsError {
		return resp, nil
	}
	sessionID, oldContent, isCrlf := file.sessionID, file.content, file.isCrlf

	result, whitespaceCorrected, err := findAndReplace(oldContent, oldString, newString, replaceAll)
	if err != nil {
		if resp, done := alreadyApplied(oldContent, newString, err); done {
			return resp, nil
		}
		return editErrorResponse(err), nil
	}
	degraded, refused := edit.mayEditUnread(file.guard, replaceAll, whitespaceCorrected)
	if refused {
		return edit.refuseWithContent(file.guard, filePath, oldString, true), nil
	}
	if result == oldContent {
		return fantasy.NewTextErrorResponse("new content is the same as old content. No changes made."), nil
	}

	_, additions, removals := diff.GenerateDiff(
		oldContent,
		result,
		strings.TrimPrefix(filePath, edit.workingDir),
	)

	p, err := edit.permissions.Request(
		edit.ctx,
		permission.CreatePermissionRequest{
			SessionID:   sessionID,
			Path:        fsext.PathOrPrefix(filePath, edit.workingDir),
			ToolCallID:  call.ID,
			ToolName:    EditToolName,
			Action:      "write",
			Description: fmt.Sprintf("Replace content in file %s", filePath),
			Params: EditPermissionsParams{
				FilePath:   filePath,
				OldContent: oldContent,
				NewContent: result,
			},
		},
	)
	if err != nil {
		return fantasy.ToolResponse{}, err
	}
	if !p {
		return permissionDeniedWithMetadata(EditResponseMetadata{
			OldContent: oldContent,
			NewContent: result,
			Additions:  additions,
			Removals:   removals,
		}), nil
	}

	if fileChangedSinceLoad(filePath, file.raw, true) {
		return staleWriteError(filePath), nil
	}

	writeContent := result
	if isCrlf {
		writeContent, _ = fsext.ToWindowsLineEndings(writeContent)
	}

	if err := commitFileChange(edit, sessionID, filePath, oldContent, writeContent, !degraded); err != nil {
		return fantasy.NewTextErrorResponse(fmt.Sprintf("Failed to write file: %s", err)), nil
	}

	message := withWhitespaceNote("Content replaced in file: "+filePath, whitespaceCorrected)
	if degraded {
		message += "\n" + unreadEditNote
	}
	return fantasy.WithResponseMetadata(
		fantasy.NewTextResponse(message),
		EditResponseMetadata{
			OldContent: oldContent,
			NewContent: writeContent,
			Additions:  additions,
			Removals:   removals,
			UnreadEdit: degraded,
		},
	), nil
}
