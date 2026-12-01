package model

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	tea "charm.land/bubbletea/v2"
	"charm.land/catwalk/v3/pkg/catwalk"

	"github.com/charmbracelet/crush/internal/config"
	"github.com/charmbracelet/crush/internal/csync"
	"github.com/charmbracelet/crush/internal/history"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/permission"
	"github.com/charmbracelet/crush/internal/ui/attachments"
	"github.com/charmbracelet/crush/internal/ui/completions"
	"github.com/charmbracelet/crush/internal/ui/dialog"
	"github.com/charmbracelet/crush/internal/ui/util"
	"github.com/charmbracelet/crush/internal/workspace"
	uv "github.com/charmbracelet/ultraviolet"
	"github.com/stretchr/testify/require"
)

// quietProbes marks the memoized workspace probes fresh so Update's TTL
// backstop does not put real workspace calls in the command it returns.
func quietProbes(u *UI) {
	u.agentBusyCache.set(false)
	u.permModeCache.set(permission.PermissionModeNormal)
	u.promptQueueCheckedAt = time.Now()
	u.lspCheckedAt = time.Now()
	u.mcpCheckedAt = time.Now()
}

// collectCmds executes a command, flattening the batches it returns, and
// collects the messages the commands produce.
func collectCmds(t *testing.T, cmd tea.Cmd) []tea.Msg {
	t.Helper()
	if cmd == nil {
		return nil
	}
	switch msg := cmd().(type) {
	case tea.BatchMsg:
		var msgs []tea.Msg
		for _, sub := range msg {
			msgs = append(msgs, collectCmds(t, sub)...)
		}
		return msgs
	default:
		return []tea.Msg{msg}
	}
}

// A command queued while a session is open must not read the model when it
// runs: ctrl+n nils m.session and clears m.sessionFileReads first.
func TestSendMessageFileReadsUseCapturedSession(t *testing.T) {
	t.Parallel()
	u, ws := newPlanUI(t, "sess-1")
	ws.agentReady = true
	u.sessionFileReads = []string{"/tmp/first"}

	cmd := u.sendMessageInternal("hi", false)
	// The user starts a new session while the command is still queued.
	u.session = nil
	u.sessionFileReads = nil
	collectCmds(t, cmd)

	require.Equal(t, []string{"sess-1 /tmp/first"}, ws.recordedReads)
}

// The command that reads a picked file only reports what it found: the read is
// recorded by Update, never off the Update goroutine. A session being open
// must not stop the read from being recorded: sendMessageInternal replays it
// into the file tracker and starts the LSP, and the same file is re-attached
// on every pick without it.
func TestFileCompletionRecordsReadInUpdate(t *testing.T) {
	t.Parallel()
	for _, sessionID := range []string{"", "sess-1"} {
		t.Run("session="+sessionID, func(t *testing.T) {
			t.Parallel()
			u, ws := newPlanUI(t, sessionID)
			quietProbes(u)
			path := filepath.Join(t.TempDir(), "picked.txt")
			require.NoError(t, os.WriteFile(path, []byte("hello"), 0o644))
			u.textarea.SetValue("@picked.txt")
			u.completionsStartIndex = 1

			var completion fileCompletionMsg
			for _, msg := range collectCmds(t, u.insertFileCompletion(path)) {
				if got, ok := msg.(fileCompletionMsg); ok {
					completion = got
				}
			}
			require.Equal(t, path, completion.absPath)
			require.Equal(t, "picked.txt", completion.attachment.FileName)
			require.Empty(t, u.sessionFileReads, "the command must not record the read itself")

			_, cmd := u.Update(completion)
			require.Equal(t, []string{path}, u.sessionFileReads, "Update records the read")

			var attachment message.Attachment
			for _, msg := range collectCmds(t, cmd) {
				if got, ok := msg.(message.Attachment); ok {
					attachment = got
				}
			}
			require.Equal(t, path, attachment.FilePath, "the attachment still reaches the attachments list")
			require.Equal(t, []byte("hello"), attachment.Content)

			if sessionID == "" {
				return
			}
			// Sending the prompt is what writes the recorded read into the
			// session's file tracker and starts the LSP for it.
			ws.agentReady = true
			collectCmds(t, u.sendMessageInternal("hi", false))
			require.Equal(t, []string{sessionID + " " + path}, ws.recordedReads)
			require.Equal(t, []string{path}, ws.lspStarts)
		})
	}
}

