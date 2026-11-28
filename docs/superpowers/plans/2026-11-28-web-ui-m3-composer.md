# Web UI M3 (Composer) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the M2 chat its DSH composer: a Lexical editor with a
draft per session, the `/` menu (custom commands, skills, MCP prompts and
the Crush actions compact, export, goal, loop, note and side question),
`@` file mentions, attachments, a live queue with Send and Stop, the
model and reasoning picker, the permission picker, plan mode with its
handoff card, and the conversation pieces M2 deferred to M3 (the turn
rail, toasts, error and retry rows, the "reply finished" announcement and
four chat fixes).

**Architecture:** Almost everything the composer drives already exists in
the gateway: the multipart prompt route, cancel, queue get and clear,
commands, MCP prompts, skills and skill attach, `@` completion, models and
reasoning, permission mode, input (plan) mode, plan handoff, summarize,
export, automation (goal and loop), notes and the side question, plus the
`model_changed`, `permission_mode_changed`, `input_mode_changed`,
`plan_ready` and `web_error` frames. Two Go changes close the gaps: a
per-session `session_queue` frame, because a prompt that joins the queue
of a busy session raises no event today, and `@` mentions that the prompt
route reads from the working directory and attaches, the way the TUI does.
The frontend gains `web/src/composer/` (editor, drafts, triggers, sources,
pickers, attachments), a toast layer in `web/src/app/`, the turn rail and
end-of-turn rows in `web/src/conversation/` and `web/src/chat/`. Lexical
runs on its vanilla binding (no `@lexical/react`), as DSH does; the core
and plain-text binding are in the first-paint chunk so typing works at
once, and the undo history, trigger detection and menus load lazily.

**Tech Stack:** React 18.3, Vite 6, TypeScript strict, CSS Modules,
`clsx`, `zod` 4 (jitless), Vitest 4 with Testing Library and jsdom,
Playwright with `@axe-core/playwright`. New runtime dependencies, checked
against the npm registry on 2026-11-28 with `npm view <pkg> version`, all
one Lexical release: `lexical` 0.53.0, `@lexical/plain-text` 0.53.0,
`@lexical/history` 0.53.0, `@lexical/utils` 0.53.0 (their own
dependencies `@lexical/clipboard`, `@lexical/dragon`,
`@lexical/extension`, `@lexical/selection` and `@lexical/internal` resolve
to 0.53.0 as well). No new dev dependency. Go 1.27.4 and testify for the
Go tasks.

**Spec:** `docs/superpowers/specs/2026-11-27-web-ui-dsh-design.md`. Read
"Milestones" (the M3 row), "Gateway API and stream", "Frontend structure"
(`composer/`, `interactions/`, `conversation/`, `chat/`), "Porting rule",
"Bundle budget", "Error handling" and "Testing" before Task 1. The M2 plan
(`docs/superpowers/plans/2026-11-27-web-ui-m2-chat.md`) is the state this
plan starts from and shows the conventions it follows.

Every file, symbol and test name below was checked against `origin/main`
at `5117d6c59` (2026-11-28, after every M2 merge). The plan names code by
symbol, never by line number.

Date: 2026-11-28.

### What already exists, feature by feature

| Composer feature | Gateway route or frame | State |
|---|---|---|
| Send a prompt with attachments | `POST /api/sessions/{sid}/prompt` (multipart: `prompt`, `attachments`, 32 MiB) | exists |
| New session on first send | `POST /api/sessions` | exists |
| Stop | `POST /api/sessions/{sid}/cancel` | exists |
| Queue display and clear | `GET`/`DELETE /api/sessions/{sid}/queue`; snapshot `queued` | exists, but no live update: **Task 1** adds `session_queue` |
| `@` mentions | `GET /api/complete/files?q=` | completion exists; attaching the file content: **Task 2** |
| Custom commands | `GET /api/commands`, `POST /api/commands/run` | exists |
| Skills | `GET /api/skills`, `POST /api/skills/{name}/attach` | exists |
| MCP prompts | `GET /api/mcp/prompts`, `POST /api/mcp/prompts/run` | exists |
| Compact | `POST /api/sessions/{sid}/summarize` (409 when busy) | exists |
| Export | `POST /api/sessions/{sid}/export` (answers the file path) | exists |
| Goal and loop | `POST /api/sessions/{sid}/automation` `{name, args}` | exists (503 `no_terminal` without a TUI) |
| Note | `POST /api/sessions/{sid}/notes` | exists |
| Side question | `POST /api/sessions/{sid}/ask` (answers synchronously) | exists |
| Model and reasoning | `GET /api/providers`, `POST /api/models/select`, `POST /api/models/reasoning`; `model_changed` | exists |
| Permission picker | `POST /api/permissions/mode`; bootstrap `permission_mode`; `permission_mode_changed` | exists |
| Plan mode | `POST /api/input-mode`; bootstrap `input_mode`; `input_mode_changed` | exists (the terminal applies it) |
| Plan handoff | `POST /api/plan/handoff`; bootstrap `plan_ready_session_id`; `plan_ready` | exists |
| Errors for toasts and rows | `web_error` frame, JSON error envelope | exists |

No task adds a route, so the CSP and the route registry auth test
(`TestEveryAPIRouteRequiresAuth` and its siblings in
`internal/web/auth_test.go`, which walk `g.apiRoutes`) need no new
entry; Task 20 re-runs them. Task 1 adds a frame type, which
`TestGoldenCoversEveryFrameType` forces into the golden.

### Execution order and PR grouping

Each task is one PR of roughly 400 changed lines or less, excluding
`web/package-lock.json`, the committed `internal/web/dist` build output
and `internal/web/testdata/frames.golden.json`. The PRs merge in order;
every branch starts from `origin/main` after `git fetch origin`, once its
predecessor has merged. Tasks 8 to 16 all edit
`web/src/composer/Composer.tsx` and `ComposerContainer.tsx`, so
out-of-order or parallel work guarantees a conflict.

Every task that touches `web/` ends by rebuilding the committed bundle
(`npm run build` in `web/`) and committing `internal/web/dist` with it,
because CI fails on a stale build.

| PR | Task | Branch | Scope |
|---|---|---|---|
| 1 | Task 1 | `crush/web-ui-m3-1-queue` | `session_queue` frame, golden, zod schema |
| 2 | Task 2 | `crush/web-ui-m3-2-mentions` | Prompt route attaches `@` mentions |
| 3 | Task 3 | `crush/web-ui-m3-3-chat-fixes` | Reasoning label, Markdown cap split, streamed tool input |
| 4 | Task 4 | `crush/web-ui-m3-4-rail` | Follow streamed content only; the turn rail |
| 5 | Task 5 | `crush/web-ui-m3-5-api` | Composer API client, store state, `sendForm` |
| 6 | Task 6 | `crush/web-ui-m3-6-toasts` | Toast layer |
| 7 | Task 7 | `crush/web-ui-m3-7-editor` | Lexical editor core, chips, drafts |
| 8 | Task 8 | `crush/web-ui-m3-8-composer` | Composer: send, stop, queue strip |
| 9 | Task 9 | `crush/web-ui-m3-9-recall` | Prompt recall, lazy undo history |
| 10 | Task 10 | `crush/web-ui-m3-10-triggers` | Trigger detection, menu reducer, menu |
| 11 | Task 11 | `crush/web-ui-m3-11-slash` | `/` commands, skills, MCP prompts |
| 12 | Task 12 | `crush/web-ui-m3-12-actions` | Crush actions, goal strip, side answer |
| 13 | Task 13 | `crush/web-ui-m3-13-mentions` | `@` mentions in the composer |
| 14 | Task 14 | `crush/web-ui-m3-14-attachments` | Attachments: picker, drop, paste |
| 15 | Task 15 | `crush/web-ui-m3-15-model` | Model and reasoning picker |
| 16 | Task 16 | `crush/web-ui-m3-16-modes` | Permission picker, plan mode, handoff |
| 17 | Task 17 | `crush/web-ui-m3-17-turn-end` | Reply status, error row, retry row |
| 18 | Task 18 | `crush/web-ui-m3-18-webfake` | webfake M3 composer scenario |
| 19 | Task 19 | `crush/web-ui-m3-19-e2e` | Playwright composer spec, CSP, axe |
| 20 | Task 20 | (no branch) | Whole-branch verification |

## Global Constraints

- Frontend stack is unchanged from M2: React 18, Vite 6, TypeScript
  strict with `noUnusedLocals` and `noUnusedParameters`, CSS Modules plus
  `clsx`, no component library, `zod` at the wire boundary, no `zustand`
  or `redux`. Node from `web/.nvmrc` (`26`).
- CSP stays `default-src 'self'; img-src 'self' data: blob:; style-src
  'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'`.
  No inline `<script>`, no `style="…"` attribute in any HTML string, no
  `innerHTML`/`dangerouslySetInnerHTML` anywhere in `web/src`, no
  `eval`/`new Function` (zod runs `jitless`, set once in
  `web/src/api/wire.ts`), no WebAssembly. Colors come from classes; a
  React `style` prop is allowed only for the virtualizer's geometry in
  `web/src/conversation/Conversation.tsx`. Attachment thumbnails use
  `blob:` URLs, which `img-src` allows.
- Lexical packages share one exact version (`0.53.0`); `package.json`
  pins them without a range. No `@lexical/react`: the editor binds to its
  root element through `setRootElement`, the DSH way.
- First-paint JavaScript stays under 600 KiB gzipped
  (`web/scripts/budget.mjs`, today 137.8 KiB). "Lexical plugins load
  lazily": the undo history, the trigger detection and the trigger menu
  live in dynamically imported chunks, and `budget.mjs` fails if their
  marker strings (`crush-lazy:composer-extras`,
  `crush-lazy:trigger-menu`) appear in a first-paint chunk or in no chunk.
- DSH porting rule: every lifted file starts with a comment naming its
  DSH source path and the pinned commit
  `4b399c39a6d1479cd84ca591b4d7c88e24d38a96` and lists what changed;
  `web/THIRD_PARTY_NOTICES.md` names every lifted file. The pinned clone
  is `/tmp/dsh-research/repo` (read only, never build or run from it).
  Lifted in M3: `ComposerContentEditable.tsx`, the trigger `detect.ts`
  and `menu.ts` cores, the IME guard of `keymap.ts`, `MenuView.module.css`
  and the chip treatment of `composer-editor.module.css`, and the mark
  styles of `TurnNavigator.module.css`. Nothing tied to Cordis (`ctx`,
  slots, `renderSlot`, registries) is lifted.
- Light text colours meet 4.5:1, pinned by unit tests through
  `web/src/theme/contrast.ts` (`vars`, `rgbOf`, `contrast`), as M2 did.
  jsdom applies no media CSS, so a colour test reads the sheet with
  `?raw`, never `getComputedStyle`.
- Tests: Vitest 4 with jsdom; any test that needs storage injects
  `memoryStorage()` from `web/src/app/storage.ts`, never `localStorage`.
  React runs in StrictMode in `main.tsx`, which runs every effect twice:
  no timer may live in a ref that the second mount cannot reset. A timer
  is either created and cleared inside one effect, or replaced by a
  timestamp comparison.
- The log stays `aria-live="off"`; the only live regions are the toast
  region, the reply status, the copy result and the error row.
- Go: testify `require`, `t.Parallel()`, `t.TempDir()`, `gofumpt -w`;
  comments on their own line start with a capital letter and end with a
  period, wrapped at 78 columns; log messages start with a capital
  letter. Commits are one line, semantic, at most 72 characters, with no
  attribution and no `Co-authored-by:` trailer.
- Host facts: `curl` is blocked, so any manual HTTP check uses
  `python3 -I -c 'import urllib.request …'`; Playwright needs
  `LD_LIBRARY_PATH=/tmp/alsa-stub`; `task` and `golangci-lint` live in
  `~/.local/bin` (`PATH="$HOME/.local/bin:$PATH"`).

## Review Focus

1. An Enter that ends an IME composition (Japanese, Chinese, Korean
   input) must commit the text, never send the prompt; Safari delivers
   that keydown after `compositionend`. Pinned by the "composition"
   cases of `web/src/composer/editor/keymap.test.ts` (Task 8).
2. Enter pressed twice, or Send clicked twice, while the first send is
   still in flight must send one prompt, not two. Pinned by the
   "in flight" case of `web/src/composer/Composer.test.tsx` (Task 8).
3. A send that fails (agent starting, network down, a 400) must keep the
   draft, chips and attachments where they were; a draft must survive a
   session switch and a reload. Pinned by the "keeps the draft" cases of
   `Composer.test.tsx` (Task 8) and `web/src/composer/drafts.test.ts`
   (Task 7).
4. An `@` mention that names `../../etc/passwd`, an absolute path or a
   symlink pointing outside the working directory must be refused by the
   gateway, never attached. Pinned by `TestPromptRefusesEscapingMentions`
   in `internal/web/mentions_test.go` (Task 2).
5. Pasting rich HTML, a literal U+FFFC or a stored draft that carries one
   must stay plain text and never forge a chip or a trigger offset, and
   must fire no CSP report. Pinned by the "placeholder" cases of
   `web/src/composer/editor/editor.test.ts` (Task 7) and the CSP listener
   in `web/e2e/composer.spec.ts` (Task 19).

---

## File map

`web/src/composer/`:

- `api.ts` (Task 5): every composer route as one typed client.
- `draft.ts`, `drafts.ts` (Task 7): the draft model and its storage.
- `editor/ChipNode.ts`, `editor/editor.ts`, `editor/ContentEditable.tsx`,
  `editor/Editor.module.css` (Task 7); `editor/keymap.ts` (Task 8);
  `editor/extras.ts` (Tasks 9 and 10).
- `Composer.tsx`, `Composer.module.css`, `ComposerContainer.tsx`,
  `QueueStrip.tsx`, `send.ts` (Task 8, grown by Tasks 9 to 16).
- `recall.ts` (Task 9).
- `triggers/detect.ts`, `triggers/menu.ts`, `triggers/projection.ts`,
  `triggers/types.ts`, `triggers/TriggerMenu.tsx`,
  `triggers/TriggerMenu.module.css`, `triggers/useTriggerMenu.ts`
  (Task 10).
- `sources/slash.ts`, `ArgsForm.tsx` (Task 11); `actions.ts`,
  `GoalStrip.tsx`, `SideAnswer.tsx` (Task 12); `sources/mentions.ts`
  (Task 13); `attachments.ts`, `Attachments.tsx`,
  `Attachments.module.css` (Task 14); `ModelPicker.tsx`,
  `Picker.module.css` (Task 15); `PermissionPicker.tsx`,
  `PlanModeChip.tsx`, `PlanHandoff.tsx` (Task 16).

`web/src/app/`: `toasts.ts`, `Toaster.tsx`, `Toaster.module.css`
(Task 6); `Alert.tsx` and its test and sheet are deleted in Task 17.

`web/src/conversation/`: `Conversation.tsx` (Tasks 4 and 17),
`followHold.ts`, `TurnRail.tsx`, `TurnRail.module.css`, `turns.ts`
(Task 4), `ConversationContainer.tsx` (Tasks 4, 8, 17),
`ReplyStatus.tsx`, `EndOfTurn.tsx` (Task 17).

`web/src/chat/`: `Reasoning.tsx`, `markdown/cap.ts`,
`markdown/Markdown.tsx` (Task 3). `web/src/tools/`: `input.ts`,
`ToolCall.tsx`, `environment.tsx` (Tasks 3 and 4), `reveal.ts` (Task 4).

`web/src/store/app.ts` (Task 5), `web/src/api/wire.ts` (Tasks 1 and 5),
`web/src/api/http.ts` (Task 5), `web/scripts/budget.mjs` (Tasks 9 and
10), `web/THIRD_PARTY_NOTICES.md` (Tasks 4, 7, 8, 10).

Go: `internal/web/stream.go`, `queue.go`, `queue_test.go`, `api.go`,
`api_sessions.go`, `gateway.go`, `frames_test.go` and the golden (Task 1);
`internal/web/mentions.go`, `mentions_test.go`, `api.go` (Task 2);
`internal/web/webtest/seed_composer.go`, `seed_composer_test.go`,
`fake.go`, `internal/web/cmd/webfake/main.go` (Task 18).

e2e: `web/e2e/support/webfake.ts`, `web/e2e/composer.spec.ts`,
`web/e2e/accessibility.spec.ts` (Task 19).

---
## Task 1: The `session_queue` frame

A prompt sent to a busy session joins the agent's queue
(`sessionAgent.enqueueCall` in `internal/agent/agent.go`) and returns at
once, and nothing is published: the session's status stays `running`, no
message is created, and the tab's queue (read once from the snapshot)
goes stale. The agent may not change (spec, Non-goals), so the gateway
re-reads the queue at every point where it can change and publishes the
new list when it differs. The frame is per-session, like `message`: the
hub buffers it behind a subscription's snapshot, so a tab can never apply
an older queue after a newer one.

**Files:**
- Create: `internal/web/queue.go`, `internal/web/queue_test.go`
- Modify: `internal/web/stream.go` (the frame constant block:
  `frameSessionQueue`)
- Modify: `internal/web/gateway.go` (`Gateway` fields `queueMu`,
  `queues`; their initialisation in `Start` beside `statuses`; the event
  pump's `statusSessionID` branch)
- Modify: `internal/web/api.go` (`runDetached`, `handleClearQueue`)
- Modify: `internal/web/api_sessions.go` (`handleDeleteSession`)
- Modify: `internal/web/frames_test.go` (`gatewayFrames`)
- Modify: `internal/web/testdata/frames.golden.json` (regenerated)
- Modify: `web/src/api/wire.ts` (`payloadSchemas.session_queue`,
  `sessionQueueSchema`, `SessionQueue`)
- Modify: `internal/web/dist` (rebuilt)

**Interfaces:**
- Consumes: `Workspace.AgentQueuedPromptsList(sessionID string) []string`;
  `hub.publishSessionJSON(sessionID, typ string, v any)`.
- Produces (Go):
  - `const frameSessionQueue = "session_queue"`
  - `type queuePayload struct { SessionID string \`json:"session_id"\`; Queued []string \`json:"queued"\` }`
  - `func (g *Gateway) refreshSessionQueue(sessionID string)`
  - `func (g *Gateway) forgetSessionQueue(sessionID string)`
- Produces (wire): a per-session frame
  `{"seq":…,"type":"session_queue","session_id":"s1","payload":{"session_id":"s1","queued":["…"]}}`;
  `sessionQueueSchema` and `type SessionQueue = { session_id: string; queued: string[] }`
  in `web/src/api/wire.ts`. Task 5 reduces it.

- [ ] **Step 1: Write the failing Go tests**

`internal/web/queue_test.go`:

```go
package web

import (
	"bytes"
	"context"
	"mime/multipart"
	"net/http"
	"testing"
	"time"

	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/coder/websocket"
	"github.com/stretchr/testify/require"
)

// postPrompt sends one multipart prompt the way the composer does, with
// any @ mentions as repeated mentions fields, and returns the response.
// The caller closes the body.
func postPrompt(t *testing.T, g *Gateway, sessionID, text string, mentions ...string) *http.Response {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	require.NoError(t, mw.WriteField("prompt", text))
	for _, m := range mentions {
		require.NoError(t, mw.WriteField("mentions", m))
	}
	require.NoError(t, mw.Close())
	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost,
		g.URL()+"/api/sessions/"+sessionID+"/prompt", &buf)
	require.NoError(t, err)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	req.Header.Set("Origin", g.URL())
	return doReq(t, authedClient(t, g), req)
}

// nextQueueFrame reads frames until a session_queue frame arrives.
func nextQueueFrame(t *testing.T, c *websocket.Conn) testFrame {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	return nextFrameOfType(ctx, t, c, frameSessionQueue)
}

// TestSessionQueuePublishesOnChange pins the dedupe and the shape: a
// changed queue publishes one per-session frame, an unchanged one
// publishes nothing.
func TestSessionQueuePublishesOnChange(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	c := dialStream(t, g, "")
	subscribeStream(t, c, "s1")

	fake.SetSessionQueued("s1", []string{"and the tests"})
	g.refreshSessionQueue("s1")
	f := nextQueueFrame(t, c)
	require.Equal(t, "s1", f.Session, "the frame is per-session")
	require.JSONEq(t, `{"session_id":"s1","queued":["and the tests"]}`, string(f.Payload))

	// Unchanged: nothing. The next frame read is the cleared queue.
	g.refreshSessionQueue("s1")
	fake.SetSessionQueued("s1", nil)
	g.refreshSessionQueue("s1")
	f = nextQueueFrame(t, c)
	require.JSONEq(t, `{"session_id":"s1","queued":[]}`, string(f.Payload))
}

// TestPromptIntoABusySessionPublishesTheQueue pins the case the frame
// exists for: the agent queues the prompt and returns, and no event says
// so.
func TestPromptIntoABusySessionPublishesTheQueue(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	fake.OnRun = func(_ context.Context, sid, prompt string, _ []message.Attachment) error {
		fake.SetSessionQueued(sid, []string{prompt})
		return nil
	}
	c := dialStream(t, g, "")
	subscribeStream(t, c, "s1")

	rsp := postPrompt(t, g, "s1", "and the golden files")
	rsp.Body.Close()
	require.Equal(t, http.StatusAccepted, rsp.StatusCode)
	f := nextQueueFrame(t, c)
	require.JSONEq(t, `{"session_id":"s1","queued":["and the golden files"]}`, string(f.Payload))
}

// TestClearQueuePublishesTheEmptyQueue pins the route that empties it.
func TestClearQueuePublishesTheEmptyQueue(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	c := dialStream(t, g, "")
	subscribeStream(t, c, "s1")
	fake.SetSessionQueued("s1", []string{"later"})
	g.refreshSessionQueue("s1")
	nextQueueFrame(t, c)

	rsp, _ := doJSON(t, authedClient(t, g), http.MethodDelete, g.URL()+"/api/sessions/s1/queue", "")
	rsp.Body.Close()
	require.Equal(t, http.StatusNoContent, rsp.StatusCode)
	f := nextQueueFrame(t, c)
	require.JSONEq(t, `{"session_id":"s1","queued":[]}`, string(f.Payload))
}

// TestPumpRefreshesTheQueueWhenAQueuedPromptStarts pins the drain: a
// queued prompt starting creates its user message, which is the event
// the pump refreshes on.
func TestPumpRefreshesTheQueueWhenAQueuedPromptStarts(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	c := dialStream(t, g, "")
	subscribeStream(t, c, "s1")
	fake.SetSessionQueued("s1", []string{"first", "second"})
	g.refreshSessionQueue("s1")
	nextQueueFrame(t, c)

	fake.SetSessionQueued("s1", []string{"second"})
	fake.Emit(pubsub.Event[message.Message]{Type: pubsub.CreatedEvent, Payload: message.Message{
		ID: "u-9", SessionID: "s1", Role: message.User,
		Parts: []message.ContentPart{message.TextContent{Text: "first"}},
	}})
	f := nextQueueFrame(t, c)
	require.JSONEq(t, `{"session_id":"s1","queued":["second"]}`, string(f.Payload))
}

// TestSessionQueueReachesOnlySubscribers pins the per-session routing: a
// tab that does not follow the session never reads its queue.
func TestSessionQueueReachesOnlySubscribers(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	c := dialStream(t, g, "")
	fake.SetSessionQueued("s1", []string{"private"})
	g.refreshSessionQueue("s1")
	// A global frame after it is the sentinel: everything before it has
	// been delivered.
	g.SetInputMode(true)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	for {
		f := nextFrameOfType(ctx, t, c, "")
		require.NotEqual(t, frameSessionQueue, f.Type)
		if f.Type == frameInputMode {
			return
		}
	}
}
```

- [ ] **Step 2: Run them to verify they fail**

Run: `go test ./internal/web -run 'TestSessionQueue|TestPromptIntoABusySession|TestClearQueuePublishes|TestPumpRefreshesTheQueue' -count=1`
Expected: FAIL to compile with `undefined: frameSessionQueue` and
`g.refreshSessionQueue undefined`.

- [ ] **Step 3: Add the frame and the refresh**

In `internal/web/stream.go`, add to the frame constant block, after
`frameSessionStatus`:

```go
	frameSessionQueue  = "session_queue"
```

`internal/web/queue.go`:

```go
package web

import "slices"

// queuePayload is the session_queue frame: the prompts waiting behind a
// session's running turn, in the order they will run.
type queuePayload struct {
	SessionID string   `json:"session_id"`
	Queued    []string `json:"queued"`
}

// refreshSessionQueue reads one session's queue and publishes it when it
// differs from the list last published for the session. A prompt that
// joins the queue of a busy session raises no workspace event, so the
// routes that can queue work and the event pump both call this, and the
// dedupe keeps the frame rare. The read and the publish happen under
// queueMu, so two refreshes cannot publish an older queue after a newer
// one. A session seen for the first time always publishes: its snapshot
// may hold a queue the gateway never published.
func (g *Gateway) refreshSessionQueue(sessionID string) {
	g.queueMu.Lock()
	defer g.queueMu.Unlock()
	queued := g.ws.AgentQueuedPromptsList(sessionID)
	if queued == nil {
		// The frontend's schema reads a null array as a contract break.
		queued = []string{}
	}
	if last, ok := g.queues[sessionID]; ok && slices.Equal(last, queued) {
		return
	}
	g.queues[sessionID] = queued
	g.hub.publishSessionJSON(sessionID, frameSessionQueue, queuePayload{
		SessionID: sessionID,
		Queued:    queued,
	})
}

// forgetSessionQueue drops a deleted session's last queue, so a later
// session that reuses the id starts from a clean slate.
func (g *Gateway) forgetSessionQueue(sessionID string) {
	g.queueMu.Lock()
	defer g.queueMu.Unlock()
	delete(g.queues, sessionID)
}
```

In `internal/web/gateway.go`, add beside `statusMu`/`statuses` in the
`Gateway` struct:

```go
	// queueMu guards queues, the last queue published per session, so a
	// refresh announces a queue only when it really changed.
	queueMu sync.Mutex
	queues  map[string][]string
```

and in `Start`, beside `statuses: make(map[string]string),`:

```go
		queues:               make(map[string][]string),
```

In the event pump, inside `if sessionID := statusSessionID(ev); sessionID != "" {`,
after the `refreshSessionStatus` block:

```go
				// The same events start a queued prompt or end the run
				// that drains the queue.
				g.refreshSessionQueue(sessionID)
```

In `internal/web/api.go`, `runDetached` becomes:

```go
func (g *Gateway) runDetached(sessionID, text string, atts ...message.Attachment) {
	ctx := context.WithoutCancel(g.ctx)
	go func() {
		err := g.ws.AgentRun(ctx, sessionID, text, atts...)
		// A prompt for a busy session joins the queue and AgentRun
		// returns at once; one that ran ends with the queue drained or
		// grown. Either way the queue may have changed with no event.
		g.refreshSessionQueue(sessionID)
		if err != nil {
			slog.Warn("Web prompt failed", "session_id", sessionID, "error", err)
			g.hub.publishJSON(frameError, promptFailure(sessionID, err))
		}
	}()
}
```

and `handleClearQueue` gains, after `g.refreshSessionStatus(sid)`:

```go
	g.refreshSessionQueue(sid)
```

In `internal/web/api_sessions.go`, `handleDeleteSession` gains, after
`g.forgetSessionStatus(sid)`:

```go
	g.forgetSessionQueue(sid)
```

- [ ] **Step 4: Run the new tests and verify they pass**

Run: `go test ./internal/web -run 'TestSessionQueue|TestPromptIntoABusySession|TestClearQueuePublishes|TestPumpRefreshesTheQueue' -count=1 -race`
Expected: `ok  github.com/charmbracelet/crush/internal/web`.

- [ ] **Step 5: Put the frame in the golden**

Run: `go test ./internal/web -run TestGoldenCoversEveryFrameType -count=1`
Expected: FAIL with `the gateway can publish "session_queue" with no
golden example`.

In `internal/web/frames_test.go`, add to the map `gatewayFrames` returns,
after `frameSessionStatus`:

```go
		frameSessionQueue: mkSession(frameSessionQueue, "s1", queuePayload{
			SessionID: "s1", Queued: []string{"and the tests"},
		}),
```

Run: `go test ./internal/web -run TestFrameGolden -update -count=1 && go test ./internal/web -run 'TestFrameGolden|TestGoldenCoversEveryFrameType' -count=1`
Expected: the second run prints `ok`, and `git diff internal/web/testdata`
shows one new `session_queue` entry carrying `"session_id": "s1"` at the
top level.

- [ ] **Step 6: Teach the frontend the frame**

Run: `cd web && npx vitest run src/api/wire.golden.test.ts; cd ..`
Expected: FAIL in `parses the session_queue entry` with `no schema is
registered for session_queue`.

In `web/src/api/wire.ts`, after `sessionStatusPayloadSchema`:

```ts
// sessionQueueSchema is the payload of a session_queue frame: the prompts
// waiting behind the session's running turn, in run order. It is a
// per-session frame, so it reaches only tabs that follow the session.
export const sessionQueueSchema = z
  .object({ session_id: z.string(), queued: z.array(z.string()) })
  .passthrough()
export type SessionQueue = z.infer<typeof sessionQueueSchema>
```

and in `payloadSchemas`, after `session_status`:

```ts
  session_queue: sessionQueueSchema,
```

Run: `cd web && npx vitest run src/api && npm run build && cd ..`
Expected: every wire test passes; the build writes `internal/web/dist`.

- [ ] **Step 7: Run the whole Go package and format**

Run: `gofumpt -w internal/web && go vet ./internal/web/... && go test ./internal/web/... -count=1`
Expected: `ok` for `internal/web`, `internal/web/webtest`,
`internal/web/cmd/webfake` (no test files).

- [ ] **Step 8: Commit**

```bash
git add internal/web web/src/api/wire.ts
git commit -m "feat(web): publish a session's queue as it changes"
```

---

## Task 2: The prompt route attaches `@` mentions

The TUI attaches the file an `@` completion names (`insertFileCompletion`
in `internal/ui/model/ui.go` reads it and adds a `message.Attachment`).
The browser cannot read the workspace, so the prompt route takes the
mentioned paths as repeated `mentions` form values and reads them
itself, inside the working directory only. The prompt text still carries
the `@path` the person typed, so a skipped file (missing, a directory,
too large) is the agent's to read, as in the TUI.

**Files:**
- Create: `internal/web/mentions.go`, `internal/web/mentions_test.go`
- Modify: `internal/web/api.go` (`handlePrompt`)

**Interfaces:**
- Consumes: `postPrompt` (Task 1, `internal/web/queue_test.go`);
  `attachmentMime(data []byte) string` (`internal/web/api.go`).
- Produces:
  - `const maxMentions = 20`, `const maxMentionBytes = 5 << 20`
  - `var errBadMention`, `var errTooManyMentions`
  - `func mentionAttachments(root string, mentions []string) ([]message.Attachment, error)`
  - The prompt route reads `mentions` form values; a refused mention
    answers `400 {"code":"bad_mention"}` or `400 {"code":"too_many_mentions"}`
    and starts no run.

- [ ] **Step 1: Write the failing tests**

`internal/web/mentions_test.go`:

```go
package web

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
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

func TestMentionAttachmentsReadsFilesInsideTheRoot(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "internal", "parser", "parser.go"), "package parser\n")
	writeFile(t, filepath.Join(root, "README.md"), "# Parser\n")
	require.NoError(t, os.Mkdir(filepath.Join(root, "docs"), 0o755))

	atts, err := mentionAttachments(root, []string{
		"internal/parser/parser.go",
		"README.md",
		"./README.md",     // The same file twice attaches once.
		"docs",            // A directory is skipped.
		"missing.go",      // A missing file is skipped.
		"internal\\x.go",  // A backslash is a name character on Unix: missing, skipped.
	})
	require.NoError(t, err)
	require.Len(t, atts, 2)
	require.Equal(t, "parser.go", atts[0].FileName)
	require.Equal(t, filepath.Join(root, "internal", "parser", "parser.go"), atts[0].FilePath)
	require.Equal(t, "package parser\n", string(atts[0].Content))
	require.Contains(t, atts[0].MimeType, "text/plain")
	require.Equal(t, "README.md", atts[1].FileName)
}

func TestMentionAttachmentsSkipsAFileOverTheCap(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	big := make([]byte, maxMentionBytes+1)
	require.NoError(t, os.WriteFile(filepath.Join(root, "big.bin"), big, 0o644))
	atts, err := mentionAttachments(root, []string{"big.bin"})
	require.NoError(t, err)
	require.Empty(t, atts)
}

func TestMentionAttachmentsRefusesEscapes(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	outside := t.TempDir()
	writeFile(t, filepath.Join(outside, "secret.txt"), "secret")
	require.NoError(t, os.Symlink(filepath.Join(outside, "secret.txt"), filepath.Join(root, "link.txt")))
	require.NoError(t, os.Symlink(outside, filepath.Join(root, "linkdir")))

	for _, m := range []string{
		"../" + filepath.Base(outside) + "/secret.txt",
		"../../etc/passwd",
		filepath.Join(outside, "secret.txt"),
		"/etc/passwd",
		"link.txt",
		"linkdir/secret.txt",
		"a\x00b",
		"",
	} {
		_, err := mentionAttachments(root, []string{m})
		require.ErrorIs(t, err, errBadMention, "mention %q", m)
	}
}

func TestMentionAttachmentsCapsTheCount(t *testing.T) {
	t.Parallel()
	mentions := make([]string, maxMentions+1)
	for i := range mentions {
		mentions[i] = "f" + strconv.Itoa(i) + ".go"
	}
	_, err := mentionAttachments(t.TempDir(), mentions)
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
	rsp.Body.Close()
	require.Equal(t, http.StatusAccepted, rsp.StatusCode)
	select {
	case att := <-got:
		require.Len(t, att, 1)
		require.Equal(t, "parser.go", att[0].FileName)
	case <-time.After(2 * time.Second):
		t.Fatal("AgentRun not called")
	}
	require.Contains(t, fake.CallLog(), "AgentRun:s1:Fix @parser.go")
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
```

- [ ] **Step 2: Run them to verify they fail**

Run: `go test ./internal/web -run 'TestMentionAttachments|TestPromptAttachesMentions|TestPromptRefusesEscapingMentions' -count=1`
Expected: FAIL to compile with `undefined: mentionAttachments`.

- [ ] **Step 3: Implement the mention reader**

`internal/web/mentions.go`:

```go
package web

import (
	"errors"
	"io/fs"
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
)

// mentionAttachments reads the files a prompt's @ mentions name, the way
// the TUI attaches a file it completes. Each mention is a slash-separated
// path relative to root. A path that leaves root, directly or through a
// symlink, refuses the whole prompt; a missing file, a directory or a
// file over maxMentionBytes is skipped. Duplicates attach once, in the
// order first named.
func mentionAttachments(root string, mentions []string) ([]message.Attachment, error) {
	if len(mentions) > maxMentions {
		return nil, errTooManyMentions
	}
	if len(mentions) == 0 {
		return nil, nil
	}
	realRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		return nil, err
	}
	seen := make(map[string]struct{}, len(mentions))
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
		if ok {
			out = append(out, att)
		}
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
	if errors.Is(err, fs.ErrNotExist) {
		return message.Attachment{}, false, nil
	}
	if err != nil {
		return message.Attachment{}, false, err
	}
	inside, err := filepath.Rel(realRoot, resolved)
	if err != nil || inside == ".." || strings.HasPrefix(inside, ".."+string(filepath.Separator)) {
		return message.Attachment{}, false, errBadMention
	}
	info, err := os.Stat(resolved)
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxMentionBytes {
		return message.Attachment{}, false, nil
	}
	data, err := os.ReadFile(resolved)
	if err != nil {
		return message.Attachment{}, false, nil
	}
	return message.Attachment{
		FilePath: path,
		FileName: filepath.Base(rel),
		MimeType: attachmentMime(data),
		Content:  data,
	}, true, nil
}
```

In `internal/web/api.go`, `handlePrompt`, replace
`g.runDetached(sid, prompt, atts...)` with:

```go
	mentioned, err := mentionAttachments(g.ws.WorkingDir(), r.MultipartForm.Value["mentions"])
	switch {
	case errors.Is(err, errBadMention):
		writeError(w, http.StatusBadRequest, "bad_mention", "a mention must name a file inside the working directory")
		return
	case errors.Is(err, errTooManyMentions):
		writeError(w, http.StatusBadRequest, "too_many_mentions", "at most 20 files can be mentioned")
		return
	case err != nil:
		writeInternal(w, "read_mentions", err)
		return
	}
	g.runDetached(sid, prompt, append(atts, mentioned...)...)
```

- [ ] **Step 4: Run the tests and verify they pass**

Run: `go test ./internal/web -run 'TestMentionAttachments|TestPromptAttachesMentions|TestPromptRefusesEscapingMentions|TestPrompt' -count=1 -race`
Expected: `ok`; the M1 prompt tests still pass (a prompt with no
`mentions` field attaches exactly its uploads).

- [ ] **Step 5: Format, vet, run the package**

Run: `gofumpt -w internal/web && go vet ./internal/web/... && go test ./internal/web/... -count=1`
Expected: `ok` for every package.

- [ ] **Step 6: Commit**

```bash
git add internal/web/mentions.go internal/web/mentions_test.go internal/web/api.go
git commit -m "feat(web): attach the files a prompt mentions with @"
```

---
## Task 3: Three chat fixes M2 deferred

M2's final review left three rendering faults for M3, all in code the
composer's first sends will exercise:

1. A reasoning part that starts and finishes within the same second
   (`started_at == finished_at`) still reads `Thinking…`, because
   `Reasoning` tests `finishedAt > startedAt`. The rule is
   `finishedAt > 0`.
2. A streamed reply that crosses `maxMarkdownSource` (32 KiB) flips the
   whole message from Markdown to plain text mid-stream. The reply now
   renders its head as Markdown up to the last paragraph break at or
   before the cap that is outside a code fence, and only the rest as
   plain text, so crossing the cap changes nothing already on screen.
3. A tool call whose input is still streaming shows an empty summary
   (half a JSON object never parses) and re-runs `JSON.parse` over the
   whole input on every delta. While a call is unfinished, the row reads
   its summary fields from the first 4 KiB with a tolerant scanner and
   re-reads only while that head changes.

**Files:**
- Modify: `web/src/chat/Reasoning.tsx`
- Modify: `web/src/chat/MessageView.test.tsx` (the reasoning cases)
- Create: `web/src/chat/markdown/cap.ts`, `web/src/chat/markdown/cap.test.ts`
- Modify: `web/src/chat/markdown/Markdown.tsx` (`Markdown`)
- Modify: `web/src/chat/markdown/Markdown.test.tsx` (the cap cases)
- Modify: `web/src/tools/input.ts` (`streamingInput`, `streamingInputHead`,
  `useToolInput`), `web/src/tools/input.test.ts`
- Modify: `web/src/tools/ToolCall.tsx`, `web/src/tools/ToolCall.test.tsx`

**Interfaces:**
- Consumes: `ToolCallPart` (`web/src/chat/parts.ts`); `parseInput`,
  `ToolInput` (`web/src/tools/input.ts`); `maxMarkdownSource`,
  `PlainText`.
- Produces:
  - `splitAtCap(source: string, cap: number): { head: string; tail: string }`
    (`web/src/chat/markdown/cap.ts`)
  - `streamingInputHead = 4096`,
    `streamingInput(raw: string): ToolInput | null`,
    `useToolInput(call: ToolCallPart): ToolInput | null`
    (`web/src/tools/input.ts`)

- [ ] **Step 1: Write the failing tests**

Append to the `describe('MessageView', …)` block of
`web/src/chat/MessageView.test.tsx`:

```tsx
  it('reads a reasoning that finished in the same second as done', () => {
    view(message([{ type: 'reasoning', data: { thinking: 'Quick.', started_at: 10, finished_at: 10 } }]), true)
    expect(screen.getByText('Thought for <1s')).toBeInTheDocument()
    expect(screen.queryByText('Thinking…')).toBeNull()
  })

  it('reads a finished reasoning with no start as plain reasoning', () => {
    view(message([{ type: 'reasoning', data: { thinking: 'Old.', finished_at: 10 } }]), true)
    expect(screen.getByText('Reasoning')).toBeInTheDocument()
  })
```

`web/src/chat/markdown/cap.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import { splitAtCap } from './cap'

describe('splitAtCap', () => {
  it('keeps a source under the cap whole', () => {
    expect(splitAtCap('# Title\n\nBody', 100)).toEqual({ head: '# Title\n\nBody', tail: '' })
  })

  it('splits at the last paragraph break at or before the cap', () => {
    const source = 'one\n\ntwo\n\nthree three three'
    expect(splitAtCap(source, 12)).toEqual({ head: 'one\n\ntwo', tail: '\n\nthree three three' })
  })

  it('never splits inside a code fence', () => {
    const source = 'intro\n\n```go\nfunc a() {}\n\nfunc b() {}\n```\n\nafter'
    // The only break before the cap sits inside the fence.
    expect(splitAtCap(source, 30).head).toBe('intro')
  })

  it('renders everything as text when no break comes before the cap', () => {
    expect(splitAtCap('x'.repeat(50), 10)).toEqual({ head: '', tail: 'x'.repeat(50) })
  })

  it('keeps the same head while the source keeps growing past the cap', () => {
    const base = '## Heading\n\n' + 'word '.repeat(10)
    const first = splitAtCap(base + '\n\n' + 'y'.repeat(40), 80)
    const later = splitAtCap(base + '\n\n' + 'y'.repeat(400), 80)
    expect(later.head).toBe(first.head)
  })
})
```

Append to `web/src/chat/markdown/Markdown.test.tsx`, beside the existing
cap case:

```tsx
  it('keeps the head of a source past the cap as Markdown', () => {
    const source = '## Report\n\n' + 'Body line.\n\n'.repeat(10) + 'z'.repeat(maxMarkdownSource)
    const { container } = render(<Markdown source={source} />)
    expect(container.querySelector('h2')).toHaveTextContent('Report')
    expect(container.querySelector('pre')?.textContent).toBe('z'.repeat(maxMarkdownSource))
  })

  it('does not flip a streamed reply to plain text when it crosses the cap', () => {
    const head = '## Streaming\n\n' + 'Some prose.\n\n'.repeat(5)
    const { container, rerender } = render(<Markdown source={head + 'a'.repeat(maxMarkdownSource - head.length - 10)} />)
    expect(container.querySelector('h2')).not.toBeNull()
    rerender(<Markdown source={head + 'a'.repeat(maxMarkdownSource + 100)} />)
    expect(container.querySelector('h2')).toHaveTextContent('Streaming')
  })
```

Append to `web/src/tools/input.test.ts`:

```ts
describe('streamingInput', () => {
  it('reads a string field the model is still writing', () => {
    expect(streamingInput('{"command":"go te')).toEqual({ command: 'go te' })
  })

  it('reads every finished field and the open one', () => {
    expect(streamingInput('{"file_path":"a.go","content":"pack')).toEqual({ file_path: 'a.go', content: 'pack' })
  })

  it('decodes escapes, and stops before half an escape', () => {
    expect(streamingInput('{"command":"echo \\"hi\\"\\n')).toEqual({ command: 'echo "hi"\n' })
    expect(streamingInput('{"command":"a\\u00')).toEqual({ command: 'a' })
  })

  it('skips numbers, booleans, arrays and objects', () => {
    expect(streamingInput('{"limit": 20, "deep": {"x": "y"}, "list": ["a"], "pattern":"Foo')).toEqual({ pattern: 'Foo' })
  })

  it('reads only the head', () => {
    const raw = '{"command":"ls",' + ' '.repeat(streamingInputHead) + '"late":"x"}'
    expect(streamingInput(raw)).toEqual({ command: 'ls' })
  })

  it('answers null for nothing readable', () => {
    expect(streamingInput('')).toBeNull()
    expect(streamingInput('{')).toBeNull()
    expect(streamingInput('not json')).toBeNull()
  })
})
```

(add `streamingInput, streamingInputHead` to that file's import from
`./input`.)

Append to `describe('ToolCall', …)` in `web/src/tools/ToolCall.test.tsx`:

```tsx
  it('summarises a call whose input is still streaming', () => {
    row({
      call: { id: 'tc-2', name: 'bash', input: '{"command":"go test ./inter', finished: false },
      result: undefined,
      status: 'running',
    })
    expect(screen.getByRole('button', { name: /go test \.\/inter/ })).toBeInTheDocument()
  })
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/chat src/tools; cd ..`
Expected: FAIL: `Unable to find an element with the text: Thought for
<1s`, `Failed to resolve import "./cap"`, `streamingInput is not a
function`, and no button named `/go test .\/inter/`.

- [ ] **Step 3: Fix the reasoning label**

In `web/src/chat/Reasoning.tsx`, replace the `finished` and `label`
lines with:

```tsx
  // A part that carries its own finish is done thinking, whatever the turn
  // around it is still doing. A start and a finish in the same second are
  // still a finish: the span reads as under a second, never as Thinking.
  const finished = finishedAt > 0
  const span = finishedAt - startedAt
  const label = finished
    ? startedAt > 0
      ? `Thought for ${span < 1 ? '<1s' : formatDuration(span)}`
      : 'Reasoning'
    : streaming
      ? 'Thinking…'
      : 'Reasoning'
```

- [ ] **Step 4: Split a long source at the cap**

`web/src/chat/markdown/cap.ts`:

```ts
// fenceLine matches a line that opens or closes a fenced code block. Only
// the marker matters for counting; the info string after it is ignored.
const fenceLine = /^ {0,3}(?:`{3,}|~{3,})/

// splitAtCap cuts a source that is longer than cap into a head that still
// renders as Markdown and a tail that renders as text. The cut is the last
// blank-line paragraph break at or before cap that is not inside a code
// fence, so a streamed reply that grows past the cap keeps the same head:
// the break it chose stays the last one before the cap. With no such break
// the whole source is tail.
export function splitAtCap(source: string, cap: number): { head: string; tail: string } {
  if (source.length <= cap) {
    return { head: source, tail: '' }
  }
  let open = false
  let cut = -1
  let lineStart = 0
  while (lineStart <= cap) {
    const newline = source.indexOf('\n', lineStart)
    const lineEnd = newline < 0 ? source.length : newline
    if (fenceLine.test(source.slice(lineStart, lineEnd))) {
      open = !open
    }
    // A break is the newline that ends a line followed by an empty line.
    if (!open && newline >= 0 && newline <= cap && source[newline + 1] === '\n') {
      cut = newline
    }
    if (newline < 0) {
      break
    }
    lineStart = newline + 1
  }
  if (cut < 0) {
    return { head: '', tail: source }
  }
  return { head: source.slice(0, cut), tail: source.slice(cut) }
}
```

In `web/src/chat/markdown/Markdown.tsx`, import `splitAtCap` from
`./cap`, and replace the body of `Markdown` with:

```tsx
function Markdown({ source }: MarkdownProps) {
  // A source past the cap keeps its head as Markdown and shows only the
  // rest as text, so a streamed reply crossing the cap does not change
  // what is already on screen.
  const { head, tail } = useMemo(() => splitAtCap(source, maxMarkdownSource), [source])
  const tree = useMemo(() => (head === '' ? null : parseBounded(head)), [head])
  const definitions = useMemo(() => (tree === null ? null : collectDefinitions(tree)), [tree])
  const rest = tail.replace(/^\n+/, '')
  if (tree === null || definitions === null) {
    return <PlainText source={source} />
  }
  return (
    <>
      <MarkdownBoundary source={head}>
        <MarkdownTree tree={tree} definitions={definitions} />
      </MarkdownBoundary>
      {rest !== '' ? <PlainText source={rest} /> : null}
    </>
  )
}
```

`parseBounded` keeps its length guard: `head` is never longer than the
cap, so the guard only fires for a caller that bypasses `Markdown`.

- [ ] **Step 5: Read a streaming call's head**

Append to `web/src/tools/input.ts`:

```ts
// streamingInputHead is how much of an unfinished call's input the row
// reads. The fields a summary shows (command, file_path, pattern, url)
// come first in every tool's schema, and a cap keeps a long write's
// content from being rescanned on every delta.
export const streamingInputHead = 4096

// streamingInput reads the top-level string fields of a JSON object that
// may still be arriving: every finished string, and the one being
// written, cut where the input ends. Non-string values are skipped. It
// never throws and reads only the first streamingInputHead characters.
export function streamingInput(raw: string): ToolInput | null {
  const text = raw.slice(0, streamingInputHead)
  let i = skipSpace(text, 0)
  if (text[i] !== '{') {
    return null
  }
  const out: ToolInput = {}
  i += 1
  while (i < text.length) {
    i = skipSpace(text, i)
    if (text[i] === ',') {
      i += 1
      continue
    }
    if (text[i] !== '"') {
      break
    }
    const key = readString(text, i)
    if (!key.closed) {
      break
    }
    i = skipSpace(text, key.end)
    if (text[i] !== ':') {
      break
    }
    i = skipSpace(text, i + 1)
    if (text[i] === '"') {
      const value = readString(text, i)
      out[key.value] = value.value
      if (!value.closed) {
        break
      }
      i = value.end
      continue
    }
    const end = skipValue(text, i)
    if (end < 0) {
      break
    }
    i = end
  }
  return Object.keys(out).length === 0 ? null : out
}

function skipSpace(text: string, i: number): number {
  while (i < text.length && /\s/.test(text[i])) {
    i += 1
  }
  return i
}

const escapes: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }

// readString decodes the JSON string that opens at i. An unterminated
// string answers what arrived, cut before a half-written escape.
function readString(text: string, i: number): { value: string; end: number; closed: boolean } {
  let value = ''
  let j = i + 1
  while (j < text.length) {
    const ch = text[j]
    if (ch === '"') {
      return { value, end: j + 1, closed: true }
    }
    if (ch !== '\\') {
      value += ch
      j += 1
      continue
    }
    const next = text[j + 1]
    if (next === undefined) {
      break
    }
    if (next === 'u') {
      const hex = text.slice(j + 2, j + 6)
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
        break
      }
      value += String.fromCharCode(Number.parseInt(hex, 16))
      j += 6
      continue
    }
    value += escapes[next] ?? next
    j += 2
  }
  return { value, end: j, closed: false }
}

// skipValue steps over a number, literal, array or object, answering the
// index after it, or -1 when it has not finished arriving.
function skipValue(text: string, i: number): number {
  let depth = 0
  let j = i
  while (j < text.length) {
    const ch = text[j]
    if (ch === '"') {
      const s = readString(text, j)
      if (!s.closed) {
        return -1
      }
      j = s.end
      continue
    }
    if (ch === '{' || ch === '[') {
      depth += 1
    } else if (ch === '}' || ch === ']') {
      if (depth === 0) {
        return j
      }
      depth -= 1
      if (depth === 0) {
        return j + 1
      }
    } else if (ch === ',' && depth === 0) {
      return j
    }
    j += 1
  }
  return -1
}
```

and, at the top of the file, `import { useMemo } from 'react'` and
`import type { ToolCallPart } from '../chat/parts'`, then:

```ts
// useToolInput is a row's parsed input. A finished call parses once; an
// unfinished one reads its head with streamingInput, and the memo keys on
// that head, so a delta past the first 4 KiB costs one slice and no scan.
export function useToolInput(call: ToolCallPart): ToolInput | null {
  const key = call.finished ? call.input : call.input.slice(0, streamingInputHead)
  return useMemo(() => (call.finished ? parseInput(key) : streamingInput(key)), [call.finished, key])
}
```

In `web/src/tools/ToolCall.tsx`, replace
`const input = useMemo(() => parseInput(call.input), [call.input])`
with `const input = useToolInput(call)`, import `useToolInput` instead of
`parseInput`, and drop `useMemo` from the React import.

- [ ] **Step 6: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/chat src/tools && npm run typecheck; cd ..`
Expected: every chat and tool test passes, including the M2 cases
`renders a source past the cap as plain text without parsing` (no break
before the cap, so all of it is tail) and `Thought for 3s`.

- [ ] **Step 7: Rebuild and commit**

```bash
cd web && npm run build && cd ..
git add web/src/chat web/src/tools internal/web/dist
git commit -m "fix(web): settle quick reasoning, long replies and streamed tool input"
```

---
## Task 4: Follow streamed content only, and the turn rail

Two conversation pieces that both own the log's scroll position.

**Follow.** M2 follows the end of the log on every DOM mutation while
the reader is pinned (`Log`'s `MutationObserver` and its layout effect).
That is right for streamed text, and wrong for the reader's own
expansion: opening a tool row, a reasoning block or "Show all" in the
last message moves the view to the new end, away from what was just
opened. A reader expansion now unpins the log first, so the opened
content grows below the reader and "Back to bottom" offers the way back.
The signal travels through one small object the conversation container
creates: the tool environment calls it from `toggle` and `reveal`, the
reasoning summary calls it on click, and the log subscribes.

**Turn rail.** The spec's `conversation/` names a turn rail (DSH
`ui-chat/src/client/chat/TurnNavigator.tsx`). M3 ships a plain one: one
mark per user message in the loaded log, the mark of the turn in view
marked current, a click jumps to that turn. DSH's virtualized rail and
its outline of unloaded turns are not ported: Crush has no outline
endpoint, and a session's loaded pages are what the reader can jump to.

**Files:**
- Create: `web/src/conversation/followHold.ts`, `followHold.test.ts`
- Create: `web/src/conversation/turns.ts`, `turns.test.ts`
- Create: `web/src/conversation/TurnRail.tsx`, `TurnRail.module.css`,
  `TurnRail.test.tsx`
- Modify: `web/src/conversation/Conversation.tsx` (`ConversationProps`,
  `Log`), `Conversation.module.css` (`.body` holds the rail),
  `Conversation.test.tsx`
- Modify: `web/src/conversation/ConversationContainer.tsx`
- Modify: `web/src/tools/environment.tsx` (`ToolEnvironment.readerExpand`,
  `ToolEnvironmentProviderProps.onReaderExpand`)
- Modify: `web/src/tools/reveal.ts` (the local branch)
- Modify: `web/src/chat/Reasoning.tsx` (the summary's click)
- Modify: `web/THIRD_PARTY_NOTICES.md`

**Interfaces:**
- Consumes: `isAtEnd` (`web/src/conversation/scroll.ts`); `messageParts`
  (`web/src/chat/parts.ts`); `firstLine` (`web/src/tools/input.ts`).
- Produces:
  - `interface FollowHold { hold(): void; subscribe(listener: () => void): () => void }`
    and `createFollowHold(): FollowHold` (`followHold.ts`)
  - `ConversationProps.followHold?: FollowHold`
  - `ToolEnvironment.readerExpand(): void`;
    `ToolEnvironmentProviderProps.onReaderExpand?: () => void`
  - `interface TurnMark { row: number; turn: number; preview: string }`,
    `turnMarks(drawn: readonly WireMessage[]): TurnMark[]` (`turns.ts`)
  - `TurnRail({ marks, active, onJump }: { marks: TurnMark[]; active: number | null; onJump(mark: TurnMark): void })`
  - `Log` renders `<nav aria-label="Turns">` once the log holds two or
    more user messages.

- [ ] **Step 1: Write the failing tests**

`web/src/conversation/followHold.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest'

import { createFollowHold } from './followHold'

describe('createFollowHold', () => {
  it('tells every subscriber, and stops after unsubscribe', () => {
    const hold = createFollowHold()
    const first = vi.fn()
    const second = vi.fn()
    const stop = hold.subscribe(first)
    hold.subscribe(second)
    hold.hold()
    stop()
    hold.hold()
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(2)
  })

  it('survives a subscriber added twice, as StrictMode does', () => {
    const hold = createFollowHold()
    const listener = vi.fn()
    const a = hold.subscribe(listener)
    a()
    hold.subscribe(listener)
    hold.hold()
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
```

`web/src/conversation/turns.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import type { WireMessage } from '../store/app'
import { turnMarks } from './turns'

function entry(id: string, role: string, text: string): WireMessage {
  return { id, role, session_id: 's1', parts: [{ type: 'text', data: { text } }], created_at: 1, updated_at: 1 }
}

describe('turnMarks', () => {
  it('marks each user message with its row and a one-line preview', () => {
    const drawn = [
      entry('u1', 'user', 'Port the parser\nand its tests'),
      entry('a1', 'assistant', 'Done.'),
      entry('u2', 'user', 'Now the lexer'),
    ]
    expect(turnMarks(drawn)).toEqual([
      { row: 0, turn: 1, preview: 'Port the parser' },
      { row: 2, turn: 2, preview: 'Now the lexer' },
    ])
  })

  it('names a turn with no text by its attachments', () => {
    const drawn: WireMessage[] = [
      { id: 'u1', role: 'user', session_id: 's1', parts: [{ type: 'binary', data: { Path: '/tmp/a.png', MIMEType: 'image/png' } }], created_at: 1, updated_at: 1 },
    ]
    expect(turnMarks(drawn)[0].preview).toBe('a.png')
  })
})
```

`web/src/conversation/TurnRail.test.tsx`:

```tsx
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import TurnRail from './TurnRail'

const marks = [
  { row: 0, turn: 1, preview: 'Port the parser' },
  { row: 4, turn: 2, preview: 'Now the lexer' },
]

describe('TurnRail', () => {
  it('names every mark and marks the turn in view', () => {
    render(<TurnRail marks={marks} active={2} onJump={vi.fn()} />)
    const nav = screen.getByRole('navigation', { name: 'Turns' })
    expect(nav).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Turn 1: Port the parser' })).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('button', { name: 'Turn 2: Now the lexer' })).toHaveAttribute('aria-current', 'true')
  })

  it('jumps to the mark the reader picks', async () => {
    const onJump = vi.fn()
    render(<TurnRail marks={marks} active={null} onJump={onJump} />)
    await userEvent.click(screen.getByRole('button', { name: 'Turn 1: Port the parser' }))
    expect(onJump).toHaveBeenCalledWith(marks[0])
  })

  it('draws nothing for a single turn', () => {
    const { container } = render(<TurnRail marks={marks.slice(0, 1)} active={1} onJump={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
  })
})
```

Append to `describe('Conversation', …)` in
`web/src/conversation/Conversation.test.tsx` (add
`import { createFollowHold } from './followHold'`):

```tsx
  it('stays put when the reader opens a tool row in the last message while pinned', async () => {
    const hold = createFollowHold()
    const withCall: WireMessage = {
      ...entry('m2', 'running it'),
      parts: [
        { type: 'text', data: { text: 'running it' } },
        { type: 'tool_call', data: { id: 'tc-1', name: 'bash', input: '{"command":"ls"}', finished: true } },
      ],
    }
    render(
      <ToolEnvironmentProvider onReaderExpand={hold.hold}>
        <Conversation {...props({ messages: [messages[0], withCall], followHold: hold })} />
      </ToolEnvironmentProvider>,
    )
    const log = screen.getByTestId('conversation-log')
    scrollState(log, { scrollTop: 4400, scrollHeight: 5000, clientHeight: 600 })
    fireEvent.scroll(log)
    ;(log as { scrollHeight: number }).scrollHeight = 5600
    await userEvent.click(screen.getByRole('button', { name: /bash/ }))
    expect(log.scrollTop).toBe(4400)
    expect(screen.getByRole('button', { name: 'Back to bottom' })).toBeInTheDocument()
  })

  it('jumps to a turn from the rail and stops following', async () => {
    const many = [entry('u1', 'first ask', 'user'), entry('a1', 'one'), entry('u2', 'second ask', 'user'), entry('a2', 'two')]
    render(<Conversation {...props({ messages: many })} />)
    const log = screen.getByTestId('conversation-log')
    scrollState(log, { scrollTop: 4400, scrollHeight: 5000, clientHeight: 600 })
    fireEvent.scroll(log)
    await userEvent.click(screen.getByRole('button', { name: 'Turn 1: first ask' }))
    // Row 0 of the virtualizer is the history edge, so the first message's
    // row starts one estimated row down.
    expect(log.scrollTop).toBeLessThan(4400)
    expect(screen.getByRole('button', { name: 'Back to bottom' })).toBeInTheDocument()
  })
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/conversation; cd ..`
Expected: FAIL: `Failed to resolve import "./followHold"`, `"./turns"`,
`"./TurnRail"`.

- [ ] **Step 3: Write the hold, the marks and the rail**

`web/src/conversation/followHold.ts`:

```ts
// FollowHold carries one signal from the reader's own expansions (a tool
// row opened, a block revealed, a reasoning summary clicked) to the log:
// stop following the end, because what grows next is something the
// reader asked to see. The conversation container creates one per
// session and hands hold to the tool environment and the hold to the log.
export interface FollowHold {
  hold(): void
  subscribe(listener: () => void): () => void
}

export function createFollowHold(): FollowHold {
  const listeners = new Set<() => void>()
  return {
    hold: () => {
      for (const listener of listeners) {
        listener()
      }
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
```

`web/src/conversation/turns.ts`:

```ts
import { messageParts } from '../chat/parts'
import type { WireMessage } from '../store/app'
import { firstLine } from '../tools/input'

// TurnMark is one user message on the rail: its row in the drawn list, its
// turn number (1-based, in load order) and a one-line preview.
export interface TurnMark {
  row: number
  turn: number
  preview: string
}

// turnMarks answers one mark per user message the log draws. A turn whose
// prompt is only attachments is named by them.
export function turnMarks(drawn: readonly WireMessage[]): TurnMark[] {
  const marks: TurnMark[] = []
  drawn.forEach((message, row) => {
    if (message.role !== 'user') {
      return
    }
    const parts = messageParts(message)
    const text = parts.flatMap((part) => (part.kind === 'text' ? [part.text] : [])).join(' ')
    const files = parts.flatMap((part) => (part.kind === 'attachment' ? [part.name] : [])).join(', ')
    marks.push({ row, turn: marks.length + 1, preview: firstLine(text !== '' ? text : files, 80) })
  })
  return marks
}
```

`web/src/conversation/TurnRail.tsx`:

```tsx
import { clsx } from 'clsx'

import type { TurnMark } from './turns'
import styles from './TurnRail.module.css'

export interface TurnRailProps {
  marks: TurnMark[]
  active: number | null
  onJump(mark: TurnMark): void
}

// TurnRail is the column of turn marks beside the log. Each mark is a real
// button named by its turn and prompt, so the rail is a keyboard way
// through a long session too; the prompt's first line is its title, so a
// pointer hover shows it without a positioned popover.
export default function TurnRail({ marks, active, onJump }: TurnRailProps) {
  if (marks.length < 2) {
    return null
  }
  return (
    <nav className={styles.rail} aria-label="Turns">
      <ol className={styles.marks}>
        {marks.map((mark) => (
          <li key={mark.row} className={styles.item}>
            <button
              type="button"
              className={clsx(styles.mark, mark.turn === active && styles.active)}
              aria-label={`Turn ${mark.turn}: ${mark.preview}`}
              aria-current={mark.turn === active ? 'true' : undefined}
              title={mark.preview}
              onClick={() => onJump(mark)}
            />
          </li>
        ))}
      </ol>
    </nav>
  )
}
```

`web/src/conversation/TurnRail.module.css`:

```css
/*
 * Adapted from DeepSeek Harness
 * packages/client/ui-chat/src/client/chat/TurnNavigator.module.css at
 * 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT, see
 * web/THIRD_PARTY_NOTICES.md). Changed: the marks are a static list
 * instead of a virtualized absolute ladder, the measured preview card is
 * replaced by the button's title, and the unloaded and busy mark states
 * are gone with the outline they belonged to.
 */
.rail {
  position: absolute;
  top: 50%;
  left: 12px;
  z-index: 7;
  width: 28px;
  max-height: min(60%, 420px);
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: none;
  transform: translateY(-50%);
}

.rail::-webkit-scrollbar {
  display: none;
}

.marks {
  margin: 0;
  padding: 6px 0;
  list-style: none;
}

.item {
  position: relative;
}

.mark {
  position: relative;
  display: block;
  width: 100%;
  height: 10px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  cursor: pointer;
}

.mark::before {
  position: absolute;
  top: 50%;
  left: 0;
  width: 20px;
  height: 2px;
  border-radius: 2px;
  background: var(--dsw-alias-border-l4);
  content: '';
  transform: translateY(-50%) scaleX(0.6);
  transform-origin: left center;
  transition: transform 140ms ease, background-color 140ms ease;
}

.mark:hover::before {
  background: var(--dsw-alias-label-tertiary);
  transform: translateY(-50%) scaleX(0.9);
}

.active::before {
  background: var(--dsw-alias-label-primary);
  transform: translateY(-50%) scaleX(1);
}

.mark:focus-visible {
  outline: none;
}

.mark:focus-visible::before {
  background: var(--dsw-alias-state-business-primary);
  transform: translateY(-50%) scaleX(1);
}

@media (prefers-reduced-motion: reduce) {
  .mark::before {
    transition: none;
  }
}
```

- [ ] **Step 4: Wire the hold through the tool environment**

In `web/src/tools/environment.tsx`:

- add to `ToolEnvironment`:

```ts
  // readerExpand tells the log the reader is opening something, so it
  // stops following the end before the opened content grows.
  readerExpand(): void
```

- add `readerExpand: () => undefined,` to the default context value;
- add to `ToolEnvironmentProviderProps`:

```ts
  // onReaderExpand must be stable, like the other props: the follow hold's
  // own hold function.
  onReaderExpand?: () => void
```

- in `ToolEnvironmentProvider`, take `onReaderExpand` from the props and
  build the memoised value with:

```ts
      readerExpand: () => onReaderExpand?.(),
      toggle: (callId: string) => {
        onReaderExpand?.()
        scoped.expanded.toggle(callId)
      },
      reveal: (key: string) => {
        onReaderExpand?.()
        scoped.revealed.toggle(key)
      },
```

  with `onReaderExpand` added to the `useMemo` dependency list.

In `web/src/tools/reveal.ts`, the local branch becomes:

```ts
      if (revealKey === undefined) {
        environment.readerExpand()
        setLocalAll(true)
      } else {
```

In `web/src/chat/Reasoning.tsx`, import `useContext` and
`ToolEnvironmentContext` from `../tools/environment`, read
`const { readerExpand } = useContext(ToolEnvironmentContext)`, and give
the summary `onClick={readerExpand}`: the click runs before the
`<details>` element toggles, so the log is unpinned before it grows.

- [ ] **Step 5: Teach the log the hold and the rail**

In `web/src/conversation/Conversation.tsx`:

- import `createFollowHold`'s type `FollowHold` from `./followHold`,
  `TurnRail` from `./TurnRail` and `turnMarks`, `type TurnMark` from
  `./turns`;
- add to `ConversationProps`:

```ts
  // followHold carries the reader's expansions; without one the log
  // follows every mutation while pinned, as before.
  followHold?: FollowHold
```

- in `Log`, take `followHold` from the props and add, after the
  `MutationObserver` effect:

```tsx
  // A reader expansion unpins the log before its content grows, so the
  // observer and the layout effect leave the view where the reader is.
  useEffect(() => {
    if (followHold === undefined) {
      return
    }
    return followHold.subscribe(() => {
      pinned.current = false
      setAway(true)
    })
  }, [followHold])

  const marks = useMemo(() => turnMarks(drawn), [drawn])
  const [activeTurn, setActiveTurn] = useState<number | null>(null)
  // activeFor answers the turn whose row starts at or above the top of the
  // view. Row 0 is the history edge, so a mark's row is one further down.
  const activeFor = useCallback(
    (scrollTop: number) => {
      let current: number | null = null
      for (const mark of marks) {
        const start = virtualizer.measurementsCache[mark.row + 1]?.start
        if (start === undefined || start > scrollTop + 1) {
          break
        }
        current = mark.turn
      }
      return current
    },
    [marks, virtualizer],
  )

  const jumpToTurn = useCallback(
    (mark: TurnMark) => {
      const element = log.current
      const start = virtualizer.measurementsCache[mark.row + 1]?.start
      if (element === null || start === undefined) {
        return
      }
      pinned.current = false
      setAway(true)
      element.scrollTop = start
      setActiveTurn(mark.turn)
    },
    [virtualizer],
  )
```

- in `trackScroll`, after `setAway(!atEnd)`, add
  `setActiveTurn(activeFor(element.scrollTop))`, and add `activeFor` to
  its dependency list;
- render the rail inside `.body`, before the log `div`:

```tsx
        <TurnRail marks={marks} active={activeTurn} onJump={jumpToTurn} />
```

In `web/src/conversation/ConversationContainer.tsx`, in
`SessionConversation`, create the hold once and hand it to both sides:

```tsx
  // One hold per session: the provider and the log below are keyed by the
  // session, and so is this component.
  const [followHold] = useState(createFollowHold)
```

pass `onReaderExpand={followHold.hold}` to `ToolEnvironmentProvider` and
`followHold={followHold}` to `Conversation` (import `useState` and
`createFollowHold`).

Append to the DSH list in `web/THIRD_PARTY_NOTICES.md`:

```md
- `web/src/conversation/TurnRail.module.css`
  (`packages/client/ui-chat/src/client/chat/TurnNavigator.module.css`).
```

- [ ] **Step 6: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/conversation src/tools src/chat && npm run typecheck; cd ..`
Expected: every test passes, including M2's "follows a reply that grows
in place" and "follows a child-only streamed tick while pinned", which
expand nothing and so still follow.

- [ ] **Step 7: Rebuild and commit**

```bash
cd web && npm run build && cd ..
git add web/src web/THIRD_PARTY_NOTICES.md internal/web/dist
git commit -m "feat(web): follow streamed content only and add the turn rail"
```

---
## Task 5: The composer API client, store state and `sendForm`

Every composer feature calls a route that exists (see the table above).
This task puts them behind one typed client, so later tasks never build
a URL or parse a body, and teaches the store the global state the
composer shows: the permission mode, the input mode, the ready plan,
each session's live queue (Task 1's frame) and the reasoning fields of
the model.

**Files:**
- Modify: `web/src/api/http.ts` (`ApiClient.sendForm`, `readBody`)
- Modify: `web/src/api/http.test.ts`
- Modify: `web/src/api/wire.ts` (`modelInfoSchema`, `bootstrapSchema`)
- Create: `web/src/composer/api.ts`, `web/src/composer/api.test.ts`
- Modify: `web/src/store/app.ts` (`AppState`, `createAppStore`,
  `AppStore.applyModel`, `reduceBootstrap`, `reduceFrame`)
- Modify: `web/src/store/app.test.ts`

**Interfaces:**
- Consumes: `ApiClient.send`, `HttpError` (`web/src/api/http.ts`);
  `sessionQueueSchema`, `SessionQueue` (Task 1);
  `sessionActions(client).create` (`web/src/sidebar/actions.ts`).
- Produces (`web/src/api/http.ts`):
  `ApiClient.sendForm<T>(path: string, form: FormData): Promise<T>`.
- Produces (`web/src/api/wire.ts`): `ModelInfo` (inferred from
  `modelInfoSchema`) with `can_reason: boolean`, `effort_levels: string[]`,
  `reasoning_effort: string`, `think: boolean` (defaults when absent);
  `Bootstrap.plan_ready_session_id: string` (default `''`).
- Produces (`web/src/composer/api.ts`):
  - `type CommandArgument = { id: string; title: string; description: string; required: boolean }`
  - `type CommandInfo = { id: string; title: string; description: string; kind: string; args: CommandArgument[] }`
  - `type McpPromptInfo = { id: string; client_id: string; prompt_id: string; title: string; description: string; args: CommandArgument[] }`
  - `type SkillInfo = { name: string; description: string; disabled: boolean }`
  - `type SkillAttachment = { name: string; mime_type: string; content: string }`
  - `type ModelChoice = { provider: string; provider_name: string; id: string; name: string; context_window: number; can_reason: boolean; effort_levels: string[]; default_effort: string }`
  - `type PermissionMode = 'normal' | 'yolo' | 'sysadmin'`
  - `interface PromptPayload { text: string; files: File[]; mentions: string[] }`
  - `interface ComposerApi` (methods below) and
    `createComposerApi(client: ApiClient): ComposerApi`
- Produces (`web/src/store/app.ts`): `AppState.permissionMode: string`,
  `AppState.inputMode: 'plan' | 'code'`,
  `AppState.planReadySessionId: string`; `AppStore.applyModel(info: ModelInfo): void`;
  `session_queue` writes `sessionData[sid].queued`.

`ComposerApi`:

```ts
export interface ComposerApi {
  createSession(): Promise<string>
  sendPrompt(sessionId: string, payload: PromptPayload): Promise<void>
  cancel(sessionId: string): Promise<void>
  clearQueue(sessionId: string): Promise<void>
  listCommands(): Promise<CommandInfo[]>
  runCommand(sessionId: string, id: string, args: Record<string, string>): Promise<void>
  listMcpPrompts(): Promise<McpPromptInfo[]>
  runMcpPrompt(sessionId: string, prompt: McpPromptInfo, args: Record<string, string>): Promise<void>
  listSkills(): Promise<SkillInfo[]>
  attachSkill(name: string): Promise<SkillAttachment>
  completeFiles(query: string): Promise<string[]>
  providers(): Promise<ModelChoice[]>
  selectModel(provider: string, model: string): Promise<ModelInfo>
  setReasoning(change: { effort: string } | { think: boolean }): Promise<ModelInfo>
  setPermissionMode(mode: PermissionMode): Promise<void>
  setInputMode(mode: 'plan' | 'code'): Promise<void>
  handoffPlan(sessionId: string, action: 'code' | 'code_yolo'): Promise<void>
  summarize(sessionId: string): Promise<void>
  exportSession(sessionId: string): Promise<string>
  automation(sessionId: string, name: 'goal' | 'loop', args: string): Promise<string>
  addNote(sessionId: string, text: string): Promise<void>
  ask(sessionId: string, question: string): Promise<string>
}
```

- [ ] **Step 1: Write the failing tests**

Append to `describe('ApiClient', …)` in `web/src/api/http.test.ts`:

```ts
  it('posts a form with the bearer header and no content type of its own', async () => {
    const storage = memoryStorage({ 'crush.token': 'abc' })
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ accepted: true }), { status: 202 }),
    )
    const client = new ApiClient({ storage, fetchImpl })
    const form = new FormData()
    form.append('prompt', 'hi')
    await expect(client.sendForm('/api/sessions/s1/prompt', form)).resolves.toEqual({ accepted: true })
    const init = fetchImpl.mock.calls[0][1] as RequestInit
    expect(init.method).toBe('POST')
    expect(init.body).toBe(form)
    // The browser writes the multipart boundary; a header set here would
    // lose it.
    expect(init.headers).toEqual({ Authorization: 'Bearer abc' })
  })

  it('throws the gateway sentence for a refused form', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ code: 'empty_prompt', error: 'prompt is empty' }), { status: 400 }),
    )
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 'abc' }), fetchImpl })
    await expect(client.sendForm('/api/sessions/s1/prompt', new FormData())).rejects.toMatchObject({
      status: 400,
      code: 'empty_prompt',
      message: 'prompt is empty',
    })
  })
```

`web/src/composer/api.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest'

import { ApiClient } from '../api/http'
import { memoryStorage } from '../app/storage'
import { createComposerApi } from './api'

interface Call {
  path: string
  method: string
  body: unknown
}

// fake answers each request from a table keyed by "METHOD path" and
// records what was sent, so a test reads the request it caused.
function fake(answers: Record<string, unknown>) {
  const calls: Call[] = []
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input)
    const method = init?.method ?? 'GET'
    const body = init?.body instanceof FormData ? init.body : init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ path, method, body })
    const answer = answers[`${method} ${path}`]
    return answer === undefined
      ? new Response(null, { status: 204 })
      : new Response(JSON.stringify(answer), { status: 200 })
  })
  const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl })
  return { api: createComposerApi(client), calls }
}

describe('createComposerApi', () => {
  it('sends a prompt as multipart with its files and mentions', async () => {
    const { api, calls } = fake({})
    const file = new File(['x'], 'shot.png', { type: 'image/png' })
    await api.sendPrompt('s 1', { text: 'Fix @a.go', files: [file], mentions: ['a.go', 'b.go'] })
    expect(calls[0].path).toBe('/api/sessions/s%201/prompt')
    const form = calls[0].body as FormData
    expect(form.get('prompt')).toBe('Fix @a.go')
    expect(form.getAll('attachments')).toHaveLength(1)
    expect(form.getAll('mentions')).toEqual(['a.go', 'b.go'])
  })

  it('reads lists through their envelopes', async () => {
    const { api } = fake({
      'GET /api/commands': { commands: [{ id: 'user:fix', title: 'user:fix', description: '', kind: 'custom', args: [] }] },
      'GET /api/skills': { skills: [{ name: 'go-tests', disabled: false, disabled_globally: false }] },
      'GET /api/mcp/prompts': { prompts: [] },
      'GET /api/complete/files?q=pa%20r': { files: ['internal/parser.go'], truncated: false },
      'GET /api/providers': { choices: [{ provider: 'p1', provider_name: 'P', id: 'm1', name: 'M', context_window: 1, can_reason: false }] },
    })
    expect((await api.listCommands())[0].id).toBe('user:fix')
    expect(await api.listSkills()).toEqual([{ name: 'go-tests', description: '', disabled: false, disabled_globally: false }])
    expect(await api.listMcpPrompts()).toEqual([])
    expect(await api.completeFiles('pa r')).toEqual(['internal/parser.go'])
    expect((await api.providers())[0].effort_levels).toEqual([])
  })

  it('answers what the action routes return', async () => {
    const { api, calls } = fake({
      'POST /api/sessions/s1/export': { path: '/repo/session.md' },
      'POST /api/sessions/s1/automation': { reply: 'Goal set.' },
      'POST /api/sessions/s1/ask': { answer: 'Recursive descent.' },
      'POST /api/sessions': { id: 's9', title: 'New Session' },
    })
    expect(await api.exportSession('s1')).toBe('/repo/session.md')
    expect(await api.automation('s1', 'goal', 'ship it')).toBe('Goal set.')
    expect(calls.at(-1)?.body).toEqual({ name: 'goal', args: 'ship it' })
    expect(await api.ask('s1', 'How?')).toBe('Recursive descent.')
    expect(await api.createSession()).toBe('s9')
  })

  it('names the session and the action in the mode routes', async () => {
    const { api, calls } = fake({})
    await api.setPermissionMode('yolo')
    await api.setInputMode('plan')
    await api.handoffPlan('s1', 'code_yolo')
    await api.runMcpPrompt('s1', { id: 'gh:t', client_id: 'gh', prompt_id: 't', title: '', description: '', args: [] }, { topic: 'x' })
    expect(calls.map((call) => [call.method, call.path, call.body])).toEqual([
      ['POST', '/api/permissions/mode', { mode: 'yolo' }],
      ['POST', '/api/input-mode', { mode: 'plan' }],
      ['POST', '/api/plan/handoff', { session_id: 's1', action: 'code_yolo' }],
      ['POST', '/api/mcp/prompts/run', { session_id: 's1', client_id: 'gh', prompt_id: 't', args: { topic: 'x' } }],
    ])
  })
})
```

Append to `web/src/store/app.test.ts`:

```ts
describe('composer state', () => {
  it('starts from the bootstrap modes and follows their frames', () => {
    let state = reduceBootstrap(createAppStore(memoryStorage()).get(), {
      ...bootstrap,
      permission_mode: 'normal',
      input_mode: 'code',
      plan_ready_session_id: 's1',
    } as Bootstrap)
    expect([state.permissionMode, state.inputMode, state.planReadySessionId]).toEqual(['normal', 'code', 's1'])
    state = reduceFrame(state, frame('permission_mode_changed', { type: 'updated', payload: { mode: 'yolo' } }))
    state = reduceFrame(state, frame('input_mode_changed', { mode: 'plan' }))
    state = reduceFrame(state, frame('plan_ready', { session_id: '' }))
    expect([state.permissionMode, state.inputMode, state.planReadySessionId]).toEqual(['yolo', 'plan', ''])
  })

  it('writes a live queue into the session it names, and only one the tab holds', () => {
    let state = snapshotOf(reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap), 's1')
    state = reduceFrame(state, frame('session_queue', { session_id: 's1', queued: ['and the tests'] }, 3, 's1'))
    state = reduceFrame(state, frame('session_queue', { session_id: 's2', queued: ['ignored'] }, 4, 's2'))
    expect(state.sessionData.s1.queued).toEqual(['and the tests'])
    expect(state.sessionData.s2).toBeUndefined()
  })

  it('applies a model a route answered with', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    store.applyModel({ ...bootstrap.model, id: 'm2', name: 'Model Two' })
    expect(store.get().bootstrap?.model.name).toBe('Model Two')
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/api/http.test.ts src/composer/api.test.ts src/store/app.test.ts; cd ..`
Expected: FAIL: `client.sendForm is not a function`, `Failed to resolve
import "./api"`, and `state.permissionMode` undefined.

- [ ] **Step 3: Add `sendForm`**

In `web/src/api/http.ts`, replace the tail of `send` (from
`const response = await this.fetchImpl(path, init)`) with
`return readBody<T>(await this.fetchImpl(path, init))`, add the method:

```ts
  // sendForm posts multipart form data: the prompt route takes files. The
  // browser writes the Content-Type with its boundary, so none is set here.
  async sendForm<T>(path: string, form: FormData): Promise<T> {
    if (this.token === null) {
      throw new HttpError(401, 'unauthorized', 'the tab has no token')
    }
    const response = await this.fetchImpl(path, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}` },
      body: form,
    })
    return readBody<T>(response)
  }
```

and the shared reader below the class:

```ts
// readBody answers a response's JSON, or undefined for an empty body, and
// throws the gateway's error for a refusal. Several routes answer 202 or
// 204 with no body, so the body is read as text first.
async function readBody<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw await toHttpError(response)
  }
  const text = await response.text()
  if (text === '') {
    return undefined as T
  }
  return JSON.parse(text) as T
}
```

- [ ] **Step 4: Widen the model and bootstrap schemas**

In `web/src/api/wire.ts`, `modelInfoSchema` gains (inside the object):

```ts
    // The reasoning controls the picker offers for the main model.
    can_reason: z.boolean().optional().default(false),
    effort_levels: z.array(z.string()).optional().default([]),
    reasoning_effort: z.string().optional().default(''),
    think: z.boolean().optional().default(false),
```

then `export type ModelInfo = z.infer<typeof modelInfoSchema>`; and
`bootstrapSchema` gains `plan_ready_session_id: z.string().optional().default(''),`.

- [ ] **Step 5: Write the composer client**

`web/src/composer/api.ts`:

```ts
import { z } from 'zod'

import type { ApiClient } from '../api/http'
import { modelInfoSchema, type ModelInfo } from '../api/wire'
import { sessionActions } from '../sidebar/actions'

const argumentSchema = z
  .object({ id: z.string(), title: z.string(), description: z.string().optional().default(''), required: z.boolean() })
  .passthrough()
export type CommandArgument = z.infer<typeof argumentSchema>

const commandSchema = z
  .object({ id: z.string(), title: z.string(), description: z.string(), kind: z.string(), args: z.array(argumentSchema) })
  .passthrough()
export type CommandInfo = z.infer<typeof commandSchema>

const mcpPromptSchema = z
  .object({
    id: z.string(),
    client_id: z.string(),
    prompt_id: z.string(),
    title: z.string(),
    description: z.string(),
    args: z.array(argumentSchema),
  })
  .passthrough()
export type McpPromptInfo = z.infer<typeof mcpPromptSchema>

const skillSchema = z
  .object({ name: z.string(), description: z.string().optional().default(''), disabled: z.boolean() })
  .passthrough()
export type SkillInfo = z.infer<typeof skillSchema>

const skillAttachmentSchema = z.object({ name: z.string(), mime_type: z.string(), content: z.string() }).passthrough()
export type SkillAttachment = z.infer<typeof skillAttachmentSchema>

const modelChoiceSchema = z
  .object({
    provider: z.string(),
    provider_name: z.string(),
    id: z.string(),
    name: z.string(),
    context_window: z.number(),
    can_reason: z.boolean(),
    effort_levels: z.array(z.string()).optional().default([]),
    default_effort: z.string().optional().default(''),
  })
  .passthrough()
export type ModelChoice = z.infer<typeof modelChoiceSchema>

export type PermissionMode = 'normal' | 'yolo' | 'sysadmin'

// PromptPayload is one send: the text the agent reads, the files the person
// attached, and the workspace paths their @ mentions name.
export interface PromptPayload {
  text: string
  files: File[]
  mentions: string[]
}

export interface ComposerApi {
  createSession(): Promise<string>
  sendPrompt(sessionId: string, payload: PromptPayload): Promise<void>
  cancel(sessionId: string): Promise<void>
  clearQueue(sessionId: string): Promise<void>
  listCommands(): Promise<CommandInfo[]>
  runCommand(sessionId: string, id: string, args: Record<string, string>): Promise<void>
  listMcpPrompts(): Promise<McpPromptInfo[]>
  runMcpPrompt(sessionId: string, prompt: McpPromptInfo, args: Record<string, string>): Promise<void>
  listSkills(): Promise<SkillInfo[]>
  attachSkill(name: string): Promise<SkillAttachment>
  completeFiles(query: string): Promise<string[]>
  providers(): Promise<ModelChoice[]>
  selectModel(provider: string, model: string): Promise<ModelInfo>
  setReasoning(change: { effort: string } | { think: boolean }): Promise<ModelInfo>
  setPermissionMode(mode: PermissionMode): Promise<void>
  setInputMode(mode: 'plan' | 'code'): Promise<void>
  handoffPlan(sessionId: string, action: 'code' | 'code_yolo'): Promise<void>
  summarize(sessionId: string): Promise<void>
  exportSession(sessionId: string): Promise<string>
  automation(sessionId: string, name: 'goal' | 'loop', args: string): Promise<string>
  addNote(sessionId: string, text: string): Promise<void>
  ask(sessionId: string, question: string): Promise<string>
}

// session builds a session route; the id is escaped like every other path
// segment the tab writes.
function session(sessionId: string, rest: string): string {
  return `/api/sessions/${encodeURIComponent(sessionId)}/${rest}`
}

// createComposerApi wraps every route the composer drives. Each answer is
// validated at this boundary, so a contract break throws here instead of
// rendering nothing.
export function createComposerApi(client: ApiClient): ComposerApi {
  const sessions = sessionActions(client)
  return {
    createSession: async () => (await sessions.create()).id,
    sendPrompt: async (sessionId, { text, files, mentions }) => {
      const form = new FormData()
      form.append('prompt', text)
      for (const file of files) {
        form.append('attachments', file, file.name)
      }
      for (const mention of mentions) {
        form.append('mentions', mention)
      }
      await client.sendForm(session(sessionId, 'prompt'), form)
    },
    cancel: async (sessionId) => {
      await client.send('POST', session(sessionId, 'cancel'))
    },
    clearQueue: async (sessionId) => {
      await client.send('DELETE', session(sessionId, 'queue'))
    },
    listCommands: async () =>
      z.object({ commands: z.array(commandSchema) }).parse(await client.get('/api/commands')).commands,
    runCommand: async (sessionId, id, args) => {
      await client.send('POST', '/api/commands/run', { session_id: sessionId, id, args })
    },
    listMcpPrompts: async () =>
      z.object({ prompts: z.array(mcpPromptSchema) }).parse(await client.get('/api/mcp/prompts')).prompts,
    runMcpPrompt: async (sessionId, prompt, args) => {
      await client.send('POST', '/api/mcp/prompts/run', {
        session_id: sessionId,
        client_id: prompt.client_id,
        prompt_id: prompt.prompt_id,
        args,
      })
    },
    listSkills: async () => z.object({ skills: z.array(skillSchema) }).parse(await client.get('/api/skills')).skills,
    attachSkill: async (name) =>
      z
        .object({ attachment: skillAttachmentSchema })
        .parse(await client.send('POST', `/api/skills/${encodeURIComponent(name)}/attach`)).attachment,
    completeFiles: async (query) =>
      z
        .object({ files: z.array(z.string()) })
        .parse(await client.get(`/api/complete/files?q=${encodeURIComponent(query)}`)).files,
    providers: async () =>
      z.object({ choices: z.array(modelChoiceSchema) }).parse(await client.get('/api/providers')).choices,
    selectModel: async (provider, model) =>
      modelInfoSchema.parse(await client.send('POST', '/api/models/select', { type: 'main', provider, model })),
    setReasoning: async (change) => modelInfoSchema.parse(await client.send('POST', '/api/models/reasoning', change)),
    setPermissionMode: async (mode) => {
      await client.send('POST', '/api/permissions/mode', { mode })
    },
    setInputMode: async (mode) => {
      await client.send('POST', '/api/input-mode', { mode })
    },
    handoffPlan: async (sessionId, action) => {
      await client.send('POST', '/api/plan/handoff', { session_id: sessionId, action })
    },
    summarize: async (sessionId) => {
      await client.send('POST', session(sessionId, 'summarize'))
    },
    exportSession: async (sessionId) =>
      z.object({ path: z.string() }).parse(await client.send('POST', session(sessionId, 'export'))).path,
    automation: async (sessionId, name, args) =>
      z.object({ reply: z.string() }).parse(await client.send('POST', session(sessionId, 'automation'), { name, args }))
        .reply,
    addNote: async (sessionId, text) => {
      await client.send('POST', session(sessionId, 'notes'), { text })
    },
    ask: async (sessionId, question) =>
      z.object({ answer: z.string() }).parse(await client.send('POST', session(sessionId, 'ask'), { question })).answer,
  }
}
```

- [ ] **Step 6: Teach the store the composer state**

In `web/src/store/app.ts`:

- import `ModelInfo` and `SessionQueue` from `../api/wire`;
- add to `AppState`:

```ts
  // permissionMode is the workspace's permission mode as the gateway
  // writes it: normal, yolo or sysadmin.
  permissionMode: string
  // inputMode is the terminal's plan or code mode; it is global, not per
  // session.
  inputMode: 'plan' | 'code'
  // planReadySessionId is the session whose ready plan waits for a handoff,
  // or '' when none does.
  planReadySessionId: string
```

  with initial values `permissionMode: 'normal'`, `inputMode: 'code'`,
  `planReadySessionId: ''` in `createAppStore`;
- add `applyModel: (info: ModelInfo) => store.set((state) => (state.bootstrap === null ? {} : { bootstrap: { ...state.bootstrap, model: info } })),`
  to the store and `applyModel(info: ModelInfo): void` to `AppStore`;
- in `reduceBootstrap`'s answer, add:

```ts
    permissionMode: payload.permission_mode,
    inputMode: payload.input_mode,
    planReadySessionId: payload.plan_ready_session_id ?? '',
```

- in `reduceFrame`, add before `default`:

```ts
    case 'permission_mode_changed': {
      const event = frame.payload as { payload: { mode: string } }
      return { ...state, permissionMode: event.payload.mode }
    }
    case 'input_mode_changed': {
      return { ...state, inputMode: (frame.payload as { mode: 'plan' | 'code' }).mode }
    }
    case 'plan_ready': {
      return { ...state, planReadySessionId: (frame.payload as { session_id: string }).session_id }
    }
    case 'session_queue': {
      // A per-session frame, buffered behind the subscription's snapshot,
      // so it is always newer than the queue the snapshot carried.
      const queue = frame.payload as SessionQueue
      return { ...state, ...patchSession(state, queue.session_id, { queued: queue.queued }) }
    }
```

- [ ] **Step 7: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/api src/composer src/store && npm run typecheck; cd ..`
Expected: every test passes; the typecheck is quiet (the bootstrap test
fixtures cast to `Bootstrap`, so the new defaulted fields need no edit
there).

- [ ] **Step 8: Rebuild and commit**

```bash
cd web && npm run build && cd ..
git add web/src internal/web/dist
git commit -m "feat(web): add the composer API client and store state"
```

---
## Task 6: The toast layer

The spec's error handling shows API errors "as toasts or inline rows
next to the failing action", and M2 deferred toasts to M3. Toasts carry
three things from here on: the result of a composer action (export path,
note added, compact started), a refused request (the gateway's own
sentence), and a global `web_error` frame (one whose `session_id` is
empty). A session's own `web_error` stays an inline row: M1's `Alert`
keeps that job until Task 17 moves it into the log's end.

**Files:**
- Create: `web/src/app/toasts.ts`, `web/src/app/toasts.test.ts`
- Create: `web/src/app/Toaster.tsx`, `web/src/app/Toaster.module.css`,
  `web/src/app/Toaster.test.tsx`
- Modify: `web/src/store/app.ts` (`visibleSessionError`)
- Modify: `web/src/app/Alert.tsx` (reads `visibleSessionError`),
  `web/src/app/Alert.test.tsx`
- Modify: `web/src/App.tsx`, `web/src/App.test.tsx`
- Modify: `web/src/theme/chatColors.test.ts` (the toast inks)

**Interfaces:**
- Consumes: `HttpError` (`web/src/api/http.ts`); `AppStore.dismissError`,
  `AppState.error`.
- Produces (`web/src/app/toasts.ts`):
  - `type ToastTone = 'info' | 'error'`
  - `interface Toast { id: number; tone: ToastTone; text: string }`
  - `interface Toasts { get(): Toast[]; subscribe(listener: () => void): () => void; push(tone: ToastTone, text: string): number; dismiss(id: number): void }`
  - `createToasts(): Toasts`, `maxToasts = 4`, `toastLifetime = 6000`
  - `ToastContext` (default: an inert `Toasts`), `useToasts(): Toasts`
  - `errorText(cause: unknown): string`
  - `forwardGlobalErrors(store: Store<AppState> & AppStore, toasts: Toasts): () => void`
- Produces (`web/src/app/Toaster.tsx`): `Toaster({ toasts }: { toasts: Toasts })`.
- Produces (`web/src/store/app.ts`):
  `visibleSessionError(state: AppState): WebError | null`.

- [ ] **Step 1: Write the failing tests**

`web/src/app/toasts.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import { HttpError } from '../api/http'
import { createAppStore } from '../store/app'
import { memoryStorage } from './storage'
import { createToasts, errorText, forwardGlobalErrors, maxToasts } from './toasts'

describe('createToasts', () => {
  it('keeps the newest toasts, oldest first', () => {
    const toasts = createToasts()
    for (let i = 0; i < maxToasts + 2; i += 1) {
      toasts.push('info', `toast ${i}`)
    }
    expect(toasts.get().map((toast) => toast.text)).toEqual(['toast 2', 'toast 3', 'toast 4', 'toast 5'])
  })

  it('dismisses one toast by id and tells its subscribers', () => {
    const toasts = createToasts()
    let calls = 0
    toasts.subscribe(() => {
      calls += 1
    })
    const id = toasts.push('error', 'refused')
    toasts.dismiss(id)
    toasts.dismiss(id)
    expect(toasts.get()).toEqual([])
    expect(calls).toBe(2)
  })
})

describe('errorText', () => {
  it('answers the gateway sentence, or a fixed one for anything else', () => {
    expect(errorText(new HttpError(409, 'agent_busy', 'the agent is busy'))).toBe('the agent is busy')
    expect(errorText(new TypeError('Failed to fetch'))).toBe('Crush could not be reached. Try again.')
  })
})

describe('forwardGlobalErrors', () => {
  it('turns a global web_error into a toast and clears it from the store', () => {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const stop = forwardGlobalErrors(store, toasts)
    store.applyFrame({ seq: 1, type: 'web_error', payload: { session_id: '', code: 'mcp_auth_failed', error: 'The MCP server could not be authorised.' } })
    expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'The MCP server could not be authorised.' }])
    expect(store.get().error).toBeNull()
    store.applyFrame({ seq: 2, type: 'web_error', payload: { session_id: 's1', code: 'prompt_failed', error: 'The prompt could not run.' } })
    expect(toasts.get()).toHaveLength(1)
    expect(store.get().error?.session_id).toBe('s1')
    stop()
  })
})
```

`web/src/app/Toaster.test.tsx`:

```tsx
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import Toaster from './Toaster'
import { createToasts, toastLifetime } from './toasts'

afterEach(() => {
  vi.useRealTimers()
})

describe('Toaster', () => {
  it('announces an info toast politely and an error assertively', () => {
    const toasts = createToasts()
    render(<Toaster toasts={toasts} />)
    act(() => {
      toasts.push('info', 'Exported to /repo/session.md')
      toasts.push('error', 'the agent is busy')
    })
    expect(screen.getByRole('status')).toHaveTextContent('Exported to /repo/session.md')
    expect(screen.getByRole('alert')).toHaveTextContent('the agent is busy')
  })

  it('lets an info toast go on its own, under StrictMode too, and keeps an error', async () => {
    vi.useFakeTimers()
    const toasts = createToasts()
    render(
      <StrictMode>
        <Toaster toasts={toasts} />
      </StrictMode>,
    )
    act(() => {
      toasts.push('info', 'Note added')
      toasts.push('error', 'refused')
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(toastLifetime)
    })
    expect(screen.queryByText('Note added')).toBeNull()
    expect(screen.getByText('refused')).toBeInTheDocument()
  })

  it('dismisses a toast from its button', async () => {
    const toasts = createToasts()
    render(<Toaster toasts={toasts} />)
    act(() => {
      toasts.push('error', 'refused')
    })
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss: refused' }))
    expect(screen.queryByText('refused')).toBeNull()
  })
})
```

In `web/src/app/Alert.test.tsx`, replace the first case and the
"keeps the Dismiss button" and "dismisses" cases' `storeWith('', …)` with
a session error on the selected session, and add the new rule:

```tsx
  it('leaves a global error to the toasts', () => {
    render(<Alert store={storeWith('', 'the gateway is busy', 's1')} />)
    expect(screen.queryByRole('alert')).toBeNull()
  })
```

(the other cases use `storeWith('s1', 'the session is busy', 's1')`.)

Append to `web/src/theme/chatColors.test.ts`:

```ts
import toaster from '../app/Toaster.module.css?raw'

describe('toast colours', () => {
  it('keeps the toast text at 4.5:1 on the toast surface in both themes', () => {
    for (const [sheet, local] of [
      [light, vars(toaster, 'light')],
      [dark, vars(toaster, 'dark')],
    ] as const) {
      const surface = rgbOf(local.get('toast-bg') ?? '', sheet)
      for (const ink of ['toast-fg', 'toast-error-fg']) {
        expect(contrast(rgbOf(local.get(ink) ?? '', sheet), surface), ink).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})
```

(the `import` goes with the file's other imports.)

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/app src/theme; cd ..`
Expected: FAIL: `Failed to resolve import "./toasts"`, `"./Toaster"`,
`"../app/Toaster.module.css?raw"`, and the global Alert case finds an
alert.

- [ ] **Step 3: Write the toast store**

`web/src/app/toasts.ts`:

```ts
import { createContext, useContext } from 'react'

import { HttpError } from '../api/http'
import type { AppState, AppStore } from '../store/app'
import type { Store } from '../store/store'

export type ToastTone = 'info' | 'error'

export interface Toast {
  id: number
  tone: ToastTone
  text: string
}

export interface Toasts {
  get(): Toast[]
  subscribe(listener: () => void): () => void
  push(tone: ToastTone, text: string): number
  dismiss(id: number): void
}

// maxToasts bounds the stack: a burst of refusals keeps its newest few.
export const maxToasts = 4

// toastLifetime is how long an info toast stays. An error stays until it is
// dismissed: it says something went wrong, and the reader decides when they
// have read it.
export const toastLifetime = 6000

const none: Toast[] = []

export function createToasts(): Toasts {
  let items: Toast[] = none
  let next = 1
  const listeners = new Set<() => void>()
  const emit = () => {
    for (const listener of listeners) {
      listener()
    }
  }
  return {
    get: () => items,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    push: (tone, text) => {
      const id = next
      next += 1
      items = [...items, { id, tone, text }].slice(-maxToasts)
      emit()
      return id
    },
    dismiss: (id) => {
      if (!items.some((toast) => toast.id === id)) {
        return
      }
      items = items.filter((toast) => toast.id !== id)
      emit()
    },
  }
}

const inert: Toasts = {
  get: () => none,
  subscribe: () => () => undefined,
  push: () => 0,
  dismiss: () => undefined,
}

// ToastContext carries the tab's toasts. A component rendered without a
// provider (a unit test) pushes into nothing.
export const ToastContext = createContext<Toasts>(inert)

export function useToasts(): Toasts {
  return useContext(ToastContext)
}

// errorText is what a toast says for a failed request: the gateway's own
// sentence, which never carries the token, or a fixed one for a request
// that never reached it.
export function errorText(cause: unknown): string {
  if (cause instanceof HttpError) {
    return cause.message
  }
  return 'Crush could not be reached. Try again.'
}

// forwardGlobalErrors moves every global web_error (an empty session_id)
// from the store into a toast. A session's own error stays in the store,
// where the conversation shows it inline.
export function forwardGlobalErrors(store: Store<AppState> & AppStore, toasts: Toasts): () => void {
  const check = () => {
    const error = store.get().error
    if (error !== null && error.session_id === '') {
      toasts.push('error', error.error)
      store.dismissError()
    }
  }
  check()
  return store.subscribe(check)
}
```

- [ ] **Step 4: Write the toaster**

`web/src/app/Toaster.tsx`:

```tsx
import { useEffect, useSyncExternalStore } from 'react'

import { toastLifetime, type Toast, type Toasts } from './toasts'
import styles from './Toaster.module.css'

export interface ToasterProps {
  toasts: Toasts
}

// ToastItem owns its own timer: created and cleared by one effect, so
// StrictMode's second run replaces it instead of leaking the first.
function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss(id: number): void }) {
  useEffect(() => {
    if (toast.tone !== 'info') {
      return
    }
    const timer = window.setTimeout(() => onDismiss(toast.id), toastLifetime)
    return () => window.clearTimeout(timer)
  }, [toast, onDismiss])
  return (
    <div className={toast.tone === 'error' ? styles.error : styles.toast}>
      <span className={styles.text}>{toast.text}</span>
      <button type="button" className={styles.dismiss} aria-label={`Dismiss: ${toast.text}`} onClick={() => onDismiss(toast.id)}>
        ×
      </button>
    </div>
  )
}

// Toaster is the tab's notification stack. Info toasts sit in a polite
// status region and errors in an alert region, so a screen reader hears an
// error at once and a result when it is free.
export default function Toaster({ toasts }: ToasterProps) {
  const items = useSyncExternalStore(toasts.subscribe, toasts.get)
  const info = items.filter((toast) => toast.tone === 'info')
  const errors = items.filter((toast) => toast.tone === 'error')
  return (
    <section className={styles.region} aria-label="Notifications">
      {/* Plain divs: a list role would be overridden by the live role, and
          its items would lose their list. */}
      <div role="alert" className={styles.stack}>
        {errors.map((toast) => (
          <ToastItem key={toast.id} toast={toast} onDismiss={toasts.dismiss} />
        ))}
      </div>
      <div role="status" aria-live="polite" className={styles.stack}>
        {info.map((toast) => (
          <ToastItem key={toast.id} toast={toast} onDismiss={toasts.dismiss} />
        ))}
      </div>
    </section>
  )
}
```

`web/src/app/Toaster.module.css`:

```css
.region {
  --toast-bg: var(--dsw-alias-bg-layer-1);
  --toast-fg: var(--dsw-alias-label-primary);
  --toast-error-fg: var(--dsw-alias-state-error-primary);
  position: fixed;
  right: 16px;
  bottom: 16px;
  z-index: 200;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: min(420px, calc(100vw - 32px));
  pointer-events: none;
}

[data-ds-theme='dark'] .region {
  --toast-bg: var(--dsw-alias-bg-layer-2);
}

.stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.stack:empty {
  display: none;
}

.toast,
.error {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  padding: 10px 12px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-lg);
  background: var(--toast-bg);
  color: var(--toast-fg);
  font-size: 13px;
  line-height: 20px;
  pointer-events: auto;
}

.error {
  border-color: var(--dsw-alias-state-error-primary);
  color: var(--toast-error-fg);
}

.text {
  flex: 1;
  overflow-wrap: anywhere;
}

.dismiss {
  padding: 0 4px;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
```

If the contrast test fails for `--toast-error-fg` in the light theme,
pin the ink the way M2 pinned the capsules: a `color-mix` of the error
token with `--dsw-static-red-700` (or the darkest red the sheet has) in
the `.region` block, never an exclusion.

- [ ] **Step 5: Scope the alert and mount the toaster**

In `web/src/store/app.ts`, beside `visibleError`:

```ts
// visibleSessionError is the error of the session on screen, and only that:
// a global error (an empty session_id) is a toast's to show.
export function visibleSessionError(state: AppState): WebError | null {
  const error = state.error
  if (error === null || error.session_id === '' || error.session_id !== state.selectedSessionId) {
    return null
  }
  return error
}
```

In `web/src/app/Alert.tsx`, read `visibleSessionError` instead of
`visibleError`.

In `web/src/App.tsx`, create the toasts once and forward the global
errors:

```tsx
import { useEffect, useState } from 'react'

import Toaster from './app/Toaster'
import { ToastContext, createToasts, forwardGlobalErrors } from './app/toasts'
```

```tsx
export default function App() {
  const gateway = useGateway()
  const [toasts] = useState(createToasts)
  // The store outlives StrictMode's double effect, so the second subscribe
  // simply replaces the first.
  useEffect(() => forwardGlobalErrors(gateway.store, toasts), [gateway.store, toasts])
```

and wrap the ready frame (the hooks above sit before the early returns
for the boot states):

```tsx
  return (
    <ToastContext.Provider value={toasts}>
      <AppFrame
        sidebar={<SidebarContainer client={gateway.client} store={gateway.store} />}
        status={<ConnectionStatus store={gateway.store} />}
      >
        <Alert store={gateway.store} />
        <ConversationContainer client={gateway.client} store={gateway.store} />
      </AppFrame>
      <Toaster toasts={toasts} />
    </ToastContext.Provider>
  )
```

Append to `describe('App', …)` in `web/src/App.test.tsx`:

```tsx
  it('shows a global gateway error as a toast', () => {
    const store = createAppStore(memoryStorage())
    vi.mocked(useGateway).mockReturnValue(gateway({ store }))
    render(<App />)
    act(() => {
      store.applyFrame({ seq: 1, type: 'web_error', payload: { session_id: '', code: 'x', error: 'Crush is shutting down' } })
    })
    expect(within(screen.getByRole('region', { name: 'Notifications' })).getByRole('alert')).toHaveTextContent(
      'Crush is shutting down',
    )
  })
```

(add `act` and `within` to the Testing Library import.)

- [ ] **Step 6: Run the tests and verify they pass**

Run: `cd web && npx vitest run src && npm run typecheck; cd ..`
Expected: every test passes.

- [ ] **Step 7: Rebuild and commit**

```bash
cd web && npm run build && cd ..
git add web/src internal/web/dist
git commit -m "feat(web): add toasts for action results and global errors"
```

---
## Task 7: The Lexical editor core, chips and per-session drafts

The composer's editor is Lexical bound to a plain `contenteditable` div,
the way DSH binds it (`ui-conversation/src/client/input/editor/runtime.ts`
creates the editor and registers `@lexical/plain-text`; its
`ComposerContentEditable.tsx` binds the root). Chips are atomic inline
tokens: a `TextNode` subclass in Lexical's `token` mode, which the caret
steps over and Backspace removes whole. DSH draws its chips as React
decorator nodes through portals; a token text node needs no portal and
no React inside the editor, and keeps the chip's label as real text, so
copy, the draft mirror and screen readers read it.

The draft is the composer's own model, not Lexical's JSON: a list of text
and chip parts. It is what the store of drafts persists (`localStorage`
key `crush.drafts`, one entry per session, spec "Browser-side state"),
what a send reads, and what a recalled prompt or a pick writes back.

Behaviour verified against `lexical@0.53.0` in jsdom 26 while writing
this plan: a token-mode subclass keeps its key and type through edits,
`$getRoot().getTextContent()` reads the chip's label, a `keydown` Enter
on the root dispatches `KEY_ENTER_COMMAND`, Shift+Enter falls through to
`@lexical/plain-text`, which inserts a `LineBreakNode`, and
`getNearestEditorFromDOMNode(root)` answers the editor.

**Files:**
- Modify: `web/package.json`, `web/package-lock.json` (the four Lexical
  packages, exact `0.53.0`)
- Create: `web/src/composer/draft.ts`, `web/src/composer/draft.test.ts`
- Create: `web/src/composer/drafts.ts`, `web/src/composer/drafts.test.ts`
- Create: `web/src/composer/editor/ChipNode.ts`
- Create: `web/src/composer/editor/editor.ts`,
  `web/src/composer/editor/editor.test.ts`
- Create: `web/src/composer/editor/ContentEditable.tsx`
- Create: `web/src/composer/editor/Editor.module.css`
- Create: `web/src/theme/composerColors.test.ts`
- Modify: `web/THIRD_PARTY_NOTICES.md`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces (`web/src/composer/draft.ts`):
  - `type DraftPart = { kind: 'text'; text: string } | { kind: 'mention'; path: string } | { kind: 'skill'; name: string } | { kind: 'command'; id: string; label: string }`
  - `interface Draft { parts: DraftPart[] }`, `emptyDraft: Draft`
  - `sanitizeText(text: string): string`, `normalizeDraft(parts: DraftPart[]): Draft`,
    `textDraft(text: string): Draft`, `isDraftEmpty(draft: Draft): boolean`,
    `draftText(draft: Draft): string`, `draftMentions(draft: Draft): string[]`,
    `draftSkills(draft: Draft): string[]`,
    `leadingCommand(draft: Draft): { id: string; label: string } | null`,
    `chipLabel(part: DraftPart): string`
- Produces (`web/src/composer/drafts.ts`): `draftsKey = 'crush.drafts'`,
  `newSessionKey = '~new'`, `maxDraftBytes = 64 * 1024`,
  `loadDraft(storage: Storage, sessionId: string | null): Draft`,
  `saveDraft(storage: Storage, sessionId: string | null, draft: Draft): boolean`,
  `pruneDrafts(storage: Storage, liveIds: readonly string[]): void`
- Produces (`web/src/composer/editor/ChipNode.ts`): `type ChipKind = 'mention' | 'skill' | 'command'`,
  `class ChipNode extends TextNode`, `$createChipNode(part: DraftPart): ChipNode`,
  `$isChipNode(node: LexicalNode | null | undefined): node is ChipNode`,
  `ChipNode.getPart(): DraftPart`
- Produces (`web/src/composer/editor/editor.ts`):
  `createComposerEditor(): LexicalEditor`,
  `registerComposerCore(editor: LexicalEditor): () => void`,
  `$readDraft(): Draft`, `readDraft(editor: LexicalEditor): Draft`,
  `$writeDraft(draft: Draft): void`, `writeDraft(editor: LexicalEditor, draft: Draft): void`
- Produces (`web/src/composer/editor/ContentEditable.tsx`):
  `ContentEditable(props: { editor: LexicalEditor | null; editable: boolean } & HTMLAttributes<HTMLDivElement>)`
- Produces (`web/src/composer/editor/Editor.module.css`): classes `root`,
  `paragraph`, `chip`, `placeholder`, `wrap`.

- [ ] **Step 1: Add the dependencies**

```bash
cd web
npm install --save-exact lexical@0.53.0 @lexical/plain-text@0.53.0 @lexical/history@0.53.0 @lexical/utils@0.53.0
node -e "const p=require('./package.json');for (const k of ['lexical','@lexical/plain-text','@lexical/history','@lexical/utils']) console.log(k, p.dependencies[k])"
npm ls lexical
cd ..
```

Expected: four lines ending in `0.53.0` with no `^`, and `npm ls lexical`
shows every `@lexical/*` package deduped onto `lexical@0.53.0`.

- [ ] **Step 2: Write the failing draft tests**

`web/src/composer/draft.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import {
  draftMentions,
  draftSkills,
  draftText,
  isDraftEmpty,
  leadingCommand,
  normalizeDraft,
  sanitizeText,
  textDraft,
} from './draft'

describe('the draft model', () => {
  const draft = normalizeDraft([
    { kind: 'text', text: 'Fix ' },
    { kind: 'mention', path: 'internal/parser.go' },
    { kind: 'text', text: ' ' },
    { kind: 'text', text: 'with ' },
    { kind: 'skill', name: 'go-tests' },
    { kind: 'mention', path: 'internal/parser.go' },
  ])

  it('merges neighbouring text and drops empty text', () => {
    expect(draft.parts).toHaveLength(5)
    expect(draft.parts[2]).toEqual({ kind: 'text', text: ' with ' })
    expect(normalizeDraft([{ kind: 'text', text: '' }]).parts).toEqual([])
  })

  it('writes a mention into the prompt text and leaves a skill out', () => {
    expect(draftText(draft)).toBe('Fix @internal/parser.go with @internal/parser.go')
    expect(draftMentions(draft)).toEqual(['internal/parser.go'])
    expect(draftSkills(draft)).toEqual(['go-tests'])
  })

  it('reads a leading command chip, and only a leading one', () => {
    const note = normalizeDraft([{ kind: 'text', text: '  ' }, { kind: 'command', id: 'note', label: '/note' }, { kind: 'text', text: ' buy milk' }])
    expect(leadingCommand(note)).toEqual({ id: 'note', label: '/note' })
    expect(draftText(note)).toBe('buy milk')
    expect(leadingCommand(normalizeDraft([{ kind: 'text', text: 'x ' }, { kind: 'command', id: 'note', label: '/note' }]))).toBeNull()
  })

  it('calls a draft of blanks empty, and a lone chip not', () => {
    expect(isDraftEmpty(textDraft(' \n '))).toBe(true)
    expect(isDraftEmpty(normalizeDraft([{ kind: 'skill', name: 'go-tests' }]))).toBe(false)
  })

  it('strips the characters that stand for a chip', () => {
    expect(sanitizeText('a\uFFFCbc')).toBe('abc')
    expect(textDraft('x\uFFFCy').parts).toEqual([{ kind: 'text', text: 'xy' }])
  })
})
```

`web/src/composer/drafts.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import { memoryStorage } from '../app/storage'
import { textDraft } from './draft'
import { draftsKey, loadDraft, maxDraftBytes, newSessionKey, pruneDrafts, saveDraft } from './drafts'

describe('the drafts store', () => {
  it('keeps one draft per session and one for a session not created yet', () => {
    const storage = memoryStorage()
    saveDraft(storage, 's1', textDraft('first'))
    saveDraft(storage, null, textDraft('brand new'))
    expect(loadDraft(storage, 's1')).toEqual(textDraft('first'))
    expect(loadDraft(storage, null)).toEqual(textDraft('brand new'))
    expect(loadDraft(storage, 's2').parts).toEqual([])
    expect(Object.keys(JSON.parse(storage.getItem(draftsKey) ?? '{}'))).toEqual(['s1', newSessionKey])
  })

  it('forgets a draft that went empty', () => {
    const storage = memoryStorage()
    saveDraft(storage, 's1', textDraft('x'))
    saveDraft(storage, 's1', textDraft('  '))
    expect(storage.getItem(draftsKey)).toBe('{}')
  })

  it('keeps the previous draft when the new one is over the cap', () => {
    const storage = memoryStorage()
    saveDraft(storage, 's1', textDraft('kept'))
    expect(saveDraft(storage, 's1', textDraft('x'.repeat(maxDraftBytes)))).toBe(false)
    expect(loadDraft(storage, 's1')).toEqual(textDraft('kept'))
  })

  it('reads past malformed storage and malformed parts', () => {
    const storage = memoryStorage({ [draftsKey]: 'not json' })
    expect(loadDraft(storage, 's1').parts).toEqual([])
    storage.setItem(draftsKey, JSON.stringify({ s1: [{ kind: 'text', text: 'ok' }, { kind: 'chip', x: 1 }, 'junk'] }))
    expect(loadDraft(storage, 's1')).toEqual(textDraft('ok'))
  })

  it('strips a forged chip character from a stored draft', () => {
    const storage = memoryStorage({ [draftsKey]: JSON.stringify({ s1: [{ kind: 'text', text: 'a\uFFFCb' }] }) })
    expect(loadDraft(storage, 's1')).toEqual(textDraft('ab'))
  })

  it('prunes the drafts of sessions that are gone, keeping the new-session one', () => {
    const storage = memoryStorage()
    saveDraft(storage, 's1', textDraft('a'))
    saveDraft(storage, 's2', textDraft('b'))
    saveDraft(storage, null, textDraft('c'))
    pruneDrafts(storage, ['s2'])
    expect(loadDraft(storage, 's1').parts).toEqual([])
    expect(loadDraft(storage, 's2')).toEqual(textDraft('b'))
    expect(loadDraft(storage, null)).toEqual(textDraft('c'))
  })
})
```

- [ ] **Step 3: Write the failing editor tests**

`web/src/composer/editor/editor.test.ts`:

```ts
import { $getRoot, $getSelection, $isRangeSelection, type LexicalEditor } from 'lexical'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { normalizeDraft, textDraft } from '../draft'
import { $isChipNode } from './ChipNode'
import { createComposerEditor, readDraft, registerComposerCore, writeDraft } from './editor'

let editor: LexicalEditor
let root: HTMLDivElement
let unregister: () => void

beforeEach(() => {
  root = document.createElement('div')
  root.contentEditable = 'true'
  document.body.append(root)
  editor = createComposerEditor()
  editor.setRootElement(root)
  unregister = registerComposerCore(editor)
})

afterEach(() => {
  unregister()
  editor.setRootElement(null)
  root.remove()
})

describe('the composer editor', () => {
  const draft = normalizeDraft([
    { kind: 'command', id: 'note', label: '/note' },
    { kind: 'text', text: ' fix ' },
    { kind: 'mention', path: 'a.go' },
    { kind: 'text', text: '\nthen ' },
    { kind: 'skill', name: 'go-tests' },
  ])

  it('round-trips a draft with chips and line breaks', () => {
    writeDraft(editor, draft)
    expect(readDraft(editor)).toEqual(draft)
    expect(root.textContent).toBe('/note fix @a.gothen /go-tests')
    expect(root.querySelectorAll('[data-chip]')).toHaveLength(3)
  })

  it('makes every chip an atomic token', () => {
    writeDraft(editor, draft)
    editor.getEditorState().read(() => {
      const chips = $getRoot()
        .getAllTextNodes()
        .filter((node) => $isChipNode(node))
      expect(chips).toHaveLength(3)
      expect(chips.every((chip) => chip.isToken())).toBe(true)
    })
  })

  it('leaves the caret at the end of a written draft', () => {
    writeDraft(editor, textDraft('hello'))
    editor.update(
      () => {
        const selection = $getSelection()
        if ($isRangeSelection(selection)) {
          selection.insertText('!')
        }
      },
      { discrete: true },
    )
    expect(readDraft(editor)).toEqual(textDraft('hello!'))
  })

  it('strips a chip placeholder that arrives as text', () => {
    writeDraft(editor, textDraft('a'))
    editor.update(
      () => {
        const selection = $getSelection()
        if ($isRangeSelection(selection)) {
          selection.insertText('\uFFFCb')
        }
      },
      { discrete: true },
    )
    expect(readDraft(editor)).toEqual(textDraft('ab'))
  })

  it('reads an empty editor as an empty draft', () => {
    expect(readDraft(editor).parts).toEqual([])
  })
})
```

- [ ] **Step 4: Run them to verify they fail**

Run: `cd web && npx vitest run src/composer; cd ..`
Expected: FAIL: `Failed to resolve import "./draft"`, `"./drafts"`,
`"./ChipNode"`, `"./editor"`.

- [ ] **Step 5: Write the draft model**

`web/src/composer/draft.ts`:

```ts
// DraftPart is one piece of what the person is writing: text, or a chip.
// A mention names a workspace file, a skill a skill to attach, and a
// command the Crush action a leading chip dispatches to (Task 12).
export type DraftPart =
  | { kind: 'text'; text: string }
  | { kind: 'mention'; path: string }
  | { kind: 'skill'; name: string }
  | { kind: 'command'; id: string; label: string }

export interface Draft {
  parts: DraftPart[]
}

export const emptyDraft: Draft = { parts: [] }

// placeholderChars are the characters that stand for a chip in the
// editor's text projection (U+FFFC, as in DSH's detect projection) and
// DSH's legacy reference placeholders (U+E100 to U+E11D). A literal one in
// typed, pasted or stored text could forge a chip's offset, so external
// text never keeps one.
const placeholderChars = /[\uE100-\uE11D\uFFFC]/gu

export function sanitizeText(text: string): string {
  return text.replace(placeholderChars, '')
}

// normalizeDraft merges neighbouring text, drops empty text and strips
// placeholders, so two drafts that read the same compare equal.
export function normalizeDraft(parts: readonly DraftPart[]): Draft {
  const out: DraftPart[] = []
  for (const part of parts) {
    if (part.kind !== 'text') {
      out.push(part)
      continue
    }
    const text = sanitizeText(part.text)
    if (text === '') {
      continue
    }
    const last = out.at(-1)
    if (last?.kind === 'text') {
      out[out.length - 1] = { kind: 'text', text: last.text + text }
    } else {
      out.push({ kind: 'text', text })
    }
  }
  return { parts: out }
}

export function textDraft(text: string): Draft {
  return normalizeDraft([{ kind: 'text', text }])
}

export function isDraftEmpty(draft: Draft): boolean {
  return draft.parts.every((part) => part.kind === 'text' && part.text.trim() === '')
}

// chipLabel is the text a chip shows and copies as.
export function chipLabel(part: DraftPart): string {
  switch (part.kind) {
    case 'text':
      return part.text
    case 'mention':
      return `@${part.path}`
    case 'skill':
      return `/${part.name}`
    case 'command':
      return part.label
  }
}

// draftText is the prompt text the agent reads: the text, with each
// mention written as the @path the person saw. A skill travels as an
// attachment and a command chip as the route it picks, so neither is
// text.
export function draftText(draft: Draft): string {
  return draft.parts
    .map((part) => (part.kind === 'text' || part.kind === 'mention' ? chipLabel(part) : ''))
    .join('')
    .trim()
}

function unique(values: string[]): string[] {
  return [...new Set(values)]
}

export function draftMentions(draft: Draft): string[] {
  return unique(draft.parts.flatMap((part) => (part.kind === 'mention' ? [part.path] : [])))
}

export function draftSkills(draft: Draft): string[] {
  return unique(draft.parts.flatMap((part) => (part.kind === 'skill' ? [part.name] : [])))
}

// leadingCommand answers the command chip the draft starts with, blanks
// before it aside, or null.
export function leadingCommand(draft: Draft): { id: string; label: string } | null {
  for (const part of draft.parts) {
    if (part.kind === 'text' && part.text.trim() === '') {
      continue
    }
    return part.kind === 'command' ? { id: part.id, label: part.label } : null
  }
  return null
}
```

`web/src/composer/drafts.ts`:

```ts
import { normalizeDraft, type Draft, type DraftPart } from './draft'

export const draftsKey = 'crush.drafts'

// newSessionKey holds the draft written before any session exists. A
// session id never starts with "~", so it cannot collide.
export const newSessionKey = '~new'

// maxDraftBytes bounds one stored draft. A draft past it is not written:
// the editor keeps it, and the last one that fit stays in storage.
export const maxDraftBytes = 64 * 1024

type Stored = Record<string, DraftPart[]>

function keyFor(sessionId: string | null): string {
  return sessionId ?? newSessionKey
}

function validPart(value: unknown): DraftPart | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const part = value as Record<string, unknown>
  switch (part.kind) {
    case 'text':
      return typeof part.text === 'string' ? { kind: 'text', text: part.text } : null
    case 'mention':
      return typeof part.path === 'string' ? { kind: 'mention', path: part.path } : null
    case 'skill':
      return typeof part.name === 'string' ? { kind: 'skill', name: part.name } : null
    case 'command':
      return typeof part.id === 'string' && typeof part.label === 'string'
        ? { kind: 'command', id: part.id, label: part.label }
        : null
    default:
      return null
  }
}

// readAll answers every stored draft, dropping what does not parse: one
// broken entry must not cost the other sessions their drafts.
function readAll(storage: Storage): Stored {
  let raw: unknown
  try {
    raw = JSON.parse(storage.getItem(draftsKey) ?? '{}')
  } catch {
    return {}
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {}
  }
  const out: Stored = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!Array.isArray(value)) {
      continue
    }
    out[key] = value.flatMap((entry) => {
      const part = validPart(entry)
      return part === null ? [] : [part]
    })
  }
  return out
}

function writeAll(storage: Storage, drafts: Stored): boolean {
  try {
    storage.setItem(draftsKey, JSON.stringify(drafts))
    return true
  } catch {
    // A full or blocked storage keeps the draft in the editor only.
    return false
  }
}

export function loadDraft(storage: Storage, sessionId: string | null): Draft {
  return normalizeDraft(readAll(storage)[keyFor(sessionId)] ?? [])
}

// saveDraft writes one session's draft, or forgets it once it is empty.
// It reports false when the draft was not written.
export function saveDraft(storage: Storage, sessionId: string | null, draft: Draft): boolean {
  const drafts = readAll(storage)
  const key = keyFor(sessionId)
  const empty = draft.parts.every((part) => part.kind === 'text' && part.text.trim() === '')
  if (empty) {
    delete drafts[key]
    return writeAll(storage, drafts)
  }
  if (JSON.stringify(draft.parts).length > maxDraftBytes) {
    return false
  }
  drafts[key] = draft.parts
  return writeAll(storage, drafts)
}

// pruneDrafts forgets the drafts of sessions the gateway no longer lists,
// so the map does not grow with every session the workspace ever had.
export function pruneDrafts(storage: Storage, liveIds: readonly string[]): void {
  const drafts = readAll(storage)
  const live = new Set([...liveIds, newSessionKey])
  const stale = Object.keys(drafts).filter((key) => !live.has(key))
  if (stale.length === 0) {
    return
  }
  for (const key of stale) {
    delete drafts[key]
  }
  writeAll(storage, drafts)
}
```

- [ ] **Step 6: Write the chip node and the editor**

`web/src/composer/editor/ChipNode.ts`:

```ts
import {
  TextNode,
  type EditorConfig,
  type LexicalNode,
  type LexicalUpdateJSON,
  type NodeKey,
  type SerializedTextNode,
  type Spread,
} from 'lexical'

import { chipLabel, type DraftPart } from '../draft'
import styles from './Editor.module.css'

export type ChipKind = 'mention' | 'skill' | 'command'

type ChipPart = Exclude<DraftPart, { kind: 'text' }>

type SerializedChipNode = Spread<{ part: ChipPart }, SerializedTextNode>

// ChipNode is one chip: a text node in token mode, so the caret steps over
// it and Backspace removes it whole, and its label is real text for copy
// and screen readers. The draft part it stands for rides along.
export class ChipNode extends TextNode {
  __part: ChipPart

  static getType(): string {
    return 'crush-chip'
  }

  static clone(node: ChipNode): ChipNode {
    return new ChipNode(node.__part, node.__text, node.__key)
  }

  static importJSON(json: SerializedChipNode): ChipNode {
    return $createChipNode(json.part).updateFromJSON(json as LexicalUpdateJSON<SerializedTextNode>)
  }

  constructor(part: ChipPart, text?: string, key?: NodeKey) {
    super(text ?? chipLabel(part), key)
    this.__part = part
  }

  exportJSON(): SerializedChipNode {
    return { ...super.exportJSON(), type: 'crush-chip', part: this.__part }
  }

  createDOM(config: EditorConfig): HTMLElement {
    const element = super.createDOM(config)
    element.classList.add(styles.chip)
    element.dataset.chip = this.__part.kind
    element.spellcheck = false
    return element
  }

  isTextEntity(): boolean {
    return true
  }

  canInsertTextBefore(): boolean {
    return false
  }

  canInsertTextAfter(): boolean {
    return false
  }

  getPart(): ChipPart {
    return this.getLatest().__part
  }
}

export function $createChipNode(part: DraftPart): ChipNode {
  if (part.kind === 'text') {
    throw new Error('a text part is not a chip')
  }
  return new ChipNode(part).setMode('token')
}

export function $isChipNode(node: LexicalNode | null | undefined): node is ChipNode {
  return node instanceof ChipNode
}
```

If `LexicalUpdateJSON` is not exported by `lexical@0.53.0`, use
`Parameters<TextNode['updateFromJSON']>[0]` for the cast instead; the
typecheck in Step 8 decides.

`web/src/composer/editor/editor.ts`:

```ts
import { registerPlainText } from '@lexical/plain-text'
import { mergeRegister } from '@lexical/utils'
import {
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $isElementNode,
  $isLineBreakNode,
  $isTextNode,
  TextNode,
  createEditor,
  type LexicalEditor,
} from 'lexical'

import { normalizeDraft, sanitizeText, type Draft, type DraftPart } from '../draft'
import { $createChipNode, $isChipNode, ChipNode } from './ChipNode'
import styles from './Editor.module.css'

// createComposerEditor makes one editor for one composer. It throws on an
// internal error, as DSH's does: a broken editor must not keep accepting
// keystrokes it can no longer represent.
export function createComposerEditor(): LexicalEditor {
  return createEditor({
    namespace: 'crush-composer',
    nodes: [ChipNode],
    theme: { paragraph: styles.paragraph },
    onError: (error) => {
      throw error
    },
  })
}

// registerComposerCore installs the behaviour the editor needs before the
// first keystroke: plain-text editing, and a transform that strips the
// chip placeholder from any text node, however the text arrived (typing,
// paste, an IME, a recalled prompt).
export function registerComposerCore(editor: LexicalEditor): () => void {
  return mergeRegister(
    registerPlainText(editor),
    editor.registerNodeTransform(TextNode, (node) => {
      const text = node.getTextContent()
      const clean = sanitizeText(text)
      if (clean !== text) {
        node.setTextContent(clean)
      }
    }),
  )
}

// $readDraft reads the editor as a draft: paragraphs and line breaks are
// newlines, chips are their parts.
export function $readDraft(): Draft {
  const parts: DraftPart[] = []
  $getRoot()
    .getChildren()
    .forEach((paragraph, index) => {
      if (index > 0) {
        parts.push({ kind: 'text', text: '\n' })
      }
      if (!$isElementNode(paragraph)) {
        return
      }
      for (const child of paragraph.getChildren()) {
        if ($isChipNode(child)) {
          parts.push(child.getPart())
        } else if ($isLineBreakNode(child)) {
          parts.push({ kind: 'text', text: '\n' })
        } else if ($isTextNode(child)) {
          parts.push({ kind: 'text', text: child.getTextContent() })
        }
      }
    })
  return normalizeDraft(parts)
}

export function readDraft(editor: LexicalEditor): Draft {
  return editor.getEditorState().read($readDraft)
}

// $writeDraft replaces the editor's content with a draft in one paragraph,
// newlines as line breaks, the way plain-text Enter writes them, and puts
// the caret at the end.
export function $writeDraft(draft: Draft): void {
  const paragraph = $createParagraphNode()
  for (const part of normalizeDraft(draft.parts).parts) {
    if (part.kind !== 'text') {
      paragraph.append($createChipNode(part))
      continue
    }
    part.text.split('\n').forEach((line, index) => {
      if (index > 0) {
        paragraph.append($createLineBreakNode())
      }
      if (line !== '') {
        paragraph.append($createTextNode(line))
      }
    })
  }
  $getRoot().clear().append(paragraph)
  paragraph.selectEnd()
}

export function writeDraft(editor: LexicalEditor, draft: Draft): void {
  editor.update(() => $writeDraft(draft), { discrete: true })
}
```

- [ ] **Step 7: Lift the contenteditable host and the chip style**

`web/src/composer/editor/ContentEditable.tsx`:

```tsx
// Adapted from DeepSeek Harness
// packages/client/ui-conversation/src/client/input/editor/ComposerContentEditable.tsx
// at 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT, see
// web/THIRD_PARTY_NOTICES.md). Changed: renamed, the data-composer-input
// marker dropped, and the comments rewritten for Crush.
import { useLayoutEffect, useRef, type HTMLAttributes, type ReactNode } from 'react'
import type { LexicalEditor } from 'lexical'

export interface ContentEditableProps extends HTMLAttributes<HTMLDivElement> {
  // editor is the composer's editor; null renders the same div unbound and
  // inert, so a composer waiting for its session keeps one element tree.
  readonly editor: LexicalEditor | null
  // editable folds the read-only and disabled states into one switch.
  readonly editable: boolean
}

// ContentEditable binds the editor to a resident div. Editability has one
// writer: this component reflects the prop onto the editor.
export function ContentEditable({ editor, editable, ...rest }: ContentEditableProps): ReactNode {
  const ref = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (editor === null || element === null) {
      return
    }
    editor.setRootElement(element)
    return () => {
      editor.setRootElement(null)
    }
  }, [editor])
  useLayoutEffect(() => {
    if (editor !== null) {
      editor.setEditable(editable)
    }
  }, [editor, editable])
  return (
    <div
      ref={ref}
      // setRootElement never touches contenteditable; the binding renders it,
      // and setEditable above keeps the editor's own gate in step.
      contentEditable={editor !== null && editable}
      suppressContentEditableWarning
      role="textbox"
      aria-multiline="true"
      {...rest}
    />
  )
}
```

`web/src/composer/editor/Editor.module.css`:

```css
/*
 * .chip is adapted from DeepSeek Harness
 * packages/client/ui-conversation/src/client/input/editor/composer-editor.module.css
 * (.reference) at 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT, see
 * web/THIRD_PARTY_NOTICES.md). Changed: one class for every chip kind,
 * the openable and selected states dropped, and the ink pinned for AA.
 */
.wrap {
  --chip-fg: var(--dsw-alias-state-business-primary);
  --chip-bg: var(--dsw-alias-state-business-tertiary);
  --placeholder-fg: var(--dsw-alias-label-tertiary);
  position: relative;
}

.root {
  min-height: 44px;
  max-height: 40vh;
  padding: 10px 12px 4px;
  overflow-y: auto;
  outline: none;
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  line-height: 22px;
  overflow-wrap: anywhere;
}

.paragraph {
  margin: 0;
}

.placeholder {
  position: absolute;
  top: 10px;
  left: 12px;
  color: var(--placeholder-fg);
  font-size: 14px;
  line-height: 22px;
  pointer-events: none;
  user-select: none;
}

.chip {
  padding: 0 4px;
  border-radius: var(--dsw-radius-sm);
  color: var(--chip-fg);
  background: var(--chip-bg);
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
}
```

`web/src/theme/composerColors.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import editorCss from '../composer/editor/Editor.module.css?raw'
import { contrast, rgbOf, vars } from './contrast'
import app from './app.css?raw'
import design from './design-platform.css?raw'

const light = new Map([...vars(design, 'light'), ...vars(app, 'light')])
const dark = new Map([...vars(design, 'dark'), ...vars(app, 'dark')])

// pairs is every ink the composer draws on its surface, by custom
// property, for both themes.
function below(sheet: Map<string, string>, local: Map<string, string>, pairs: [string, string][]) {
  return pairs
    .map(([ink, surface]) => {
      const ratio = contrast(rgbOf(local.get(ink) ?? ink, sheet), rgbOf(local.get(surface) ?? surface, sheet))
      return { ink, surface, ratio: Number(ratio.toFixed(2)) }
    })
    .filter((entry) => entry.ratio < 4.5)
}

describe('composer colours', () => {
  const pairs: [string, string][] = [
    ['chip-fg', 'chip-bg'],
    ['placeholder-fg', 'var(--dsw-alias-bg-layer-1)'],
  ]
  // The sheet's light block declares the properties; a dark block may
  // override them, so the dark view is the light block under the dark one.
  const lightLocal = vars(editorCss, 'light')
  const darkLocal = new Map([...lightLocal, ...vars(editorCss, 'dark')])

  it('keeps the chip and the placeholder at 4.5:1 in the light theme', () => {
    expect(below(light, lightLocal, pairs)).toEqual([])
  })

  it('keeps them at 4.5:1 in the dark theme', () => {
    expect(below(dark, darkLocal, pairs)).toEqual([])
  })
})
```

A failing pair is fixed in `Editor.module.css` with a
`[data-ds-theme='dark'] .wrap` override or a `color-mix` toward the
darkest neighbour, as M2 did for its capsules; it is never dropped from
the list.

Append to the DSH list in `web/THIRD_PARTY_NOTICES.md`:

```md
- `web/src/composer/editor/ContentEditable.tsx`
  (`packages/client/ui-conversation/src/client/input/editor/ComposerContentEditable.tsx`).
- `web/src/composer/editor/Editor.module.css`, the chip treatment
  (`packages/client/ui-conversation/src/client/input/editor/composer-editor.module.css`).
```

- [ ] **Step 8: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/composer src/theme && npm run typecheck; cd ..`
Expected: every draft, drafts, editor and colour test passes; the
typecheck is quiet.

- [ ] **Step 9: Check the budget and commit**

Nothing imports the editor yet, so the build tree-shakes it away; the
budget is unchanged until Task 8.

```bash
cd web && npm run build && npm run budget && cd ..
git add web/package.json web/package-lock.json web/src web/THIRD_PARTY_NOTICES.md internal/web/dist
git commit -m "feat(web): add the Lexical composer editor and per-session drafts"
```

---
## Task 8: The composer: send, stop and the queue

The first composer that works end to end: the editor under the log, a
draft that persists per session, Enter to send and Shift+Enter for a new
line, Send that turns into Queue while the session runs, Stop, and the
live queue strip (Task 1's frame through Task 5's store). A send with no
session open creates one first, the way the TUI does on its first
prompt.

The keyboard rule is lifted from DSH's keymap
(`ui-conversation/src/client/input/editor/keymap.ts`): an Enter that
closes an IME composition must not submit. `KeyboardEvent.isComposing`
covers most engines, `keyCode` 229 is the legacy signal, and Safari
delivers the closing keydown after `compositionend`, so the guard holds
for 10 ms after it. DSH keeps that window with a timer; here it is a
timestamp comparison, which StrictMode's double effects cannot break.

**Files:**
- Create: `web/src/composer/editor/keymap.ts`, `keymap.test.ts`
- Create: `web/src/composer/useComposerEditor.ts`
- Create: `web/src/composer/testing.ts` (test helpers)
- Create: `web/src/composer/Composer.tsx`, `Composer.module.css`,
  `Composer.test.tsx`
- Create: `web/src/composer/QueueStrip.tsx`
- Create: `web/src/composer/ComposerContainer.tsx`,
  `ComposerContainer.test.tsx`
- Modify: `web/src/conversation/ConversationContainer.tsx` (mounts the
  composer; new required `storage` prop), its two test files (pass
  `storage={memoryStorage()}`), new `ConversationContainer.module.css`
- Modify: `web/src/App.tsx` (passes `safeStorage('local')`)
- Modify: `web/src/theme/composerColors.test.ts`
- Modify: `web/THIRD_PARTY_NOTICES.md`

**Interfaces:**
- Consumes: `createComposerEditor`, `registerComposerCore`, `readDraft`,
  `writeDraft`, `ContentEditable`, `Editor.module.css` (Task 7);
  `loadDraft`, `saveDraft`, `pruneDrafts` (Task 7); `Draft`,
  `isDraftEmpty`, `draftText`, `draftMentions`, `emptyDraft` (Task 7);
  `createComposerApi`, `ComposerApi` (Task 5); `useToasts`, `errorText`
  (Task 6); `AppState.sessionData[sid].queued` (Task 5).
- Produces:
  - `registerSubmitKeys(editor: LexicalEditor, handlers: { canSubmit(): boolean; submit(): void }, now?: () => number): () => void`
    and `compositionWindow = 10` (`editor/keymap.ts`)
  - `useComposerEditor(storage: Storage, sessionId: string | null): ComposerEditor`
    with `interface ComposerEditor { editor: LexicalEditor; draft: Draft; clear(): void; replace(draft: Draft): void }`
  - `interface Submission { draft: Draft; files: File[] }`
  - `ComposerProps` (below) and the default export `Composer`
  - `ComposerContainer({ sessionId, client, store, storage }: { sessionId: string | null; client: ApiClient; store: ChatStore; storage: Storage })`
  - `editorIn(element: HTMLElement): LexicalEditor`,
    `typeText(element: HTMLElement, text: string): void`,
    `pressKey(element: HTMLElement, key: string, init?: KeyboardEventInit): void`
    (`testing.ts`)

```ts
export interface ComposerProps {
  sessionId: string | null
  status: SessionStatus | undefined
  queued: string[]
  agentReady: boolean
  storage: Storage
  onSubmit(submission: Submission): Promise<boolean>
  onStop(): void
  onClearQueue(): void
  // toolbar holds the pickers (Tasks 14 to 16); above holds the cards
  // that sit over the editor (Tasks 11, 12 and 16).
  toolbar?: ReactNode
  above?: ReactNode
}
```

- [ ] **Step 1: Write the test helpers**

`web/src/composer/testing.ts`:

```ts
import { act, fireEvent } from '@testing-library/react'
import { $getRoot, $getSelection, $isRangeSelection, getNearestEditorFromDOMNode, type LexicalEditor } from 'lexical'

// editorIn answers the editor bound to a composer's textbox. jsdom cannot
// type into a contenteditable the way a browser does, so tests drive the
// editor's own API and keep the DOM events for the keys.
export function editorIn(element: HTMLElement): LexicalEditor {
  const editor = getNearestEditorFromDOMNode(element)
  if (editor === null) {
    throw new Error('no Lexical editor is bound to this element')
  }
  return editor
}

// typeText inserts text at the caret, putting it at the end first when
// the editor has no selection yet.
export function typeText(element: HTMLElement, text: string): void {
  act(() => {
    editorIn(element).update(
      () => {
        let selection = $getSelection()
        if (!$isRangeSelection(selection)) {
          $getRoot().selectEnd()
          selection = $getSelection()
        }
        if ($isRangeSelection(selection)) {
          selection.insertText(text)
        }
      },
      { discrete: true },
    )
  })
}

export function pressKey(element: HTMLElement, key: string, init: KeyboardEventInit = {}): void {
  act(() => {
    fireEvent.keyDown(element, { key, ...init })
  })
}
```

- [ ] **Step 2: Write the failing keymap tests**

`web/src/composer/editor/keymap.test.ts`:

```ts
import { fireEvent } from '@testing-library/react'
import type { LexicalEditor } from 'lexical'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createComposerEditor, registerComposerCore } from './editor'
import { compositionWindow, registerSubmitKeys } from './keymap'

let editor: LexicalEditor
let root: HTMLDivElement
let clock = 0
const submit = vi.fn()
let canSubmit = true
let stop: () => void

beforeEach(() => {
  root = document.createElement('div')
  root.contentEditable = 'true'
  document.body.append(root)
  editor = createComposerEditor()
  editor.setRootElement(root)
  const core = registerComposerCore(editor)
  const keys = registerSubmitKeys(editor, { canSubmit: () => canSubmit, submit }, () => clock)
  stop = () => {
    keys()
    core()
  }
  submit.mockClear()
  canSubmit = true
  clock = 1000
})

afterEach(() => {
  stop()
  editor.setRootElement(null)
  root.remove()
})

function enter(init: KeyboardEventInit = {}): boolean {
  return fireEvent.keyDown(root, { key: 'Enter', ...init })
}

describe('registerSubmitKeys', () => {
  it('submits on Enter and keeps the browser from adding a line', () => {
    expect(enter()).toBe(false)
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('leaves Shift+Enter to the editor as a line break', () => {
    enter({ shiftKey: true })
    expect(submit).not.toHaveBeenCalled()
  })

  it('swallows Enter without sending while the composer cannot submit', () => {
    canSubmit = false
    expect(enter()).toBe(false)
    expect(submit).not.toHaveBeenCalled()
  })

  // The composition cases: an Enter that commits an IME candidate is not a
  // send, however the engine reports it.
  it('ignores an Enter the event reports as composing', () => {
    enter({ isComposing: true })
    expect(submit).not.toHaveBeenCalled()
  })

  it('ignores the legacy composition key code', () => {
    enter({ keyCode: 229 })
    expect(submit).not.toHaveBeenCalled()
  })

  it('ignores an Enter right after compositionend, as Safari sends it', () => {
    fireEvent.compositionEnd(root)
    clock += compositionWindow - 1
    enter()
    expect(submit).not.toHaveBeenCalled()
    clock += 2
    enter()
    expect(submit).toHaveBeenCalledTimes(1)
  })
})
```

- [ ] **Step 3: Write the failing composer tests**

`web/src/composer/Composer.test.tsx`:

```tsx
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { memoryStorage } from '../app/storage'
import { textDraft } from './draft'
import { readDraft } from './editor/editor'
import { loadDraft } from './drafts'
import Composer, { type ComposerProps } from './Composer'
import { editorIn, pressKey, typeText } from './testing'

function props(overrides: Partial<ComposerProps> = {}): ComposerProps {
  return {
    sessionId: 's1',
    status: 'idle',
    queued: [],
    agentReady: true,
    storage: memoryStorage(),
    onSubmit: vi.fn(async () => true),
    onStop: vi.fn(),
    onClearQueue: vi.fn(),
    ...overrides,
  }
}

function box(): HTMLElement {
  return screen.getByRole('textbox', { name: 'Message' })
}

describe('Composer', () => {
  it('sends the draft on Enter and clears it once sent', async () => {
    const onSubmit = vi.fn(async () => true)
    render(<Composer {...props({ onSubmit })} />)
    typeText(box(), 'Port the parser')
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(onSubmit).toHaveBeenCalledWith({ draft: textDraft('Port the parser'), files: [] })
    expect(readDraft(editorIn(box())).parts).toEqual([])
  })

  it('sends one prompt while the first send is in flight', async () => {
    let finish: (sent: boolean) => void = () => undefined
    const onSubmit = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)))
    render(<Composer {...props({ onSubmit })} />)
    typeText(box(), 'once')
    pressKey(box(), 'Enter')
    pressKey(box(), 'Enter')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
    await act(async () => finish(true))
  })

  it('keeps the draft when the send fails', async () => {
    render(<Composer {...props({ onSubmit: vi.fn(async () => false) })} />)
    typeText(box(), 'keep me')
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(readDraft(editorIn(box()))).toEqual(textDraft('keep me'))
  })

  it('keeps the draft across a remount, per session', () => {
    const storage = memoryStorage()
    const { unmount } = render(<Composer {...props({ storage })} />)
    typeText(box(), 'half a thought')
    expect(loadDraft(storage, 's1')).toEqual(textDraft('half a thought'))
    unmount()
    render(<Composer {...props({ storage, sessionId: 's2' })} />)
    expect(readDraft(editorIn(box())).parts).toEqual([])
  })

  it('reads the stored draft back on mount', () => {
    const storage = memoryStorage()
    const first = render(<Composer {...props({ storage })} />)
    typeText(box(), 'back again')
    first.unmount()
    render(<Composer {...props({ storage })} />)
    expect(readDraft(editorIn(box()))).toEqual(textDraft('back again'))
  })

  it('queues and offers Stop while the session runs', async () => {
    const onStop = vi.fn()
    render(<Composer {...props({ status: 'running', onStop })} />)
    typeText(box(), 'and the tests')
    expect(screen.getByRole('button', { name: 'Queue' })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(onStop).toHaveBeenCalled()
  })

  it('cannot send an empty draft or before the agent is ready', () => {
    const { rerender } = render(<Composer {...props()} />)
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    rerender(<Composer {...props({ agentReady: false })} />)
    typeText(box(), 'hello')
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
  })

  it('shows the queue and clears it', async () => {
    const onClearQueue = vi.fn()
    render(<Composer {...props({ queued: ['and the tests', 'then the docs'], onClearQueue })} />)
    const queue = screen.getByRole('region', { name: 'Queued prompts' })
    expect(queue).toHaveTextContent('2 prompts queued')
    expect(queue).toHaveTextContent('then the docs')
    await userEvent.click(screen.getByRole('button', { name: 'Clear queue' }))
    expect(onClearQueue).toHaveBeenCalled()
  })
})
```

`web/src/composer/ComposerContainer.test.tsx`:

```tsx
import { act, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { ApiClient } from '../api/http'
import type { Bootstrap } from '../api/wire'
import { memoryStorage } from '../app/storage'
import { ToastContext, createToasts } from '../app/toasts'
import { createAppStore } from '../store/app'
import ComposerContainer from './ComposerContainer'
import { pressKey, typeText } from './testing'

const bootstrap = {
  version: 't',
  working_dir: '/repo',
  current_session_id: 's1',
  sessions: [{ id: 's1', parent_session_id: '', title: 'One', message_count: 0, updated_at: 1, status: 'idle' }],
  model: { id: 'm', name: 'M', provider: 'p', context_window: 1, agent_ready: true },
  agent_ready: true,
  permission_mode: 'normal',
  input_mode: 'code',
  lsp: {},
  mcp: {},
  agent_runs: [],
} as unknown as Bootstrap

function setup(answers: Record<string, Response> = {}) {
  const calls: { method: string; path: string; body: unknown }[] = []
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input)
    const method = init?.method ?? 'GET'
    calls.push({ method, path, body: init?.body })
    return answers[`${method} ${path}`] ?? new Response(JSON.stringify({ accepted: true }), { status: 202 })
  })
  const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl })
  const store = createAppStore(memoryStorage())
  store.applyBootstrap(bootstrap)
  const toasts = createToasts()
  return { client, store, toasts, calls }
}

describe('ComposerContainer', () => {
  it('posts the prompt to the open session', async () => {
    const { client, store, calls } = setup()
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    typeText(screen.getByRole('textbox', { name: 'Message' }), 'Port the parser')
    pressKey(screen.getByRole('textbox', { name: 'Message' }), 'Enter')
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0].path).toBe('/api/sessions/s1/prompt')
    expect((calls[0].body as FormData).get('prompt')).toBe('Port the parser')
  })

  it('creates a session first when none is open, and opens it', async () => {
    const { client, store, calls } = setup({
      'POST /api/sessions': new Response(JSON.stringify({ id: 's9', title: 'New Session' }), { status: 201 }),
    })
    render(<ComposerContainer sessionId={null} client={client} store={store} storage={memoryStorage()} />)
    typeText(screen.getByRole('textbox', { name: 'Message' }), 'Start here')
    pressKey(screen.getByRole('textbox', { name: 'Message' }), 'Enter')
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s9'))
    expect(calls.map((call) => call.path)).toEqual(['/api/sessions', '/api/sessions/s9/prompt'])
  })

  it('toasts a refused send and keeps the draft', async () => {
    const { client, store, toasts } = setup({
      'POST /api/sessions/s1/prompt': new Response(JSON.stringify({ code: 'bad_form', error: 'prompt must be multipart form data under 32 MiB' }), { status: 400 }),
    })
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />
      </ToastContext.Provider>,
    )
    const textbox = screen.getByRole('textbox', { name: 'Message' })
    typeText(textbox, 'too big')
    pressKey(textbox, 'Enter')
    await waitFor(() => expect(toasts.get()).toHaveLength(1))
    expect(toasts.get()[0]).toMatchObject({ tone: 'error', text: 'prompt must be multipart form data under 32 MiB' })
    expect(textbox).toHaveTextContent('too big')
  })

  it('stops and clears the queue of the open session', async () => {
    const { client, store, calls } = setup()
    store.applyFrame({ seq: 1, type: 'session_snapshot', sessionId: 's1', payload: { session_id: 's1', messages: [], has_more: false, files: [], busy: true, queued: ['later'] } })
    store.applyFrame({ seq: 2, type: 'session_status', payload: { session_id: 's1', status: 'running' } })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    await act(async () => screen.getByRole('button', { name: 'Stop' }).click())
    await act(async () => screen.getByRole('button', { name: 'Clear queue' }).click())
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'POST /api/sessions/s1/cancel',
      'DELETE /api/sessions/s1/queue',
    ])
  })
})
```

- [ ] **Step 4: Run them to verify they fail**

Run: `cd web && npx vitest run src/composer; cd ..`
Expected: FAIL: `Failed to resolve import "./keymap"`, `"./Composer"`,
`"./ComposerContainer"`.

- [ ] **Step 5: Write the keymap**

`web/src/composer/editor/keymap.ts`:

```ts
// The composition guard is adapted from DeepSeek Harness
// packages/client/ui-conversation/src/client/input/editor/keymap.ts at
// 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT, see
// web/THIRD_PARTY_NOTICES.md). Changed: only the Enter gesture is kept
// here (menus, recall and paste live in later handlers), and the 10 ms
// Safari window is a timestamp comparison instead of a timer.
import { mergeRegister } from '@lexical/utils'
import { COMMAND_PRIORITY_HIGH, KEY_ENTER_COMMAND, type LexicalEditor } from 'lexical'

// compositionWindow is how long after compositionend an Enter still counts
// as closing the composition: Safari delivers that keydown after the end.
export const compositionWindow = 10

export interface SubmitHandlers {
  canSubmit(): boolean
  submit(): void
}

// isComposingEvent reads every signal an engine gives for a keydown that
// belongs to an IME composition.
function isComposingEvent(event: KeyboardEvent, sinceEnd: number): boolean {
  // keyCode 229 is the legacy composition signal some engines send without
  // isComposing.
  return event.isComposing || event.keyCode === 229 || sinceEnd < compositionWindow
}

// registerSubmitKeys makes plain Enter submit. Shift+Enter falls through to
// the plain-text binding, which inserts a line break; an Enter while the
// composer cannot submit is swallowed, so it never adds a stray line.
export function registerSubmitKeys(
  editor: LexicalEditor,
  handlers: SubmitHandlers,
  now: () => number = () => performance.now(),
): () => void {
  let lastCompositionEnd = Number.NEGATIVE_INFINITY
  const onCompositionEnd = () => {
    lastCompositionEnd = now()
  }
  return mergeRegister(
    editor.registerRootListener((root, previous) => {
      previous?.removeEventListener('compositionend', onCompositionEnd)
      root?.addEventListener('compositionend', onCompositionEnd)
    }),
    editor.registerCommand(
      KEY_ENTER_COMMAND,
      (event) => {
        if (event === null || event.shiftKey) {
          return false
        }
        if (isComposingEvent(event, now() - lastCompositionEnd)) {
          return false
        }
        event.preventDefault()
        if (handlers.canSubmit()) {
          handlers.submit()
        }
        return true
      },
      COMMAND_PRIORITY_HIGH,
    ),
  )
}
```

Append to the DSH list in `web/THIRD_PARTY_NOTICES.md`:

```md
- `web/src/composer/editor/keymap.ts`, the composition guard
  (`packages/client/ui-conversation/src/client/input/editor/keymap.ts`).
```

- [ ] **Step 6: Write the editor hook, the queue strip and the composer**

`web/src/composer/useComposerEditor.ts`:

```ts
import type { LexicalEditor } from 'lexical'
import { useCallback, useEffect, useState } from 'react'

import { emptyDraft, type Draft } from './draft'
import { loadDraft, saveDraft } from './drafts'
import { $writeDraft, createComposerEditor, readDraft, registerComposerCore, writeDraft } from './editor/editor'

export interface ComposerEditor {
  editor: LexicalEditor
  // draft is the editor's content after the last update.
  draft: Draft
  clear(): void
  replace(draft: Draft): void
}

// useComposerEditor owns one editor for one session's composer. The
// stored draft is written into the editor state before the first render,
// so the composer never paints empty and then fills. Every update writes
// the draft back to storage; StrictMode's second effect registers the
// same listeners again after the first cleanup removed them.
export function useComposerEditor(storage: Storage, sessionId: string | null): ComposerEditor {
  const [initial] = useState(() => loadDraft(storage, sessionId))
  const [editor] = useState(() => {
    const created = createComposerEditor()
    created.update(() => $writeDraft(initial), { discrete: true })
    return created
  })
  const [draft, setDraft] = useState<Draft>(initial)

  useEffect(() => {
    const core = registerComposerCore(editor)
    let last = JSON.stringify(readDraft(editor))
    const stopUpdates = editor.registerUpdateListener(() => {
      const next = readDraft(editor)
      const key = JSON.stringify(next)
      if (key === last) {
        return
      }
      last = key
      setDraft(next)
      saveDraft(storage, sessionId, next)
    })
    return () => {
      stopUpdates()
      core()
    }
  }, [editor, storage, sessionId])

  const clear = useCallback(() => writeDraft(editor, emptyDraft), [editor])
  const replace = useCallback((next: Draft) => writeDraft(editor, next), [editor])
  return { editor, draft, clear, replace }
}
```

`web/src/composer/QueueStrip.tsx`:

```tsx
import { firstLine } from '../tools/input'
import styles from './Composer.module.css'

export interface QueueStripProps {
  queued: string[]
  onClear(): void
}

// QueueStrip lists the prompts waiting behind the running turn, in run
// order. The agent can only clear the whole queue, so that is the one
// action offered.
export default function QueueStrip({ queued, onClear }: QueueStripProps) {
  if (queued.length === 0) {
    return null
  }
  return (
    <section className={styles.queue} aria-label="Queued prompts">
      <p className={styles.queueTitle}>
        {queued.length === 1 ? '1 prompt queued' : `${queued.length} prompts queued`}
      </p>
      <ol className={styles.queueList}>
        {queued.map((text, index) => (
          <li key={index}>{firstLine(text, 120)}</li>
        ))}
      </ol>
      <button type="button" className={styles.link} onClick={onClear}>
        Clear queue
      </button>
    </section>
  )
}
```

`web/src/composer/Composer.tsx`:

```tsx
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'

import type { SessionStatus } from '../api/wire'
import { draftText, isDraftEmpty, type Draft } from './draft'
import { ContentEditable } from './editor/ContentEditable'
import editorStyles from './editor/Editor.module.css'
import { registerSubmitKeys } from './editor/keymap'
import QueueStrip from './QueueStrip'
import { useComposerEditor } from './useComposerEditor'
import styles from './Composer.module.css'

// Submission is one send: the draft, and the files attached to it.
export interface Submission {
  draft: Draft
  files: File[]
}

export interface ComposerProps {
  sessionId: string | null
  status: SessionStatus | undefined
  queued: string[]
  agentReady: boolean
  storage: Storage
  onSubmit(submission: Submission): Promise<boolean>
  onStop(): void
  onClearQueue(): void
  toolbar?: ReactNode
  above?: ReactNode
}

// canSend says whether a draft has something to send. The gateway refuses
// a prompt with no text, so a draft of blanks, or only a skill chip, waits.
function canSend(draft: Draft): boolean {
  return !isDraftEmpty(draft) && draftText(draft) !== ''
}

export default function Composer({
  sessionId,
  status,
  queued,
  agentReady,
  storage,
  onSubmit,
  onStop,
  onClearQueue,
  toolbar,
  above,
}: ComposerProps) {
  const { editor, draft, clear } = useComposerEditor(storage, sessionId)
  const [sending, setSending] = useState(false)
  // inFlight is read by the key handler, which outlives renders; the state
  // above only drives the button.
  const inFlight = useRef(false)
  const hintId = useId()
  const running = status === 'running' || status === 'pending_interaction'
  const ready = agentReady && canSend(draft) && !sending

  const submitRef = useRef<() => void>(() => undefined)
  submitRef.current = () => {
    if (inFlight.current || !agentReady || !canSend(draft)) {
      return
    }
    inFlight.current = true
    setSending(true)
    void onSubmit({ draft, files: [] })
      .then((sent) => {
        if (sent) {
          clear()
        }
      })
      .finally(() => {
        inFlight.current = false
        setSending(false)
      })
  }

  useEffect(
    () =>
      registerSubmitKeys(editor, {
        canSubmit: () => !inFlight.current,
        submit: () => submitRef.current(),
      }),
    [editor],
  )

  const onFormSubmit = (event: FormEvent) => {
    event.preventDefault()
    submitRef.current()
  }

  return (
    // The cards above the editor (argument forms, the plan handoff) carry
    // forms of their own, and a form may not nest in another, so they sit
    // beside the composer's form rather than inside it.
    <div className={styles.composer}>
      {above}
      <QueueStrip queued={queued} onClear={onClearQueue} />
      <form className={styles.form} aria-label="Composer" onSubmit={onFormSubmit}>
      <div className={styles.card}>
        <div className={editorStyles.wrap}>
          <ContentEditable
            editor={editor}
            editable
            className={editorStyles.root}
            aria-label="Message"
            aria-placeholder="Ask Crush to do something"
            aria-describedby={hintId}
          />
          {isDraftEmpty(draft) ? (
            <span className={editorStyles.placeholder} aria-hidden="true">
              Ask Crush to do something
            </span>
          ) : null}
        </div>
        <div className={styles.toolbar}>
          <div className={styles.tools}>{toolbar}</div>
          {running ? (
            <button type="button" className={styles.stop} onClick={onStop}>
              Stop
            </button>
          ) : null}
          <button
            type="submit"
            className={styles.send}
            disabled={!ready}
            title={agentReady ? undefined : 'Crush is starting'}
          >
            {running ? 'Queue' : 'Send'}
          </button>
        </div>
      </div>
      <p id={hintId} className={styles.hint}>
        Enter to send, Shift+Enter for a new line
      </p>
      </form>
    </div>
  )
}
```

`web/src/composer/Composer.module.css`:

```css
.composer {
  --send-bg: var(--dsw-alias-state-business-primary);
  --send-fg: #ffffff;
  --hint-fg: var(--dsw-alias-label-tertiary);
  --queue-fg: var(--dsw-alias-label-secondary);
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 0 16px 12px;
}

.form {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.card {
  position: relative;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-xl);
  background: var(--dsw-alias-bg-layer-1);
}

.card:focus-within {
  border-color: var(--dsw-alias-state-business-primary);
}

.toolbar {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 4px 8px 8px;
}

.tools {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  gap: 4px;
  align-items: center;
  min-width: 0;
}

.send,
.stop {
  min-width: 64px;
  height: 30px;
  padding: 0 12px;
  border-radius: var(--dsw-radius-md);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.send {
  border: 0;
  background: var(--send-bg);
  color: var(--send-fg);
}

.send:disabled {
  opacity: 0.45;
  cursor: default;
}

.stop {
  border: 1px solid var(--dsw-alias-border-l1);
  background: transparent;
  color: var(--dsw-alias-label-primary);
}

.hint {
  margin: 0 4px;
  color: var(--hint-fg);
  font-size: 11px;
}

.queue {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  align-items: baseline;
  padding: 6px 10px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--queue-fg);
  font-size: 12px;
}

.queueTitle {
  margin: 0;
  font-weight: 600;
}

.queueList {
  flex-basis: 100%;
  margin: 0;
  padding-left: 18px;
}

.link {
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-decoration: underline;
  cursor: pointer;
}
```

- [ ] **Step 7: Write the container and mount it**

`web/src/composer/ComposerContainer.tsx`:

```tsx
import { useCallback, useEffect, useMemo } from 'react'

import type { ApiClient } from '../api/http'
import { errorText, useToasts } from '../app/toasts'
import type { AppState, AppStore } from '../store/app'
import { useStore, type Store } from '../store/store'
import { createComposerApi } from './api'
import Composer, { type Submission } from './Composer'
import { draftMentions, draftText, emptyDraft } from './draft'
import { pruneDrafts, saveDraft } from './drafts'

export interface ComposerContainerProps {
  sessionId: string | null
  client: ApiClient
  store: Store<AppState> & AppStore
  storage: Storage
}

const noQueue: string[] = []

// ComposerContainer wires the composer to the gateway and the store. It is
// keyed by the session above it, so its editor and draft belong to one
// session for their whole life.
export default function ComposerContainer({ sessionId, client, store, storage }: ComposerContainerProps) {
  const api = useMemo(() => createComposerApi(client), [client])
  const toasts = useToasts()
  const status = useStore(store, (state) => state.sessions.find((row) => row.id === sessionId)?.status)
  const queued = useStore(store, (state) =>
    sessionId === null ? noQueue : (state.sessionData[sessionId]?.queued ?? noQueue),
  )
  const agentReady = useStore(store, (state) => state.bootstrap?.model.agent_ready ?? false)
  const sessions = useStore(store, (state) => state.sessions)

  // An empty list means the session list failed to load, not that every
  // session is gone, the same rule the seen marks follow.
  useEffect(() => {
    if (sessions.length > 0) {
      pruneDrafts(storage, sessions.map((row) => row.id))
    }
  }, [sessions, storage])

  // ensureSession answers the open session, creating one when none is.
  const ensureSession = useCallback(async () => sessionId ?? api.createSession(), [api, sessionId])

  const onSubmit = useCallback(
    async ({ draft, files }: Submission) => {
      try {
        const id = await ensureSession()
        await api.sendPrompt(id, { text: draftText(draft), files, mentions: draftMentions(draft) })
        if (sessionId === null) {
          // The new session's composer starts clean; this one's draft was
          // the prompt just sent.
          saveDraft(storage, null, emptyDraft)
          store.selectSession(id)
        }
        return true
      } catch (cause) {
        toasts.push('error', errorText(cause))
        return false
      }
    },
    [api, ensureSession, sessionId, storage, store, toasts],
  )

  const onStop = useCallback(() => {
    if (sessionId !== null) {
      api.cancel(sessionId).catch((cause: unknown) => toasts.push('error', errorText(cause)))
    }
  }, [api, sessionId, toasts])

  const onClearQueue = useCallback(() => {
    if (sessionId !== null) {
      api.clearQueue(sessionId).catch((cause: unknown) => toasts.push('error', errorText(cause)))
    }
  }, [api, sessionId, toasts])

  return (
    <Composer
      sessionId={sessionId}
      status={status}
      queued={queued}
      agentReady={agentReady}
      storage={storage}
      onSubmit={onSubmit}
      onStop={onStop}
      onClearQueue={onClearQueue}
    />
  )
}
```

In `web/src/conversation/ConversationContainer.tsx`:

- add `storage: Storage` to `ConversationContainerProps` and pass it
  through to `SessionConversation`;
- replace the `return` of `SessionConversation` with a column that holds
  the conversation and, under it, the composer:

```tsx
  return (
    <div className={styles.column}>
      <ToolEnvironmentProvider
        mcpServers={mcpServers}
        store={store}
        renderTranscript={renderTranscript}
        onReaderExpand={followHold.hold}
      >
        <Conversation
          sessionId={sessionId}
          title={title}
          messages={messages}
          hasMore={data?.hasMore ?? false}
          loadingOlder={data?.loadingOlder ?? false}
          error={data?.olderError ?? null}
          status={row?.status}
          usage={usage}
          followHold={followHold}
          onLoadOlder={loadOlder}
        />
      </ToolEnvironmentProvider>
      <ComposerContainer sessionId={sessionId} client={client} store={store} storage={storage} />
    </div>
  )
```

  and import `ComposerContainer` from `../composer/ComposerContainer` and
  `styles` from `./ConversationContainer.module.css`.

`web/src/conversation/ConversationContainer.module.css`:

```css
.column {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}
```

In `web/src/App.tsx`, add
`const [storage] = useState(() => safeStorage('local'))` beside the
toasts (import `safeStorage` from `./app/storage`) and pass
`storage={storage}` to `ConversationContainer`. In both `ConversationContainer` test files, every
`render(<ConversationContainer …/>)` gains `storage={memoryStorage()}`.

Append to `web/src/theme/composerColors.test.ts`:

```ts
import composerCss from '../composer/Composer.module.css?raw'

describe('composer toolbar colours', () => {
  const local = vars(composerCss, 'light')
  it('keeps the Send label, the hint and the queue at 4.5:1', () => {
    expect(
      below(light, local, [
        ['send-fg', 'send-bg'],
        ['hint-fg', 'var(--dsw-alias-bg-base)'],
        ['queue-fg', 'var(--dsw-alias-bg-layer-2)'],
      ]),
    ).toEqual([])
    expect(
      below(dark, local, [
        ['send-fg', 'send-bg'],
        ['hint-fg', 'var(--dsw-alias-bg-base)'],
        ['queue-fg', 'var(--dsw-alias-bg-layer-2)'],
      ]),
    ).toEqual([])
  })
})
```

(the `import` goes with the file's other imports.)

- [ ] **Step 8: Run the tests and verify they pass**

Run: `cd web && npx vitest run src && npm run typecheck; cd ..`
Expected: every test passes, the M2 conversation tests included.

- [ ] **Step 9: Check the budget**

Run: `cd web && npm run build && npm run budget; cd ..`
Expected: first paint grows by the Lexical core and plain-text binding
(roughly 45 to 60 KiB gzip) and stays far under 600 KiB; the Shiki and
KaTeX markers still read `lazy`.

- [ ] **Step 10: Commit**

```bash
git add web/src web/THIRD_PARTY_NOTICES.md internal/web/dist
git commit -m "feat(web): send, stop and queue from the composer"
```

---
## Task 9: Prompt recall and the lazy undo history

The spec's `composer/` lists prompt history recall. ArrowUp with the
caret at the very start of the draft recalls the session's previous
prompt, ArrowUp again goes further back, ArrowDown at the very end walks
forward and finally returns the draft the person was writing. The list
is the session's own user messages, newest first, so it survives a
reload and matches what the log shows. Typing into a recalled prompt
makes it the draft: the walk starts over from there.

The undo history is the first lazy Lexical plugin: `@lexical/history`
lives in `editor/extras.ts`, a dynamically imported chunk the composer
loads after its first paint. Task 10 adds the trigger listener to the
same chunk.

**Files:**
- Create: `web/src/composer/recall.ts`, `web/src/composer/recall.test.ts`
- Create: `web/src/composer/editor/recallKeys.ts`
- Create: `web/src/composer/editor/extras.ts`
- Modify: `web/src/composer/Composer.tsx` (`history` prop, recall keys,
  the extras import), `web/src/composer/Composer.test.tsx`
- Modify: `web/src/composer/ComposerContainer.tsx` (the recall list)
- Modify: `web/scripts/budget.mjs` (the extras marker)

**Interfaces:**
- Consumes: `Draft`, `textDraft`, `emptyDraft` (Task 7); `$writeDraft`
  (Task 7); `messageParts` (`web/src/chat/parts.ts`).
- Produces:
  - `recallList(messages: readonly WireMessage[]): string[]`,
    `maxRecall = 50`
  - `interface Recall { older(current: Draft): Draft | null; newer(): Draft | null; reset(): void }`,
    `createRecall(list: () => readonly string[]): Recall`
  - `recallTag = 'crush-recall'`,
    `registerRecallKeys(editor: LexicalEditor, recall: Recall): () => void`
  - `extrasMarker = 'crush-lazy:composer-extras'`,
    `registerExtras(editor: LexicalEditor): () => void` (`editor/extras.ts`)
  - `ComposerProps.history?: readonly string[]`

- [ ] **Step 1: Write the failing tests**

`web/src/composer/recall.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import type { WireMessage } from '../store/app'
import { textDraft } from './draft'
import { createRecall, maxRecall, recallList } from './recall'

function user(id: string, text: string): WireMessage {
  return { id, role: 'user', session_id: 's1', parts: [{ type: 'text', data: { text } }], created_at: 1, updated_at: 1 }
}

describe('recallList', () => {
  it('lists the user prompts newest first, a repeated prompt once in a row', () => {
    const list = recallList([user('u1', 'first'), user('u2', 'second'), user('u3', 'second'), user('u4', 'third')])
    expect(list).toEqual(['third', 'second', 'first'])
  })

  it('skips assistant messages and blank prompts, and caps the list', () => {
    const many = Array.from({ length: maxRecall + 5 }, (_, i) => user(`u${i}`, `prompt ${i}`))
    const assistant: WireMessage = { ...user('a1', 'not mine'), role: 'assistant' }
    expect(recallList([...many, assistant, user('u-blank', '  ')])).toHaveLength(maxRecall)
  })
})

describe('createRecall', () => {
  it('walks back through the list and forward to the stashed draft', () => {
    const recall = createRecall(() => ['third', 'second'])
    const mine = textDraft('half written')
    expect(recall.older(mine)).toEqual(textDraft('third'))
    expect(recall.older(textDraft('third'))).toEqual(textDraft('second'))
    expect(recall.older(textDraft('second'))).toBeNull()
    expect(recall.newer()).toEqual(textDraft('third'))
    expect(recall.newer()).toEqual(mine)
    expect(recall.newer()).toBeNull()
  })

  it('starts over after a reset', () => {
    const recall = createRecall(() => ['only'])
    recall.older(textDraft(''))
    recall.reset()
    expect(recall.newer()).toBeNull()
    expect(recall.older(textDraft('x'))).toEqual(textDraft('only'))
  })
})
```

Append to `describe('Composer', …)` in
`web/src/composer/Composer.test.tsx` (add `waitFor` to the Testing
Library import, `UNDO_COMMAND` from `lexical`, and `extrasMarker` from
`./editor/extras`):

```tsx
  it('recalls the previous prompts with ArrowUp at the start', () => {
    render(<Composer {...props({ history: ['third', 'second'] })} />)
    typeText(box(), 'mine')
    // The caret is at the end; ArrowUp there is a normal caret move.
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('mine'))
    act(() => editorIn(box()).update(() => $getRoot().selectStart(), { discrete: true }))
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('third'))
    act(() => editorIn(box()).update(() => $getRoot().selectEnd(), { discrete: true }))
    pressKey(box(), 'ArrowDown')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('mine'))
  })

  it('makes a recalled prompt the draft once it is edited', () => {
    render(<Composer {...props({ history: ['third', 'second'] })} />)
    pressKey(box(), 'ArrowUp')
    typeText(box(), ' again')
    act(() => editorIn(box()).update(() => $getRoot().selectEnd(), { discrete: true }))
    pressKey(box(), 'ArrowDown')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('third again'))
  })

  it('loads the undo history lazily, and undo then works', async () => {
    render(<Composer {...props()} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), 'oops')
    act(() => {
      editorIn(box()).dispatchCommand(UNDO_COMMAND, undefined)
    })
    expect(readDraft(editorIn(box())).parts).toEqual([])
  })
```

(add `$getRoot` to the `lexical` import too.)

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/composer; cd ..`
Expected: FAIL: `Failed to resolve import "./recall"` and
`"./editor/extras"`.

- [ ] **Step 3: Write the recall model**

`web/src/composer/recall.ts`:

```ts
import { messageParts } from '../chat/parts'
import type { WireMessage } from '../store/app'
import { emptyDraft, textDraft, type Draft } from './draft'

// maxRecall bounds the prompts ArrowUp walks through.
export const maxRecall = 50

// recallList is the session's prompts, newest first: the text of each user
// message, a prompt repeated back to back listed once.
export function recallList(messages: readonly WireMessage[]): string[] {
  const out: string[] = []
  for (let i = messages.length - 1; i >= 0 && out.length < maxRecall; i -= 1) {
    const message = messages[i]
    if (message.role !== 'user') {
      continue
    }
    const text = messageParts(message)
      .flatMap((part) => (part.kind === 'text' ? [part.text] : []))
      .join('\n')
      .trim()
    if (text !== '' && out.at(-1) !== text) {
      out.push(text)
    }
  }
  return out
}

export interface Recall {
  older(current: Draft): Draft | null
  newer(): Draft | null
  reset(): void
}

// createRecall walks a prompt list. The first step back stashes the draft
// being written, and walking forward past the newest prompt returns it.
// The list is read on every step, so a prompt sent meanwhile is in it.
export function createRecall(list: () => readonly string[]): Recall {
  let index = -1
  let stash: Draft = emptyDraft
  return {
    older: (current) => {
      const prompts = list()
      if (index + 1 >= prompts.length) {
        return null
      }
      if (index === -1) {
        stash = current
      }
      index += 1
      return textDraft(prompts[index])
    },
    newer: () => {
      if (index < 0) {
        return null
      }
      index -= 1
      return index === -1 ? stash : textDraft(list()[index] ?? '')
    },
    reset: () => {
      index = -1
      stash = emptyDraft
    },
  }
}
```

- [ ] **Step 4: Write the recall keys and the extras chunk**

`web/src/composer/editor/recallKeys.ts`:

```ts
import { mergeRegister } from '@lexical/utils'
import {
  $addUpdateTag,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  COMMAND_PRIORITY_HIGH,
  KEY_ARROW_DOWN_COMMAND,
  KEY_ARROW_UP_COMMAND,
  type LexicalEditor,
} from 'lexical'

import type { Recall } from '../recall'
import { $readDraft, $writeDraft } from './editor'

// recallTag marks the updates recall itself writes, so the listener below
// can tell a recalled prompt from the person editing one.
export const recallTag = 'crush-recall'

// $caretAt reports a collapsed caret at the very start or end of the
// draft: only there does an arrow key leave the text and walk the list.
function $caretAt(edge: 'start' | 'end'): boolean {
  const selection = $getSelection()
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
    return false
  }
  const root = $getRoot()
  const point = selection.anchor
  const leaf = edge === 'start' ? root.getFirstDescendant() : root.getLastDescendant()
  if (leaf === null) {
    return true
  }
  if (point.type === 'element') {
    const element = point.getNode()
    if (!$isElementNode(element)) {
      return false
    }
    return edge === 'start' ? point.offset === 0 && element.getFirstDescendant() === leaf : point.offset === element.getChildrenSize() && element.getLastDescendant() === leaf
  }
  if (point.key !== leaf.getKey()) {
    return false
  }
  return edge === 'start' ? point.offset === 0 : point.offset === leaf.getTextContentSize()
}

// registerRecallKeys binds ArrowUp at the start and ArrowDown at the end
// to the recall walk. They run at high priority, below the trigger menu's
// critical arrows, so an open menu keeps its keys.
export function registerRecallKeys(editor: LexicalEditor, recall: Recall): () => void {
  const step = (event: KeyboardEvent | null, next: Draft | null): boolean => {
    if (next === null) {
      return false
    }
    event?.preventDefault()
    $addUpdateTag(recallTag)
    $writeDraft(next)
    return true
  }
  return mergeRegister(
    editor.registerCommand(
      KEY_ARROW_UP_COMMAND,
      (event) => ($caretAt('start') ? step(event, recall.older($readDraft())) : false),
      COMMAND_PRIORITY_HIGH,
    ),
    editor.registerCommand(
      KEY_ARROW_DOWN_COMMAND,
      (event) => ($caretAt('end') ? step(event, recall.newer()) : false),
      COMMAND_PRIORITY_HIGH,
    ),
    editor.registerUpdateListener(({ tags, dirtyLeaves, dirtyElements }) => {
      // An edit the person made ends the walk: the edited text is the new
      // draft, and ArrowUp starts again from it.
      if (!tags.has(recallTag) && (dirtyLeaves.size > 0 || dirtyElements.size > 0)) {
        recall.reset()
      }
    }),
  )
}
```

(import `type Draft` from `../draft` at the top of the file.)

`web/src/composer/editor/extras.ts`:

```ts
import { createEmptyHistoryState, registerHistory } from '@lexical/history'
import { mergeRegister } from '@lexical/utils'
import type { LexicalEditor } from 'lexical'

// extrasMarker is the string the budget check looks for: it must live in
// a lazy chunk and never in first paint. The root carries it once the
// chunk has registered, which is also how a test knows it loaded.
export const extrasMarker = 'crush-lazy:composer-extras'

// historyMergeDelay is how long contiguous typing merges into one undo
// step, DSH's value.
const historyMergeDelay = 1000

// registerExtras installs the plugins the composer does not need for its
// first keystroke: the undo history (and, from Task 10, the trigger
// listener).
export function registerExtras(editor: LexicalEditor): () => void {
  editor.getRootElement()?.setAttribute('data-extras', extrasMarker)
  return mergeRegister(registerHistory(editor, createEmptyHistoryState(), historyMergeDelay), () => {
    editor.getRootElement()?.removeAttribute('data-extras')
  })
}
```

- [ ] **Step 5: Wire recall and extras into the composer**

In `web/src/composer/Composer.tsx`:

- add `history?: readonly string[]` to `ComposerProps` (default
  `noHistory`, a module constant `const noHistory: readonly string[] = []`);
- import `createRecall` from `./recall` and `registerRecallKeys` from
  `./editor/recallKeys`;
- keep the latest list in a ref and build the walk once:

```tsx
  const historyRef = useRef(history)
  historyRef.current = history
  const [recall] = useState(() => createRecall(() => historyRef.current))
  useEffect(() => registerRecallKeys(editor, recall), [editor, recall])

  // The undo history is a lazy chunk. Each effect run owns its import, so
  // StrictMode's first run, cleaned up before the chunk arrives, registers
  // nothing.
  useEffect(() => {
    let live = true
    let unregister: (() => void) | null = null
    void import('./editor/extras').then(({ registerExtras }) => {
      if (live) {
        unregister = registerExtras(editor)
      }
    })
    return () => {
      live = false
      unregister?.()
    }
  }, [editor])
```

- reset the walk after a successful send: in the `.then` of
  `submitRef.current`, call `recall.reset()` beside `clear()`.

In `web/src/composer/ComposerContainer.tsx`:

```tsx
  const messages = useStore(store, (state) =>
    sessionId === null ? undefined : state.sessionData[sessionId]?.messages,
  )
  const history = useMemo(() => recallList(messages ?? []), [messages])
```

and pass `history={history}` to `Composer` (import `recallList`).

In `web/scripts/budget.mjs`, add to `lazyMarkers`:

```js
  { name: 'Composer extras', text: 'crush-lazy:composer-extras' },
```

- [ ] **Step 6: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/composer && npm run typecheck; cd ..`
Expected: every composer test passes.

- [ ] **Step 7: Build, check the budget and commit**

Run: `cd web && npm run build && npm run budget; cd ..`
Expected: the budget prints `Composer extras: lazy (extras-….js)` beside
the Shiki and KaTeX lines.

```bash
git add web/src web/scripts/budget.mjs internal/web/dist
git commit -m "feat(web): recall prompts with the arrows and load undo lazily"
```

---
## Task 10: Trigger detection, the menu reducer and the trigger menu

The `/` and `@` menus share one pipeline, lifted from DSH's
`ui-input-trigger` package: a pure detector that finds a live trigger at
the caret (`src/core/detect.ts`), a pure menu reducer with one group per
source, generation-gated settlement and auto-close on empty
(`src/core/menu.ts`), and the menu's styles (`src/client/MenuView.module.css`).
The editor side is Crush's own: a text projection in which every chip is
one U+FFFC, so trigger offsets stay true across chips (DSH's
`projection.ts` does the same), and a span replacement that swaps the
typed trigger for a chip or for nothing. Behaviour of the projection and
the replacement was checked against `lexical@0.53.0` in jsdom while
writing this plan.

Two rules differ from DSH. `/` is live only at the start of the draft
(blanks aside): Crush's commands are whole-prompt actions, and an inline
`/` would fire on every path a person types. And the menu items carry a
typed `ComposerPick`, so the sources Tasks 11 to 13 add need no
registry.

This task ships the pipeline with no source wired in; Composer tests
drive it with a fake source. The listener, the menu keys and the menu
component are lazy: the first two ride in the extras chunk from Task 9,
the component is a `React.lazy` chunk with its own budget marker.

**Files:**
- Create: `web/src/composer/triggers/types.ts`
- Create: `web/src/composer/triggers/detect.ts`, `detect.test.ts`
- Create: `web/src/composer/triggers/menu.ts`, `menu.test.ts`
- Create: `web/src/composer/triggers/projection.ts`, `projection.test.ts`
- Create: `web/src/composer/triggers/menuKeys.ts`
- Create: `web/src/composer/triggers/useTriggerMenu.ts`
- Create: `web/src/composer/triggers/TriggerMenu.tsx`,
  `TriggerMenu.module.css`
- Modify: `web/src/composer/editor/extras.ts` (`registerExtras` takes
  handlers)
- Modify: `web/src/composer/Composer.tsx` (`sources`, `onPick`, the
  menu), `Composer.test.tsx`
- Modify: `web/scripts/budget.mjs`, `web/THIRD_PARTY_NOTICES.md`,
  `web/src/theme/composerColors.test.ts`

**Interfaces:**
- Consumes: `CommandInfo`, `McpPromptInfo` (Task 5); `DraftPart` (Task 7);
  `$createChipNode`, `$isChipNode` (Task 7); `registerExtras`,
  `extrasMarker` (Task 9).
- Produces (`triggers/types.ts`):
  - `type TriggerChar = '/' | '@'`
  - `interface TriggerHit { trigger: TriggerChar; query: string; start: number; end: number }`
  - `type ActionId = 'compact' | 'export' | 'goal' | 'loop' | 'note' | 'ask'`
  - `type ComposerPick = { kind: 'command'; command: CommandInfo } | { kind: 'mcp'; prompt: McpPromptInfo } | { kind: 'skill'; name: string } | { kind: 'action'; action: ActionId } | { kind: 'mention'; path: string }`
  - `interface MenuItem { id: string; label: string; detail: string; pick: ComposerPick }`
  - `interface TriggerSource { name: string; title: string; trigger: TriggerChar; fetch(query: string): Promise<MenuItem[]> }`
  - `interface PickEditor { replace(part: DraftPart | null): void }`
  - `optionId(menuId: string, source: string, index: number): string`
- Produces: `detectTrigger(text: string, caret: number): TriggerHit | null`,
  `chipChar = '\uFFFC'` (`detect.ts`); `MenuState`, `MenuEvent`,
  `menuClosed`, `menuReduce(state, event)`, `highlighted(state): MenuItem | null`
  (`menu.ts`); `$projectText(): { text: string; caret: number | null }`,
  `$replaceTrigger(hit: TriggerHit, part: DraftPart | null): boolean`
  (`projection.ts`); `registerMenuKeys(editor, keys: MenuKeys): () => void`
  with `interface MenuKeys { isOpen(): boolean; move(dir: 1 | -1): void; pick(): void; close(): void }`
  (`menuKeys.ts`); `useTriggerMenu(sources: readonly TriggerSource[])`
  answering `{ state: MenuState; stateRef: { current: MenuState }; onHit(hit: TriggerHit | null): void; move(dir: 1 | -1): void; hover(source: string, index: number): void; close(): void }`;
  `triggerMenuMarker = 'crush-lazy:trigger-menu'` and the default export
  `TriggerMenu({ id, state, onHover, onPick })` (`TriggerMenu.tsx`).
- Changes: `registerExtras(editor: LexicalEditor, handlers: { onTrigger(hit: TriggerHit | null): void; menu: MenuKeys }): () => void`.
- Produces (`Composer.tsx`): `ComposerProps.sources?: readonly TriggerSource[]`,
  `ComposerProps.onPick?(pick: ComposerPick, editor: PickEditor): void`.

- [ ] **Step 1: Write the failing pure tests**

`web/src/composer/triggers/detect.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import { chipChar, detectTrigger } from './detect'

function at(text: string) {
  return detectTrigger(text, text.length)
}

describe('detectTrigger', () => {
  it('opens @ after a blank, at the start and after punctuation', () => {
    expect(at('fix @pars')).toEqual({ trigger: '@', query: 'pars', start: 4, end: 9 })
    expect(at('@')).toEqual({ trigger: '@', query: '', start: 0, end: 1 })
    expect(at('(@a')).toMatchObject({ trigger: '@', query: 'a' })
  })

  it('keeps an e-mail address and a word with @ inside it dead', () => {
    expect(at('mail me@host')).toBeNull()
  })

  it('reads a path inside an @ query', () => {
    expect(at('see @internal/par')).toEqual({ trigger: '@', query: 'internal/par', start: 4, end: 17 })
  })

  it('opens / only at the start of the draft', () => {
    expect(at('/comp')).toEqual({ trigger: '/', query: 'comp', start: 0, end: 5 })
    expect(at('  /no')).toMatchObject({ trigger: '/', query: 'no', start: 2 })
    expect(at('see /comp')).toBeNull()
    expect(at('src/parser')).toBeNull()
    expect(at('/tmp/x')).toEqual({ trigger: '/', query: 'tmp/x', start: 0, end: 6 })
  })

  it('stops at a blank or a chip before the caret', () => {
    expect(at('@a b')).toBeNull()
    expect(at(`${chipChar}x`)).toBeNull()
    expect(at(`${chipChar} @a`)).toMatchObject({ trigger: '@', query: 'a' })
  })

  it('reads the trigger before a caret in the middle', () => {
    expect(detectTrigger('fix @pars later', 9)).toEqual({ trigger: '@', query: 'pars', start: 4, end: 9 })
  })
})
```

`web/src/composer/triggers/menu.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import { highlighted, menuClosed, menuReduce, type MenuState } from './menu'
import type { MenuItem } from './types'

const hit = { trigger: '/' as const, query: 'no', start: 0, end: 3 }
const sources = [
  { name: 'actions', title: 'Crush' },
  { name: 'commands', title: 'Commands' },
]

function item(id: string): MenuItem {
  return { id, label: `/${id}`, detail: '', pick: { kind: 'action', action: 'note' } }
}

function opened(): MenuState {
  return menuReduce(menuClosed, { type: 'open', hit, sources })
}

describe('menuReduce', () => {
  it('opens a new generation with one pending group per source', () => {
    const state = opened()
    expect(state.open).toBe(true)
    expect(state.generation).toBe(1)
    expect(state.groups.map((group) => [group.source, group.status])).toEqual([
      ['actions', 'pending'],
      ['commands', 'pending'],
    ])
    expect(highlighted(state)).toBeNull()
  })

  it('settles a group and highlights its first item', () => {
    const state = menuReduce(opened(), { type: 'settled', generation: 1, source: 'actions', items: [item('note')] })
    expect(highlighted(state)?.id).toBe('note')
  })

  it('drops a settlement from an older generation', () => {
    const refined = menuReduce(opened(), { type: 'refine', hit: { ...hit, query: 'not' } })
    const stale = menuReduce(refined, { type: 'settled', generation: 1, source: 'actions', items: [item('x')] })
    expect(stale).toBe(refined)
  })

  it('closes once every group settled empty, and on a failure that leaves nothing', () => {
    let state = menuReduce(opened(), { type: 'settled', generation: 1, source: 'actions', items: [] })
    expect(state.open).toBe(true)
    state = menuReduce(state, { type: 'settled', generation: 1, source: 'commands', items: [] })
    expect(state.open).toBe(false)
    const failed = menuReduce(menuReduce(opened(), { type: 'failed', generation: 1, source: 'actions' }), {
      type: 'failed',
      generation: 1,
      source: 'commands',
    })
    expect(failed.open).toBe(false)
  })

  it('cycles the highlight across groups, both ways', () => {
    let state = menuReduce(opened(), { type: 'settled', generation: 1, source: 'actions', items: [item('a')] })
    state = menuReduce(state, { type: 'settled', generation: 1, source: 'commands', items: [item('b')] })
    state = menuReduce(state, { type: 'move', dir: 1 })
    expect(highlighted(state)?.id).toBe('b')
    state = menuReduce(state, { type: 'move', dir: 1 })
    expect(highlighted(state)?.id).toBe('a')
    state = menuReduce(state, { type: 'move', dir: -1 })
    expect(highlighted(state)?.id).toBe('b')
    state = menuReduce(state, { type: 'hover', source: 'actions', index: 0 })
    expect(highlighted(state)?.id).toBe('a')
  })

  it('keeps the items on screen while a refined query is fetched', () => {
    const settled = menuReduce(opened(), { type: 'settled', generation: 1, source: 'actions', items: [item('note')] })
    const refined = menuReduce(settled, { type: 'refine', hit: { ...hit, query: 'not' } })
    expect(refined.groups[0].items).toHaveLength(1)
    expect(refined.groups[0].status).toBe('pending')
    // A pending group fences its stale rows off from a pick.
    expect(highlighted(refined)).toBeNull()
  })
})
```

`web/src/composer/triggers/projection.test.ts`:

```ts
import { $createParagraphNode, $createTextNode, $getRoot, type LexicalEditor } from 'lexical'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { normalizeDraft } from '../draft'
import { $createChipNode } from '../editor/ChipNode'
import { createComposerEditor, readDraft, registerComposerCore } from '../editor/editor'
import { chipChar } from './detect'
import { $projectText, $replaceTrigger } from './projection'

let editor: LexicalEditor
let root: HTMLDivElement
let off: () => void

beforeEach(() => {
  root = document.createElement('div')
  root.contentEditable = 'true'
  document.body.append(root)
  editor = createComposerEditor()
  editor.setRootElement(root)
  off = registerComposerCore(editor)
})

afterEach(() => {
  off()
  editor.setRootElement(null)
  root.remove()
})

function seed(text: string, caret: number) {
  editor.update(
    () => {
      const paragraph = $createParagraphNode()
      const node = $createTextNode(text)
      paragraph.append(node)
      $getRoot().clear().append(paragraph)
      node.select(caret, caret)
    },
    { discrete: true },
  )
}

describe('the trigger projection', () => {
  it('counts a chip as one placeholder character and reads the caret', () => {
    editor.update(
      () => {
        const paragraph = $createParagraphNode()
        const tail = $createTextNode(' and @x')
        paragraph.append($createTextNode('Fix '), $createChipNode({ kind: 'mention', path: 'a.go' }), tail)
        $getRoot().clear().append(paragraph)
        tail.select(7, 7)
      },
      { discrete: true },
    )
    expect(editor.getEditorState().read($projectText)).toEqual({ text: `Fix ${chipChar} and @x`, caret: 12 })
  })

  it('replaces the typed trigger with a chip and a space', () => {
    seed('Fix @pars and more', 9)
    editor.update(() => {
      $replaceTrigger({ trigger: '@', query: 'pars', start: 4, end: 9 }, { kind: 'mention', path: 'parser.go' })
    }, { discrete: true })
    expect(readDraft(editor)).toEqual(
      normalizeDraft([{ kind: 'text', text: 'Fix ' }, { kind: 'mention', path: 'parser.go' }, { kind: 'text', text: ' and more' }]),
    )
    expect(editor.getEditorState().read($projectText).caret).toBe(6)
  })

  it('removes the typed trigger when the pick leaves no chip', () => {
    seed('/comp rest', 5)
    editor.update(() => {
      $replaceTrigger({ trigger: '/', query: 'comp', start: 0, end: 5 }, null)
    }, { discrete: true })
    expect(editor.getEditorState().read($projectText)).toEqual({ text: ' rest', caret: 0 })
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/composer/triggers; cd ..`
Expected: FAIL: `Failed to resolve import "./detect"`, `"./menu"`,
`"./projection"`.

- [ ] **Step 3: Write the types, the detector and the reducer**

`web/src/composer/triggers/types.ts`:

```ts
import type { CommandInfo, McpPromptInfo } from '../api'
import type { DraftPart } from '../draft'

export type TriggerChar = '/' | '@'

// TriggerHit is a live trigger at the caret: the trigger character at
// start, the query after it up to the caret at end, in projection offsets.
export interface TriggerHit {
  trigger: TriggerChar
  query: string
  start: number
  end: number
}

// ActionId names the Crush actions of the / menu (Task 12).
export type ActionId = 'compact' | 'export' | 'goal' | 'loop' | 'note' | 'ask'

// ComposerPick is what a menu item does when picked.
export type ComposerPick =
  | { kind: 'command'; command: CommandInfo }
  | { kind: 'mcp'; prompt: McpPromptInfo }
  | { kind: 'skill'; name: string }
  | { kind: 'action'; action: ActionId }
  | { kind: 'mention'; path: string }

export interface MenuItem {
  id: string
  label: string
  detail: string
  pick: ComposerPick
}

// TriggerSource is one group of a menu: what it is called, which trigger
// opens it, and how it answers a query.
export interface TriggerSource {
  name: string
  title: string
  trigger: TriggerChar
  fetch(query: string): Promise<MenuItem[]>
}

// PickEditor is what a pick handler may do to the draft: swap the typed
// trigger for a chip, or remove it.
export interface PickEditor {
  replace(part: DraftPart | null): void
}

// optionId names one menu option, for the textbox's
// aria-activedescendant. It lives here, not in the lazy menu chunk, so the
// composer can name the option without loading the menu.
export function optionId(menuId: string, source: string, index: number): string {
  return `${menuId}-${source}-${index}`
}
```

`web/src/composer/triggers/detect.ts`:

```ts
// Adapted from DeepSeek Harness
// packages/client/ui-input-trigger/src/core/detect.ts at
// 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT, see
// web/THIRD_PARTY_NOTICES.md). Changed: the @ scan is a plain
// backward scan instead of the file-reference grammar (no quoted
// tokens); / is live only at the start of the draft, so the URL
// carve-outs are gone; the guard tiers are gone; a chip's placeholder
// ends a scan like a blank.
import type { TriggerHit } from './types'

// chipChar stands for one chip in the editor's text projection.
export const chipChar = '\uFFFC'

const wordChar = /[\p{L}\p{N}_]/u
const blank = /\s/u

// atBoundary is the word-boundary rule for @: it opens at the start, after
// a blank, or after punctuation, and never inside a word, so an e-mail
// address stays text.
function atBoundary(text: string, index: number): boolean {
  if (index === 0) {
    return true
  }
  const previous = text.charAt(index - 1)
  return blank.test(previous) || !wordChar.test(previous)
}

// detectTrigger scans back from the caret to the first blank or chip. An @
// that passes the boundary opens a mention; a / with nothing but blanks
// before it opens the command menu. A / that is not leading is part of the
// query (a path inside an @ mention), so the scan goes on past it.
export function detectTrigger(text: string, caret: number): TriggerHit | null {
  for (let i = caret - 1; i >= 0; i -= 1) {
    const ch = text.charAt(i)
    if (blank.test(ch) || ch === chipChar) {
      return null
    }
    if (ch === '@' && atBoundary(text, i)) {
      return { trigger: '@', query: text.slice(i + 1, caret), start: i, end: caret }
    }
    if (ch === '/' && text.slice(0, i).trim() === '') {
      return { trigger: '/', query: text.slice(i + 1, caret), start: i, end: caret }
    }
  }
  return null
}
```

`web/src/composer/triggers/menu.ts`:

```ts
// Adapted from DeepSeek Harness
// packages/client/ui-input-trigger/src/core/menu.ts at
// 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT, see
// web/THIRD_PARTY_NOTICES.md). Changed: seedGroups and hit are one
// "open" event and a refinement is its own "refine" event; groups carry
// their title; highlighted() answers the picked item; the exact-match
// lookup is gone.
import type { MenuItem, TriggerHit } from './types'

export interface MenuGroup {
  source: string
  title: string
  status: 'pending' | 'ready'
  items: MenuItem[]
}

export interface MenuState {
  open: boolean
  hit: TriggerHit | null
  generation: number
  groups: MenuGroup[]
  highlight: { source: string; index: number } | null
}

export type MenuEvent =
  | { type: 'open'; hit: TriggerHit; sources: readonly { name: string; title: string }[] }
  | { type: 'refine'; hit: TriggerHit }
  | { type: 'settled'; generation: number; source: string; items: MenuItem[] }
  | { type: 'failed'; generation: number; source: string }
  | { type: 'move'; dir: 1 | -1 }
  | { type: 'hover'; source: string; index: number }
  | { type: 'close' }

export const menuClosed: MenuState = { open: false, hit: null, generation: 0, groups: [], highlight: null }

// closed keeps the generation, so a settlement still in flight stays
// droppable after the menu closed.
function closed(state: MenuState): MenuState {
  return state.open || state.groups.length > 0 ? { ...menuClosed, generation: state.generation } : state
}

function firstHighlight(groups: MenuGroup[]): MenuState['highlight'] {
  for (const group of groups) {
    if (group.status === 'ready' && group.items.length > 0) {
      return { source: group.source, index: 0 }
    }
  }
  return null
}

function validHighlight(highlight: MenuState['highlight'], groups: MenuGroup[]): MenuState['highlight'] {
  if (highlight === null) {
    return null
  }
  const group = groups.find((entry) => entry.source === highlight.source)
  return group !== undefined && group.status === 'ready' && highlight.index < group.items.length ? highlight : null
}

function positions(groups: MenuGroup[]): { source: string; index: number }[] {
  return groups.flatMap((group) =>
    group.status === 'ready' ? group.items.map((_, index) => ({ source: group.source, index })) : [],
  )
}

const allReadyEmpty = (groups: MenuGroup[]) =>
  groups.every((group) => group.status === 'ready' && group.items.length === 0)

// menuReduce is the menu's whole behaviour. A stale or no-op event answers
// the same state, so a subscriber renders nothing new.
export function menuReduce(state: MenuState, event: MenuEvent): MenuState {
  switch (event.type) {
    case 'open':
      return {
        open: true,
        hit: event.hit,
        generation: state.generation + 1,
        groups: event.sources.map((source) => ({ source: source.name, title: source.title, status: 'pending', items: [] })),
        highlight: null,
      }
    case 'refine':
      if (!state.open) {
        return state
      }
      // Stale while revalidating: the old rows stay on screen, fenced off
      // from a pick by their pending status, until the new answers land.
      return {
        ...state,
        hit: event.hit,
        generation: state.generation + 1,
        groups: state.groups.map((group) => ({ ...group, status: 'pending' })),
      }
    case 'settled': {
      if (!state.open || event.generation !== state.generation) {
        return state
      }
      if (!state.groups.some((group) => group.source === event.source)) {
        return state
      }
      const groups = state.groups.map((group) =>
        group.source === event.source ? { ...group, status: 'ready' as const, items: event.items } : group,
      )
      if (allReadyEmpty(groups)) {
        return closed(state)
      }
      return { ...state, groups, highlight: validHighlight(state.highlight, groups) ?? firstHighlight(groups) }
    }
    case 'failed': {
      if (!state.open || event.generation !== state.generation) {
        return state
      }
      const groups = state.groups.filter((group) => group.source !== event.source)
      if (groups.length === state.groups.length) {
        return state
      }
      if (groups.length === 0 || allReadyEmpty(groups)) {
        return closed(state)
      }
      return { ...state, groups, highlight: validHighlight(state.highlight, groups) ?? firstHighlight(groups) }
    }
    case 'move': {
      const all = positions(state.groups)
      if (!state.open || all.length === 0) {
        return state
      }
      const current = state.highlight
      const at = current === null ? -1 : all.findIndex((p) => p.source === current.source && p.index === current.index)
      const next = all[at < 0 ? (event.dir === 1 ? 0 : all.length - 1) : (at + event.dir + all.length) % all.length]
      return { ...state, highlight: next }
    }
    case 'hover': {
      if (!state.open) {
        return state
      }
      const target = validHighlight({ source: event.source, index: event.index }, state.groups)
      return target === null ? state : { ...state, highlight: target }
    }
    case 'close':
      return closed(state)
  }
}

// highlighted answers the item a pick would take, or null while nothing
// ready is highlighted.
export function highlighted(state: MenuState): MenuItem | null {
  const current = validHighlight(state.highlight, state.groups)
  if (current === null) {
    return null
  }
  return state.groups.find((group) => group.source === current.source)?.items[current.index] ?? null
}
```

- [ ] **Step 4: Write the projection and the replacement**

`web/src/composer/triggers/projection.ts`:

```ts
import {
  $createTextNode,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isLineBreakNode,
  $isRangeSelection,
  $isTextNode,
  type TextNode,
} from 'lexical'

import type { DraftPart } from '../draft'
import { $createChipNode, $isChipNode } from '../editor/ChipNode'
import { chipChar } from './detect'
import type { TriggerHit } from './types'

// $projectText reads the draft as one string for trigger detection: a chip
// is one chipChar, a line break or paragraph break is "\n". The caret is
// the collapsed selection's offset in that string, or null.
export function $projectText(): { text: string; caret: number | null } {
  const selection = $getSelection()
  const anchor = $isRangeSelection(selection) && selection.isCollapsed() ? selection.anchor : null
  let text = ''
  let caret: number | null = null
  $getRoot()
    .getChildren()
    .forEach((paragraph, index) => {
      if (index > 0) {
        text += '\n'
      }
      if (!$isElementNode(paragraph)) {
        return
      }
      paragraph.getChildren().forEach((child, position) => {
        if (anchor !== null && caret === null) {
          if (anchor.type === 'element' && anchor.key === paragraph.getKey() && anchor.offset === position) {
            caret = text.length
          } else if (anchor.type === 'text' && anchor.key === child.getKey()) {
            caret = text.length + ($isChipNode(child) ? Math.min(anchor.offset, 1) : anchor.offset)
          }
        }
        text += $isChipNode(child) ? chipChar : $isLineBreakNode(child) ? '\n' : child.getTextContent()
      })
      if (anchor !== null && caret === null && anchor.type === 'element' && anchor.key === paragraph.getKey()) {
        caret = text.length
      }
    })
  return { text, caret }
}

// $locate finds the plain text node and the offset inside it at a
// projection offset. A trigger always starts in one.
function $locate(offset: number): { node: TextNode; offset: number } | null {
  let position = 0
  for (const [index, paragraph] of $getRoot().getChildren().entries()) {
    if (index > 0) {
      position += 1
    }
    if (!$isElementNode(paragraph)) {
      continue
    }
    for (const child of paragraph.getChildren()) {
      const size = $isChipNode(child) || $isLineBreakNode(child) ? 1 : child.getTextContentSize()
      if ($isTextNode(child) && !$isChipNode(child) && offset >= position && offset < position + size) {
        return { node: child, offset: offset - position }
      }
      position += size
    }
  }
  return null
}

// $replaceTrigger swaps the typed trigger (the trigger character and its
// query) for a chip followed by a space, or removes it when part is null.
// The span never crosses a chip or a blank (the detector stops at both),
// so it lies inside one text node. It reports false when the span is gone,
// which happens when the draft changed under an open menu.
export function $replaceTrigger(hit: TriggerHit, part: DraftPart | null): boolean {
  const located = $locate(hit.start)
  if (located === null) {
    return false
  }
  const length = hit.end - hit.start
  const target = located.offset === 0 ? located.node : located.node.splitText(located.offset)[1]
  if (target === undefined) {
    return false
  }
  const span = length < target.getTextContentSize() ? target.splitText(length)[0] : target
  if (part === null || part.kind === 'text') {
    span.spliceText(0, span.getTextContentSize(), '', true)
    return true
  }
  const chip = $createChipNode(part)
  span.replace(chip)
  // A blank already after the chip serves as its separator.
  const next = chip.getNextSibling()
  if ($isTextNode(next) && !$isChipNode(next) && /^\s/.test(next.getTextContent())) {
    next.select(1, 1)
    return true
  }
  const space = $createTextNode(' ')
  chip.insertAfter(space)
  space.select(1, 1)
  return true
}
```

The replacement test above expects `' and more'` after the chip: the
draft held a blank there already, so no second one is added.

- [ ] **Step 5: Run the pure tests and verify they pass**

Run: `cd web && npx vitest run src/composer/triggers; cd ..`
Expected: every detect, menu and projection test passes.

- [ ] **Step 6: Write the menu keys, the hook and the menu**

`web/src/composer/triggers/menuKeys.ts`:

```ts
import { mergeRegister } from '@lexical/utils'
import {
  COMMAND_PRIORITY_CRITICAL,
  KEY_ARROW_DOWN_COMMAND,
  KEY_ARROW_UP_COMMAND,
  KEY_ENTER_COMMAND,
  KEY_ESCAPE_COMMAND,
  KEY_TAB_COMMAND,
  type LexicalEditor,
} from 'lexical'

export interface MenuKeys {
  isOpen(): boolean
  move(dir: 1 | -1): void
  pick(): void
  close(): void
}

// registerMenuKeys gives an open menu the arrows, Enter, Tab and Escape at
// critical priority, ahead of submit and recall. An Enter with nothing
// ready to pick is still swallowed: it must not send "/comp" half typed.
// The pick runs after the key's update, because it edits the editor.
export function registerMenuKeys(editor: LexicalEditor, keys: MenuKeys): () => void {
  const take = (event: KeyboardEvent | null, run: () => void): boolean => {
    if (!keys.isOpen()) {
      return false
    }
    event?.preventDefault()
    queueMicrotask(run)
    return true
  }
  return mergeRegister(
    editor.registerCommand(KEY_ARROW_DOWN_COMMAND, (event) => take(event, () => keys.move(1)), COMMAND_PRIORITY_CRITICAL),
    editor.registerCommand(KEY_ARROW_UP_COMMAND, (event) => take(event, () => keys.move(-1)), COMMAND_PRIORITY_CRITICAL),
    editor.registerCommand(KEY_ENTER_COMMAND, (event) => take(event, keys.pick), COMMAND_PRIORITY_CRITICAL),
    editor.registerCommand(KEY_TAB_COMMAND, (event) => take(event, keys.pick), COMMAND_PRIORITY_CRITICAL),
    editor.registerCommand(KEY_ESCAPE_COMMAND, (event) => take(event, keys.close), COMMAND_PRIORITY_CRITICAL),
  )
}
```

`web/src/composer/triggers/useTriggerMenu.ts`:

```ts
import { useCallback, useRef, useState } from 'react'

import { menuClosed, menuReduce, type MenuEvent, type MenuState } from './menu'
import type { TriggerHit, TriggerSource } from './types'

function sameHit(a: TriggerHit | null, b: TriggerHit | null): boolean {
  return a !== null && b !== null && a.trigger === b.trigger && a.start === b.start && a.query === b.query
}

// useTriggerMenu runs the reducer for one composer and fetches each open
// group. The reducer's own generation drops an answer that arrives after
// the query moved on, so no request needs cancelling.
export function useTriggerMenu(sources: readonly TriggerSource[]) {
  const [state, setState] = useState<MenuState>(menuClosed)
  const current = useRef(state)
  const sourcesRef = useRef(sources)
  sourcesRef.current = sources

  const apply = useCallback((event: MenuEvent) => {
    const next = menuReduce(current.current, event)
    if (next !== current.current) {
      current.current = next
      setState(next)
    }
    return next
  }, [])

  const onHit = useCallback(
    (hit: TriggerHit | null) => {
      const previous = current.current
      if (hit === null) {
        apply({ type: 'close' })
        return
      }
      if (previous.open && sameHit(previous.hit, hit)) {
        return
      }
      const matching = sourcesRef.current.filter((source) => source.trigger === hit.trigger)
      if (matching.length === 0) {
        apply({ type: 'close' })
        return
      }
      const reopen = !previous.open || previous.hit?.trigger !== hit.trigger || previous.hit.start !== hit.start
      const next = apply(
        reopen
          ? { type: 'open', hit, sources: matching.map((source) => ({ name: source.name, title: source.title })) }
          : { type: 'refine', hit },
      )
      for (const source of matching) {
        source
          .fetch(hit.query)
          .then((items) => apply({ type: 'settled', generation: next.generation, source: source.name, items }))
          .catch(() => apply({ type: 'failed', generation: next.generation, source: source.name }))
      }
    },
    [apply],
  )

  return {
    state,
    stateRef: current,
    onHit,
    move: useCallback((dir: 1 | -1) => apply({ type: 'move', dir }), [apply]),
    hover: useCallback((source: string, index: number) => apply({ type: 'hover', source, index }), [apply]),
    close: useCallback(() => apply({ type: 'close' }), [apply]),
  }
}
```

`web/src/composer/triggers/TriggerMenu.tsx`:

```tsx
import { clsx } from 'clsx'

import type { MenuState } from './menu'
import { optionId, type MenuItem } from './types'
import styles from './TriggerMenu.module.css'

// triggerMenuMarker is the budget check's marker for this lazy chunk.
export const triggerMenuMarker = 'crush-lazy:trigger-menu'

export interface TriggerMenuProps {
  id: string
  state: MenuState
  onHover(source: string, index: number): void
  onPick(item: MenuItem): void
}

// TriggerMenu is the open / or @ menu over the editor. The focus stays in
// the editor the whole time: the options are pointed at with
// aria-activedescendant, and a pointer press never takes the focus.
export default function TriggerMenu({ id, state, onHover, onPick }: TriggerMenuProps) {
  if (!state.open) {
    return null
  }
  return (
    <div className={styles.menu} data-lazy={triggerMenuMarker}>
      <div role="listbox" id={id} aria-label={state.hit?.trigger === '@' ? 'Files' : 'Commands'} className={styles.viewport}>
        {state.groups.map((group) => (
          <div role="group" key={group.source} aria-label={group.title}>
            <div className={styles.sectionTitle} aria-hidden="true">
              {group.title}
            </div>
            {group.items.map((item, index) => {
              const active = state.highlight?.source === group.source && state.highlight.index === index
              return (
                <div
                  key={item.id}
                  id={optionId(id, group.source, index)}
                  role="option"
                  aria-selected={active}
                  aria-disabled={group.status === 'pending' ? true : undefined}
                  className={clsx(styles.item, active && styles.active)}
                  onPointerMove={() => onHover(group.source, index)}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => (group.status === 'ready' ? onPick(item) : undefined)}
                >
                  <span className={styles.itemName}>{item.label}</span>
                  {item.detail !== '' ? <span className={styles.itemDetail}>{item.detail}</span> : null}
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}
```

`web/src/composer/triggers/TriggerMenu.module.css`:

```css
/*
 * Adapted from DeepSeek Harness
 * packages/client/ui-input-trigger/src/client/MenuView.module.css at
 * 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT, see
 * web/THIRD_PARTY_NOTICES.md). Changed: the inline max-height clamp,
 * the overflow hint, the icon and alias columns and the scrollbar
 * rebinding are gone; the surface is a bordered layer instead of an
 * elevation shadow; the detail ink is pinned for AA.
 */
.menu {
  --menu-detail-fg: var(--dsw-alias-label-tertiary);
  position: absolute;
  right: 0;
  bottom: calc(100% + 4px);
  left: 0;
  z-index: 100;
  box-sizing: border-box;
  max-height: 320px;
  overflow: hidden;
  padding: 4px;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-specific-menu);
}

.viewport {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow-y: auto;
}

.sectionTitle {
  min-height: 23px;
  padding: 5px 8px 2px;
  color: var(--menu-detail-fg);
  font-size: 11px;
  font-weight: 500;
  line-height: 16px;
}

.item {
  display: flex;
  gap: 8px;
  align-items: center;
  min-height: 34px;
  padding: 6px 8px;
  border-radius: var(--dsw-radius-md);
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 20px;
  cursor: pointer;
}

.item.active {
  background: var(--dsw-alias-interactive-bg-hover);
}

.itemName {
  flex: none;
  max-width: 50%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.itemDetail {
  min-width: 0;
  overflow: hidden;
  color: var(--menu-detail-fg);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
```

In `web/src/composer/editor/extras.ts`, `registerExtras` takes the
handlers and registers the trigger listener and the menu keys with the
history:

```ts
import { registerMenuKeys, type MenuKeys } from '../triggers/menuKeys'
import { detectTrigger } from '../triggers/detect'
import { $projectText } from '../triggers/projection'
import type { TriggerHit } from '../triggers/types'

export interface ExtrasHandlers {
  onTrigger(hit: TriggerHit | null): void
  menu: MenuKeys
}

export function registerExtras(editor: LexicalEditor, handlers: ExtrasHandlers): () => void {
  editor.getRootElement()?.setAttribute('data-extras', extrasMarker)
  return mergeRegister(
    registerHistory(editor, createEmptyHistoryState(), historyMergeDelay),
    registerMenuKeys(editor, handlers.menu),
    // Every update re-reads the trigger at the caret; the menu hook drops
    // an unchanged hit, so a caret blink costs one scan of the draft.
    editor.registerUpdateListener(({ editorState }) => {
      const { text, caret } = editorState.read($projectText)
      handlers.onTrigger(caret === null ? null : detectTrigger(text, caret))
    }),
    () => {
      editor.getRootElement()?.removeAttribute('data-extras')
    },
  )
}
```

- [ ] **Step 7: Put the menu in the composer**

In `web/src/composer/Composer.tsx`:

- add to `ComposerProps`:

```ts
  // sources are the / and @ groups; none means no menu ever opens.
  sources?: readonly TriggerSource[]
  // onPick acts on a picked item; editor swaps the typed trigger.
  onPick?(pick: ComposerPick, editor: PickEditor): void
```

- create the menu and its handlers, and pass them to the extras import:

```tsx
const TriggerMenu = lazy(() => import('./triggers/TriggerMenu'))
const noSources: readonly TriggerSource[] = []
```

```tsx
  const menu = useTriggerMenu(sources ?? noSources)
  const menuId = useId()
  const onPickRef = useRef(onPick)
  onPickRef.current = onPick

  const pickItem = useCallback(
    (item: MenuItem) => {
      const hit = menu.stateRef.current.hit
      menu.close()
      if (hit === null) {
        return
      }
      onPickRef.current?.(item.pick, {
        replace: (part) => editor.update(() => void $replaceTrigger(hit, part), { discrete: true }),
      })
    },
    [editor, menu],
  )

  const menuKeys = useMemo<MenuKeys>(
    () => ({
      isOpen: () => menu.stateRef.current.open,
      move: menu.move,
      pick: () => {
        const item = highlighted(menu.stateRef.current)
        if (item !== null) {
          pickItem(item)
        }
      },
      close: menu.close,
    }),
    [menu, pickItem],
  )
```

  and in the extras effect call
  `registerExtras(editor, { onTrigger: menu.onHit, menu: menuKeys })`
  with `menu.onHit` and `menuKeys` in its dependency list;
- render the menu inside the card, before the editor wrap (the card is
  already `position: relative`):

```tsx
        <Suspense fallback={null}>
          {menu.state.open ? (
            <TriggerMenu id={menuId} state={menu.state} onHover={menu.hover} onPick={pickItem} />
          ) : null}
        </Suspense>
```

- give the textbox the combobox wiring a textbox may carry:

```tsx
            aria-autocomplete="list"
            aria-controls={menu.state.open ? menuId : undefined}
            aria-activedescendant={activeOption}
```

  where `activeOption` is
  `menu.state.open && menu.state.highlight !== null ? optionId(menuId, menu.state.highlight.source, menu.state.highlight.index) : undefined`.
  Nothing in `Composer.tsx` imports `TriggerMenu.tsx` statically: a
  static import would pull the lazy chunk into first paint.

(imports: `lazy`, `Suspense`, `useCallback`, `useMemo` from React;
`useTriggerMenu`; `highlighted`; `$replaceTrigger`; `type MenuKeys`;
`type ComposerPick`, `type MenuItem`, `type PickEditor`,
`type TriggerSource`, `optionId` from `./triggers/types`.)

Append to `describe('Composer', …)` in
`web/src/composer/Composer.test.tsx`:

```tsx
  const noteSource = {
    name: 'actions',
    title: 'Crush',
    trigger: '/' as const,
    fetch: async (query: string) =>
      ['note', 'export']
        .filter((id) => id.startsWith(query))
        .map((id) => ({ id, label: `/${id}`, detail: '', pick: { kind: 'action' as const, action: id as 'note' } })),
  }

  async function openMenu(text: string) {
    await waitFor(() => expect(box()).toHaveAttribute('data-extras'))
    typeText(box(), text)
    return screen.findByRole('listbox', { name: 'Commands' })
  }

  it('opens the / menu, moves through it and picks with Enter without sending', async () => {
    const onPick = vi.fn()
    const onSubmit = vi.fn(async () => true)
    render(<Composer {...props({ sources: [noteSource], onPick, onSubmit })} />)
    const list = await openMenu('/')
    expect(within(list).getAllByRole('option').map((option) => option.textContent)).toEqual(['/note', '/export'])
    expect(box()).toHaveAttribute('aria-activedescendant', within(list).getAllByRole('option')[0].id)
    pressKey(box(), 'ArrowDown')
    await act(async () => undefined)
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(onPick).toHaveBeenCalledWith({ kind: 'action', action: 'export' }, expect.anything())
    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('closes the menu on Escape and when nothing matches', async () => {
    render(<Composer {...props({ sources: [noteSource] })} />)
    await openMenu('/n')
    pressKey(box(), 'Escape')
    await act(async () => undefined)
    expect(screen.queryByRole('listbox')).toBeNull()
    typeText(box(), 'zz')
    await act(async () => undefined)
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('lets a pick swap the typed trigger for a chip', async () => {
    render(
      <Composer
        {...props({
          sources: [noteSource],
          onPick: (_pick, editor) => editor.replace({ kind: 'command', id: 'note', label: '/note' }),
        })}
      />,
    )
    await openMenu('/no')
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(readDraft(editorIn(box())).parts[0]).toEqual({ kind: 'command', id: 'note', label: '/note' })
  })
```

(add `within` to the Testing Library import.)

Append to `web/src/theme/composerColors.test.ts`:

```ts
import menuCss from '../composer/triggers/TriggerMenu.module.css?raw'

describe('trigger menu colours', () => {
  it('keeps the detail ink at 4.5:1 on the menu in both themes', () => {
    const local = vars(menuCss, 'light')
    for (const sheet of [light, dark]) {
      expect(below(sheet, local, [['menu-detail-fg', 'var(--dsw-specific-menu)']])).toEqual([])
    }
  })
})
```

In `web/scripts/budget.mjs`, add to `lazyMarkers`:

```js
  { name: 'Trigger menu', text: 'crush-lazy:trigger-menu' },
```

Append to the DSH list in `web/THIRD_PARTY_NOTICES.md`:

```md
- `web/src/composer/triggers/detect.ts`
  (`packages/client/ui-input-trigger/src/core/detect.ts`).
- `web/src/composer/triggers/menu.ts`
  (`packages/client/ui-input-trigger/src/core/menu.ts`).
- `web/src/composer/triggers/TriggerMenu.module.css`
  (`packages/client/ui-input-trigger/src/client/MenuView.module.css`).
```

- [ ] **Step 8: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/composer src/theme && npm run typecheck; cd ..`
Expected: every test passes.

- [ ] **Step 9: Build, check the budget and commit**

Run: `cd web && npm run build && npm run budget; cd ..`
Expected: `Composer extras: lazy` and `Trigger menu: lazy`, each in a
chunk that is not first paint.

```bash
git add web/src web/scripts/budget.mjs web/THIRD_PARTY_NOTICES.md internal/web/dist
git commit -m "feat(web): detect / and @ triggers and draw their menu"
```

---
## Task 11: `/` commands, skills and MCP prompts

The `/` menu's first three groups, each from a route that exists:
custom commands (`GET /api/commands`, the `custom` kind; the `skill`
kind is listed by the skills group instead, by skill name, which the
attach route takes), skills (`GET /api/skills`, enabled only) and MCP
prompts (`GET /api/mcp/prompts`).

A pick does what the TUI does for the same entry:

- A skill becomes a chip. On send, each skill chip is read with
  `POST /api/skills/{name}/attach` and travels as a Markdown attachment,
  the way the TUI's palette attaches a skill to its editor.
- A custom command or an MCP prompt runs (`POST /api/commands/run`,
  `POST /api/mcp/prompts/run`), which starts a turn in the session. One
  with arguments first opens an argument form over the editor, the
  browser's version of the TUI's argument dialog; required arguments are
  enforced there and again by the gateway.

**Files:**
- Create: `web/src/composer/sources/slash.ts`, `slash.test.ts`
- Create: `web/src/composer/picks.ts`, `picks.test.ts`
- Create: `web/src/composer/ArgsForm.tsx`, `ArgsForm.test.tsx`
- Modify: `web/src/composer/ComposerContainer.tsx` (sources, `onPick`,
  the argument form, skill attachments on send),
  `ComposerContainer.test.tsx`
- Modify: `web/src/composer/Composer.module.css` (`.cardAbove`,
  `.fields`, `.field`, `.fieldHint`, `.fieldError`, `.actions`)

**Interfaces:**
- Consumes: `ComposerApi` and its types (Task 5); `TriggerSource`,
  `MenuItem`, `ComposerPick`, `PickEditor` (Task 10); `draftSkills`
  (Task 7); `ComposerProps.sources`, `onPick`, `above` (Tasks 8, 10);
  `Toasts`, `errorText` (Task 6).
- Produces:
  - `commandSource(api: ComposerApi): TriggerSource`,
    `skillSource(api: ComposerApi): TriggerSource`,
    `mcpPromptSource(api: ComposerApi): TriggerSource`,
    `maxMenuItems = 50`, `matches(query: string, ...fields: string[]): boolean`
    (`sources/slash.ts`)
  - `interface ArgsRequest { title: string; args: CommandArgument[]; run(values: Record<string, string>): Promise<void> }`
  - `interface PickDeps { api: ComposerApi; ensureSession(): Promise<string>; toasts: Toasts; askArgs(request: ArgsRequest): void }`
  - `handlePick(pick: ComposerPick, editor: PickEditor, deps: PickDeps): void`
  - `skillFiles(api: ComposerApi, names: string[]): Promise<File[]>`
    (`picks.ts`)
  - `ArgsForm({ request, onDone }: { request: ArgsRequest; onDone(): void })`

- [ ] **Step 1: Write the failing tests**

`web/src/composer/sources/slash.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest'

import type { ComposerApi } from '../api'
import { commandSource, mcpPromptSource, skillSource } from './slash'

function api(overrides: Partial<ComposerApi>): ComposerApi {
  return overrides as ComposerApi
}

describe('the / sources', () => {
  it('lists the custom commands that match, never the skill kind', async () => {
    const listCommands = vi.fn(async () => [
      { id: 'user:fix', title: 'user:fix', description: '', kind: 'custom', args: [{ id: 'FILE', title: 'File', description: '', required: true }] },
      { id: 'project:hello', title: 'project:hello', description: 'Say hello', kind: 'custom', args: [] },
      { id: 'user:go-tests', title: 'user:go-tests', description: 'Run them', kind: 'skill', args: [] },
    ])
    const source = commandSource(api({ listCommands }))
    expect((await source.fetch('')).map((item) => item.label)).toEqual(['/user:fix', '/project:hello'])
    expect((await source.fetch('HELLO')).map((item) => item.detail)).toEqual(['Say hello'])
    expect((await source.fetch('fix'))[0].detail).toBe('File')
    expect(listCommands).toHaveBeenCalledTimes(1)
  })

  it('lists the enabled skills by name', async () => {
    const source = skillSource(
      api({
        listSkills: async () => [
          { name: 'go-tests', description: 'Run the Go tests', disabled: false },
          { name: 'old', description: '', disabled: true },
        ],
      }),
    )
    expect(await source.fetch('go')).toEqual([
      { id: 'skill:go-tests', label: '/go-tests', detail: 'Run the Go tests', pick: { kind: 'skill', name: 'go-tests' } },
    ])
  })

  it('names an MCP prompt by its server', async () => {
    const prompt = { id: 'github:triage', client_id: 'github', prompt_id: 'triage', title: 'Triage an issue', description: 'Sort it', args: [] }
    const source = mcpPromptSource(api({ listMcpPrompts: async () => [prompt] }))
    expect(await source.fetch('tri')).toEqual([
      { id: 'mcp:github:triage', label: '/github:triage', detail: 'Triage an issue', pick: { kind: 'mcp', prompt } },
    ])
  })

  it('loads a list again after a failed load', async () => {
    const listSkills = vi
      .fn<ComposerApi['listSkills']>()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValue([{ name: 'go-tests', description: '', disabled: false }])
    const source = skillSource(api({ listSkills }))
    await expect(source.fetch('')).rejects.toThrow('down')
    expect(await source.fetch('')).toHaveLength(1)
  })
})
```

`web/src/composer/picks.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest'

import { createToasts } from '../app/toasts'
import type { ComposerApi } from './api'
import { handlePick, skillFiles, type PickDeps } from './picks'

function deps(api: Partial<ComposerApi>, askArgs = vi.fn()): PickDeps {
  return { api: api as ComposerApi, ensureSession: async () => 's1', toasts: createToasts(), askArgs }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('handlePick', () => {
  it('turns a skill into a chip', () => {
    const editor = { replace: vi.fn() }
    handlePick({ kind: 'skill', name: 'go-tests' }, editor, deps({}))
    expect(editor.replace).toHaveBeenCalledWith({ kind: 'skill', name: 'go-tests' })
  })

  it('runs a command with no arguments at once and clears the trigger', async () => {
    const runCommand = vi.fn(async () => undefined)
    const editor = { replace: vi.fn() }
    handlePick({ kind: 'command', command: { id: 'project:hello', title: 'project:hello', description: '', kind: 'custom', args: [] } }, editor, deps({ runCommand }))
    await flush()
    expect(editor.replace).toHaveBeenCalledWith(null)
    expect(runCommand).toHaveBeenCalledWith('s1', 'project:hello', {})
  })

  it('asks for the arguments of one that has them, then runs it', async () => {
    const runMcpPrompt = vi.fn(async () => undefined)
    const askArgs = vi.fn()
    const prompt = { id: 'gh:t', client_id: 'gh', prompt_id: 't', title: 'Triage', description: '', args: [{ id: 'topic', title: 'Topic', description: '', required: true }] }
    handlePick({ kind: 'mcp', prompt }, { replace: vi.fn() }, deps({ runMcpPrompt }, askArgs))
    expect(askArgs).toHaveBeenCalledWith(expect.objectContaining({ title: '/gh:t', args: prompt.args }))
    await askArgs.mock.calls[0][0].run({ topic: 'parser' })
    expect(runMcpPrompt).toHaveBeenCalledWith('s1', prompt, { topic: 'parser' })
  })

  it('toasts a command the gateway refused', async () => {
    const d = deps({ runCommand: vi.fn(async () => Promise.reject(new Error('x'))) })
    handlePick({ kind: 'command', command: { id: 'a', title: 'a', description: '', kind: 'custom', args: [] } }, { replace: vi.fn() }, d)
    await flush()
    expect(d.toasts.get()[0]?.tone).toBe('error')
  })
})

describe('skillFiles', () => {
  it('reads each skill as a Markdown file', async () => {
    const files = await skillFiles({ attachSkill: async (name: string) => ({ name: `${name}.md`, mime_type: 'text/markdown', content: '# Go tests' }) } as ComposerApi, ['go-tests'])
    expect(files[0].name).toBe('go-tests.md')
    expect(files[0].type).toBe('text/markdown')
    expect(await files[0].text()).toBe('# Go tests')
  })
})
```

`web/src/composer/ArgsForm.test.tsx`:

```tsx
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import ArgsForm from './ArgsForm'

const request = (run = vi.fn(async () => undefined)) => ({
  title: '/user:fix',
  args: [
    { id: 'FILE', title: 'File', description: 'The file to fix', required: true },
    { id: 'NOTE', title: 'Note', description: '', required: false },
  ],
  run,
})

describe('ArgsForm', () => {
  it('names its fields, focuses the first and runs with the values', async () => {
    const run = vi.fn(async () => undefined)
    const onDone = vi.fn()
    render(<ArgsForm request={request(run)} onDone={onDone} />)
    expect(screen.getByRole('form', { name: 'Arguments for /user:fix' })).toBeInTheDocument()
    const file = screen.getByRole('textbox', { name: 'File (required)' })
    expect(file).toHaveFocus()
    expect(file).toHaveAccessibleDescription('The file to fix')
    await userEvent.type(file, 'parser.go')
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(run).toHaveBeenCalledWith({ FILE: 'parser.go', NOTE: '' })
    expect(onDone).toHaveBeenCalled()
  })

  it('refuses a blank required argument', async () => {
    const run = vi.fn(async () => undefined)
    render(<ArgsForm request={request(run)} onDone={vi.fn()} />)
    await userEvent.type(screen.getByRole('textbox', { name: 'File (required)' }), '   ')
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(run).not.toHaveBeenCalled()
    expect(screen.getByText('File is required')).toBeInTheDocument()
  })

  it('cancels on Escape', async () => {
    const onDone = vi.fn()
    render(<ArgsForm request={request()} onDone={onDone} />)
    await userEvent.keyboard('{Escape}')
    expect(onDone).toHaveBeenCalled()
  })
})
```

Append to `describe('ComposerContainer', …)` in
`web/src/composer/ComposerContainer.test.tsx`:

```tsx
  it('attaches a skill chip as Markdown when the prompt is sent', async () => {
    const { client, store, calls } = setup({
      'POST /api/skills/go-tests/attach': new Response(
        JSON.stringify({ attachment: { name: 'go-tests.md', mime_type: 'text/markdown', content: '# Go tests' } }),
        { status: 200 },
      ),
    })
    const storage = memoryStorage({ 'crush.drafts': JSON.stringify({ s1: [{ kind: 'skill', name: 'go-tests' }, { kind: 'text', text: ' run them' }] }) })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />)
    pressKey(screen.getByRole('textbox', { name: 'Message' }), 'Enter')
    await waitFor(() => expect(calls.some((call) => call.path === '/api/sessions/s1/prompt')).toBe(true))
    const form = calls.find((call) => call.path === '/api/sessions/s1/prompt')?.body as FormData
    expect(form.get('prompt')).toBe('run them')
    expect((form.getAll('attachments')[0] as File).name).toBe('go-tests.md')
  })
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/composer; cd ..`
Expected: FAIL: `Failed to resolve import "./slash"`, `"./picks"`,
`"./ArgsForm"`, and the skill case posts no attachment.

- [ ] **Step 3: Write the sources**

`web/src/composer/sources/slash.ts`:

```ts
import type { ComposerApi } from '../api'
import type { MenuItem, TriggerSource } from '../triggers/types'

// maxMenuItems bounds one group: a catalog of hundreds of prompts must not
// become a menu of hundreds of rows.
export const maxMenuItems = 50

export function matches(query: string, ...fields: string[]): boolean {
  const needle = query.toLowerCase()
  return fields.some((field) => field.toLowerCase().includes(needle))
}

// cached loads a list once per composer, and again after a failed load.
// A composer lives as long as its session is open, so a command added in
// the config shows after a session switch.
function cached<T>(load: () => Promise<T[]>): () => Promise<T[]> {
  let pending: Promise<T[]> | null = null
  return () => {
    if (pending === null) {
      pending = load().catch((cause: unknown) => {
        pending = null
        throw cause
      })
    }
    return pending
  }
}

export function commandSource(api: ComposerApi): TriggerSource {
  const list = cached(() => api.listCommands())
  return {
    name: 'commands',
    title: 'Commands',
    trigger: '/',
    fetch: async (query) =>
      (await list())
        .filter((command) => command.kind === 'custom' && matches(query, command.title, command.description))
        .slice(0, maxMenuItems)
        .map(
          (command): MenuItem => ({
            id: `command:${command.id}`,
            label: `/${command.title}`,
            detail: command.description !== '' ? command.description : command.args.map((arg) => arg.title).join(', '),
            pick: { kind: 'command', command },
          }),
        ),
  }
}

export function skillSource(api: ComposerApi): TriggerSource {
  const list = cached(() => api.listSkills())
  return {
    name: 'skills',
    title: 'Skills',
    trigger: '/',
    fetch: async (query) =>
      (await list())
        .filter((skill) => !skill.disabled && matches(query, skill.name, skill.description))
        .slice(0, maxMenuItems)
        .map(
          (skill): MenuItem => ({
            id: `skill:${skill.name}`,
            label: `/${skill.name}`,
            detail: skill.description,
            pick: { kind: 'skill', name: skill.name },
          }),
        ),
  }
}

export function mcpPromptSource(api: ComposerApi): TriggerSource {
  const list = cached(() => api.listMcpPrompts())
  return {
    name: 'mcp',
    title: 'MCP prompts',
    trigger: '/',
    fetch: async (query) =>
      (await list())
        .filter((prompt) => matches(query, prompt.client_id, prompt.prompt_id, prompt.title))
        .slice(0, maxMenuItems)
        .map(
          (prompt): MenuItem => ({
            id: `mcp:${prompt.id}`,
            label: `/${prompt.client_id}:${prompt.prompt_id}`,
            detail: prompt.title,
            pick: { kind: 'mcp', prompt },
          }),
        ),
  }
}
```

- [ ] **Step 4: Write the pick handler and the argument form**

`web/src/composer/picks.ts`:

```ts
import { errorText, type Toasts } from '../app/toasts'
import type { CommandArgument, ComposerApi } from './api'
import type { ComposerPick, PickEditor } from './triggers/types'

// ArgsRequest asks the argument form for a command's values, and runs it
// with them.
export interface ArgsRequest {
  title: string
  args: CommandArgument[]
  run(values: Record<string, string>): Promise<void>
}

export interface PickDeps {
  api: ComposerApi
  // ensureSession answers the open session, creating one when none is.
  ensureSession(): Promise<string>
  toasts: Toasts
  askArgs(request: ArgsRequest): void
}

// runOrAsk runs a command at once, or asks for its arguments first. A
// refusal is a toast: the gateway's sentence names the missing argument.
function runOrAsk(deps: PickDeps, title: string, args: CommandArgument[], run: (sessionId: string, values: Record<string, string>) => Promise<void>) {
  const go = async (values: Record<string, string>) => {
    try {
      await run(await deps.ensureSession(), values)
    } catch (cause) {
      deps.toasts.push('error', errorText(cause))
    }
  }
  if (args.length === 0) {
    void go({})
    return
  }
  deps.askArgs({ title, args, run: go })
}

// handlePick does what a picked / or @ item asks for.
export function handlePick(pick: ComposerPick, editor: PickEditor, deps: PickDeps): void {
  switch (pick.kind) {
    case 'skill':
      editor.replace({ kind: 'skill', name: pick.name })
      return
    case 'mention':
      editor.replace({ kind: 'mention', path: pick.path })
      return
    case 'command':
      editor.replace(null)
      runOrAsk(deps, `/${pick.command.title}`, pick.command.args, (sessionId, values) =>
        deps.api.runCommand(sessionId, pick.command.id, values),
      )
      return
    case 'mcp':
      editor.replace(null)
      runOrAsk(deps, `/${pick.prompt.client_id}:${pick.prompt.prompt_id}`, pick.prompt.args, (sessionId, values) =>
        deps.api.runMcpPrompt(sessionId, pick.prompt, values),
      )
      return
    case 'action':
      // The Crush actions arrive with their source in Task 12.
      return
  }
}

// skillFiles reads each skill chip as the Markdown file the agent gets,
// the same content the TUI attaches.
export async function skillFiles(api: ComposerApi, names: string[]): Promise<File[]> {
  return Promise.all(
    names.map(async (name) => {
      const attachment = await api.attachSkill(name)
      const fileName = attachment.name.endsWith('.md') ? attachment.name : `${attachment.name}.md`
      return new File([attachment.content], fileName, { type: attachment.mime_type })
    }),
  )
}
```

`web/src/composer/ArgsForm.tsx`:

```tsx
import { useId, useState, type FormEvent, type KeyboardEvent } from 'react'

import type { ArgsRequest } from './picks'
import styles from './Composer.module.css'

export interface ArgsFormProps {
  request: ArgsRequest
  onDone(): void
}

// maxArgumentChars matches the gateway's 64 KiB argument cap closely
// enough for a text field; the gateway's own check is the real one.
const maxArgumentChars = 64 * 1024

// ArgsForm asks for a command's arguments over the editor, the browser's
// form of the TUI's argument dialog. Escape cancels; Run checks the
// required fields before it sends anything.
export default function ArgsForm({ request, onDone }: ArgsFormProps) {
  const id = useId()
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(request.args.map((arg) => [arg.id, ''])),
  )
  const [missing, setMissing] = useState<string | null>(null)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const blank = request.args.find((arg) => arg.required && (values[arg.id] ?? '').trim() === '')
    if (blank !== undefined) {
      setMissing(blank.id)
      document.getElementById(`${id}-${blank.id}`)?.focus()
      return
    }
    onDone()
    void request.run(values)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      onDone()
    }
  }

  return (
    <form className={styles.cardAbove} aria-label={`Arguments for ${request.title}`} onSubmit={submit} onKeyDown={onKeyDown}>
      <div className={styles.fields}>
        {request.args.map((arg, index) => {
          const fieldId = `${id}-${arg.id}`
          const hintId = arg.description !== '' ? `${fieldId}-hint` : undefined
          const errorId = missing === arg.id ? `${fieldId}-error` : undefined
          return (
            <div key={arg.id} className={styles.field}>
              <label htmlFor={fieldId}>
                {arg.title}
                {arg.required ? ' (required)' : ''}
              </label>
              <input
                id={fieldId}
                value={values[arg.id] ?? ''}
                maxLength={maxArgumentChars}
                aria-describedby={[hintId, errorId].filter(Boolean).join(' ') || undefined}
                aria-invalid={errorId !== undefined ? true : undefined}
                // The first field takes the focus so the form reads as the
                // next step of the pick.
                autoFocus={index === 0}
                onChange={(event) => setValues((current) => ({ ...current, [arg.id]: event.target.value }))}
              />
              {hintId !== undefined ? (
                <span id={hintId} className={styles.fieldHint}>
                  {arg.description}
                </span>
              ) : null}
              {errorId !== undefined ? (
                <span id={errorId} className={styles.fieldError}>
                  {arg.title} is required
                </span>
              ) : null}
            </div>
          )
        })}
      </div>
      <div className={styles.actions}>
        <button type="submit" className={styles.send}>
          Run
        </button>
        <button type="button" className={styles.stop} onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  )
}
```

The label sits beside the input, not around it, so the accessible name
of a field is the label text alone (`File (required)`) and the hint is
its description. `aria-describedby` lists the hint, and the
error once there is one; the "refuses" test reads the error by text.

Append to `web/src/composer/Composer.module.css`:

```css
.cardAbove {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-layer-1);
  font-size: 13px;
}

.fields {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.field input {
  padding: 4px 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font: inherit;
}

.fieldHint {
  color: var(--hint-fg);
  font-size: 12px;
}

.fieldError {
  color: var(--dsw-alias-state-error-primary);
  font-size: 12px;
}

.actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}
```

- [ ] **Step 5: Wire the sources, the picks and the skills into the container**

In `web/src/composer/ComposerContainer.tsx`:

```tsx
  const sources = useMemo(() => [commandSource(api), skillSource(api), mcpPromptSource(api)], [api])
  const [argsRequest, setArgsRequest] = useState<ArgsRequest | null>(null)

  // opened records a session a pick or a send had to create: the tab opens
  // it, and the new session's composer starts with a clean draft.
  const ensureOpenSession = useCallback(async () => {
    if (sessionId !== null) {
      return sessionId
    }
    const id = await api.createSession()
    saveDraft(storage, null, emptyDraft)
    store.selectSession(id)
    return id
  }, [api, sessionId, storage, store])

  const onPick = useCallback(
    (pick: ComposerPick, editor: PickEditor) =>
      handlePick(pick, editor, { api, ensureSession: ensureOpenSession, toasts, askArgs: setArgsRequest }),
    [api, ensureOpenSession, toasts],
  )
```

`onSubmit` uses `ensureOpenSession` (drop the old `ensureSession` and the
`sessionId === null` branch after the send, which `ensureOpenSession`
now covers) and adds the skill files:

```tsx
        const id = await ensureOpenSession()
        const skills = await skillFiles(api, draftSkills(draft))
        await api.sendPrompt(id, { text: draftText(draft), files: [...files, ...skills], mentions: draftMentions(draft) })
        return true
```

and the composer gets the new props:

```tsx
      sources={sources}
      onPick={onPick}
      above={argsRequest !== null ? <ArgsForm request={argsRequest} onDone={() => setArgsRequest(null)} /> : null}
```

(imports: `useState`; the three sources; `handlePick`, `skillFiles`,
`type ArgsRequest`; `ArgsForm`; `draftSkills`; `type ComposerPick`,
`type PickEditor`.)

- [ ] **Step 6: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/composer && npm run typecheck; cd ..`
Expected: every composer test passes, the "creates a session first" case
included (it now runs through `ensureOpenSession`).

- [ ] **Step 7: Rebuild and commit**

```bash
cd web && npm run build && npm run budget && cd ..
git add web/src internal/web/dist
git commit -m "feat(web): offer commands, skills and MCP prompts in the / menu"
```

---
## Task 12: The Crush actions, the goal strip and the side answer

The `/` menu's Crush group: compact, export, goal, loop, note and side
question, each on the route the gateway already has (see the table at
the top). Two pick at once (`/compact`, `/export`); four take the text
that follows them, so the pick puts a leading command chip in the
editor and Enter dispatches the rest of the draft to the action instead
of sending it as a prompt (`/note buy milk`, `/ask how does the lexer
work?`, `/goal ship the parser`, `/loop 10m check the build`).

Results show where they belong: compact, export, note and loop answer
with a toast; a side question's answer opens a card over the editor
(Markdown, closable), because it is reading matter and joins no
conversation; a goal reply opens the goal strip, the spec's
`composer/` "goal strip", with Status and Clear (the same `status` and
`clear` arguments the TUI's palette items send).

**Files:**
- Create: `web/src/composer/actions.ts`, `actions.test.ts`
- Create: `web/src/composer/GoalStrip.tsx`, `SideAnswer.tsx`,
  `Cards.test.tsx`
- Modify: `web/src/composer/picks.ts` (`PickDeps.runAction`, the
  `action` case), `picks.test.ts`
- Modify: `web/src/composer/Composer.tsx` (`canSend` accepts a leading
  command chip), `Composer.test.tsx`
- Modify: `web/src/composer/ComposerContainer.tsx`,
  `ComposerContainer.test.tsx`
- Modify: `web/src/composer/Composer.module.css` (`.answer`, `.goal`)

**Interfaces:**
- Consumes: `ComposerApi.summarize`, `exportSession`, `automation`,
  `addNote`, `ask` (Task 5); `ActionId`, `TriggerSource`, `MenuItem`
  (Task 10); `leadingCommand`, `draftText` (Task 7); `handlePick`,
  `PickDeps` (Task 11); `Markdown` (`web/src/chat/markdown/Markdown.tsx`).
- Produces:
  - `interface ActionSpec { id: ActionId; label: string; detail: string; takesText: boolean }`
  - `actionSpecs: readonly ActionSpec[]`, `actionSource(): TriggerSource`
  - `type ActionResult = { kind: 'toast'; text: string } | { kind: 'answer'; question: string; answer: string } | { kind: 'goal'; reply: string }`
  - `runAction(api: ComposerApi, sessionId: string, id: ActionId, text: string): Promise<ActionResult>`
  - `class ActionRefusal extends Error`
  - `PickDeps.runAction(id: ActionId, text: string): void`
  - `GoalStrip({ reply, onStatus, onClear, onHide })`,
    `SideAnswer({ question, answer, onClose })`

- [ ] **Step 1: Write the failing tests**

`web/src/composer/actions.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest'

import type { ComposerApi } from './api'
import { actionSource, runAction } from './actions'

function api(overrides: Partial<ComposerApi>): ComposerApi {
  return overrides as ComposerApi
}

describe('the Crush actions', () => {
  it('lists the actions that match, with their detail', async () => {
    const items = await actionSource().fetch('no')
    expect(items).toEqual([
      { id: 'action:note', label: '/note', detail: 'Add a note to the session', pick: { kind: 'action', action: 'note' } },
    ])
    expect((await actionSource().fetch('')).map((item) => item.label)).toEqual([
      '/compact',
      '/export',
      '/goal',
      '/loop',
      '/note',
      '/ask',
    ])
  })

  it('answers each action with where its result belongs', async () => {
    const calls = api({
      summarize: vi.fn(async () => undefined),
      exportSession: vi.fn(async () => '/repo/session.md'),
      automation: vi.fn(async (_s: string, name: string, args: string) => `${name}: ${args}`),
      addNote: vi.fn(async () => undefined),
      ask: vi.fn(async () => 'Recursive descent.'),
    })
    await expect(runAction(calls, 's1', 'compact', '')).resolves.toEqual({ kind: 'toast', text: 'Compacting the session.' })
    await expect(runAction(calls, 's1', 'export', '')).resolves.toEqual({ kind: 'toast', text: 'Exported to /repo/session.md' })
    await expect(runAction(calls, 's1', 'goal', 'ship it')).resolves.toEqual({ kind: 'goal', reply: 'goal: ship it' })
    await expect(runAction(calls, 's1', 'loop', '10m check')).resolves.toEqual({ kind: 'toast', text: 'loop: 10m check' })
    await expect(runAction(calls, 's1', 'note', 'buy milk')).resolves.toEqual({ kind: 'toast', text: 'Note added.' })
    await expect(runAction(calls, 's1', 'ask', 'How?')).resolves.toEqual({ kind: 'answer', question: 'How?', answer: 'Recursive descent.' })
    expect(calls.addNote).toHaveBeenCalledWith('s1', 'buy milk')
  })

  it('refuses a note or a side question with no text before any request', async () => {
    const addNote = vi.fn()
    await expect(runAction(api({ addNote }), 's1', 'note', '  ')).rejects.toThrow('Write the note after /note.')
    await expect(runAction(api({}), 's1', 'ask', '')).rejects.toThrow('Write the question after /ask.')
    expect(addNote).not.toHaveBeenCalled()
  })
})
```

Append to `web/src/composer/picks.test.ts` (inside `describe('handlePick', …)`):

```ts
  it('puts a text-taking action in a leading chip and runs the others at once', () => {
    const runAction = vi.fn()
    const editor = { replace: vi.fn() }
    const d = { ...deps({}), runAction }
    handlePick({ kind: 'action', action: 'note' }, editor, d)
    expect(editor.replace).toHaveBeenLastCalledWith({ kind: 'command', id: 'note', label: '/note' })
    handlePick({ kind: 'action', action: 'export' }, editor, d)
    expect(editor.replace).toHaveBeenLastCalledWith(null)
    expect(runAction).toHaveBeenCalledWith('export', '')
  })
```

and give `deps()` a `runAction: vi.fn()` field.

`web/src/composer/Cards.test.tsx`:

```tsx
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import GoalStrip from './GoalStrip'
import SideAnswer from './SideAnswer'

describe('the composer cards', () => {
  it('shows a side answer as Markdown and closes', async () => {
    const onClose = vi.fn()
    render(<SideAnswer question="How does the lexer work?" answer={'It uses **recursive** descent.'} onClose={onClose} />)
    const card = screen.getByRole('region', { name: 'Side question' })
    expect(card).toHaveTextContent('How does the lexer work?')
    expect(card.querySelector('strong')).toHaveTextContent('recursive')
    await userEvent.click(screen.getByRole('button', { name: 'Close the side answer' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('offers the goal status and clear', async () => {
    const onStatus = vi.fn()
    const onClear = vi.fn()
    render(<GoalStrip reply="Goal set: ship the parser" onStatus={onStatus} onClear={onClear} onHide={vi.fn()} />)
    expect(screen.getByRole('region', { name: 'Goal' })).toHaveTextContent('Goal set: ship the parser')
    await userEvent.click(screen.getByRole('button', { name: 'Goal status' }))
    await userEvent.click(screen.getByRole('button', { name: 'Clear the goal' }))
    expect(onStatus).toHaveBeenCalled()
    expect(onClear).toHaveBeenCalled()
  })
})
```

Append to `describe('Composer', …)` in `web/src/composer/Composer.test.tsx`:

```tsx
  it('can send a lone goal chip, which asks for the goal status', async () => {
    const storage = memoryStorage({ 'crush.drafts': JSON.stringify({ s1: [{ kind: 'command', id: 'goal', label: '/goal' }] }) })
    render(<Composer {...props({ storage })} />)
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
  })
```

Append to `describe('ComposerContainer', …)` in
`web/src/composer/ComposerContainer.test.tsx`:

```tsx
  it('dispatches a leading /note chip to the notes route and toasts it', async () => {
    const { client, store, calls, toasts } = setup()
    const storage = memoryStorage({ 'crush.drafts': JSON.stringify({ s1: [{ kind: 'command', id: 'note', label: '/note' }, { kind: 'text', text: ' buy milk' }] }) })
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    pressKey(screen.getByRole('textbox', { name: 'Message' }), 'Enter')
    await waitFor(() => expect(toasts.get()).toMatchObject([{ tone: 'info', text: 'Note added.' }]))
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual(['POST /api/sessions/s1/notes'])
    expect(JSON.parse(String(calls[0].body))).toEqual({ text: 'buy milk' })
  })

  it('opens the side answer for /ask', async () => {
    const { client, store } = setup({
      'POST /api/sessions/s1/ask': new Response(JSON.stringify({ answer: 'Recursive descent.' }), { status: 200 }),
    })
    const storage = memoryStorage({ 'crush.drafts': JSON.stringify({ s1: [{ kind: 'command', id: 'ask', label: '/ask' }, { kind: 'text', text: ' How?' }] }) })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />)
    pressKey(screen.getByRole('textbox', { name: 'Message' }), 'Enter')
    expect(await screen.findByRole('region', { name: 'Side question' })).toHaveTextContent('Recursive descent.')
  })
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/composer; cd ..`
Expected: FAIL: `Failed to resolve import "./actions"`, `"./GoalStrip"`,
`"./SideAnswer"`; the goal chip leaves Send disabled; the note chip is
sent as a prompt.

- [ ] **Step 3: Write the actions**

`web/src/composer/actions.ts`:

```ts
import type { ComposerApi } from './api'
import { matches } from './sources/slash'
import type { ActionId, MenuItem, TriggerSource } from './triggers/types'

export interface ActionSpec {
  id: ActionId
  label: string
  detail: string
  // takesText puts a leading chip in the editor; the text after it is the
  // action's argument. One that takes none runs on the pick.
  takesText: boolean
}

export const actionSpecs: readonly ActionSpec[] = [
  { id: 'compact', label: '/compact', detail: 'Summarize the session to free its context', takesText: false },
  { id: 'export', label: '/export', detail: 'Write the session to a Markdown file', takesText: false },
  { id: 'goal', label: '/goal', detail: 'Set a goal for the session; status or clear', takesText: true },
  { id: 'loop', label: '/loop', detail: 'Repeat a prompt on a schedule; status or clear', takesText: true },
  { id: 'note', label: '/note', detail: 'Add a note to the session', takesText: true },
  { id: 'ask', label: '/ask', detail: 'Ask a side question; nothing joins the conversation', takesText: true },
]

export function actionSource(): TriggerSource {
  return {
    name: 'actions',
    title: 'Crush',
    trigger: '/',
    fetch: async (query) =>
      actionSpecs
        .filter((spec) => matches(query, spec.id, spec.detail))
        .map((spec): MenuItem => ({ id: `action:${spec.id}`, label: spec.label, detail: spec.detail, pick: { kind: 'action', action: spec.id } })),
  }
}

// ActionRefusal is a refusal the action raises itself, before any
// request; its message says what to write.
export class ActionRefusal extends Error {}

export type ActionResult =
  | { kind: 'toast'; text: string }
  | { kind: 'answer'; question: string; answer: string }
  | { kind: 'goal'; reply: string }

// runAction calls the route an action stands for and answers where its
// result belongs. A note or a side question with no text is refused here,
// with a sentence that says what to do, before any request.
export async function runAction(api: ComposerApi, sessionId: string, id: ActionId, text: string): Promise<ActionResult> {
  const argument = text.trim()
  switch (id) {
    case 'compact':
      await api.summarize(sessionId)
      return { kind: 'toast', text: 'Compacting the session.' }
    case 'export':
      return { kind: 'toast', text: `Exported to ${await api.exportSession(sessionId)}` }
    case 'goal':
      return { kind: 'goal', reply: await api.automation(sessionId, 'goal', argument) }
    case 'loop':
      return { kind: 'toast', text: await api.automation(sessionId, 'loop', argument) }
    case 'note':
      if (argument === '') {
        throw new ActionRefusal('Write the note after /note.')
      }
      await api.addNote(sessionId, argument)
      return { kind: 'toast', text: 'Note added.' }
    case 'ask':
      if (argument === '') {
        throw new ActionRefusal('Write the question after /ask.')
      }
      return { kind: 'answer', question: argument, answer: await api.ask(sessionId, argument) }
  }
}
```

`errorText` (Task 6) answers its fixed "could not be reached" sentence
for anything that is not an `HttpError`; for an `ActionRefusal` the
container shows its own message instead, so the toast says what to
write.

- [ ] **Step 4: Write the cards and the pick case**

`web/src/composer/SideAnswer.tsx`:

```tsx
import Markdown from '../chat/markdown/Markdown'
import styles from './Composer.module.css'

export interface SideAnswerProps {
  question: string
  answer: string
  onClose(): void
}

// SideAnswer shows a side question's answer over the editor. Neither the
// question nor the answer joins the conversation, so they live here and go
// when the card closes.
export default function SideAnswer({ question, answer, onClose }: SideAnswerProps) {
  return (
    <section className={styles.cardAbove} aria-label="Side question">
      <div className={styles.answerHead}>
        <p className={styles.answerQuestion}>{question}</p>
        <button type="button" className={styles.link} aria-label="Close the side answer" onClick={onClose}>
          Close
        </button>
      </div>
      <div className={styles.answer}>
        <Markdown source={answer} />
      </div>
    </section>
  )
}
```

`web/src/composer/GoalStrip.tsx`:

```tsx
import styles from './Composer.module.css'

export interface GoalStripProps {
  reply: string
  onStatus(): void
  onClear(): void
  onHide(): void
}

// GoalStrip is the last answer of /goal, with the two follow-ups the TUI's
// palette offers. The terminal owns the goal; this strip only shows what
// it said.
export default function GoalStrip({ reply, onStatus, onClear, onHide }: GoalStripProps) {
  return (
    <section className={styles.goal} aria-label="Goal">
      <p className={styles.goalText}>{reply}</p>
      <button type="button" className={styles.link} aria-label="Goal status" onClick={onStatus}>
        Status
      </button>
      <button type="button" className={styles.link} aria-label="Clear the goal" onClick={onClear}>
        Clear
      </button>
      <button type="button" className={styles.link} aria-label="Hide the goal" onClick={onHide}>
        Hide
      </button>
    </section>
  )
}
```

Append to `web/src/composer/Composer.module.css`:

```css
.answerHead {
  display: flex;
  gap: 8px;
  align-items: baseline;
  justify-content: space-between;
}

.answerQuestion {
  margin: 0;
  font-weight: 600;
}

.answer {
  max-height: 30vh;
  overflow-y: auto;
}

.goal {
  display: flex;
  gap: 12px;
  align-items: baseline;
  padding: 6px 10px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--queue-fg);
  font-size: 12px;
}

.goalText {
  flex: 1;
  margin: 0;
}
```

In `web/src/composer/picks.ts`, add to `PickDeps`:

```ts
  // runAction runs a Crush action that takes no text, on the pick.
  runAction(id: ActionId, text: string): void
```

and replace the `action` case with:

```ts
    case 'action': {
      const spec = actionSpecs.find((entry) => entry.id === pick.action)
      if (spec === undefined) {
        editor.replace(null)
        return
      }
      if (spec.takesText) {
        editor.replace({ kind: 'command', id: spec.id, label: spec.label })
        return
      }
      editor.replace(null)
      deps.runAction(spec.id, '')
      return
    }
```

(import `actionSpecs` from `./actions` and `type ActionId`.)

- [ ] **Step 5: Dispatch leading chips in the composer and the container**

In `web/src/composer/Composer.tsx`, `canSend` becomes:

```ts
// canSend says whether a draft has something to send: text, or a leading
// command chip (a lone /goal asks for the goal's status). The gateway
// refuses a prompt with no text, so a draft of blanks or a lone skill
// waits.
function canSend(draft: Draft): boolean {
  return leadingCommand(draft) !== null || (!isDraftEmpty(draft) && draftText(draft) !== '')
}
```

(import `leadingCommand`.)

In `web/src/composer/ComposerContainer.tsx`:

```tsx
  const [answer, setAnswer] = useState<{ question: string; answer: string } | null>(null)
  const [goal, setGoal] = useState<string | null>(null)

  // showResult puts an action's result where it belongs.
  const showResult = useCallback(
    (result: ActionResult) => {
      if (result.kind === 'toast') {
        toasts.push('info', result.text)
      } else if (result.kind === 'answer') {
        setAnswer({ question: result.question, answer: result.answer })
      } else {
        setGoal(result.reply)
      }
    },
    [toasts],
  )

  // dispatch runs one action and shows its result or its refusal. A
  // refusal the action raised itself (no text) is shown in its own words.
  const dispatch = useCallback(
    async (id: ActionId, text: string) => {
      try {
        showResult(await runAction(api, await ensureOpenSession(), id, text))
        return true
      } catch (cause) {
        toasts.push('error', cause instanceof ActionRefusal ? cause.message : errorText(cause))
        return false
      }
    },
    [api, ensureOpenSession, showResult, toasts],
  )
```

`onSubmit` dispatches a leading chip before anything else:

```tsx
      const command = leadingCommand(draft)
      if (command !== null) {
        return dispatch(command.id as ActionId, draftText(draft))
      }
```

`onPick` passes `runAction: (id, text) => void dispatch(id, text)` in
its deps; `sources` gains `actionSource()` first (the Crush group leads
the menu); and `above` becomes:

```tsx
      above={
        <>
          {argsRequest !== null ? <ArgsForm request={argsRequest} onDone={() => setArgsRequest(null)} /> : null}
          {answer !== null ? <SideAnswer question={answer.question} answer={answer.answer} onClose={() => setAnswer(null)} /> : null}
          {goal !== null ? (
            <GoalStrip
              reply={goal}
              onStatus={() => void dispatch('goal', 'status')}
              onClear={() => void dispatch('goal', 'clear')}
              onHide={() => setGoal(null)}
            />
          ) : null}
        </>
      }
```

(imports: `actionSource`, `runAction`, `ActionRefusal`,
`type ActionResult`; `GoalStrip`; `SideAnswer`; `leadingCommand`;
`type ActionId`.)

A `/note` the gateway refuses (a 400 `note_too_large`) is an
`HttpError`, so its toast is the gateway's sentence.

- [ ] **Step 6: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/composer && npm run typecheck; cd ..`
Expected: every composer test passes.

- [ ] **Step 7: Rebuild and commit**

```bash
cd web && npm run build && npm run budget && cd ..
git add web/src internal/web/dist
git commit -m "feat(web): run the Crush actions from the / menu"
```

---
## Task 13: `@` mentions in the composer

`@` opens the Files menu from `GET /api/complete/files?q=` (the gateway
globs gitignore-aware, at most 50 results, and strips glob syntax from
the query). A pick becomes a mention chip `@path`; on send, the prompt
text keeps the `@path` the person saw and the path rides in the
`mentions` form field, which Task 2's route reads and attaches.

**Files:**
- Create: `web/src/composer/sources/mentions.ts`, `mentions.test.ts`
- Modify: `web/src/composer/ComposerContainer.tsx` (the source),
  `ComposerContainer.test.tsx`

**Interfaces:**
- Consumes: `ComposerApi.completeFiles` (Task 5); `TriggerSource`,
  `MenuItem` (Task 10); `handlePick`'s `mention` case (Task 11);
  `draftMentions` (Task 7); the `mentions` form field (Task 2).
- Produces: `mentionSource(api: ComposerApi): TriggerSource`,
  `splitPath(path: string): { name: string; dir: string }`.

- [ ] **Step 1: Write the failing tests**

`web/src/composer/sources/mentions.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest'

import type { ComposerApi } from '../api'
import { mentionSource, splitPath } from './mentions'

describe('mentionSource', () => {
  it('answers the files the gateway completes, named by their base', async () => {
    const completeFiles = vi.fn(async () => ['internal/parser/parser.go', 'README.md'])
    const source = mentionSource({ completeFiles } as unknown as ComposerApi)
    expect(source.trigger).toBe('@')
    expect(await source.fetch('par')).toEqual([
      { id: 'file:internal/parser/parser.go', label: 'parser.go', detail: 'internal/parser', pick: { kind: 'mention', path: 'internal/parser/parser.go' } },
      { id: 'file:README.md', label: 'README.md', detail: '', pick: { kind: 'mention', path: 'README.md' } },
    ])
    expect(completeFiles).toHaveBeenCalledWith('par')
  })

  it('asks the gateway on every query: completion is not cached', async () => {
    const completeFiles = vi.fn(async () => [])
    const source = mentionSource({ completeFiles } as unknown as ComposerApi)
    await source.fetch('a')
    await source.fetch('ab')
    expect(completeFiles).toHaveBeenCalledTimes(2)
  })
})

describe('splitPath', () => {
  it('splits a slash path into its base and directory', () => {
    expect(splitPath('a/b/c.go')).toEqual({ name: 'c.go', dir: 'a/b' })
    expect(splitPath('c.go')).toEqual({ name: 'c.go', dir: '' })
  })
})
```

Append to `describe('ComposerContainer', …)` in
`web/src/composer/ComposerContainer.test.tsx`:

```tsx
  it('completes a file after @, chips it and sends it as a mention', async () => {
    const { client, store, calls } = setup({
      'GET /api/complete/files?q=pars': new Response(JSON.stringify({ files: ['internal/parser.go'], truncated: false }), { status: 200 }),
    })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    const textbox = screen.getByRole('textbox', { name: 'Message' })
    await waitFor(() => expect(textbox).toHaveAttribute('data-extras'))
    typeText(textbox, 'Fix @pars')
    const files = await screen.findByRole('listbox', { name: 'Files' })
    expect(within(files).getByRole('option')).toHaveTextContent('parser.go')
    pressKey(textbox, 'Enter')
    await act(async () => undefined)
    expect(textbox.querySelector('[data-chip="mention"]')).toHaveTextContent('@internal/parser.go')
    pressKey(textbox, 'Enter')
    await waitFor(() => expect(calls.some((call) => call.path === '/api/sessions/s1/prompt')).toBe(true))
    const form = calls.find((call) => call.path === '/api/sessions/s1/prompt')?.body as FormData
    expect(form.get('prompt')).toBe('Fix @internal/parser.go')
    expect(form.getAll('mentions')).toEqual(['internal/parser.go'])
  })
```

(add `within` to the Testing Library import.)

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/composer; cd ..`
Expected: FAIL: `Failed to resolve import "./mentions"`, and no Files
listbox opens.

- [ ] **Step 3: Write the source and wire it**

`web/src/composer/sources/mentions.ts`:

```ts
import type { ComposerApi } from '../api'
import type { MenuItem, TriggerSource } from '../triggers/types'

// splitPath names a workspace path by its base, its directory beside it.
export function splitPath(path: string): { name: string; dir: string } {
  const slash = path.lastIndexOf('/')
  return slash < 0 ? { name: path, dir: '' } : { name: path.slice(slash + 1), dir: path.slice(0, slash) }
}

// mentionSource completes workspace files for @. The gateway answers every
// query fresh, gitignore-aware and capped, so nothing is cached here.
export function mentionSource(api: ComposerApi): TriggerSource {
  return {
    name: 'files',
    title: 'Files',
    trigger: '@',
    fetch: async (query) =>
      (await api.completeFiles(query)).map((path): MenuItem => {
        const { name, dir } = splitPath(path)
        return { id: `file:${path}`, label: name, detail: dir, pick: { kind: 'mention', path } }
      }),
  }
}
```

In `web/src/composer/ComposerContainer.tsx`, add `mentionSource(api)` to
the `sources` list. `handlePick` already turns a `mention` pick into a
chip (Task 11), and `onSubmit` already sends `draftMentions(draft)`
(Task 8).

- [ ] **Step 4: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/composer && npm run typecheck; cd ..`
Expected: every composer test passes.

- [ ] **Step 5: Rebuild and commit**

```bash
cd web && npm run build && npm run budget && cd ..
git add web/src internal/web/dist
git commit -m "feat(web): mention workspace files with @ in the composer"
```

---
## Task 14: Attachments: the picker, drag and drop, and paste

Files reach the composer three ways: the Attach button (a hidden file
input), a drop on the composer card, and a paste with files on the
clipboard (a screenshot). They wait in a rail above the editor, each
with its size and a Remove button, images with a thumbnail from a
`blob:` URL, which the CSP's `img-src` allows. They ride in the prompt's
`attachments` field, where the gateway classifies each by its bytes
(`attachmentMime`), as the TUI does.

The prompt route caps the whole request at 32 MiB. The composer keeps
the attachments under 31 MiB and 20 files, so the text and the form
overhead always fit, and says which file it refused instead of letting
the send fail.

**Files:**
- Create: `web/src/composer/attachments.ts`, `attachments.test.ts`
- Create: `web/src/composer/Attachments.tsx`, `Attachments.module.css`
- Modify: `web/src/composer/Composer.tsx` (files state, attach button,
  drop zone, paste), `Composer.test.tsx`, `Composer.module.css`
  (`.dropping`)
- Modify: `web/src/theme/composerColors.test.ts`

**Interfaces:**
- Consumes: `Submission.files` (Task 8); `useToasts` (Task 6);
  `PASTE_COMMAND`, `COMMAND_PRIORITY_CRITICAL` (`lexical`).
- Produces:
  - `maxAttachmentBytes = 31 * 1024 * 1024`, `maxAttachments = 20`
  - `interface PendingFile { id: string; file: File }`
  - `interface Refusal { name: string; reason: 'size' | 'count' }`
  - `addFiles(current: readonly PendingFile[], incoming: readonly File[], makeId: () => string): { next: PendingFile[]; refused: Refusal[] }`
  - `refusalText(refusal: Refusal): string`
  - `formatBytes(bytes: number): string`
  - `Attachments({ files, onRemove }: { files: readonly PendingFile[]; onRemove(id: string): void })`

- [ ] **Step 1: Write the failing tests**

`web/src/composer/attachments.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import { addFiles, formatBytes, maxAttachmentBytes, maxAttachments, refusalText } from './attachments'

function file(name: string, size = 10, lastModified = 1): File {
  return new File([new Uint8Array(size)], name, { lastModified })
}

let n = 0
const makeId = () => `f${(n += 1)}`

describe('addFiles', () => {
  it('adds files in order and skips one already attached', () => {
    const first = addFiles([], [file('a.png'), file('b.txt')], makeId)
    const again = addFiles(first.next, [file('a.png'), file('c.go')], makeId)
    expect(again.next.map((entry) => entry.file.name)).toEqual(['a.png', 'b.txt', 'c.go'])
    expect(again.refused).toEqual([])
  })

  it('refuses the files past the size cap and the count cap by name', () => {
    const big = addFiles([], [file('small.txt'), file('huge.bin', maxAttachmentBytes)], makeId)
    expect(big.next.map((entry) => entry.file.name)).toEqual(['small.txt'])
    expect(big.refused).toEqual([{ name: 'huge.bin', reason: 'size' }])
    const many = addFiles([], Array.from({ length: maxAttachments + 1 }, (_, i) => file(`f${i}.txt`, 1, i)), makeId)
    expect(many.next).toHaveLength(maxAttachments)
    expect(many.refused).toEqual([{ name: `f${maxAttachments}.txt`, reason: 'count' }])
  })

  it('says why a file was refused', () => {
    expect(refusalText({ name: 'huge.bin', reason: 'size' })).toBe('huge.bin is over the 31 MB attachment limit.')
    expect(refusalText({ name: 'x.txt', reason: 'count' })).toBe('x.txt was not attached: at most 20 files go with one prompt.')
  })
})

describe('formatBytes', () => {
  it('writes bytes, KB and MB', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2 KB')
    expect(formatBytes(3.5 * 1024 * 1024)).toBe('3.5 MB')
  })
})
```

Append to `describe('Composer', …)` in `web/src/composer/Composer.test.tsx`
(import `PASTE_COMMAND` from `lexical`, `fireEvent` from Testing
Library, and `createToasts`, `ToastContext` from `../app/toasts`):

```tsx
  it('attaches from the picker, shows the rail and removes a file', async () => {
    render(<Composer {...props()} />)
    const shot = new File(['png'], 'shot.png', { type: 'image/png' })
    await userEvent.upload(screen.getByLabelText('Attach files'), shot)
    const rail = screen.getByRole('list', { name: 'Attachments' })
    expect(rail).toHaveTextContent('shot.png')
    await userEvent.click(screen.getByRole('button', { name: 'Remove shot.png' }))
    expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull()
  })

  it('sends the attached files with the draft and clears them once sent', async () => {
    const onSubmit = vi.fn(async () => true)
    render(<Composer {...props({ onSubmit })} />)
    const notes = new File(['x'], 'notes.txt', { type: 'text/plain' })
    await userEvent.upload(screen.getByLabelText('Attach files'), notes)
    typeText(box(), 'read this')
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(onSubmit).toHaveBeenCalledWith({ draft: textDraft('read this'), files: [notes] })
    expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull()
  })

  it('attaches a dropped file and a pasted one', () => {
    render(<Composer {...props()} />)
    const dropped = new File(['a'], 'dropped.go')
    fireEvent.drop(screen.getByRole('form', { name: 'Composer' }), { dataTransfer: { files: [dropped], types: ['Files'] } })
    const pasted = new File(['b'], 'pasted.png', { type: 'image/png' })
    act(() => {
      editorIn(box()).dispatchCommand(PASTE_COMMAND, {
        clipboardData: { files: [pasted], getData: () => '', types: ['Files'] },
        preventDefault: () => undefined,
      } as unknown as ClipboardEvent)
    })
    expect(screen.getByRole('list', { name: 'Attachments' })).toHaveTextContent('dropped.go')
    expect(screen.getByRole('list', { name: 'Attachments' })).toHaveTextContent('pasted.png')
  })

  it('says which file it refused', async () => {
    const toasts = createToasts()
    render(
      <ToastContext.Provider value={toasts}>
        <Composer {...props()} />
      </ToastContext.Provider>,
    )
    const huge = new File([new Uint8Array(32 * 1024 * 1024)], 'huge.bin')
    await userEvent.upload(screen.getByLabelText('Attach files'), huge)
    expect(toasts.get()[0]).toMatchObject({ tone: 'error', text: 'huge.bin is over the 31 MB attachment limit.' })
  })
```

Append to `web/src/theme/composerColors.test.ts`:

```ts
import attachmentsCss from '../composer/Attachments.module.css?raw'

describe('attachment colours', () => {
  it('keeps the file size at 4.5:1 on the rail in both themes', () => {
    const local = vars(attachmentsCss, 'light')
    for (const sheet of [light, dark]) {
      expect(below(sheet, local, [['attachment-size-fg', 'var(--dsw-alias-bg-layer-2)']])).toEqual([])
    }
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/composer src/theme; cd ..`
Expected: FAIL: `Failed to resolve import "./attachments"`, and no
`Attach files` control.

- [ ] **Step 3: Write the attachment model and the rail**

`web/src/composer/attachments.ts`:

```ts
// maxAttachmentBytes keeps a prompt's files under the gateway's 32 MiB
// request cap with room for the text and the multipart overhead.
export const maxAttachmentBytes = 31 * 1024 * 1024

// maxAttachments bounds one prompt's files.
export const maxAttachments = 20

export interface PendingFile {
  id: string
  file: File
}

// Refusal names a file that did not fit, and which cap it hit.
export interface Refusal {
  name: string
  reason: 'size' | 'count'
}

function sameFile(a: File, b: File): boolean {
  return a.name === b.name && a.size === b.size && a.lastModified === b.lastModified
}

// addFiles appends the incoming files that fit, in order, and names the
// ones it refused. A file already attached is skipped silently: dropping
// the same screenshot twice attaches it once.
export function addFiles(
  current: readonly PendingFile[],
  incoming: readonly File[],
  makeId: () => string,
): { next: PendingFile[]; refused: Refusal[] } {
  const next = [...current]
  const refused: Refusal[] = []
  let total = current.reduce((sum, entry) => sum + entry.file.size, 0)
  for (const file of incoming) {
    if (next.some((entry) => sameFile(entry.file, file))) {
      continue
    }
    if (next.length >= maxAttachments) {
      refused.push({ name: file.name, reason: 'count' })
      continue
    }
    if (total + file.size > maxAttachmentBytes) {
      refused.push({ name: file.name, reason: 'size' })
      continue
    }
    next.push({ id: makeId(), file })
    total += file.size
  }
  return { next, refused }
}

// refusalText is the toast for a refused file.
export function refusalText(refusal: Refusal): string {
  return refusal.reason === 'size'
    ? `${refusal.name} is over the 31 MB attachment limit.`
    : `${refusal.name} was not attached: at most 20 files go with one prompt.`
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`
}
```

`web/src/composer/Attachments.tsx`:

```tsx
import { useEffect, useState } from 'react'

import { formatBytes, type PendingFile } from './attachments'
import styles from './Attachments.module.css'

// Thumbnail owns its blob URL: one effect creates it and its cleanup
// revokes it, so StrictMode's second run gets a fresh URL and leaks none.
function Thumbnail({ file }: { file: File }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!file.type.startsWith('image/') || typeof URL.createObjectURL !== 'function') {
      return
    }
    const created = URL.createObjectURL(file)
    setUrl(created)
    return () => {
      URL.revokeObjectURL(created)
      setUrl(null)
    }
  }, [file])
  if (url === null) {
    return <span className={styles.icon} aria-hidden="true" />
  }
  return <img className={styles.thumb} src={url} alt="" />
}

export interface AttachmentsProps {
  files: readonly PendingFile[]
  onRemove(id: string): void
}

// Attachments is the rail of files waiting to be sent with the prompt.
export default function Attachments({ files, onRemove }: AttachmentsProps) {
  if (files.length === 0) {
    return null
  }
  return (
    <ul className={styles.rail} aria-label="Attachments">
      {files.map(({ id, file }) => (
        <li key={id} className={styles.card}>
          <Thumbnail file={file} />
          <span className={styles.name}>{file.name}</span>
          <span className={styles.size}>{formatBytes(file.size)}</span>
          <button type="button" className={styles.remove} aria-label={`Remove ${file.name}`} onClick={() => onRemove(id)}>
            ×
          </button>
        </li>
      ))}
    </ul>
  )
}
```

`web/src/composer/Attachments.module.css`:

```css
.rail {
  --attachment-size-fg: var(--dsw-alias-label-tertiary);
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0;
  padding: 8px 10px 0;
  list-style: none;
}

.card {
  display: flex;
  gap: 6px;
  align-items: center;
  max-width: 240px;
  padding: 4px 6px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-2);
  font-size: 12px;
}

.thumb,
.icon {
  flex: none;
  width: 28px;
  height: 28px;
  border-radius: var(--dsw-radius-sm);
  object-fit: cover;
}

.icon {
  background: var(--dsw-alias-border-l1);
}

.name {
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.size {
  flex: none;
  color: var(--attachment-size-fg);
}

.remove {
  flex: none;
  padding: 0 4px;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  cursor: pointer;
}
```

- [ ] **Step 4: Teach the composer files**

In `web/src/composer/Composer.tsx`, the files live in state for the
render and in a ref for the handlers that outlive renders (the paste
command, the submit). Every write sets both. The refusals are toasted
outside any state updater: StrictMode runs an updater twice.

```tsx
  const toasts = useToasts()
  const [files, setFiles] = useState<PendingFile[]>([])
  const filesRef = useRef<PendingFile[]>([])
  const [dropping, setDropping] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const nextFileId = useRef(0)

  const writeFiles = useCallback((next: PendingFile[]) => {
    filesRef.current = next
    setFiles(next)
  }, [])

  // attach adds the files that fit and toasts the ones that did not.
  const attach = useCallback(
    (incoming: readonly File[]) => {
      const { next, refused } = addFiles(filesRef.current, incoming, () => `file-${(nextFileId.current += 1)}`)
      writeFiles(next)
      for (const refusal of refused) {
        toasts.push('error', refusalText(refusal))
      }
    },
    [toasts, writeFiles],
  )
  const attachRef = useRef(attach)
  attachRef.current = attach

  // A paste that carries files attaches them; a text paste falls through
  // to the plain-text binding.
  useEffect(
    () =>
      editor.registerCommand(
        PASTE_COMMAND,
        (event) => {
          const list = (event as ClipboardEvent).clipboardData?.files
          if (list === undefined || list === null || list.length === 0) {
            return false
          }
          event.preventDefault()
          attachRef.current([...list])
          return true
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    [editor],
  )
```

- the submit sends the files and clears them with the draft:

```tsx
    void onSubmit({ draft, files: filesRef.current.map((entry) => entry.file) })
      .then((sent) => {
        if (sent) {
          clear()
          recall.reset()
          writeFiles([])
        }
      })
```

- the form is the drop zone, and the card shows the drop state:

```tsx
      <form
        className={styles.form}
        aria-label="Composer"
        onSubmit={onFormSubmit}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) {
            event.preventDefault()
            setDropping(true)
          }
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={(event) => {
          if (event.dataTransfer.files.length > 0) {
            event.preventDefault()
            attach([...event.dataTransfer.files])
          }
          setDropping(false)
        }}
      >
      <div className={clsx(styles.card, dropping && styles.dropping)}>
        <Attachments
          files={files}
          onRemove={(id) => writeFiles(filesRef.current.filter((entry) => entry.id !== id))}
        />
```

- the toolbar leads with the Attach button, which opens the hidden
  input (a real button, so the keyboard reaches it):

```tsx
          <div className={styles.tools}>
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              aria-label="Attach files"
              onChange={(event) => {
                attach([...(event.target.files ?? [])])
                event.target.value = ''
              }}
            />
            <button type="button" className={styles.tool} onClick={() => fileInput.current?.click()}>
              Attach
            </button>
            {toolbar}
          </div>
```

(imports: `clsx`; `useCallback`; `PASTE_COMMAND`,
`COMMAND_PRIORITY_CRITICAL` from `lexical`; `useToasts`; `addFiles`,
`refusalText`, `type PendingFile`; `Attachments`.)

Append to `web/src/composer/Composer.module.css`:

```css
.dropping {
  border-style: dashed;
  border-color: var(--dsw-alias-state-business-primary);
}

.tool {
  padding: 3px 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.tool:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}
```

`userEvent.upload(getByLabelText('Attach files'))` finds the hidden input
by its own `aria-label`; Testing Library does not skip hidden elements
for a label query.

- [ ] **Step 5: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/composer src/theme && npm run typecheck; cd ..`
Expected: every test passes.

- [ ] **Step 6: Rebuild and commit**

```bash
cd web && npm run build && npm run budget && cd ..
git add web/src internal/web/dist
git commit -m "feat(web): attach files to a prompt by picker, drop or paste"
```

---
## Task 15: The model and reasoning picker

DSH's composer carries a model selector (`ui-model-selection`); Crush's
equivalent reads the gateway's model routes, which already exist: the
choices the terminal's model dialog offers (`GET /api/providers`, only
configured and enabled providers, so every choice works without a
sign-in), the switch (`POST /api/models/select`, type `main`), and the
reasoning controls of the main model (`POST /api/models/reasoning`, an
effort level when the model has levels, the think switch when it can
reason without them). Each route answers the model every tab should now
show, and the gateway also publishes it as `model_changed`; the picker
applies the answer at once, so the button does not wait for the frame.

DSH's `ModelSelect.tsx` is bound to its Cordis model service and catalog
slots, so nothing of it is lifted; the picker is a plain popover of
native radio groups, which the keyboard and screen readers already
understand.

**Files:**
- Create: `web/src/composer/ModelPicker.tsx`, `ModelPicker.test.tsx`
- Create: `web/src/composer/Picker.module.css`
- Modify: `web/src/composer/ComposerContainer.tsx` (the toolbar)
- Modify: `web/src/theme/composerColors.test.ts`

**Interfaces:**
- Consumes: `ComposerApi.providers`, `selectModel`, `setReasoning`,
  `ModelChoice` (Task 5); `ModelInfo` (Task 5, `web/src/api/wire.ts`);
  `AppStore.applyModel` (Task 5); `ComposerProps.toolbar` (Task 8);
  `useToasts`, `errorText` (Task 6).
- Produces:
  - `ModelPicker({ model, api, onModel }: { model: ModelInfo; api: Pick<ComposerApi, 'providers' | 'selectModel' | 'setReasoning'>; onModel(info: ModelInfo): void })`
  - `modelLabel(model: ModelInfo): string`
  - `usePopover(): { open: boolean; toggle(): void; close(): void; triggerRef: RefObject<HTMLButtonElement>; panelRef: RefObject<HTMLDivElement> }`
    (in `ModelPicker.tsx`, exported for Task 16)
  - `Picker.module.css` classes `picker`, `trigger`, `panel`, `group`,
    `legend`, `option`, `note`.

- [ ] **Step 1: Write the failing tests**

`web/src/composer/ModelPicker.test.tsx`:

```tsx
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import type { ModelInfo } from '../api/wire'
import { ToastContext, createToasts } from '../app/toasts'
import type { ComposerApi } from './api'
import ModelPicker, { modelLabel } from './ModelPicker'

const model: ModelInfo = {
  id: 'm1',
  name: 'Model One',
  provider: 'p1',
  context_window: 200000,
  agent_ready: true,
  can_reason: true,
  effort_levels: ['low', 'high'],
  reasoning_effort: 'low',
  think: false,
}

const choices = [
  { provider: 'p1', provider_name: 'Provider One', id: 'm1', name: 'Model One', context_window: 200000, can_reason: true, effort_levels: ['low', 'high'], default_effort: 'low' },
  { provider: 'p1', provider_name: 'Provider One', id: 'm2', name: 'Model Two', context_window: 100000, can_reason: false, effort_levels: [], default_effort: '' },
]

function api(overrides: Partial<ComposerApi> = {}) {
  return {
    providers: vi.fn(async () => choices),
    selectModel: vi.fn(async () => ({ ...model, id: 'm2', name: 'Model Two', effort_levels: [], can_reason: false })),
    setReasoning: vi.fn(async (change: { effort: string } | { think: boolean }) => ({
      ...model,
      reasoning_effort: 'effort' in change ? change.effort : model.reasoning_effort,
    })),
    ...overrides,
  }
}

describe('ModelPicker', () => {
  it('names the model and its effort on its button', () => {
    expect(modelLabel(model)).toBe('Model One · low')
    expect(modelLabel({ ...model, effort_levels: [], think: true })).toBe('Model One · thinking')
    expect(modelLabel({ ...model, name: '', effort_levels: [], can_reason: false })).toBe('m1')
  })

  it('lists the choices by provider and switches the model', async () => {
    const calls = api()
    const onModel = vi.fn()
    render(<ModelPicker model={model} api={calls} onModel={onModel} />)
    await userEvent.click(screen.getByRole('button', { name: 'Model: Model One · low' }))
    const group = await screen.findByRole('group', { name: 'Provider One' })
    expect(screen.getByRole('radio', { name: 'Model One' })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: 'Model Two' }))
    expect(calls.selectModel).toHaveBeenCalledWith('p1', 'm2')
    expect(onModel).toHaveBeenCalledWith(expect.objectContaining({ id: 'm2' }))
    expect(group).not.toBeInTheDocument()
  })

  it('sets the reasoning effort the model offers', async () => {
    const calls = api()
    const onModel = vi.fn()
    render(<ModelPicker model={model} api={calls} onModel={onModel} />)
    await userEvent.click(screen.getByRole('button', { name: /Model:/ }))
    await userEvent.click(await screen.findByRole('radio', { name: 'high' }))
    expect(calls.setReasoning).toHaveBeenCalledWith({ effort: 'high' })
    expect(onModel).toHaveBeenCalledWith(expect.objectContaining({ reasoning_effort: 'high' }))
  })

  it('offers the think switch for a model that reasons without levels', async () => {
    const calls = api()
    render(<ModelPicker model={{ ...model, effort_levels: [] }} api={calls} onModel={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: /Model:/ }))
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Think before answering' }))
    expect(calls.setReasoning).toHaveBeenCalledWith({ think: true })
  })

  it('toasts a refused switch and keeps the model', async () => {
    const toasts = createToasts()
    const calls = api({ selectModel: vi.fn(async () => Promise.reject(new HttpError(409, 'agent_busy', 'the agent is busy'))) })
    const onModel = vi.fn()
    render(
      <ToastContext.Provider value={toasts}>
        <ModelPicker model={model} api={calls} onModel={onModel} />
      </ToastContext.Provider>,
    )
    await userEvent.click(screen.getByRole('button', { name: /Model:/ }))
    await userEvent.click(await screen.findByRole('radio', { name: 'Model Two' }))
    await waitFor(() => expect(toasts.get()[0]?.text).toBe('the agent is busy'))
    expect(onModel).not.toHaveBeenCalled()
  })

  it('closes on Escape and gives the focus back to its button', async () => {
    render(<ModelPicker model={model} api={api()} onModel={vi.fn()} />)
    const button = screen.getByRole('button', { name: /Model:/ })
    await userEvent.click(button)
    await screen.findByRole('dialog', { name: 'Model' })
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(button).toHaveFocus()
  })
})
```

Append to `web/src/theme/composerColors.test.ts`:

```ts
import pickerCss from '../composer/Picker.module.css?raw'

describe('picker colours', () => {
  it('keeps the picker note at 4.5:1 on its panel in both themes', () => {
    const local = vars(pickerCss, 'light')
    for (const sheet of [light, dark]) {
      expect(below(sheet, local, [['picker-note-fg', 'var(--dsw-specific-menu)']])).toEqual([])
    }
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/composer/ModelPicker.test.tsx src/theme; cd ..`
Expected: FAIL: `Failed to resolve import "./ModelPicker"` and
`"../composer/Picker.module.css?raw"`.

- [ ] **Step 3: Write the picker**

`web/src/composer/ModelPicker.tsx`:

```tsx
import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react'

import type { ModelInfo } from '../api/wire'
import { errorText, useToasts } from '../app/toasts'
import type { ComposerApi, ModelChoice } from './api'
import styles from './Picker.module.css'

// usePopover is the open state of a toolbar popover: Escape and a press
// outside close it, and closing hands the focus back to its button. The
// listeners live in one effect, so StrictMode's second run replaces them.
export function usePopover(): {
  open: boolean
  toggle(): void
  close(): void
  triggerRef: RefObject<HTMLButtonElement>
  panelRef: RefObject<HTMLDivElement>
} {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const close = useCallback(() => {
    setOpen(false)
    triggerRef.current?.focus()
  }, [])
  useEffect(() => {
    if (!open) {
      return
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
      }
    }
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node
      if (!panelRef.current?.contains(target) && !triggerRef.current?.contains(target)) {
        setOpen(false)
      }
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [open, close])
  return { open, toggle: () => setOpen((value) => !value), close, triggerRef, panelRef }
}

export function modelLabel(model: ModelInfo): string {
  const name = model.name !== '' ? model.name : model.id
  if (model.effort_levels.length > 0 && model.reasoning_effort !== '') {
    return `${name} · ${model.reasoning_effort}`
  }
  if (model.can_reason && model.think) {
    return `${name} · thinking`
  }
  return name
}

export interface ModelPickerProps {
  model: ModelInfo
  api: Pick<ComposerApi, 'providers' | 'selectModel' | 'setReasoning'>
  onModel(info: ModelInfo): void
}

// byProvider groups the choices in the gateway's order.
function byProvider(choices: ModelChoice[]): [string, ModelChoice[]][] {
  const groups = new Map<string, ModelChoice[]>()
  for (const choice of choices) {
    const name = choice.provider_name !== '' ? choice.provider_name : choice.provider
    groups.set(name, [...(groups.get(name) ?? []), choice])
  }
  return [...groups.entries()]
}

export default function ModelPicker({ model, api, onModel }: ModelPickerProps) {
  const popover = usePopover()
  const toasts = useToasts()
  const panelId = useId()
  const [choices, setChoices] = useState<ModelChoice[] | null>(null)
  const [failed, setFailed] = useState(false)

  // The choices are read each time the panel opens: a sign-in in the
  // terminal can add a provider between two opens.
  useEffect(() => {
    if (!popover.open) {
      return
    }
    let live = true
    setFailed(false)
    api
      .providers()
      .then((list) => live && setChoices(list))
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [api, popover.open])

  const apply = (request: Promise<ModelInfo>, closeAfter: boolean) => {
    request
      .then((info) => {
        onModel(info)
        if (closeAfter) {
          popover.close()
        }
      })
      .catch((cause: unknown) => toasts.push('error', errorText(cause)))
  }

  return (
    <div className={styles.picker}>
      <button
        ref={popover.triggerRef}
        type="button"
        className={styles.trigger}
        aria-haspopup="dialog"
        aria-expanded={popover.open}
        aria-controls={popover.open ? panelId : undefined}
        onClick={popover.toggle}
      >
        Model: {modelLabel(model)}
      </button>
      {popover.open ? (
        <div ref={popover.panelRef} id={panelId} role="dialog" aria-label="Model" className={styles.panel}>
          {choices === null && !failed ? <p className={styles.note}>Loading models…</p> : null}
          {failed ? <p className={styles.note}>The models could not be listed.</p> : null}
          {(choices ?? []).length === 0 && choices !== null ? (
            <p className={styles.note}>No configured provider offers a model.</p>
          ) : null}
          {byProvider(choices ?? []).map(([provider, list]) => (
            <fieldset key={provider} className={styles.group}>
              <legend className={styles.legend}>{provider}</legend>
              {list.map((choice) => (
                <label key={`${choice.provider}/${choice.id}`} className={styles.option}>
                  <input
                    type="radio"
                    name={`${panelId}-model`}
                    checked={choice.provider === model.provider && choice.id === model.id}
                    onChange={() => apply(api.selectModel(choice.provider, choice.id), true)}
                  />
                  {choice.name !== '' ? choice.name : choice.id}
                </label>
              ))}
            </fieldset>
          ))}
          {model.effort_levels.length > 0 ? (
            <fieldset className={styles.group}>
              <legend className={styles.legend}>Reasoning effort</legend>
              {model.effort_levels.map((level) => (
                <label key={level} className={styles.option}>
                  <input
                    type="radio"
                    name={`${panelId}-effort`}
                    checked={level === model.reasoning_effort}
                    onChange={() => apply(api.setReasoning({ effort: level }), false)}
                  />
                  {level}
                </label>
              ))}
            </fieldset>
          ) : model.can_reason ? (
            <label className={styles.option}>
              <input type="checkbox" checked={model.think} onChange={(event) => apply(api.setReasoning({ think: event.target.checked }), false)} />
              Think before answering
            </label>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
```

A `<fieldset>` with a `<legend>` is a group named by its legend, which
is what the "by provider" test finds.

`web/src/composer/Picker.module.css`:

```css
.picker {
  --picker-note-fg: var(--dsw-alias-label-tertiary);
  position: relative;
}

.trigger {
  max-width: 260px;
  padding: 3px 8px;
  overflow: hidden;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.trigger:hover,
.trigger[aria-expanded='true'] {
  background: var(--dsw-alias-interactive-bg-hover);
}

.trigger[aria-pressed='true'] {
  border-color: var(--dsw-alias-state-business-primary);
  color: var(--dsw-alias-state-business-primary);
}

.panel {
  position: absolute;
  bottom: calc(100% + 6px);
  left: 0;
  z-index: 100;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 240px;
  max-height: 360px;
  overflow-y: auto;
  padding: 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-specific-menu);
  font-size: 13px;
}

.group {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  border: 0;
}

.legend {
  padding: 2px 4px;
  color: var(--picker-note-fg);
  font-size: 11px;
  font-weight: 500;
}

.option {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 4px;
  border-radius: var(--dsw-radius-sm);
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
}

.option:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}

.note {
  margin: 0;
  padding: 4px;
  color: var(--picker-note-fg);
}
```

- [ ] **Step 4: Put the picker in the toolbar**

In `web/src/composer/ComposerContainer.tsx`:

```tsx
  const model = useStore(store, (state) => state.bootstrap?.model ?? null)
  const onModel = useCallback((info: ModelInfo) => store.applyModel(info), [store])
```

and pass
`toolbar={model !== null ? <ModelPicker model={model} api={api} onModel={onModel} /> : null}`
to `Composer` (import `ModelPicker` and `type ModelInfo`).

- [ ] **Step 5: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/composer src/theme && npm run typecheck; cd ..`
Expected: every test passes.

- [ ] **Step 6: Rebuild and commit**

```bash
cd web && npm run build && npm run budget && cd ..
git add web/src internal/web/dist
git commit -m "feat(web): pick the model and its reasoning from the composer"
```

---
## Task 16: The permission picker, plan mode and the plan handoff

Three controls over global state the gateway already publishes:

- **Permission picker.** The spec maps DSH's permission presets onto
  Crush's modes: Ask (`normal`, every tool call that needs a permission
  waits for an answer) and Auto-approve (`yolo`). The gateway also
  accepts `sysadmin`, which only the terminal sets on purpose; when it
  is active the picker shows it as the current mode and offers the two
  others, so the browser can leave it but never enters it.
  `POST /api/permissions/mode`; every tab follows
  `permission_mode_changed` (Task 5's store).
- **Plan mode chip.** A toggle for the terminal's plan mode
  (`POST /api/input-mode`). The mode is the terminal's and global; the
  route answers 202 and the terminal switches (or refuses while busy,
  which arrives as a global `web_error`, a toast since Task 6), and
  `input_mode_changed` moves the chip. The chip never flips on its own.
- **Plan handoff.** When the terminal reports a ready plan for the open
  session (`plan_ready`, bootstrap `plan_ready_session_id`), a card over
  the editor offers "Start coding" and "Start coding with
  auto-approve" (`POST /api/plan/handoff`, `code` and `code_yolo`), the
  TUI's two confirm actions. "Keep planning" hides the card for this
  plan: there is no dismiss route, and a new plan shows it again.

**Files:**
- Create: `web/src/composer/PermissionPicker.tsx`,
  `PlanModeChip.tsx`, `PlanHandoff.tsx`, `Modes.test.tsx`
- Modify: `web/src/composer/ComposerContainer.tsx`,
  `ComposerContainer.test.tsx`

**Interfaces:**
- Consumes: `ComposerApi.setPermissionMode`, `setInputMode`,
  `handoffPlan`, `PermissionMode` (Task 5); `AppState.permissionMode`,
  `inputMode`, `planReadySessionId` (Task 5); `usePopover`,
  `Picker.module.css` (Task 15); `useToasts`, `errorText` (Task 6).
- Produces:
  - `PermissionPicker({ mode, onChange }: { mode: string; onChange(mode: PermissionMode): void })`
  - `permissionLabel(mode: string): string`
  - `PlanModeChip({ mode, onToggle }: { mode: 'plan' | 'code'; onToggle(next: 'plan' | 'code'): void })`
  - `PlanHandoff({ onHandoff, onKeepPlanning }: { onHandoff(action: 'code' | 'code_yolo'): void; onKeepPlanning(): void })`

- [ ] **Step 1: Write the failing tests**

`web/src/composer/Modes.test.tsx`:

```tsx
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import PermissionPicker, { permissionLabel } from './PermissionPicker'
import PlanHandoff from './PlanHandoff'
import PlanModeChip from './PlanModeChip'

describe('PermissionPicker', () => {
  it('names the mode and offers Ask and Auto-approve', async () => {
    const onChange = vi.fn()
    render(<PermissionPicker mode="normal" onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: 'Permissions: Ask' }))
    expect(screen.getByRole('radio', { name: /Ask/ })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: /Auto-approve/ }))
    expect(onChange).toHaveBeenCalledWith('yolo')
  })

  it('shows sysadmin as the current mode, and never offers to enter it', async () => {
    render(<PermissionPicker mode="sysadmin" onChange={vi.fn()} />)
    expect(permissionLabel('sysadmin')).toBe('Sysadmin')
    await userEvent.click(screen.getByRole('button', { name: 'Permissions: Sysadmin' }))
    expect(screen.getByRole('radio', { name: /Sysadmin/ })).toBeChecked()
    expect(screen.getByRole('radio', { name: /Sysadmin/ })).toBeDisabled()
    expect(screen.getAllByRole('radio')).toHaveLength(3)
  })
})

describe('PlanModeChip', () => {
  it('reads as pressed in plan mode and asks for the other mode', async () => {
    const onToggle = vi.fn()
    const { rerender } = render(<PlanModeChip mode="code" onToggle={onToggle} />)
    const chip = screen.getByRole('button', { name: 'Plan mode' })
    expect(chip).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(chip)
    expect(onToggle).toHaveBeenCalledWith('plan')
    rerender(<PlanModeChip mode="plan" onToggle={onToggle} />)
    expect(chip).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('PlanHandoff', () => {
  it('offers the two handoffs and keep planning', async () => {
    const onHandoff = vi.fn()
    const onKeepPlanning = vi.fn()
    render(<PlanHandoff onHandoff={onHandoff} onKeepPlanning={onKeepPlanning} />)
    expect(screen.getByRole('region', { name: 'Plan ready' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Start coding' }))
    await userEvent.click(screen.getByRole('button', { name: 'Start coding with auto-approve' }))
    await userEvent.click(screen.getByRole('button', { name: 'Keep planning' }))
    expect(onHandoff.mock.calls).toEqual([['code'], ['code_yolo']])
    expect(onKeepPlanning).toHaveBeenCalled()
  })
})
```

Append to `describe('ComposerContainer', …)` in
`web/src/composer/ComposerContainer.test.tsx`:

```tsx
  it('shows the handoff for the open session only, and hands off', async () => {
    const { client, store, calls } = setup()
    store.applyFrame({ seq: 3, type: 'plan_ready', payload: { session_id: 's1' } })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Start coding' }))
    expect(calls.at(-1)).toMatchObject({ method: 'POST', path: '/api/plan/handoff' })
    expect(JSON.parse(String(calls.at(-1)?.body))).toEqual({ session_id: 's1', action: 'code' })
    act(() => store.applyFrame({ seq: 4, type: 'plan_ready', payload: { session_id: 's2' } }))
    expect(screen.queryByRole('region', { name: 'Plan ready' })).toBeNull()
  })

  it('switches the permission mode and asks for plan mode', async () => {
    const { client, store, calls } = setup()
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Permissions: Ask' }))
    await userEvent.click(screen.getByRole('radio', { name: /Auto-approve/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Plan mode' }))
    expect(calls.map((call) => [call.path, JSON.parse(String(call.body))])).toEqual([
      ['/api/permissions/mode', { mode: 'yolo' }],
      ['/api/input-mode', { mode: 'plan' }],
    ])
  })
```

(add `userEvent` to the imports.)

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/composer; cd ..`
Expected: FAIL: `Failed to resolve import "./PermissionPicker"`,
`"./PlanHandoff"`, `"./PlanModeChip"`.

- [ ] **Step 3: Write the three controls**

`web/src/composer/PermissionPicker.tsx`:

```tsx
import { useId } from 'react'

import type { PermissionMode } from './api'
import { usePopover } from './ModelPicker'
import styles from './Picker.module.css'

const modes: { mode: PermissionMode; label: string; detail: string }[] = [
  { mode: 'normal', label: 'Ask', detail: 'Ask before a tool changes anything' },
  { mode: 'yolo', label: 'Auto-approve', detail: 'Approve every tool call without asking' },
]

export function permissionLabel(mode: string): string {
  if (mode === 'sysadmin') {
    return 'Sysadmin'
  }
  return modes.find((entry) => entry.mode === mode)?.label ?? 'Ask'
}

export interface PermissionPickerProps {
  mode: string
  onChange(mode: PermissionMode): void
}

// PermissionPicker offers Crush's two permission modes. Sysadmin is a mode
// the terminal sets on purpose: shown when active, never offered.
export default function PermissionPicker({ mode, onChange }: PermissionPickerProps) {
  const popover = usePopover()
  const panelId = useId()
  const name = `${panelId}-mode`
  return (
    <div className={styles.picker}>
      <button
        ref={popover.triggerRef}
        type="button"
        className={styles.trigger}
        aria-haspopup="dialog"
        aria-expanded={popover.open}
        aria-controls={popover.open ? panelId : undefined}
        onClick={popover.toggle}
      >
        Permissions: {permissionLabel(mode)}
      </button>
      {popover.open ? (
        <div ref={popover.panelRef} id={panelId} role="dialog" aria-label="Permissions" className={styles.panel}>
          <fieldset className={styles.group}>
            <legend className={styles.legend}>Permissions</legend>
            {modes.map((entry) => (
              <label key={entry.mode} className={styles.option}>
                <input
                  type="radio"
                  name={name}
                  checked={mode === entry.mode}
                  onChange={() => {
                    onChange(entry.mode)
                    popover.close()
                  }}
                />
                <span>
                  {entry.label}
                  <span className={styles.note}> {entry.detail}</span>
                </span>
              </label>
            ))}
            {mode === 'sysadmin' ? (
              <label className={styles.option}>
                <input type="radio" name={name} checked disabled readOnly />
                <span>
                  Sysadmin
                  <span className={styles.note}> Set in the terminal</span>
                </span>
              </label>
            ) : null}
          </fieldset>
        </div>
      ) : null}
    </div>
  )
}
```

`web/src/composer/PlanModeChip.tsx`:

```tsx
import styles from './Picker.module.css'

export interface PlanModeChipProps {
  mode: 'plan' | 'code'
  onToggle(next: 'plan' | 'code'): void
}

// PlanModeChip asks the terminal for the other mode. The pressed state is
// the terminal's reported mode, never a guess: the terminal may refuse.
export default function PlanModeChip({ mode, onToggle }: PlanModeChipProps) {
  return (
    <button
      type="button"
      className={styles.trigger}
      aria-pressed={mode === 'plan'}
      onClick={() => onToggle(mode === 'plan' ? 'code' : 'plan')}
    >
      Plan mode
    </button>
  )
}
```

`web/src/composer/PlanHandoff.tsx`:

```tsx
import styles from './Composer.module.css'

export interface PlanHandoffProps {
  onHandoff(action: 'code' | 'code_yolo'): void
  onKeepPlanning(): void
}

// PlanHandoff is the terminal's ready-plan confirmation, in the browser.
export default function PlanHandoff({ onHandoff, onKeepPlanning }: PlanHandoffProps) {
  return (
    <section className={styles.cardAbove} aria-label="Plan ready">
      <p className={styles.answerQuestion}>The plan is ready.</p>
      <div className={styles.actions}>
        <button type="button" className={styles.send} onClick={() => onHandoff('code')}>
          Start coding
        </button>
        <button type="button" className={styles.stop} onClick={() => onHandoff('code_yolo')}>
          Start coding with auto-approve
        </button>
        <button type="button" className={styles.link} onClick={onKeepPlanning}>
          Keep planning
        </button>
      </div>
    </section>
  )
}
```

- [ ] **Step 4: Wire them into the container**

In `web/src/composer/ComposerContainer.tsx`:

```tsx
  const permissionMode = useStore(store, (state) => state.permissionMode)
  const inputMode = useStore(store, (state) => state.inputMode)
  const planReady = useStore(store, (state) => sessionId !== null && state.planReadySessionId === sessionId)
  // keptPlanning hides the card until the terminal reports a plan again.
  const [keptPlanning, setKeptPlanning] = useState(false)
  useEffect(() => {
    if (!planReady) {
      setKeptPlanning(false)
    }
  }, [planReady])

  const report = useCallback((request: Promise<unknown>) => {
    request.catch((cause: unknown) => toasts.push('error', errorText(cause)))
  }, [toasts])
```

the toolbar becomes:

```tsx
      toolbar={
        <>
          {model !== null ? <ModelPicker model={model} api={api} onModel={onModel} /> : null}
          <PermissionPicker mode={permissionMode} onChange={(mode) => report(api.setPermissionMode(mode))} />
          <PlanModeChip mode={inputMode} onToggle={(next) => report(api.setInputMode(next))} />
        </>
      }
```

and the `above` fragment gains, first:

```tsx
          {planReady && !keptPlanning && sessionId !== null ? (
            <PlanHandoff
              onHandoff={(action) => report(api.handoffPlan(sessionId, action))}
              onKeepPlanning={() => setKeptPlanning(true)}
            />
          ) : null}
```

(imports: `PermissionPicker`, `PlanModeChip`, `PlanHandoff`.)

- [ ] **Step 5: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/composer && npm run typecheck; cd ..`
Expected: every test passes.

- [ ] **Step 6: Rebuild and commit**

```bash
cd web && npm run build && npm run budget && cd ..
git add web/src internal/web/dist
git commit -m "feat(web): pick permissions and plan mode, and hand off a plan"
```

---
## Task 17: The reply status, the error row and the retry row

The end-of-turn pieces M2 deferred to M3, now that a turn can be started
from the browser:

- **Reply status.** The log stays `aria-live="off"`: announcing every
  streamed delta would talk over the reader. A visually hidden polite
  status beside it says "Reply finished.", "Reply canceled." or "Reply
  failed." once, when the open session goes from running (or waiting
  for the person) to idle or queued, and clears when the next turn
  starts.
- **Error row.** The open session's own `web_error` (a prompt that could
  not run, a compaction that failed) moves from M1's `Alert` above the
  conversation to a row at the end of the log, next to the turn it
  concerns, with Dismiss and, for a prompt that failed, Retry. Global
  errors are toasts since Task 6, so `Alert` goes.
- **Retry row.** A turn that ended `canceled` or `error` (the finish part
  `TurnNotice` already explains) gets a Retry button under it while the
  session is idle.

Retry sends the last prompt again as text: the prompt the composer
last sent for this session, or the session's last user message when the
tab has not sent one. Attachments are not sent again: the tab does not
keep a sent file, and the agent already has the ones the first try
delivered in the session.

**Files:**
- Create: `web/src/conversation/ReplyStatus.tsx`, `ReplyStatus.test.tsx`
- Create: `web/src/conversation/EndOfTurn.tsx`, `EndOfTurn.test.tsx`
- Modify: `web/src/conversation/Conversation.tsx` (`ConversationProps.endOfTurn`,
  renders both), `Conversation.module.css` (`.srOnly`, `.endRow`,
  `.endError`), `Conversation.test.tsx`
- Modify: `web/src/conversation/ConversationContainer.tsx` (error,
  retry, last sent prompt), `ConversationContainer.test.tsx`
- Modify: `web/src/composer/ComposerContainer.tsx` (`onSent`)
- Modify: `web/src/App.tsx` (drops `Alert`), `web/src/App.test.tsx`
- Delete: `web/src/app/Alert.tsx`, `Alert.module.css`, `Alert.test.tsx`
- Modify: `web/src/theme/chatColors.test.ts` (the error row ink)

**Interfaces:**
- Consumes: `visibleSessionError` (Task 6); `finishOf`, `messageParts`,
  `FinishPart` (`web/src/chat/parts.ts`); `isTurnActive`
  (`web/src/chat/toolStatus.ts`); `createComposerApi` (Task 5);
  `recallList` (Task 9); `useToasts`, `errorText` (Task 6).
- Produces:
  - `replyAnnouncement(previous: SessionStatus | undefined, next: SessionStatus | undefined, finish: FinishPart | null): string | null`
    and the default export `ReplyStatus({ status, finish })`
  - `retryReason(finish: FinishPart | null, live: boolean): 'canceled' | 'error' | null`
    and the default export `EndOfTurn({ error, retryReason, onRetry, onDismiss })`
  - `ConversationProps.endOfTurn?: { error: WebError | null; onRetry: (() => void) | null; onDismissError(): void }`
  - `ComposerContainerProps.onSent?(text: string): void`
  - `retryableCodes = ['prompt_failed', 'agent_starting']`

- [ ] **Step 1: Write the failing tests**

`web/src/conversation/ReplyStatus.test.tsx`:

```tsx
import { render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { describe, expect, it } from 'vitest'

import ReplyStatus, { replyAnnouncement } from './ReplyStatus'

const finish = (reason: string) => ({ reason, time: 1, message: '', details: '' })

describe('replyAnnouncement', () => {
  it('speaks once when a running turn ends, by how it ended', () => {
    expect(replyAnnouncement('running', 'idle', finish('end_turn'))).toBe('Reply finished.')
    expect(replyAnnouncement('pending_interaction', 'queued', finish('canceled'))).toBe('Reply canceled.')
    expect(replyAnnouncement('running', 'idle', finish('error'))).toBe('Reply failed.')
  })

  it('clears when a turn starts and keeps quiet otherwise', () => {
    expect(replyAnnouncement('idle', 'running', null)).toBe('')
    expect(replyAnnouncement('idle', 'idle', finish('end_turn'))).toBeNull()
    expect(replyAnnouncement(undefined, 'idle', finish('end_turn'))).toBeNull()
  })
})

describe('ReplyStatus', () => {
  it('is a polite status that StrictMode does not make speak on mount', () => {
    const { rerender } = render(
      <StrictMode>
        <ReplyStatus status="running" finish={null} />
      </StrictMode>,
    )
    const status = screen.getByRole('status')
    expect(status).toHaveAttribute('aria-live', 'polite')
    expect(status).toHaveTextContent('')
    rerender(
      <StrictMode>
        <ReplyStatus status="idle" finish={finish('end_turn')} />
      </StrictMode>,
    )
    expect(status).toHaveTextContent('Reply finished.')
  })
})
```

`web/src/conversation/EndOfTurn.test.tsx`:

```tsx
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import EndOfTurn, { retryReason } from './EndOfTurn'

const finish = (reason: string) => ({ reason, time: 1, message: '', details: '' })

describe('retryReason', () => {
  it('offers a retry for a canceled or failed turn once the session is idle', () => {
    expect(retryReason(finish('canceled'), false)).toBe('canceled')
    expect(retryReason(finish('error'), false)).toBe('error')
    expect(retryReason(finish('error'), true)).toBeNull()
    expect(retryReason(finish('end_turn'), false)).toBeNull()
    expect(retryReason(null, false)).toBeNull()
  })
})

describe('EndOfTurn', () => {
  it('shows the session error with Retry and Dismiss', async () => {
    const onRetry = vi.fn()
    const onDismiss = vi.fn()
    render(
      <EndOfTurn
        error={{ session_id: 's1', code: 'prompt_failed', error: 'The prompt could not run.' }}
        retryReason={null}
        onRetry={onRetry}
        onDismiss={onDismiss}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('The prompt could not run.')
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(onRetry).toHaveBeenCalled()
    expect(onDismiss).toHaveBeenCalled()
  })

  it('offers Retry under a canceled turn, and nothing for a clean one', async () => {
    const onRetry = vi.fn()
    const { rerender } = render(<EndOfTurn error={null} retryReason="canceled" onRetry={onRetry} onDismiss={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Retry the last prompt' }))
    expect(onRetry).toHaveBeenCalled()
    rerender(<EndOfTurn error={null} retryReason={null} onRetry={onRetry} onDismiss={vi.fn()} />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('offers no Retry for an error a retry cannot fix', () => {
    render(
      <EndOfTurn
        error={{ session_id: 's1', code: 'summarize_failed', error: 'The session could not be compacted.' }}
        retryReason={null}
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })
})
```

Append to `describe('Conversation', …)` in
`web/src/conversation/Conversation.test.tsx`:

```tsx
  it('offers Retry under a canceled last turn and announces the end', () => {
    const onRetry = vi.fn()
    const canceled: WireMessage = {
      ...entry('m2', 'half'),
      parts: [{ type: 'text', data: { text: 'half' } }, { type: 'finish', data: { reason: 'canceled', time: 2 } }],
    }
    const { rerender } = render(<Conversation {...props({ status: 'running', messages: [messages[0], canceled] })} />)
    rerender(
      <Conversation
        {...props({ status: 'idle', messages: [messages[0], canceled], endOfTurn: { error: null, onRetry, onDismissError: vi.fn() } })}
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent('Reply canceled.')
    expect(screen.getByRole('button', { name: 'Retry the last prompt' })).toBeInTheDocument()
    expect(screen.getByTestId('conversation-log')).toHaveAttribute('aria-live', 'off')
  })
```

Append to `describe('ConversationContainer', …)` in
`web/src/conversation/ConversationContainer.test.tsx` (a client whose
`sendForm` records the call; add `act` and `userEvent` to the imports if
the file lacks them):

```tsx
  it('shows the open session error at the end of the log and retries the last prompt', async () => {
    const sendForm = vi.fn(async () => ({ accepted: true }))
    const client = { get: vi.fn(), send: vi.fn(), sendForm } as unknown as ApiClient
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    act(() => store.selectSession('s1'))
    store.applyFrame(snapshotFrame('s1', [message('u1', 'Port the parser', 'user')]))
    store.applyFrame({ seq: 9, type: 'web_error', payload: { session_id: 's1', code: 'prompt_failed', error: 'The prompt could not run.' } })
    render(<ConversationContainer client={client} store={store} storage={memoryStorage()} />)
    expect(screen.getByRole('alert')).toHaveTextContent('The prompt could not run.')
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    const form = sendForm.mock.calls[0][1] as FormData
    expect(sendForm.mock.calls[0][0]).toBe('/api/sessions/s1/prompt')
    expect(form.get('prompt')).toBe('Port the parser')
    expect(store.get().error).toBeNull()
  })
```

`bootstrap`, `snapshotFrame`, `row` and `message` are the file's
existing fixtures.

In `web/src/App.test.tsx`, drop any case that renders `Alert`, and add:

```tsx
  it('no longer draws the M1 alert row', () => {
    render(<App />)
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()
  })
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/conversation src/App.test.tsx; cd ..`
Expected: FAIL: `Failed to resolve import "./ReplyStatus"` and
`"./EndOfTurn"`; the container shows the error above the conversation
(through `Alert`) with no Retry.

- [ ] **Step 3: Write the reply status and the end-of-turn rows**

`web/src/conversation/ReplyStatus.tsx`:

```tsx
import { useEffect, useRef, useState } from 'react'

import type { SessionStatus } from '../api/wire'
import type { FinishPart } from '../chat/parts'
import { isTurnActive } from '../chat/toolStatus'
import styles from './Conversation.module.css'

// replyAnnouncement answers what the status should say after a status
// change: a sentence when a live turn ends, '' when one starts, null to
// keep what it says.
export function replyAnnouncement(
  previous: SessionStatus | undefined,
  next: SessionStatus | undefined,
  finish: FinishPart | null,
): string | null {
  const wasLive = isTurnActive(previous)
  const isLive = isTurnActive(next)
  if (!wasLive && isLive) {
    return ''
  }
  if (!wasLive || isLive) {
    return null
  }
  if (finish?.reason === 'canceled') {
    return 'Reply canceled.'
  }
  if (finish?.reason === 'error') {
    return 'Reply failed.'
  }
  return 'Reply finished.'
}

export interface ReplyStatusProps {
  status: SessionStatus | undefined
  finish: FinishPart | null
}

// ReplyStatus is the log's one announcement. The previous status lives in a
// ref the effect reads and writes in one step, so StrictMode's second mount
// run sees an unchanged status and says nothing.
export default function ReplyStatus({ status, finish }: ReplyStatusProps) {
  const [text, setText] = useState('')
  const previous = useRef(status)
  useEffect(() => {
    const said = replyAnnouncement(previous.current, status, finish)
    previous.current = status
    if (said !== null) {
      setText(said)
    }
  }, [status, finish])
  return (
    <p role="status" aria-live="polite" className={styles.srOnly}>
      {text}
    </p>
  )
}
```

`web/src/conversation/EndOfTurn.tsx`:

```tsx
import type { WebError } from '../api/wire'
import type { FinishPart } from '../chat/parts'
import styles from './Conversation.module.css'

// retryableCodes are the web_error codes a second try can fix: the prompt
// never ran, or the agent was still starting.
export const retryableCodes = ['prompt_failed', 'agent_starting']

export function retryReason(finish: FinishPart | null, live: boolean): 'canceled' | 'error' | null {
  if (live || finish === null) {
    return null
  }
  return finish.reason === 'canceled' || finish.reason === 'error' ? finish.reason : null
}

export interface EndOfTurnProps {
  error: WebError | null
  retryReason: 'canceled' | 'error' | null
  onRetry: (() => void) | null
  onDismiss(): void
}

// EndOfTurn is the row under the last turn: the session's error, which a
// retry may fix, or a retry for a turn that ended early. Only the error's
// sentence is the alert, so its buttons are not read with it.
export default function EndOfTurn({ error, retryReason: reason, onRetry, onDismiss }: EndOfTurnProps) {
  if (error !== null) {
    return (
      <div className={styles.endRow}>
        <p role="alert" className={styles.endError} data-code={error.code}>
          {error.error}
        </p>
        {onRetry !== null && retryableCodes.includes(error.code) ? (
          <button type="button" className={styles.older} onClick={onRetry}>
            Retry
          </button>
        ) : null}
        <button type="button" className={styles.older} onClick={onDismiss}>
          Dismiss
        </button>
      </div>
    )
  }
  if (reason === null || onRetry === null) {
    return null
  }
  return (
    <div className={styles.endRow}>
      <span>{reason === 'canceled' ? 'The reply was canceled.' : 'The reply failed.'}</span>
      <button type="button" className={styles.older} onClick={onRetry} aria-label="Retry the last prompt">
        Retry
      </button>
    </div>
  )
}
```

Append to `web/src/conversation/Conversation.module.css`:

```css
/* The reply status is heard, never seen. */
.srOnly {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}

.endRow {
  --end-error-fg: var(--dsw-alias-state-error-primary);
  display: flex;
  gap: 8px;
  align-items: baseline;
  margin: 4px 16px;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
}

.endError {
  flex: 1;
  margin: 0;
  padding: 6px 10px;
  border: 1px solid var(--dsw-alias-state-error-primary);
  border-radius: var(--dsw-radius-sm);
  color: var(--end-error-fg);
}
```

- [ ] **Step 4: Render them in the log**

In `web/src/conversation/Conversation.tsx`:

- add to `ConversationProps`:

```ts
  // endOfTurn is the session's error and the retry the container offers;
  // without it the log draws neither row.
  endOfTurn?: { error: WebError | null; onRetry: (() => void) | null; onDismissError(): void }
```

- in `Log`, find the last drawn assistant message's finish:

```tsx
  const lastFinish = useMemo(() => {
    const last = drawn.findLast((entry) => entry.role === 'assistant')
    return last === undefined ? null : finishOf(messageParts(last))
  }, [drawn])
```

- after the `.body` div, inside the section:

```tsx
      <ReplyStatus status={status} finish={lastFinish} />
      {endOfTurn !== undefined ? (
        <EndOfTurn
          error={endOfTurn.error}
          retryReason={retryReason(lastFinish, live)}
          onRetry={endOfTurn.onRetry}
          onDismiss={() => {
            // The row is about to go; the focus moves to the log it ended.
            log.current?.focus({ preventScroll: true })
            endOfTurn.onDismissError()
          }}
        />
      ) : null}
```

(imports: `type WebError`; `finishOf`, `messageParts`; `ReplyStatus`;
`EndOfTurn`, `retryReason`.)

- [ ] **Step 5: Wire the container and drop the alert**

In `web/src/composer/ComposerContainer.tsx`, add
`onSent?(text: string): void` to the props and call
`onSent?.(draftText(draft))` right after `api.sendPrompt` resolves.

In `web/src/conversation/ConversationContainer.tsx`, in
`SessionConversation`:

```tsx
  const api = useMemo(() => createComposerApi(client), [client])
  const toasts = useToasts()
  const error = useStore(store, visibleSessionError)
  // lastSent is the prompt this tab last sent for the session; a prompt
  // that failed before the agent wrote it is only known here.
  const [lastSent, setLastSent] = useState<string | null>(null)
  const retryText = lastSent ?? recallList(messages)[0] ?? null
  const retry = useMemo(
    () =>
      sessionId === null || retryText === null
        ? null
        : () => {
            store.dismissError()
            api
              .sendPrompt(sessionId, { text: retryText, files: [], mentions: [] })
              .catch((cause: unknown) => toasts.push('error', errorText(cause)))
          },
    [api, retryText, sessionId, store, toasts],
  )
  const endOfTurn = useMemo(
    () => ({ error, onRetry: retry, onDismissError: store.dismissError }),
    [error, retry, store],
  )
```

pass `endOfTurn={endOfTurn}` to `Conversation` and
`onSent={setLastSent}` to `ComposerContainer` (imports: `useState`,
`createComposerApi`, `useToasts`, `errorText`, `visibleSessionError`,
`recallList`).

In `web/src/App.tsx`, remove `<Alert store={gateway.store} />` and its
import; delete `web/src/app/Alert.tsx`, `web/src/app/Alert.module.css`
and `web/src/app/Alert.test.tsx`:

```bash
git rm web/src/app/Alert.tsx web/src/app/Alert.module.css web/src/app/Alert.test.tsx
```

Append to `web/src/theme/chatColors.test.ts`:

```ts
import conversationCss from '../conversation/Conversation.module.css?raw'

describe('end-of-turn colours', () => {
  it('keeps the error row ink at 4.5:1 on the page in both themes', () => {
    const local = vars(conversationCss, 'light')
    for (const sheet of [light, dark]) {
      const ink = rgbOf(local.get('end-error-fg') ?? '', sheet)
      expect(contrast(ink, rgbOf('var(--dsw-alias-bg-base)', sheet))).toBeGreaterThanOrEqual(4.5)
    }
  })
})
```

- [ ] **Step 6: Run the tests and verify they pass**

Run: `cd web && npx vitest run src && npm run typecheck; cd ..`
Expected: every test passes; no file imports `app/Alert` any more
(`grep -rn "app/Alert\|./Alert'" web/src` prints nothing).

- [ ] **Step 7: Rebuild and commit**

```bash
cd web && npm run build && npm run budget && cd ..
git add -A web/src internal/web/dist
git commit -m "feat(web): announce replies and offer retry at the end of a turn"
```

---
## Task 18: The webfake M3 composer scenario

The `m3` scenario already exists from the old web mode: `SeedM3` gives
the fake a model config with reasoning levels (`ModelConfig`: Model One
with `low`/`high` and toggleable thinking), two custom commands
(`M3Commands`: `user:fix` with a required `FILE`, `project:hello`), the
`go-tests` skill, two MCP prompts (`github:triage` with a required
`topic`, `notes:summary`), a side-question answer, and the plan handoff
wiring in `cmd/webfake/main.go`. This task adds what the composer specs
drive on top of it:

- three sessions: "Compose a prompt" (one finished exchange, so recall
  has a prompt), "Plan the parser" (the ready plan), and nothing else
  shared, so each spec reads its own session;
- workspace files for `@` completion, written under the fake's working
  directory (`WEBFAKE_PROJECT_DIR` in the e2e fixture);
- a run that behaves like the agent's queue: a prompt for a busy session
  joins its queue and returns at once, the run drains the queue in
  order, a prompt containing "slowly" holds its turn until it is
  stopped (or five seconds pass), and Stop cancels the turn and clears
  the queue, as `coordinator.Cancel` does;
- an automation answer for `/goal` and `/loop` (the m4b seams answer
  only for m4b);
- a permission mode switch that publishes `permission_mode_changed`, as
  the real `permissionService.SetPermissionMode` does; the fake keeps
  quiet by default so no existing test sees a new event.

**Files:**
- Create: `internal/web/webtest/seed_composer.go`,
  `internal/web/webtest/seed_composer_test.go`
- Modify: `internal/web/webtest/fake.go` (`Fake.OnCancel`,
  `AgentCancel`, `Fake.EmitModeChanges`, `PermissionSetMode`)
- Modify: `internal/web/cmd/webfake/main.go` (the m3 branch)

**Interfaces:**
- Consumes: `Scripted(f *Fake)` (`script.go`); `Fake.SetSessionBusy`,
  `SetSessionQueued`, `AgentQueuedPromptsList`, `AddSession`,
  `AddMessage`, `Emit`; `notify.RunComplete`.
- Produces:
  - `const ComposerSession = "s-m3-compose"`, `ComposerPlanSession = "s-m3-plan"`
  - `SeedComposer(f *Fake, clock time.Time) error`
  - `ComposerRun(f *Fake, next func(ctx context.Context, sid, prompt string, att []message.Attachment) error) func(ctx context.Context, sid, prompt string, att []message.Attachment) error`
  - `ComposerAutomation(ctx context.Context, sessionID, name, args string) (string, error)`
  - `Fake.OnCancel func(sessionID string)`, `Fake.EmitModeChanges bool`
  - webfake `m3`: the composer seeds, `ComposerRun` around `Scripted`,
    plan mode on with the plan ready for `ComposerPlanSession`.

- [ ] **Step 1: Write the failing seed tests**

`internal/web/webtest/seed_composer_test.go`:

```go
package webtest

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/permission"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/stretchr/testify/require"
)

func TestSeedComposer(t *testing.T) {
	t.Parallel()
	f := NewFake()
	f.WorkDir = t.TempDir()
	require.NoError(t, SeedComposer(f, time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC)))

	s, err := f.GetSession(t.Context(), ComposerSession)
	require.NoError(t, err)
	require.Equal(t, "Compose a prompt", s.Title)
	msgs, err := f.ListMessages(t.Context(), ComposerSession)
	require.NoError(t, err)
	require.Len(t, msgs, 2)
	require.Equal(t, message.User, msgs[0].Role)

	_, err = f.GetSession(t.Context(), ComposerPlanSession)
	require.NoError(t, err)
	data, err := os.ReadFile(filepath.Join(f.WorkDir, "internal", "parser", "parser.go"))
	require.NoError(t, err)
	require.Contains(t, string(data), "package parser")
}

// recordingNext is a next run that records its prompts and returns.
func recordingNext(got chan<- string) func(context.Context, string, string, []message.Attachment) error {
	return func(_ context.Context, _, prompt string, _ []message.Attachment) error {
		got <- prompt
		return nil
	}
}

func TestComposerRunQueuesBehindABusySession(t *testing.T) {
	t.Parallel()
	f := NewFake()
	got := make(chan string, 4)
	run := ComposerRun(f, recordingNext(got))
	f.SetSessionBusy("s1", true)
	require.NoError(t, run(t.Context(), "s1", "second", nil))
	require.Equal(t, []string{"second"}, f.AgentQueuedPromptsList("s1"))
	require.Empty(t, got, "a queued prompt does not run yet")
}

func TestComposerRunDrainsTheQueueInOrder(t *testing.T) {
	t.Parallel()
	f := NewFake()
	got := make(chan string, 4)
	run := ComposerRun(f, recordingNext(got))
	f.SetSessionQueued("s1", []string{"second", "third"})
	require.NoError(t, run(t.Context(), "s1", "first", nil))
	require.Equal(t, "first", <-got)
	require.Equal(t, "second", <-got)
	require.Equal(t, "third", <-got)
	require.Empty(t, f.AgentQueuedPromptsList("s1"))
	require.False(t, f.AgentIsSessionBusy("s1"))
}

func TestComposerRunStopsASlowTurnAndClearsTheQueue(t *testing.T) {
	t.Parallel()
	f := NewFake()
	run := ComposerRun(f, recordingNext(make(chan string, 4)))
	done := make(chan error, 1)
	go func() { done <- run(t.Context(), "s1", "write it slowly", nil) }()
	require.Eventually(t, func() bool { return f.AgentIsSessionBusy("s1") }, 2*time.Second, 10*time.Millisecond)
	f.SetSessionQueued("s1", []string{"later"})
	f.AgentCancel("s1")
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("the slow turn did not stop")
	}
	require.Empty(t, f.AgentQueuedPromptsList("s1"))
	require.False(t, f.AgentIsSessionBusy("s1"))
}

func TestSeedComposerPublishesModeChanges(t *testing.T) {
	t.Parallel()
	f := NewFake()
	f.WorkDir = t.TempDir()
	require.NoError(t, SeedComposer(f, time.Now()))
	events := f.SubscribeEvents(t.Context())
	f.PermissionSetMode(permission.PermissionModeYolo)
	select {
	case ev := <-events:
		changed, ok := ev.(pubsub.Event[permission.ModeChangedEvent])
		require.True(t, ok, "got %T", ev)
		require.Equal(t, permission.PermissionModeYolo, changed.Payload.Mode)
	case <-time.After(2 * time.Second):
		t.Fatal("no mode change was published")
	}
}

func TestComposerAutomation(t *testing.T) {
	t.Parallel()
	reply, err := ComposerAutomation(t.Context(), "s1", "goal", "ship the parser")
	require.NoError(t, err)
	require.Equal(t, "Goal set: ship the parser", reply)
	reply, err = ComposerAutomation(t.Context(), "s1", "goal", "status")
	require.NoError(t, err)
	require.Equal(t, "Goal: ship the parser (in progress)", reply)
}
```

- [ ] **Step 2: Run them to verify they fail**

Run: `go test ./internal/web/webtest -run 'TestSeedComposer|TestComposer' -count=1`
Expected: FAIL to compile with `undefined: SeedComposer`.

- [ ] **Step 3: Add the cancel hook to the fake**

In `internal/web/webtest/fake.go`, add beside `OnRun`:

```go
	// OnCancel, when set, runs after AgentCancel records its call, so a
	// scripted run can stop the turn it is playing.
	OnCancel func(sessionID string)
```

and, beside it,

```go
	// EmitModeChanges makes PermissionSetMode publish the mode change the
	// real permission service publishes. Off by default, so the tests that
	// count events see none they did not ask for.
	EmitModeChanges bool
```

`PermissionSetMode` gains, after its `record` call:

```go
	if f.EmitModeChanges {
		f.Emit(pubsub.Event[permission.ModeChangedEvent]{Type: pubsub.UpdatedEvent, Payload: permission.ModeChangedEvent{Mode: m}})
	}
```

and `AgentCancel` becomes:

```go
func (f *Fake) AgentCancel(sessionID string) {
	f.record("AgentCancel:" + sessionID)
	if f.OnCancel != nil {
		f.OnCancel(sessionID)
	}
}
```

- [ ] **Step 4: Write the seed, the run and the automation**

`internal/web/webtest/seed_composer.go`:

```go
package webtest

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/charmbracelet/crush/internal/agent/notify"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/charmbracelet/crush/internal/session"
)

// The composer sessions the M3 browser specs drive.
const (
	ComposerSession     = "s-m3-compose"
	ComposerPlanSession = "s-m3-plan"
	// composerSlowTurn bounds a "slowly" turn nobody stops.
	composerSlowTurn = 5 * time.Second
)

// composerFiles are the workspace files @ completion finds.
var composerFiles = map[string]string{
	"internal/parser/parser.go":      "package parser\n\n// Parse reads one token stream.\nfunc Parse() {}\n",
	"internal/parser/parser_test.go": "package parser\n",
	"README.md":                      "# Parser\n",
}

// SeedComposer adds the composer sessions and writes the workspace files
// under f.WorkDir. Call it after SeedM3.
func SeedComposer(f *Fake, clock time.Time) error {
	for rel, content := range composerFiles {
		path := filepath.Join(f.WorkDir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			return err
		}
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			return err
		}
	}
	f.EmitModeChanges = true
	at := clock.Unix()
	f.AddSession(session.Session{ID: ComposerSession, Title: "Compose a prompt", CreatedAt: at, UpdatedAt: at + 2})
	f.AddSession(session.Session{ID: ComposerPlanSession, Title: "Plan the parser", CreatedAt: at, UpdatedAt: at + 1})
	for _, m := range []message.Message{
		{
			ID: ComposerSession + "-u", SessionID: ComposerSession, Role: message.User, CreatedAt: at, UpdatedAt: at,
			Parts: []message.ContentPart{message.TextContent{Text: "Read the parser package"}},
		},
		{
			ID: ComposerSession + "-a", SessionID: ComposerSession, Role: message.Assistant, CreatedAt: at + 1, UpdatedAt: at + 1,
			Model: "claude-sonnet", Provider: "anthropic",
			Parts: []message.ContentPart{
				message.TextContent{Text: "The parser has one file and one test."},
				message.Finish{Reason: message.FinishReasonEndTurn, Time: at + 1},
			},
		},
		{
			ID: ComposerPlanSession + "-u", SessionID: ComposerPlanSession, Role: message.User, CreatedAt: at, UpdatedAt: at,
			Parts: []message.ContentPart{message.TextContent{Text: "Plan the parser port"}},
		},
		{
			ID: ComposerPlanSession + "-a", SessionID: ComposerPlanSession, Role: message.Assistant, CreatedAt: at + 1, UpdatedAt: at + 1,
			Parts: []message.ContentPart{
				message.TextContent{Text: "## Plan\n\n1. Port the lexer.\n2. Port the parser."},
				message.Finish{Reason: message.FinishReasonEndTurn, Time: at + 1},
			},
		},
	} {
		f.AddMessage(m)
	}
	return nil
}

// ComposerRun plays the agent's queue around next. A prompt for a busy
// session joins its queue and returns, as sessionAgent.Run does; a run
// drains the queue in order before it ends. A prompt containing "slowly"
// holds its turn until Stop or composerSlowTurn. Stop cancels the turn
// and clears the queue, as coordinator.Cancel does.
func ComposerRun(f *Fake, next func(ctx context.Context, sid, prompt string, att []message.Attachment) error) func(ctx context.Context, sid, prompt string, att []message.Attachment) error {
	var mu sync.Mutex
	cancels := make(map[string]context.CancelFunc)
	f.OnCancel = func(sid string) {
		mu.Lock()
		cancel := cancels[sid]
		mu.Unlock()
		f.SetSessionQueued(sid, nil)
		if cancel != nil {
			cancel()
		}
	}
	return func(ctx context.Context, sid, prompt string, att []message.Attachment) error {
		if f.AgentIsSessionBusy(sid) {
			f.SetSessionQueued(sid, append(f.AgentQueuedPromptsList(sid), prompt))
			return nil
		}
		turn, cancel := context.WithCancel(ctx)
		mu.Lock()
		cancels[sid] = cancel
		mu.Unlock()
		f.SetSessionBusy(sid, true)
		defer func() {
			mu.Lock()
			delete(cancels, sid)
			mu.Unlock()
			cancel()
			f.SetSessionBusy(sid, false)
			f.Emit(pubsub.Event[notify.RunComplete]{Type: pubsub.CreatedEvent, Payload: notify.RunComplete{
				SessionID: sid, Cancelled: turn.Err() != nil,
			}})
		}()
		for current := prompt; ; {
			if err := playTurn(turn, f, next, sid, current, att); err != nil {
				return nil
			}
			att = nil
			queued := f.AgentQueuedPromptsList(sid)
			if len(queued) == 0 || turn.Err() != nil {
				return nil
			}
			f.SetSessionQueued(sid, queued[1:])
			current = queued[0]
		}
	}
}

// playTurn runs one prompt: a slow one holds until stopped, any other is
// next's to play. It reports the turn's context error once it was stopped.
func playTurn(ctx context.Context, f *Fake, next func(context.Context, string, string, []message.Attachment) error, sid, prompt string, att []message.Attachment) error {
	if !strings.Contains(prompt, "slowly") {
		_ = next(ctx, sid, prompt, att)
		return ctx.Err()
	}
	now := time.Now().Unix()
	user := message.Message{
		ID: f.nextID("u"), SessionID: sid, Role: message.User, CreatedAt: now, UpdatedAt: now,
		Parts: []message.ContentPart{message.TextContent{Text: prompt}},
	}
	f.AddMessage(user)
	f.Emit(pubsub.Event[message.Message]{Type: pubsub.CreatedEvent, Payload: user})
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(composerSlowTurn):
		return nil
	}
}

// composerGoal is the goal the scripted terminal holds; the automation
// answer reads and writes it.
var composerGoal struct {
	sync.Mutex
	text string
}

// ComposerAutomation answers /goal and /loop the way the terminal's reply
// reads, with no scheduler behind it.
func ComposerAutomation(_ context.Context, _, name, args string) (string, error) {
	composerGoal.Lock()
	defer composerGoal.Unlock()
	switch {
	case name == "loop":
		return "Loop scheduled: " + args, nil
	case args == "status" && composerGoal.text == "":
		return "No goal is set.", nil
	case args == "status":
		return "Goal: " + composerGoal.text + " (in progress)", nil
	case args == "clear":
		composerGoal.text = ""
		return "Goal cleared.", nil
	default:
		composerGoal.text = args
		return "Goal set: " + args, nil
	}
}
```

`composerGoal` is process state: the automation test runs in a fresh
test binary, and in webfake one process is one scenario, so no two
readers share it by surprise.

- [ ] **Step 5: Wire the scenario into webfake**

In `internal/web/cmd/webfake/main.go`, inside `if m3 {` after the
`SeedM3` call:

```go
		if err := webtest.SeedComposer(fake, clock); err != nil {
			fmt.Fprintln(os.Stderr, "webfake:", err)
			os.RemoveAll(teamDir)
			os.Exit(1)
		}
		fake.OnRun = webtest.ComposerRun(fake, webtest.Scripted(fake))
		opts.OnAutomation = webtest.ComposerAutomation
```

and after `g, err := web.Start(ctx, opts)` succeeds, beside the other
post-start seeds:

```go
	if m3 {
		// The terminal reports a ready plan only in plan mode.
		g.SetInputMode(true)
		g.SetPlanReady(webtest.ComposerPlanSession)
	}
```

- [ ] **Step 6: Run the tests, vet and format**

Run: `gofumpt -w internal/web && go vet ./internal/web/... && go test ./internal/web/... -count=1 -race`
Expected: `ok` for every package; `TestSeedM3` still passes (the
composer seed is separate).

Run: `go build -o /tmp/webfake-m3 ./internal/web/cmd/webfake`
Expected: the build succeeds; Task 19's specs start this binary.

- [ ] **Step 7: Commit**

```bash
git add internal/web/webtest internal/web/cmd/webfake
git commit -m "test(web): seed the webfake M3 composer scenario"
```

---
## Task 19: The Playwright composer spec, the CSP listener and the axe scan

One spec per milestone (spec, Testing): `web/e2e/composer.spec.ts`
drives the composer in Chromium against the `m3` webfake (Task 18). Real
typing reaches Lexical here, which jsdom cannot do, and the CSP listener
proves the editor, the chips, the menus and the thumbnails cause no
violation. Every test that sends gets a fresh gateway, because a send
changes the session it lands in.

**Files:**
- Modify: `web/e2e/support/webfake.ts` (`scenario: 'm3'`, the
  `composerApp` fixture)
- Create: `web/e2e/composer.spec.ts`
- Modify: `web/e2e/accessibility.spec.ts` (the composer with its menu
  open)

**Interfaces:**
- Consumes: the m3 scenario, `ComposerSession` ("Compose a prompt") and
  `ComposerPlanSession` ("Plan the parser") (Task 18); every composer
  control's role and name from Tasks 6 to 17.
- Produces: `composerApp: Webfake` (a fresh `WEBFAKE_SCENARIO=m3`
  gateway per test).

- [ ] **Step 1: Teach the fixture the M3 scenario**

In `web/e2e/support/webfake.ts`, widen
`scenario?: 'm1' | 'm2'` to `scenario?: 'm1' | 'm2' | 'm3'`, add
`composerApp: Webfake` to the test-scoped fixture types
(`base.extend<{ freshApp: PendingWebfake; streamApp: StreamWebfake; composerApp: Webfake }, …>`),
and add the fixture beside `streamApp`:

```ts
  // composerApp is a fresh M3 gateway per test: a send changes the
  // session it lands in, so no two tests may share one.
  composerApp: async ({}, use) => {
    const running = await startWebfake({ scenario: 'm3' })
    await use(running.app)
    await running.stop()
  },
```

- [ ] **Step 2: Write the composer spec**

`web/e2e/composer.spec.ts`:

```ts
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Page } from '@playwright/test'

import { expect, test } from './support/webfake'

function watchCsp(page: Page): string[] {
  const reports: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) {
      reports.push(message.text())
    }
  })
  return reports
}

async function openSession(page: Page, title: string) {
  await page.getByRole('navigation', { name: 'Sessions' }).getByText(title, { exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
}

function editor(page: Page) {
  return page.getByRole('textbox', { name: 'Message' })
}

function log(page: Page) {
  return page.getByTestId('conversation-log')
}

function toasts(page: Page) {
  return page.getByRole('region', { name: 'Notifications' })
}

async function type(page: Page, text: string) {
  await editor(page).click()
  await page.keyboard.type(text)
}

test('sends a prompt, follows the reply and announces its end', async ({ page, composerApp }) => {
  const violations = watchCsp(page)
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await type(page, 'Port the lexer')
  await page.keyboard.press('Enter')
  await expect(log(page).getByText('Signal received. Port the lexer')).toBeVisible()
  await expect(editor(page)).toHaveText('')
  await expect(page.getByRole('status').filter({ hasText: 'Reply finished.' })).toHaveCount(1)
  expect(violations).toEqual([])
})

test('keeps a draft per session across a switch and a reload', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await type(page, 'half a thought')
  await openSession(page, 'Plan the parser')
  await expect(editor(page)).toHaveText('')
  await openSession(page, 'Compose a prompt')
  await expect(editor(page)).toHaveText('half a thought')
  await page.reload()
  await openSession(page, 'Compose a prompt')
  await expect(editor(page)).toHaveText('half a thought')
})

test('recalls the previous prompt with ArrowUp', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await editor(page).click()
  await page.keyboard.press('ArrowUp')
  await expect(editor(page)).toHaveText('Read the parser package')
})

test('runs /note from a leading chip and toasts it', async ({ page, composerApp }) => {
  const violations = watchCsp(page)
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await type(page, '/no')
  const menu = page.getByRole('listbox', { name: 'Commands' })
  await expect(menu.getByRole('option', { name: /\/note/ })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(editor(page).locator('[data-chip="command"]')).toHaveText('/note')
  await page.keyboard.type('buy milk')
  await page.keyboard.press('Enter')
  await expect(toasts(page).getByText('Note added.')).toBeVisible()
  expect(violations).toEqual([])
})

test('asks for a command argument, then runs it', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await type(page, '/user:fix')
  // Enter picks only a ready row; wait for the command group to answer.
  await expect(page.getByRole('listbox', { name: 'Commands' }).getByRole('option', { name: /\/user:fix/ })).toBeVisible()
  await page.keyboard.press('Enter')
  const form = page.getByRole('form', { name: 'Arguments for /user:fix' })
  await expect(form.getByRole('textbox', { name: 'File (required)' })).toBeFocused()
  await page.keyboard.type('parser.go')
  await form.getByRole('button', { name: 'Run' }).click()
  await expect(log(page).getByText('Fix parser.go and make sure the tests still pass.').first()).toBeVisible()
})

test('mentions a file with @ and sends it', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  // The query names one file exactly, so the first option is known.
  await type(page, 'Fix @parser.go')
  const files = page.getByRole('listbox', { name: 'Files' })
  await expect(files.getByRole('option').first()).toContainText('parser.go')
  await page.keyboard.press('Enter')
  await expect(editor(page).locator('[data-chip="mention"]')).toHaveText('@internal/parser/parser.go')
  await page.keyboard.press('Enter')
  await expect(log(page).getByText('Signal received. Fix @internal/parser/parser.go')).toBeVisible()
})

test('attaches a file, shows it, and sends it with the prompt', async ({ page, composerApp }) => {
  const violations = watchCsp(page)
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  const dir = mkdtempSync(join(tmpdir(), 'composer-e2e-'))
  const file = join(dir, 'notes.txt')
  writeFileSync(file, 'the parser notes')
  await page.getByLabel('Attach files').setInputFiles(file)
  await expect(page.getByRole('list', { name: 'Attachments' })).toContainText('notes.txt')
  await type(page, 'Read the notes')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('list', { name: 'Attachments' })).toHaveCount(0)
  await expect(log(page).getByText('Signal received. Read the notes')).toBeVisible()
  expect(violations).toEqual([])
})

test('queues behind a running turn, clears the queue and stops', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await type(page, 'Write it slowly')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible()
  await type(page, 'and then the tests')
  await page.getByRole('button', { name: 'Queue' }).click()
  const queue = page.getByRole('region', { name: 'Queued prompts' })
  await expect(queue).toContainText('1 prompt queued')
  await expect(queue).toContainText('and then the tests')
  await queue.getByRole('button', { name: 'Clear queue' }).click()
  await expect(queue).toHaveCount(0)
  await page.getByRole('button', { name: 'Stop' }).click()
  await expect(page.getByRole('button', { name: 'Stop' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
})

test('switches the model, its effort and the permission mode', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await page.getByRole('button', { name: /^Model: Model One/ }).click()
  await page.getByRole('radio', { name: 'high' }).check()
  await expect(page.getByRole('button', { name: 'Model: Model One · high' })).toBeVisible()
  await page.getByRole('button', { name: 'Permissions: Ask' }).click()
  await page.getByRole('radio', { name: /Auto-approve/ }).check()
  await expect(page.getByRole('button', { name: 'Permissions: Auto-approve' })).toBeVisible()
})

test('hands a ready plan off to code mode', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Plan the parser')
  await expect(page.getByRole('button', { name: 'Plan mode' })).toHaveAttribute('aria-pressed', 'true')
  const card = page.getByRole('region', { name: 'Plan ready' })
  await card.getByRole('button', { name: 'Start coding' }).click()
  await expect(card).toHaveCount(0)
})

test('answers a side question in its own card', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await type(page, '/ask')
  await expect(page.getByRole('listbox', { name: 'Commands' }).getByRole('option', { name: /\/ask/ })).toBeVisible()
  await page.keyboard.press('Enter')
  await page.keyboard.type('How does the parser work?')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('region', { name: 'Side question' })).toContainText('The parser uses a recursive descent.')
  await expect(log(page).getByText('How does the parser work?')).toHaveCount(0)
})

test('jumps to a turn from the rail', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await type(page, 'Port the lexer')
  await page.keyboard.press('Enter')
  await expect(log(page).getByText('Signal received. Port the lexer')).toBeVisible()
  await page.getByRole('button', { name: 'Turn 1: Read the parser package' }).click()
  await expect(log(page).getByText('Read the parser package', { exact: true })).toBeInViewport()
})
```

Two checks above rest on the scripted reply: `Scripted` answers
`Signal received. <prompt>`, and the command `user:fix` sends its
substituted text, which `Scripted` echoes in its reply as well as in the
user message (hence `.first()`).

- [ ] **Step 3: Scan the composer with axe**

Append to `web/e2e/accessibility.spec.ts`:

```ts
test('the composer has no serious accessibility violations, menu open', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await page.getByRole('navigation', { name: 'Sessions' }).getByText('Compose a prompt', { exact: true }).click()
  await page.getByRole('textbox', { name: 'Message' }).click()
  await page.keyboard.type('/')
  await expect(page.getByRole('listbox', { name: 'Commands' })).toBeVisible()
  await page.getByRole('button', { name: /^Model:/ }).focus()

  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  const serious = results.violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical',
  )
  expect(
    serious.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      targets: violation.nodes.map((node) => node.target),
    })),
  ).toEqual([])
})
```

(the file already imports `AxeBuilder`; the `composerApp` fixture comes
from the same `test`.) A `color-contrast` finding is fixed in the CSS
file the token lives in and pinned by a `composerColors.test.ts` case;
it is never excluded from the scan.

- [ ] **Step 4: Run the suite**

```bash
cd web && npm run typecheck && LD_LIBRARY_PATH=/tmp/alsa-stub npm run e2e && cd ..
```

Expected: the shell, chat, accessibility and composer specs pass. Run
the queue and typing tests three times
(`LD_LIBRARY_PATH=/tmp/alsa-stub npx playwright test e2e/composer.spec.ts --repeat-each=3 -g "queues|draft|mentions"`)
to show they are not flaky; a flake is a bug in the composer or in
`ComposerRun`, not in the spec.

- [ ] **Step 5: Commit**

```bash
git add web/e2e
git commit -m "test(web): drive the M3 composer in Playwright with a CSP check"
```

---
## Task 20: Whole-branch verification

No commit: this task either passes or sends the work back to the task
that broke it. Run it from a clean checkout of `main` after PRs 1 to 19
merged.

**Files:** none.

**Interfaces:**
- Consumes: every task above.
- Produces: a verified M3 on `main`, the baseline M4 builds on.

- [ ] **Step 1: Run the Go side**

```bash
export PATH="$HOME/.local/bin:$PATH"
go build ./...
go test ./internal/web/... ./internal/wire/... -count=1 -race
go test ./internal/web -run 'TestEveryRouteRequiresTheToken|TestStateChangingRequestsNeedAnOrigin|TestStaticServedWithoutAuthAndHeaders|TestGoldenCoversEveryFrameType|TestFrameGolden' -count=1 -v
go vet ./...
gofumpt -l . | tee /tmp/gofumpt-m3.txt
test ! -s /tmp/gofumpt-m3.txt
task lint
./scripts/check_log_capitalization.sh
```

Expected: the build prints nothing; every package reports `ok`; the
named security and contract tests each print `--- PASS` (no route was
added, so the registry walk covers exactly the M2 set and the CSP is
unchanged); `go vet` and `gofumpt -l` are quiet; `task lint` and the log
check exit 0.

- [ ] **Step 2: Run the frontend side**

```bash
cd web
npm ci
npm ls lexical @lexical/plain-text @lexical/history @lexical/utils
npm run typecheck
npm test
npm run build
npm run budget
cd ..
git diff --exit-code -- internal/web/dist
test -z "$(git status --porcelain --untracked-files=all -- internal/web/dist)"
```

Expected: every Lexical package resolves to `0.53.0` and nothing else;
typecheck quiet; every test passing; the budget printing `Shiki: lazy`,
`KaTeX: lazy`, `Composer extras: lazy` and `Trigger menu: lazy` with
first paint under 600 KiB; the committed build matching a fresh one byte
for byte.

- [ ] **Step 3: Run the browser suite**

```bash
cd web && LD_LIBRARY_PATH=/tmp/alsa-stub npm run e2e && cd ..
```

Expected: the shell, chat, composer and accessibility specs pass.

- [ ] **Step 4: Check the global rules hold in the source**

```bash
grep -rnE 'dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML' web/src || echo "no HTML injection"
grep -rnE "new Function|\beval\(" web/src || echo "no eval"
grep -rnE "style=\{\{" web/src --include=*.tsx | grep -v 'conversation/Conversation.tsx' || echo "inline style only for virtualizer geometry"
grep -rn "@lexical/react" web/package.json web/src || echo "no React binding for Lexical"
grep -rn "from './triggers/TriggerMenu'\|from \"./triggers/TriggerMenu\"" web/src/composer/Composer.tsx || echo "the menu is only imported lazily"
grep -rn "from './editor/extras'" web/src/composer/Composer.tsx || echo "the extras are only imported lazily"
grep -rln "4b399c39a6d1479cd84ca591b4d7c88e24d38a96" web/src | sort
grep -rn "app/Alert" web/src || echo "the M1 alert is gone"
```

Expected: the six echoes; the DSH-pinned list now also names
`composer/editor/ContentEditable.tsx`, `composer/editor/Editor.module.css`,
`composer/editor/keymap.ts`, `composer/triggers/detect.ts`,
`composer/triggers/menu.ts`, `composer/triggers/TriggerMenu.module.css`
and `conversation/TurnRail.module.css`, each listed in
`web/THIRD_PARTY_NOTICES.md`; and the last echo.

- [ ] **Step 5: Check the milestone by hand**

Run `go run . --web` in a real session and confirm, in the tab:

1. Typing, Shift+Enter, Enter: the prompt sends, the reply streams, the
   draft clears. A Japanese or Chinese IME's Enter commits the
   candidate and does not send.
2. A draft written in one session is still there after switching away
   and back, and after a reload.
3. `/` lists the Crush actions, the custom commands, the skills and the
   MCP prompts; `/compact` toasts, `/export` toasts the file path,
   `/note x` toasts, `/ask x` opens the side answer, `/goal x` opens the
   goal strip and Status answers.
4. A custom command with an argument opens the argument form; Run starts
   its turn.
5. `@` completes workspace files; a mentioned file reaches the agent (the
   reply can quote it without a `view` call).
6. A dropped image and a pasted screenshot attach, show a thumbnail, and
   reach the agent; a 40 MB file is refused with a toast.
7. While a turn runs, Send reads Queue; a queued prompt shows in the
   strip, Clear queue empties it, Stop ends the turn; the browser and the
   TUI agree on the queue.
8. The model picker switches the model and the effort; the TUI shows the
   same model. The permission picker switches to Auto-approve and back.
9. Plan mode toggles the TUI's mode; a ready plan shows the handoff card,
   and Start coding switches the TUI to code mode.
10. Opening a tool row in the last message while a reply streams keeps
    the view still; the turn rail jumps between turns; a screen reader
    hears "Reply finished." once per reply.
11. Light and dark themes keep chips, menus, toasts and pickers legible;
    the console shows no CSP report.

---

### Decisions this plan made that the brief did not

- **One new frame, per-session.** `session_queue` is published from the
  gateway (`refreshSessionQueue`) after a detached run returns, after a
  queue clear, and on every event that refreshes a status, with a
  dedupe; the agent is unchanged. It is a per-session frame so the hub
  buffers it behind a subscription's snapshot; a global frame could
  reach a tab before the snapshot it is newer than.
- **`@` mentions attach, as in the TUI.** The prompt route reads a
  repeated `mentions` field and attaches each file from inside the
  working directory (symlinks resolved, `..` and absolute paths
  refused, 20 files, 5 MiB each, missing files and directories
  skipped). The prompt text keeps the `@path` either way. The TUI's
  "already read and unchanged" skip is not ported: the gateway has no
  per-session read tracker of its own.
- **No route is added**, so the CSP and the route registry auth test
  stay as they are; Task 20 re-runs them.
- **Lexical on its vanilla binding**, as DSH runs it: no
  `@lexical/react`. Chips are token-mode `TextNode`s instead of DSH's
  React decorator nodes, so no portal or React tree lives inside the
  editor and a chip's label is real text.
- **"Lexical plugins load lazily" is read as**: the core and the
  plain-text binding are first paint (the first keystroke must land),
  and the undo history, the trigger detection, the menu keys and the
  menu component are two lazy chunks with budget markers.
- **`/` is live only at the start of the draft.** Crush's commands are
  whole-prompt actions; DSH's inline `/` with its URL carve-outs would
  fire on every path a person types.
- **Commands run, skills chip, actions chip when they take text.** A
  custom command or MCP prompt runs on the pick (after an argument form
  when it has arguments), as the TUI palette does; a skill is a chip
  attached as Markdown on send; compact and export run on the pick;
  goal, loop, note and ask put a leading chip and take the rest of the
  draft as their argument.
- **The permission picker offers Ask and Auto-approve only.** Sysadmin
  is shown when the terminal set it and can be left, never entered.
- **The plan mode chip reports, never guesses.** It shows the terminal's
  reported mode; a refused switch is the global `agent_busy` error, a
  toast.
- **"Keep planning" is local.** There is no dismiss route; the card
  hides until the terminal reports a plan again.
- **Retry sends text only**: the prompt this tab last sent for the
  session, or the session's last user message. Attachments are not
  kept after a send.
- **Global errors are toasts, session errors are a row at the end of
  the log**, and M1's `Alert` is deleted. Info toasts leave after 6 s;
  error toasts stay until dismissed.
- **A reader expansion unpins the log.** Opening a tool row, a reasoning
  block or "Show all" unpins before the content grows, and "Back to
  bottom" returns; the follow rule for streamed content is unchanged.
- **The turn rail is a plain list of the loaded turns.** DSH's
  virtualized rail and its outline of unloaded turns need an outline
  endpoint Crush does not have.
- **A long reply keeps its head as Markdown.** Past 32 KiB the head up to
  the last paragraph break outside a fence renders as Markdown and only
  the rest as text, so crossing the cap mid-stream changes nothing on
  screen.
- **The webfake `m3` scenario is reused**, not replaced: the old web
  mode's M3 seeds (commands, skills, MCP prompts, model config, plan
  handoff wiring) are exactly what the composer needs, and the composer
  seed adds sessions, files, a queue-faithful run and a goal answer.
- **No `!` shell in the composer.** The spec's mapping table lists `!`
  shell among the `/` menu and Settings items, but the M3 row does not;
  the gateway route exists, and it lands with M6's Settings work or a
  later composer pass.

### Notes for whoever executes this

- The Go tests must keep working at every intermediate commit; only
  Tasks 1, 2 and 18 touch Go.
- `docs/web-mode.md` keeps its "being rebuilt" note until M6; the
  preview banner stays until M6.
- If a version pinned above is no longer on the registry when a task
  runs, use the newest patch of the same minor for all four Lexical
  packages together, record it in the PR description, and rerun
  `npm run budget`.
- M4's approval and question cards replace the composer while active
  (spec, `interactions/`). Hide the composer then rather than unmount
  it: its editor holds the selection and the undo history, which the
  stored draft does not.
- Tests drive the editor through Lexical's API (`web/src/composer/testing.ts`)
  because jsdom cannot type into a contenteditable; real typing is the
  Playwright spec's job.