// Results that belong to a session the user already left are dropped rather
// than installed over the new session's state.
func TestStaleSessionResultsAreDropped(t *testing.T) {
	t.Parallel()
	u, _ := newPlanUI(t, "sess-2")
	u.promptHistory.messages = []string{"current"}
	u.sessionFiles = []SessionFile{{LatestVersion: history.File{Path: "current.go"}}}

	_, _ = u.Update(promptHistoryLoadedMsg{sessionID: "sess-1", messages: []string{"stale"}})
	require.Equal(t, []string{"current"}, u.promptHistory.messages)

	_, _ = u.Update(sessionFilesUpdatesMsg{sessionID: "sess-1", sessionFiles: []SessionFile{{LatestVersion: history.File{Path: "stale.go"}}}})
	require.Equal(t, "current.go", u.sessionFiles[0].LatestVersion.Path)

	_, _ = u.Update(promptHistoryLoadedMsg{sessionID: "sess-2", messages: []string{"fresh"}})
	require.Equal(t, []string{"fresh"}, u.promptHistory.messages)

	_, _ = u.Update(sessionFilesUpdatesMsg{sessionID: "sess-2", sessionFiles: []SessionFile{{LatestVersion: history.File{Path: "fresh.go"}}}})
	require.Equal(t, "fresh.go", u.sessionFiles[0].LatestVersion.Path)
}

// A paste attachment picks its number from the attachment list before the
// command runs: the command must not read m.attachments off the Update
// goroutine, where the list keeps changing.
func TestPasteAttachmentNameIsCapturedInUpdate(t *testing.T) {
	t.Parallel()
	u, _ := newPlanUI(t, "sess-1")
	quietProbes(u)
	u.focus = uiFocusEditor
	u.attachments = attachments.New(attachments.NewRenderer(u.com.Styles.Attachments), attachments.Keymap{})

	cmd := u.handlePasteMsg(tea.PasteMsg{Content: strings.Repeat("line\n", pasteLinesThreshold+1)})
	require.NotNil(t, cmd)
	// A second paste lands in the list before the first command runs.
	u.attachments.Update(message.Attachment{FileName: "paste_1.txt", FilePath: "paste_1.txt"})

	var attachment message.Attachment
	for _, msg := range collectCmds(t, cmd) {
		if got, ok := msg.(message.Attachment); ok {
			attachment = got
		}
	}
	require.Equal(t, "paste_1.txt", attachment.FileName, "the name is fixed before the command runs")
}

// The MCP resource completion decides whether the model can take the resource
// before its command runs: the command must not read the model off the Update
// goroutine.
func TestMCPResourceCompletionUsesCapturedCapabilities(t *testing.T) {
	t.Parallel()
	u, ws := newPlanUI(t, "sess-1")
	quietProbes(u)
	ws.cfg = visionCapableConfig()
	require.True(t, u.currentModelSupportsImages())
	ws.mcpResource = []workspace.MCPResourceContents{{
		URI:      "res://shot",
		MIMEType: "image/png",
		Blob:     []byte("png"),
	}}
	u.textarea.SetValue("@shot")
	u.completionsStartIndex = 1

	cmd := u.insertMCPResourceCompletion(completions.ResourceCompletionValue{
		MCPName:  "server",
		URI:      "res://shot",
		Title:    "shot.png",
		MIMEType: "image/png",
	})
	// The user switches to a model without vision before the command runs.
	ws.cfg = &config.Config{Providers: csync.NewMap[string, config.ProviderConfig]()}

	var attachment message.Attachment
	for _, msg := range collectCmds(t, cmd) {
		if got, ok := msg.(message.Attachment); ok {
			attachment = got
		}
	}
	require.Equal(t, "res://shot", attachment.FilePath, "the decision is made before the command runs")
	require.Equal(t, []byte("png"), attachment.Content)
}

// visionCapableConfig is a config whose coder model accepts images.
func visionCapableConfig() *config.Config {
	providers := csync.NewMap[string, config.ProviderConfig]()
	providers.Set("test-provider", config.ProviderConfig{
		ID:     "test-provider",
		Models: []catwalk.Model{{ID: "test-model", Capabilities: catwalk.Capabilities{Vision: true}}},
	})
	return &config.Config{
		Models: map[config.SelectedModelType]config.SelectedModel{
			config.SelectedModelTypeMain: {Provider: "test-provider", Model: "test-model"},
		},
		Providers: providers,
		Agents:    map[string]config.Agent{config.AgentCoder: {Model: config.SelectedModelTypeMain}},
	}
}

// newPermissionDialogUI builds a UI showing a permission prompt for one
// request, with a workspace that answers it however the test sets.
func newPermissionDialogUI(t *testing.T) (*UI, *testWorkspace, permission.PermissionRequest) {
	t.Helper()
	u, ws := newPlanUI(t, "sess-1")
	quietProbes(u)
	u.attachments = attachments.New(attachments.NewRenderer(u.com.Styles.Attachments), attachments.Keymap{})
	perm := permission.PermissionRequest{
		ID:         "perm-1",
		SessionID:  "sess-1",
		ToolCallID: "tc-1",
		ToolName:   "bash",
	}
	u.dialog.OpenDialog(dialog.NewPermissions(u.com, perm))
	return u, ws, perm
}

// errorMessages collects the error statuses a command reports.
func errorMessages(t *testing.T, cmd tea.Cmd) []string {
	t.Helper()
	var errs []string
	for _, msg := range collectCmds(t, cmd) {
		if info, ok := msg.(util.InfoMsg); ok && info.Type == util.InfoTypeError {
			errs = append(errs, info.Msg)
		}
	}
	return errs
}

// An answer that never reached the agent leaves it blocked, so the prompt has
// to stay up and say so instead of closing as if it had been answered.
func TestPermissionAnswerFailureKeepsDialogOpen(t *testing.T) {
	t.Parallel()
	u, ws, _ := newPermissionDialogUI(t)
	ws.permErr = errors.New("failed to grant permission: context deadline exceeded")

	_, cmd := u.Update(tea.KeyPressMsg{Code: tea.KeyEnter})

	require.Equal(t, []string{"allow"}, ws.permAnswers)
	require.True(t, u.dialog.ContainsDialog(dialog.PermissionsID),
		"the prompt stays up so the answer can be retried")
	errs := errorMessages(t, cmd)
	require.Len(t, errs, 1, "the failure is reported")
	require.Contains(t, errs[0], "not delivered")
}

// A request another client already answered needs no prompt here: its
// notification closes the dialog, so the local close is the fast path.
func TestPermissionAnswerResolvedElsewhereClosesDialog(t *testing.T) {
	t.Parallel()
	u, ws, _ := newPermissionDialogUI(t)
	ws.permResolved = false

	_, cmd := u.Update(tea.KeyPressMsg{Code: tea.KeyEnter})

	require.Equal(t, []string{"allow"}, ws.permAnswers)
	require.False(t, u.dialog.ContainsDialog(dialog.PermissionsID))
	require.Empty(t, errorMessages(t, cmd))
}

// An answer the workspace accepted closes the prompt as before.
func TestPermissionAnswerResolvedClosesDialog(t *testing.T) {
	t.Parallel()
	u, ws, _ := newPermissionDialogUI(t)
	ws.permResolved = true

	_, cmd := u.Update(tea.KeyPressMsg{Code: tea.KeyEnter})

	require.Equal(t, []string{"allow"}, ws.permAnswers)
	require.False(t, u.dialog.ContainsDialog(dialog.PermissionsID))
	require.Empty(t, errorMessages(t, cmd))
}

// pickerDialog stands in for the file picker: it reports the picker's ID and
// answers a key with the picker's action, which is how the real dialog hands a
// selection to Update.
type pickerDialog struct {
	path string
}

func (d *pickerDialog) ID() string { return dialog.FilePickerID }

func (d *pickerDialog) HandleMsg(msg tea.Msg) dialog.Action {
	if _, ok := msg.(tea.KeyPressMsg); ok {
		return dialog.ActionFilePickerSelected{Path: d.path}
	}
	return nil
}

func (d *pickerDialog) Draw(uv.Screen, uv.Rectangle) *tea.Cursor { return nil }

// Selecting a file closes the picker on the Update goroutine: View reads the
// overlay, so a command must not mutate it.
func TestFilePickerSelectedClosesDialogInUpdate(t *testing.T) {
	t.Parallel()
	u, _ := newPlanUI(t, "sess-1")
	quietProbes(u)
	u.attachments = attachments.New(attachments.NewRenderer(u.com.Styles.Attachments), attachments.Keymap{})
	path := filepath.Join(t.TempDir(), "picked.txt")
	require.NoError(t, os.WriteFile(path, []byte("hi"), 0o644))
	u.dialog.OpenDialog(&pickerDialog{path: path})
	require.True(t, u.dialog.ContainsDialog(dialog.FilePickerID))

	_, cmd := u.Update(tea.KeyPressMsg{Code: tea.KeyEnter})

	require.False(t, u.dialog.ContainsDialog(dialog.FilePickerID), "closed before any command runs")
	var attachment message.Attachment
	for _, msg := range collectCmds(t, cmd) {
		if got, ok := msg.(message.Attachment); ok {
			attachment = got
		}
	}
	require.Equal(t, path, attachment.FilePath)
}

// An assistant update without tool calls must not rebuild the transcript-wide
// tool result map: the viewer applies one update per streamed token.
func TestAgentViewerSkipsToolResultMapWithoutToolCalls(t *testing.T) {
	t.Parallel()
	toolMessage := message.Message{ID: "tool-msg", Role: message.Tool}
	toolMessage.AddToolResult(message.ToolResult{ToolCallID: "call-1", Content: "done"})
	v := &agentViewer{messagesByID: map[string]message.Message{toolMessage.ID: toolMessage}}

	delta := message.Message{ID: "assistant", Role: message.Assistant}
	require.Nil(t, v.toolResultsFor(&delta), "no tool calls, no map")

	delta.AddToolCall(message.ToolCall{ID: "call-1", Name: "bash"})
	require.Contains(t, v.toolResultsFor(&delta), "call-1")
}
