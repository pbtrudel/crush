# Web UI M4 (Interactions) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the web UI the four things the agent waits on the person
for: the approval card for a tool permission, the question card for an
`ask` batch, the GPG and SSH secure prompts, and provider sign-in (API
key, OAuth device code, OAuth loopback with a pasted code, AWS SSO), plus
the two deferrals M3 left for M4: the `!` shell prefix in the composer
and cards that hide the composer without unmounting it.

**Architecture:** The gateway already carries almost everything: the
`permission_request`/`permission_notification`,
`question_batch_request`/`question_batch_notification`, `secure_prompt`,
`signin` and `agent_event` frames, the bootstrap's `permissions`,
`questions`, `secure_prompts`, `signin` and `aws_sso` fields, and the
grant, answer, cancel, pinentry, SSH, sign-in and shell routes. One Go
gap is closed: a subagent asks with its own session id, which no tab
selects and no sidebar row shows, so the gateway resolves each request to
its top-level session, counts it toward that row's status and writes
`root_session_id` into the request entity. The frontend gains
`web/src/interactions/` (wire schemas live in `api/wire.ts`, state in
`store/app.ts`): an `InteractionDock` above the composer that shows the
selected session's approval or question card while the composer is hidden
with a class, a modal layer for the secure prompt and the sign-in dialog
(the app shell goes `inert` behind it), a notice strip for the security
key touch and the AWS SSO refresh, toast actions for re-authentication,
and a live shell card fed by `shell_output`. Three M3 carries close on
the way: background errors stop overwriting the session error, a
compaction that finds the agent starting says so, and every composer
request gets a timeout so a run that never answers frees its session.

**Tech Stack:** React 18.3, Vite 6, TypeScript strict, CSS Modules,
`clsx`, `zod` 4 (jitless), Vitest 4 with Testing Library and jsdom,
Playwright with `@axe-core/playwright`. No new npm dependency and no new
Go module. Go 1.27.4 and testify for the Go tasks.

**Spec:** `docs/superpowers/specs/2026-11-27-web-ui-dsh-design.md`. Read
"Milestones" (the M4 row), "Gateway API and stream", "Frontend structure"
(`interactions/`, `composer/`), "Composer" (the `!` and hide-not-unmount
bullets), "Porting rule", "Bundle budget", "Known limitations (M3)",
"Error handling" and "Testing" before Task 1. The M3 plan
(`docs/superpowers/plans/2026-11-28-web-ui-m3-composer.md`) is the state
this plan starts from and shows the conventions it follows; the M3 ledger
(`/tmp/m3-archive/progress.md`) holds the rulings this plan carries.

Every file, symbol and test name below was checked against `origin/main`
at `c802873a4` (2026-11-28, the M3 merge). The plan names code by symbol,
never by line number.

Worktree: `/home/pbtrudel/git/.crush-worktrees/web-ui-m4`, branch
`crush/web-ui-m4` from `origin/main` at `c802873a4`. Every path in a
command below is relative to that worktree.

Date: 2026-11-28.

### What already exists, feature by feature

| M4 feature | Gateway route or frame | State |
|---|---|---|
| Approval card | `permission_request`, `permission_notification` (global, `session_id` in the payload); bootstrap `permissions`; `POST /api/permissions/grant` `{id, action: allow\|allow_session\|deny}` (404 `not_pending`) | exists; a subagent's request names a session no tab selects: **Task 1** |
| Question card | `question_batch_request`, `question_batch_notification`; bootstrap `questions`; `POST /api/questions/answer` `{batch_id, answers}`, `POST /api/questions/cancel` `{batch_id}` (404 `not_pending`) | exists; same subagent gap: **Task 1** |
| GPG and SSH prompts | `secure_prompt` `{prompts: SecurePrompt[]}` (the whole open set); bootstrap `secure_prompts`; `POST /api/pinentry/{answer,cancel}`, `POST /api/ssh/{answer,cancel}` (secret in the body only, 409 `not_pending`, 409 `touch_not_answerable`) | exists |
| API key sign-in | `GET /api/auth/providers`; `POST /api/auth/provider/key` (422 `key_rejected`) | exists |
| OAuth device and loopback | `POST /api/auth/provider/oauth/{start,cancel,code}`, `GET /api/auth/provider/oauth/status` (404 `no_flow`); `signin` frame; bootstrap `signin` | exists |
| AWS SSO | `agent_event` with `type` `aws_sso_auth` / `aws_sso_auth_result`; bootstrap `aws_sso` | exists |
| Re-authentication | `agent_event` with `type` `re_authenticate` and `provider_id` | exists |
| `!` shell prefix | `POST /api/sessions/{sid}/shell` `{command}` (202 `{run_id}`), `DELETE /api/shell/{run}`; per-session `shell_output` chunks and one end frame; the run persists a user message with a `shell_command` part, which M2 already draws | exists |
| webfake | `WEBFAKE_SECURE_PROMPT`, `WEBFAKE_AWS_SSO`, `WEBFAKE_SIGNIN_MS`, scripted sign-in flows (`SeedM4`), the scripted agent's "permission" and "question" prompts (`Scripted`) | exists for the old `m4`; the composer scenario does not carry them: **Task 16** |

No task adds a route or a frame type. `TestEveryRouteRequiresTheToken`
and its siblings in `internal/web/auth_test.go` walk `g.apiRoutes` and
need no new entry; Task 18 re-runs them. Task 1 adds a field to two frame
payloads, which `TestFrameGolden` forces into the golden.

### Execution order

The tasks run in order on `crush/web-ui-m4`, one reviewer gate each, and
the branch merges as one PR after Task 18, as M3 did. Each task stays
near 400 changed lines, excluding `web/package-lock.json`, the committed
`internal/web/dist` build output and `internal/web/testdata/frames.golden.json`,
so the lead can still cut any task into its own PR. Tasks 8, 10, 12 and
15 all edit `web/src/composer/Composer.tsx` or
`web/src/composer/ComposerContainer.tsx`, Tasks 8, 9, 10, 12 and 14 edit
`web/src/conversation/ConversationContainer.tsx` or `web/src/App.tsx`, and
Tasks 2, 4 and 14 edit `web/src/store/app.ts`: out-of-order or parallel
work guarantees a conflict.

Every task that touches `web/` ends by rebuilding the committed bundle
(`npm run build` in `web/`) and committing `internal/web/dist` with it,
because CI fails on a stale build.

| Task | Scope |
|---|---|
| 1 | Go: a subagent's permission or question names its top-level session |
| 2 | Background errors stop overwriting the session error; a starting compaction says so |
| 3 | Request timeouts, so a run that never answers frees its session |
| 4 | Interaction wire schemas and store state |
| 5 | The interactions API client and the resolver |
| 6 | The approval card |
| 7 | The question card |
| 8 | The interaction dock hides the composer |
| 9 | The modal layer, the secure prompt dialog and the touch notice |
| 10 | The sign-in dialog: the launcher, providers and API keys |
| 11 | The sign-in dialog: OAuth device code and loopback |
| 12 | Toast actions, re-authentication and the starting-agent hint |
| 13 | The AWS SSO card |
| 14 | Shell runs: the API, the store and the live shell card |
| 15 | The `!` shell prefix in the composer |
| 16 | The webfake `m4` interactions scenario |
| 17 | The Playwright interactions spec, the CSP listener, the axe scans and the spec's M4 notes |
| 18 | Whole-branch verification |

## Global Constraints

- Frontend stack is unchanged from M3: React 18, Vite 6, TypeScript
  strict with `noUnusedLocals` and `noUnusedParameters`, CSS Modules plus
  `clsx`, no component library, `zod` at the wire boundary, no `zustand`
  or `redux`. Node from `web/.nvmrc` (`26`). No new npm dependency.
- CSP stays `default-src 'self'; img-src 'self' data: blob:; style-src
  'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'`.
  No inline `<script>`, no `style="…"` attribute in any HTML string, no
  `innerHTML`/`dangerouslySetInnerHTML`/`outerHTML`/`insertAdjacentHTML`
  anywhere in `web/src`, no `eval`/`new Function` (zod runs `jitless`,
  set once in `web/src/api/wire.ts`), no WebAssembly. Colours come from
  classes; a React `style` prop is allowed only for the virtualizer's
  geometry in `web/src/conversation/Conversation.tsx`. Text a request
  carries (a command, a description, a diff, a question, a key holder, a
  provider name) renders as React text, never as markup.
- First-paint JavaScript stays under 600 KiB gzipped
  (`web/scripts/budget.mjs`; 228.7 KiB at the M3 merge). The four lazy
  markers (`ShikiError`, `KaTeX parse error`, `crush-lazy:composer-extras`,
  `crush-lazy:trigger-menu`) must stay out of first paint and in some
  chunk; every web task runs `npm run budget`. M4 adds no lazy chunk, and
  no interactions module may import the lazy modules statically
  (`composer/editor/extras`, `composer/triggers/TriggerMenu`, Shiki,
  KaTeX).
- DSH porting rule: every lifted file starts with a comment naming its
  DSH source path and the pinned commit
  `4b399c39a6d1479cd84ca591b4d7c88e24d38a96` and lists what changed;
  `web/THIRD_PARTY_NOTICES.md` names every lifted file. The pinned clone
  is `/tmp/dsh-research/repo` (read only, never build or run from it).
  Lifted in M4, styles only: `web/src/interactions/ApprovalCard.module.css`
  (`packages/client/ui-approval/src/client/ApprovalPanel.module.css`) and
  `web/src/interactions/QuestionCard.module.css`
  (`packages/client/ui-user-questions/src/client/QuestionComposer.module.css`).
  The DSH components are Cordis slot factories (`renderFactorySlot`,
  `useQuestionCard`, `actions`), so the React code is rewritten.
- Text colours meet 4.5:1 in both themes, pinned by unit tests through
  `web/src/theme/contrast.ts` (`vars`, `rgbOf`, `contrast`) in the new
  `web/src/theme/interactionColors.test.ts`. The M3 sheet rule holds: the
  dark map is the light block with the dark block on top; every card,
  dialog and notice gets an opaque surface; an ink under 4.5:1 is
  colour-mixed toward the higher-contrast end of its own ramp in both
  themes and the exact mix is pinned. jsdom applies no media CSS, so a
  colour test reads the sheet with `?raw`, never `getComputedStyle`.
- Live regions: the log stays `aria-live="off"`, and the only live
  regions stay the toast region, the reply status, the copy result and
  the error row (M3 ruling on Task 10). M4 adds none: a card that
  arrives while the focus is in the composer takes the focus (the hidden
  composer cannot keep it), and one that arrives while the focus is
  elsewhere raises an info toast; a dialog's refusal is text tied to the
  field with `aria-describedby` and the field is focused again; a
  question's Next stays disabled until it is answered, so it needs no
  validation message. Modals are `role="dialog"` with `aria-modal="true"`
  and an `inert` shell behind them, not live regions.
- Secrets (GPG passphrases and PINs, SSH passwords, provider API keys,
  pasted OAuth codes): an uncontrolled `<input>` with
  `autoComplete="off"` and `spellCheck={false}` (`type="password"` for
  every secret but the OAuth code), read once on submit and emptied
  before the request is sent; never held in React state, the store, a
  draft, `localStorage`, `sessionStorage`, a toast, an error message or a
  log line; a dialog that unmounts empties its fields. Each secret field
  has a test that types a value, submits, and asserts the field is empty,
  the store and storage do not contain the value, and `document.body`
  does not either. The gateway already refuses a secret in a query
  string and never logs or echoes one; M4 adds no Go code that reads a
  secret.
- Every `/api` route stays behind the token: `TestEveryRouteRequiresTheToken`
  walks `g.apiRoutes`. M4 adds no route and no frame type.
- The composer is hidden, never unmounted, while an approval or question
  card shows (M3 rulings on `!` and interactions): its editor keeps the
  draft, the chips, the attachments, the selection and the undo history.
- Carried M3 rulings this plan relies on: the permission picker never
  offers sysadmin; plan mode is the terminal's one global mode; the queue
  is cleared as a whole; Retry resends text only; `prompt_failed`,
  `agent_starting` and `summarize_failed` for a non-selected top-level
  session are error toasts naming the session; a `2xx` prompt answer is
  always accepted; StrictMode runs every effect twice, so no timer lives
  in a ref the second mount cannot reset.
- Tests: Vitest 4 with jsdom; any test that needs storage injects
  `memoryStorage()` from `web/src/app/storage.ts`, never `localStorage`.
- Go: testify `require`, `t.Parallel()`, `t.TempDir()`, `gofumpt -w`;
  comments on their own line start with a capital letter and end with a
  period, wrapped at 78 columns; log messages start with a capital
  letter (`./scripts/check_log_capitalization.sh`). Commits are one line,
  semantic, at most 72 characters, with no attribution and no
  `Co-authored-by:` trailer.
- Host facts: `curl` is blocked, so any manual HTTP check uses
  `python3 -I -c 'import urllib.request …'`; Playwright needs
  `LD_LIBRARY_PATH=/tmp/alsa-stub`; `task` and `golangci-lint` live in
  `~/.local/bin` (`PATH="$HOME/.local/bin:$PATH"`); `web/node_modules` is
  not installed in a fresh worktree, so the first web task runs `npm ci`
  in `web/`.

## Review Focus

1. A secret typed into the secure prompt or the sign-in dialog must leave
   no trace once submitted, whether the answer succeeds, fails or the
   dialog closes: not in the field, the DOM, the store, storage or a
   toast. Pinned by the "leaves no trace" cases of
   `web/src/interactions/SecurePromptDialog.test.tsx` (Task 9),
   `web/src/interactions/signin/KeyForm.test.tsx` (Task 10) and
   `web/src/interactions/signin/OAuthFlow.test.tsx` (Task 11), and by the
   page-content checks of `web/e2e/interactions.spec.ts` (Task 17).
2. A card arriving while the person is typing must not lose the draft,
   its chips, its attachments or its undo history, and the editor must be
   the same editor when the card goes. Pinned by the "keeps the draft"
   cases of `web/src/interactions/InteractionDock.test.tsx` (Task 8) and
   the e2e "a card keeps the draft and the file" case (Task 17).
3. An Enter pressed by reflex must not approve a flagged command: an
   auto-repeated Enter, an Enter that ends an IME composition and a
   second Enter while the first answer is in flight send nothing more,
   and on a request with a danger note Enter denies. Pinned by the
   "reflex" cases of `web/src/interactions/ApprovalCard.test.tsx`
   (Task 6).
4. A request answered elsewhere (the terminal, another tab, the run
   ending) while its card is open must close the card, and a late click
   on it must say "already answered" instead of an error. Pinned by the
   "answered elsewhere" cases of `web/src/store/app.test.ts` (Task 4) and
   `web/src/interactions/resolve.test.ts` (Task 5).
5. A subagent's permission or question must reach the parent session:
   the parent's sidebar row shows it waiting and the parent's view shows
   the card. Pinned by `TestSubagentPermissionNamesItsTopLevelSession` in
   `internal/web/roots_test.go` (Task 1), the "subagent" case of
   `web/src/store/app.test.ts` (Task 4) and the e2e subagent case
   (Task 17).

---

## File map

`web/src/interactions/` (new):

- `api.ts` (Task 5): the grant, question, secure prompt and sign-in
  routes as one typed client; `resolve.ts` (Task 5): the answer paths
  shared by the cards.
- `PermissionDetail.tsx`, `ApprovalCard.tsx`, `ApprovalCard.module.css`
  (Task 6).
- `questions.ts`, `QuestionCard.tsx`, `QuestionCard.module.css` (Task 7).
- `InteractionDock.tsx` (Task 8).
- `Modal.tsx`, `Modal.module.css`, `SecurePromptDialog.tsx`,
  `GlobalNotices.tsx`, `GlobalNotices.module.css` (Task 9; Task 13 adds
  the AWS SSO card to `GlobalNotices.tsx`).
- `signin/launcher.ts`, `signin/SignInDialog.tsx`, `signin/KeyForm.tsx`,
  `signin/SignInDialog.module.css` (Task 10; Task 11 grows the dialog);
  `signin/OAuthFlow.tsx`, `signin/links.ts` (Task 11).
- `notices.ts` (Task 12; Tasks 13 and 14 add to it).

`web/src/api/`: `wire.ts` (Task 4), `http.ts` (Task 3).
`web/src/store/app.ts` (Tasks 2, 4, 14).
`web/src/app/`: `toasts.ts` (Tasks 2, 12), `Toaster.tsx`,
`Toaster.module.css` (Task 12).
`web/src/composer/`: `api.ts` (Tasks 3, 14), `Composer.tsx`,
`Composer.module.css` (Tasks 8, 12, 15), `ComposerContainer.tsx`
(Tasks 8, 10, 12, 15), `ModelPicker.tsx`, `Picker.module.css` (Task 10),
`draft.ts` (Task 15).
`web/src/conversation/`: `ConversationContainer.tsx` (Tasks 8, 9, 14),
`EndOfTurn.test.tsx` (Task 2), `LiveShell.tsx`, `LiveShell.module.css`
(Task 14).
`web/src/App.tsx` (Tasks 9, 10, 12).
`web/src/theme/interactionColors.test.ts` (Tasks 6, 7, 9, 12, 14, 15).
`web/THIRD_PARTY_NOTICES.md` (Tasks 6, 7).

Go: `internal/web/roots.go`, `roots_test.go`, `pending.go`,
`pending_test.go`, `gateway.go`, `bootstrap.go`, `frames_test.go` and
the golden (Task 1); `internal/web/errors.go`, `errors_test.go`
(Task 2); `internal/web/webtest/seed_interactions.go`,
`seed_interactions_test.go`, `seed_m4.go`, `fake.go`,
`internal/web/cmd/webfake/main.go` (Task 16).

e2e: `web/e2e/support/webfake.ts`, `web/e2e/interactions.spec.ts`,
`web/e2e/accessibility.spec.ts` (Task 17). Spec:
`docs/superpowers/specs/2026-11-27-web-ui-dsh-design.md` (Task 17).

---
## Task 1: A subagent's permission or question names its top-level session

A subagent runs in a child session (`CreateTaskSession` gives it the id
`messageID$$toolCallID` and the parent's id as `parent_session_id`), and
its tools ask with that child id. The TUI shows every request whatever
its session; the browser shows a card only for the session on screen,
and no tab can select a child (the workspace lists top-level sessions
only), so a subagent's request would never be answerable from the web,
and `pending.interacts` would never mark the parent row waiting. The
gateway therefore resolves each request's session to its top-level
ancestor once (walking `ParentSessionID` through `GetSession`), counts
the request toward that session's status, and writes `root_session_id`
into the request entity of the live frame and of the bootstrap. The
request keeps its own `session_id`: the grant and answer routes need
nothing new.

**Files:**
- Create: `internal/web/roots.go`, `internal/web/roots_test.go`
- Modify: `internal/web/pending.go` (`pending.roots`, `newPending`,
  `setRoot`, `root`, `rootLocked`, `interacts`, `forgetSessionLocked`)
- Modify: `internal/web/gateway.go` (`pump`)
- Modify: `internal/web/bootstrap.go` (`buildBootstrap`)
- Modify: `internal/web/frames_test.go` (`goldenFrames`)
- Modify: `internal/web/testdata/frames.golden.json` (regenerated)

**Interfaces:**
- Consumes: `Workspace.GetSession(ctx, id) (session.Session, error)`;
  `innerPayload(ev any) json.RawMessage`; `encode(ev any)`;
  `g.refreshSessionStatus(sessionID string) string`.
- Produces (Go):
  - `func (p *pending) setRoot(sessionID, root string)`
  - `func (p *pending) root(sessionID string) (string, bool)` (the root,
    or the id itself and false when it was never resolved)
  - `const maxRootDepth = 8`
  - `func (g *Gateway) resolveRoot(ctx context.Context, sessionID string) string`
  - `func interactionSessionID(ev any) string`
  - `func (g *Gateway) withInteractionRoot(ev any, raw json.RawMessage) json.RawMessage`
  - `func withRootSession(raw json.RawMessage, root string) json.RawMessage`
  - `func withRootField(entity json.RawMessage, root string) (json.RawMessage, bool)`
- Produces (wire): `permission_request` and `question_batch_request`
  entities, live and in the bootstrap's `permissions` and `questions`,
  carry `"root_session_id"`: the top-level session, which is the
  request's own `session_id` when no subagent asked. Task 4 reads it.

- [ ] **Step 1: Write the failing Go tests**

`internal/web/roots_test.go`:

```go
package web

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/charmbracelet/crush/internal/permission"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/charmbracelet/crush/internal/question"
	"github.com/charmbracelet/crush/internal/session"
	"github.com/coder/websocket"
	"github.com/stretchr/testify/require"
)

// subagentSession is a child session id the way CreateAgentToolSessionID
// builds one.
const subagentSession = "m-1$$tc-sub"

// entityRoot reads root_session_id from the entity inside an event
// envelope.
func entityRoot(t *testing.T, payload json.RawMessage) string {
	t.Helper()
	var env struct {
		Payload struct {
			Root string `json:"root_session_id"`
		} `json:"payload"`
	}
	require.NoError(t, json.Unmarshal(payload, &env))
	return env.Payload.Root
}

// waitForRequestAndStatus reads frames until it has seen one frame of type
// typ and a session_status frame saying sessionID is status, in either
// order, and answers the request frame.
func waitForRequestAndStatus(t *testing.T, c *websocket.Conn, typ, sessionID, status string) testFrame {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	var request *testFrame
	sawStatus := false
	for request == nil || !sawStatus {
		f := nextFrameOfType(ctx, t, c, "")
		switch f.Type {
		case typ:
			request = &f
		case frameSessionStatus:
			var p map[string]string
			require.NoError(t, json.Unmarshal(f.Payload, &p))
			if p["session_id"] == sessionID && p["status"] == status {
				sawStatus = true
			}
		}
	}
	return *request
}

// TestSubagentPermissionNamesItsTopLevelSession pins the case the field
// exists for: a subagent asks with its own session, and the tab must find
// the request on the parent it can open.
func TestSubagentPermissionNamesItsTopLevelSession(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	fake.AddSession(session.Session{ID: subagentSession, ParentSessionID: "s1", Title: "Map the lexer"})
	c := dialStream(t, g, "")
	readFrame(t, c) // The bootstrap frame: the connection is attached.

	fake.Emit(pubsub.Event[permission.PermissionRequest]{Type: pubsub.CreatedEvent, Payload: permission.PermissionRequest{
		ID: "p-sub", SessionID: subagentSession, ToolCallID: "tc-9", ToolName: "bash",
	}})
	f := waitForRequestAndStatus(t, c, "permission_request", "s1", statusPendingInteraction)
	require.Equal(t, "s1", entityRoot(t, f.Payload))

	b := g.buildBootstrap(t.Context())
	require.Len(t, b.Permissions, 1)
	var entity map[string]any
	require.NoError(t, json.Unmarshal(b.Permissions[0], &entity))
	require.Equal(t, "s1", entity["root_session_id"])
	require.Equal(t, subagentSession, entity["session_id"], "the request keeps the session that asked")
	statuses := map[string]string{}
	for _, row := range b.Sessions {
		statuses[row.ID] = row.Status
	}
	require.Equal(t, statusPendingInteraction, statuses["s1"], "the parent row waits for the person")
}

// TestSubagentQuestionNamesItsTopLevelSession is the same rule for a
// question batch.
func TestSubagentQuestionNamesItsTopLevelSession(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	fake.AddSession(session.Session{ID: subagentSession, ParentSessionID: "s1"})
	c := dialStream(t, g, "")
	readFrame(t, c)

	fake.Emit(pubsub.Event[question.Request]{Type: pubsub.CreatedEvent, Payload: question.Request{
		ID: "q-sub", SessionID: subagentSession,
		Questions: []question.Question{{ID: "q1", Type: question.TypeFreeText, Text: "Which file?"}},
	}})
	f := waitForRequestAndStatus(t, c, "question_batch_request", "s1", statusPendingInteraction)
	require.Equal(t, "s1", entityRoot(t, f.Payload))

	b := g.buildBootstrap(t.Context())
	require.Len(t, b.Questions, 1)
	var entity map[string]any
	require.NoError(t, json.Unmarshal(b.Questions[0], &entity))
	require.Equal(t, "s1", entity["root_session_id"])
}

// TestTopLevelRequestNamesItself pins the common case: the field is always
// there, so the tab never has to guess.
func TestTopLevelRequestNamesItself(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	c := dialStream(t, g, "")
	readFrame(t, c)
	fake.Emit(pubsub.Event[permission.PermissionRequest]{Type: pubsub.CreatedEvent, Payload: permission.PermissionRequest{
		ID: "p-1", SessionID: "s1", ToolCallID: "tc-1", ToolName: "edit",
	}})
	f := waitForRequestAndStatus(t, c, "permission_request", "s1", statusPendingInteraction)
	require.Equal(t, "s1", entityRoot(t, f.Payload))
}

// TestPendingCountsASubagentTowardItsRoot pins the bookkeeping the status
// and the run-end cleanup read.
func TestPendingCountsASubagentTowardItsRoot(t *testing.T) {
	t.Parallel()
	p := newPending()
	p.setRoot(subagentSession, "s1")
	p.observe(pubsub.Event[permission.PermissionRequest]{Type: pubsub.CreatedEvent, Payload: permission.PermissionRequest{
		ID: "p1", SessionID: subagentSession, ToolCallID: "tc1",
	}})
	require.True(t, p.interacts("s1"), "the parent waits for the person")
	require.True(t, p.interacts(subagentSession))
	require.False(t, p.interacts("s2"))

	root, known := p.root(subagentSession)
	require.True(t, known)
	require.Equal(t, "s1", root)
	root, known = p.root("s2")
	require.False(t, known)
	require.Equal(t, "s2", root)

	p.observe(runCompleteEvent("s1"))
	require.Empty(t, p.permissions(), "the parent's run end ends its subagent's wait")
}

// TestResolveRootStopsOnACycle keeps bad data from spinning the pump.
func TestResolveRootStopsOnACycle(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	fake.AddSession(session.Session{ID: "a", ParentSessionID: "b"})
	fake.AddSession(session.Session{ID: "b", ParentSessionID: "a"})
	require.Contains(t, []string{"a", "b"}, g.resolveRoot(t.Context(), "a"))
}

// TestResolveRootForgetsAFailedRead keeps a request on its own session
// when the walk cannot read it, and lets a later request try again.
func TestResolveRootForgetsAFailedRead(t *testing.T) {
	t.Parallel()
	g, _ := startTest(t)
	require.Equal(t, "gone", g.resolveRoot(t.Context(), "gone"))
	_, known := g.pending.root("gone")
	require.False(t, known, "a failed read is not remembered")
}
```

- [ ] **Step 2: Run them to verify they fail**

Run: `go test ./internal/web -run 'TestSubagent|TestTopLevelRequestNamesItself|TestPendingCountsASubagent|TestResolveRoot' -count=1`
Expected: FAIL to compile with `p.setRoot undefined` and
`g.resolveRoot undefined`.

- [ ] **Step 3: Teach `pending` the roots**

In `internal/web/pending.go`, add to the `pending` struct after `sso`:

```go
	// roots maps a session that asked for a permission or a question to
	// the top-level session it runs under, as the gateway resolved it. A
	// top-level session maps to itself.
	roots map[string]string
```

In `newPending`, add `roots: make(map[string]string),` beside `qs`.
Add after `newPending`:

```go
// setRoot records the top-level session sessionID runs under.
func (p *pending) setRoot(sessionID, root string) {
	if sessionID == "" || root == "" {
		return
	}
	p.mu.Lock()
	p.roots[sessionID] = root
	p.mu.Unlock()
}

// root answers the top-level session sessionID runs under and whether the
// gateway resolved it. An unresolved session answers itself.
func (p *pending) root(sessionID string) (string, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	root, ok := p.roots[sessionID]
	if !ok {
		return sessionID, false
	}
	return root, true
}

// rootLocked is root for a caller that holds the lock.
func (p *pending) rootLocked(sessionID string) string {
	if root, ok := p.roots[sessionID]; ok {
		return root
	}
	return sessionID
}
```

In `forgetSessionLocked`, both loops match the root too:

```go
	for id, req := range p.perms {
		if req.SessionID == sessionID || p.rootLocked(req.SessionID) == sessionID {
			delete(p.perms, id)
		}
	}
	p.compact()
	for id, q := range p.qs {
		if q.SessionID == sessionID || p.rootLocked(q.SessionID) == sessionID {
			delete(p.qs, id)
		}
	}
	p.compactQuestions()
```

and `interacts` becomes:

```go
// interacts reports whether a permission or a question for sessionID, or
// for a subagent running under it, still waits for an answer.
func (p *pending) interacts(sessionID string) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, req := range p.perms {
		if req.SessionID == sessionID || p.rootLocked(req.SessionID) == sessionID {
			return true
		}
	}
	for _, batch := range p.qs {
		if batch.SessionID == sessionID || p.rootLocked(batch.SessionID) == sessionID {
			return true
		}
	}
	return false
}
```

- [ ] **Step 4: Resolve roots and write them into the entities**

`internal/web/roots.go`:

```go
package web

import (
	"context"
	"encoding/json"

	"github.com/charmbracelet/crush/internal/permission"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/charmbracelet/crush/internal/question"
)

// maxRootDepth bounds the walk up a subagent's parents. A subagent can
// start its own, but no real tree is this deep, and a cycle in the data
// must not spin the pump.
const maxRootDepth = 8

// resolveRoot answers the top-level session sessionID runs under. The
// parents are read once per session and remembered; a read that fails
// stops the walk where it is and is not remembered, so the request stays
// on the session it names and a later one tries again.
func (g *Gateway) resolveRoot(ctx context.Context, sessionID string) string {
	if sessionID == "" {
		return ""
	}
	if root, ok := g.pending.root(sessionID); ok {
		return root
	}
	root := sessionID
	for range maxRootDepth {
		s, err := g.ws.GetSession(ctx, root)
		if err != nil {
			return root
		}
		if s.ParentSessionID == "" {
			break
		}
		root = s.ParentSessionID
	}
	g.pending.setRoot(sessionID, root)
	return root
}

// interactionSessionID names the session a permission or question request
// asks for, or "" for any other event.
func interactionSessionID(ev any) string {
	switch e := ev.(type) {
	case pubsub.Event[permission.PermissionRequest]:
		return e.Payload.SessionID
	case pubsub.Event[question.Request]:
		return e.Payload.SessionID
	}
	return ""
}

// withInteractionRoot writes root_session_id into a request frame, so a tab
// shows a subagent's request on the session row the person can open. Every
// other frame passes through unchanged.
func (g *Gateway) withInteractionRoot(ev any, raw json.RawMessage) json.RawMessage {
	sessionID := interactionSessionID(ev)
	if sessionID == "" {
		return raw
	}
	root, _ := g.pending.root(sessionID)
	return withRootSession(raw, root)
}

// withRootSession writes root into the entity inside an event envelope. An
// envelope it cannot read is returned as it was.
func withRootSession(raw json.RawMessage, root string) json.RawMessage {
	var env map[string]json.RawMessage
	if err := json.Unmarshal(raw, &env); err != nil {
		return raw
	}
	inner, ok := withRootField(env["payload"], root)
	if !ok {
		return raw
	}
	env["payload"] = inner
	out, err := json.Marshal(env)
	if err != nil {
		return raw
	}
	return out
}

// withRootField writes root_session_id into one entity, and reports false
// for an entity that is not a JSON object.
func withRootField(entity json.RawMessage, root string) (json.RawMessage, bool) {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(entity, &fields); err != nil || fields == nil {
		return entity, false
	}
	value, err := json.Marshal(root)
	if err != nil {
		return entity, false
	}
	fields["root_session_id"] = value
	out, err := json.Marshal(fields)
	if err != nil {
		return entity, false
	}
	return out, true
}
```

In `internal/web/gateway.go`, `pump`, the event branch becomes (the
first and the two marked blocks are new):

```go
			// A request names the session that asked; the top-level session
			// it runs under is resolved before the pending store sees it, so
			// the status and the frame below both read the root.
			if sessionID := interactionSessionID(ev); sessionID != "" {
				g.resolveRoot(g.ctx, sessionID)
			}
			if g.pending.observe(ev) {
				g.publishSecurePrompts()
			}
			sessionID := statusSessionID(ev)
			if sessionID != "" {
				status := g.refreshSessionStatus(sessionID)
				// The agent clears its busy flag after it publishes
				// run_complete, so a run end can still read running.
				// The value comes from the refresh, so a busy flag that
				// clears right after it cannot skip the re-checks.
				if runEnded(ev) && status == statusRunning {
					g.settleSessionStatus(sessionID)
				}
				// A subagent waiting for the person makes its top-level
				// session wait too: that is the row the person can open.
				if root, _ := g.pending.root(sessionID); root != sessionID {
					g.refreshSessionStatus(root)
				}
			}
			if typ, raw, ok := encode(ev); ok {
				raw = g.withInteractionRoot(ev, raw)
				if sid := eventSessionID(ev); sid != "" {
					g.hub.publishSession(sid, typ, raw)
				} else {
					g.hub.publish(typ, raw)
				}
			}
```

(the `refreshSessionQueue` block after it is unchanged).

In `internal/web/bootstrap.go`, add the import
`"github.com/charmbracelet/crush/internal/permission"` and replace

```go
	b.Permissions = entities(g.pending.permissions())
```

and the trailing `for _, q := range g.pending.questions()` loop with:

```go
	// Each request carries the top-level session it waits in, the same
	// field the live frame carries.
	for _, req := range g.pending.permissions() {
		raw := innerPayload(pubsub.Event[permission.PermissionRequest]{Type: pubsub.CreatedEvent, Payload: req})
		if raw == nil {
			continue
		}
		root, _ := g.pending.root(req.SessionID)
		if withRoot, ok := withRootField(raw, root); ok {
			raw = withRoot
		}
		b.Permissions = append(b.Permissions, raw)
	}
```

placed where `b.Permissions = entities(...)` was, and, where the
questions loop was:

```go
	for _, q := range g.pending.questions() {
		raw := innerPayload(pubsub.Event[question.Request]{Type: pubsub.CreatedEvent, Payload: q})
		if raw == nil {
			continue
		}
		root, _ := g.pending.root(q.SessionID)
		if withRoot, ok := withRootField(raw, root); ok {
			raw = withRoot
		}
		b.Questions = append(b.Questions, raw)
	}
```

(`b.Permissions` is already initialised to `[]json.RawMessage{}` in the
struct literal and `b.Questions = []json.RawMessage{}` stays before the
loop, so both arrays stay non-nil.)

- [ ] **Step 5: Run the new tests and verify they pass**

Run: `go test ./internal/web -run 'TestSubagent|TestTopLevelRequestNamesItself|TestPendingCountsASubagent|TestResolveRoot|TestPending|TestBootstrap|TestStatus' -count=1 -race`
Expected: `ok  github.com/charmbracelet/crush/internal/web`.

- [ ] **Step 6: Put the field in the golden**

In `internal/web/frames_test.go`, `goldenFrames`, the fixture loop
becomes:

```go
	for name, ev := range fixtureEvents() {
		typ, raw, ok := encode(ev)
		require.True(t, ok, name)
		// The pump writes the top-level session into every request it
		// sends; the fixtures ask for s1 itself.
		if typ == pubsub.PayloadTypePermissionRequest || typ == pubsub.PayloadTypeQuestionRequest {
			raw = withRootSession(raw, "s1")
		}
		require.NotContains(t, out, typ, "two fixtures share the frame type %s", typ)
		out[typ] = frame{Seq: 1, Type: typ, Session: eventSessionID(ev), Payload: raw}
	}
```

Run: `go test ./internal/web -run TestFrameGolden -update -count=1 && go test ./internal/web -run 'TestFrameGolden|TestGoldenCoversEveryFrameType' -count=1`
Expected: the second run prints `ok`; `git diff internal/web/testdata`
shows `"root_session_id": "s1"` added to the `permission_request` and
`question_batch_request` entities and nothing else.

Run: `cd web && npm ci && npx vitest run src/api/wire.golden.test.ts; cd ..`
Expected: PASS (the frontend schemas pass unknown fields through).

- [ ] **Step 7: Run the whole Go package and format**

Run: `gofumpt -w internal/web && go vet ./internal/web/... && go test ./internal/web/... -count=1 -race`
Expected: `ok` for `internal/web` and `internal/web/webtest`.

- [ ] **Step 8: Commit**

```bash
git add internal/web
git commit -m "feat(web): name the top-level session of a subagent request"
```

---
## Task 2: Background errors stop overwriting the session error; a starting compaction says so

Two M3 carries on the session error model (ledger, Tasks 6 and 17):

- The store has one `error` slot. A global `web_error`, or a prompt,
  start or compact failure in a session the tab is not showing, lands
  in that slot, is forwarded as a toast and then dismissed, which wipes
  the inline error row of the session on screen. M4 adds more traffic
  while the person waits on cards, so the slot is fixed now: those
  errors become notices in a queue the toaster drains, and the slot only
  ever holds the error of the session on screen or of a watched
  subagent. A subscribe refusal for a top-level session the tab is not
  showing is dropped instead of parked in the slot.
- A compaction that finds the agent starting reuses the prompt's
  `agent_starting` payload, so the end-of-turn row offers a prompt Retry
  for a compaction. It gets its own code, `summarize_starting`, which is
  not in `retryableCodes` and is in the background set.

**Files:**
- Modify: `internal/web/errors.go` (`summarizeFailure`),
  `internal/web/errors_test.go`
- Modify: `web/src/store/app.ts` (`Notice`, `maxNotices`,
  `backgroundErrorCodes`, `AppState.notices`, `AppStore.takeNotices`,
  `reduceFrame` `web_error`)
- Modify: `web/src/app/toasts.ts` (`forwardGlobalErrors`,
  `backgroundErrorCodes` moves to the store), `web/src/app/toasts.test.ts`
- Modify: `web/src/store/app.test.ts`,
  `web/src/conversation/EndOfTurn.test.tsx`
- Modify: `internal/web/dist` (rebuilt)

**Interfaces:**
- Consumes: `WebError` (`web/src/api/wire.ts`); `Toasts.push`.
- Produces (`web/src/store/app.ts`):
  - `type Notice = { kind: 'error'; error: WebError }` (Tasks 4 and 14
    add kinds to this union)
  - `const maxNotices = 16`
  - `const backgroundErrorCodes: ReadonlySet<string>` =
    `prompt_failed`, `agent_starting`, `summarize_failed`,
    `summarize_starting`
  - `AppState.notices: Notice[]` (initial `[]`, kept across a bootstrap)
  - `AppStore.takeNotices<K extends Notice['kind']>(kind: K): Extract<Notice, { kind: K }>[]`
    (removes and answers the notices of one kind; writes nothing when
    there are none)
- Produces (Go): `summarizeFailure` answers code `summarize_starting`
  with `"Crush is starting the agent; compact the session again in a
  moment"` for `workspace.ErrAgentNotInitialized`.

- [ ] **Step 1: Write the failing Go test**

Append to `internal/web/errors_test.go`:

```go
// TestSummarizeFailureNamesTheCompaction keeps a compaction that found the
// agent starting from reading as a failed prompt, which the tab would offer
// to retry as one.
func TestSummarizeFailureNamesTheCompaction(t *testing.T) {
	t.Parallel()
	p := summarizeFailure("s1", fmt.Errorf("summarize: %w", workspace.ErrAgentNotInitialized))
	require.Equal(t, map[string]string{
		"session_id": "s1",
		"code":       "summarize_starting",
		"error":      "Crush is starting the agent; compact the session again in a moment",
	}, p)
	require.Equal(t, "summarize_failed", summarizeFailure("s1", errors.New("boom"))["code"])
}
```

Run: `go test ./internal/web -run TestSummarizeFailureNamesTheCompaction -count=1`
Expected: FAIL: the code is `agent_starting`.

- [ ] **Step 2: Give the compaction its code**

In `internal/web/errors.go`, `summarizeFailure` becomes:

```go
// summarizeFailure is the web_error payload for a detached compaction that
// could not run. A not-ready agent has its own code, so the tab does not
// offer to retry a prompt it never sent; anything else keeps the fixed
// message, never the workspace error.
func summarizeFailure(sessionID string, err error) map[string]string {
	if errors.Is(err, workspace.ErrAgentNotInitialized) {
		return webErrorPayload(sessionID, "summarize_starting", agentStartingText+"; compact the session again in a moment")
	}
	return webErrorPayload(sessionID, "summarize_failed", "The session could not be compacted.")
}
```

Run: `gofumpt -w internal/web && go test ./internal/web -count=1 -race`
Expected: `ok`.

- [ ] **Step 3: Write the failing frontend tests**

Append to `web/src/store/app.test.ts` (it already imports
`createAppStore` and `memoryStorage`; add `backgroundErrorCodes` to the
`./app` import):

```ts
describe('error notices', () => {
  function twoSessions() {
    const store = createAppStore(memoryStorage())
    store.set({
      sessions: [
        { id: 's1', parent_session_id: '', title: 'Parser refactor', message_count: 2, updated_at: 20, status: 'idle' },
        { id: 's2', parent_session_id: '', title: 'Tests', message_count: 0, updated_at: 10, status: 'idle' },
      ],
      selectedSessionId: 's1',
    })
    return store
  }
  const own = { session_id: 's1', code: 'prompt_failed', error: 'The prompt could not run.' }

  it("keeps the selected session's error when a background one lands", () => {
    const store = twoSessions()
    store.applyFrame(frame('web_error', own))
    store.applyFrame(frame('web_error', { session_id: 's2', code: 'prompt_failed', error: 'The prompt could not run.' }, 2))
    expect(store.get().error).toEqual(own)
    expect(store.takeNotices('error').map((notice) => notice.error.session_id)).toEqual(['s2'])
    expect(store.get().notices).toEqual([])
  })

  it('keeps it when a global one lands', () => {
    const store = twoSessions()
    store.applyFrame(frame('web_error', own))
    store.applyFrame(frame('web_error', { session_id: '', code: 'mcp_auth_failed', error: 'The MCP server could not be authorised.' }, 2))
    expect(store.get().error).toEqual(own)
    expect(store.takeNotices('error')).toHaveLength(1)
  })

  it('drops a refusal for a session the tab is not showing', () => {
    const store = twoSessions()
    store.applyFrame(frame('web_error', own))
    store.applyFrame(frame('web_error', { session_id: 's2', code: 'unknown_session', error: 'no such session' }, 2))
    expect(store.get().error).toEqual(own)
    expect(store.get().notices).toEqual([])
  })

  it('keeps the newest notices only', () => {
    const store = twoSessions()
    for (let index = 0; index < maxNotices + 3; index += 1) {
      store.applyFrame(frame('web_error', { session_id: '', code: 'x', error: `e${index}` }, index + 1))
    }
    const notices = store.takeNotices('error')
    expect(notices).toHaveLength(maxNotices)
    expect(notices[0].error.error).toBe('e3')
  })

  it('treats a compaction that found the agent starting as background news', () => {
    expect(backgroundErrorCodes.has('summarize_starting')).toBe(true)
  })

  it('writes nothing when there is nothing to take', () => {
    const store = twoSessions()
    let calls = 0
    store.subscribe(() => {
      calls += 1
    })
    expect(store.takeNotices('error')).toEqual([])
    expect(calls).toBe(0)
  })
})
```

(also add `maxNotices` to the import.)

In `web/src/app/toasts.test.ts`, the case "stays silent for a subscribe
refusal" now expects the refusal dropped:

```ts
      expect(toasts.get(), code).toEqual([])
      expect(store.get().error, code).toBeNull()
```

and append to the `forwardGlobalErrors` describe:

```ts
  it("keeps the session on screen's inline error when a background one is toasted", () => {
    const store = backgroundStore()
    const toasts = createToasts()
    const stop = forwardGlobalErrors(store, toasts)
    const own = { session_id: 's2', code: 'prompt_failed', error: 'The prompt could not run.' }
    store.applyFrame({ seq: 1, type: 'web_error', payload: own })
    store.applyFrame({ seq: 2, type: 'web_error', payload: { session_id: 's1', code: 'summarize_starting', error: 'Crush is starting the agent; compact the session again in a moment' } })
    expect(toasts.get()).toMatchObject([
      { tone: 'error', text: 'Parser refactor: Crush is starting the agent; compact the session again in a moment' },
    ])
    expect(store.get().error).toEqual(own)
    stop()
  })
```

In `web/src/conversation/EndOfTurn.test.tsx`, append inside
`describe('EndOfTurn')`:

```tsx
  it('offers no prompt Retry for a compaction that found the agent starting', () => {
    render(
      <EndOfTurn
        error={{ session_id: 's1', code: 'summarize_starting', error: 'Crush is starting the agent; compact the session again in a moment' }}
        retryReason={null}
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Retry the last prompt' })).toBeNull()
  })
```

- [ ] **Step 4: Run them to verify they fail**

Run: `cd web && npx vitest run src/store/app.test.ts src/app/toasts.test.ts src/conversation/EndOfTurn.test.tsx; cd ..`
Expected: FAIL: `store.takeNotices is not a function`,
`backgroundErrorCodes` and `maxNotices` are not exported, and the
selected error is overwritten. The EndOfTurn case already passes (the
code is not in `retryableCodes`); it pins the rule.

- [ ] **Step 5: Add the notice queue**

In `web/src/store/app.ts`, after `unknownSessionCode`:

```ts
// Notice is something the tab announces once and forgets: a toast's
// content waiting for the toaster. Errors that are not the session on
// screen's are notices, so they never take the slot its inline row reads.
export type Notice = { kind: 'error'; error: WebError }

// maxNotices bounds the queue: a burst keeps its newest entries.
export const maxNotices = 16

// backgroundErrorCodes are the failures raised for a top-level session
// the tab is not showing that become toasts naming the session: a prompt
// that never ran, an agent that was still starting, and a compaction that
// failed or found the agent starting. A subscribe refusal is the stream's
// own concern and is dropped.
export const backgroundErrorCodes: ReadonlySet<string> = new Set([
  'prompt_failed',
  'agent_starting',
  'summarize_failed',
  'summarize_starting',
])

// pushNotice appends one notice, keeping the newest maxNotices.
function pushNotice(notices: Notice[], notice: Notice): Notice[] {
  return [...notices, notice].slice(-maxNotices)
}
```

Add to `AppState`, after `error`:

```ts
  // notices are the announcements waiting for the toaster, oldest first.
  notices: Notice[]
```

and `notices: [],` to the initial state in `createAppStore`, after
`error: null,`. Add to the object `createAppStore` assigns, after
`dismissError`:

```ts
    // takeNotices hands over the notices of one kind and forgets them. It
    // writes nothing when there are none, so a listener that calls it
    // from inside a store update cannot loop.
    takeNotices: <K extends Notice['kind']>(kind: K): Extract<Notice, { kind: K }>[] => {
      const all = store.get().notices
      const taken = all.filter((notice): notice is Extract<Notice, { kind: K }> => notice.kind === kind)
      if (taken.length === 0) {
        return []
      }
      store.set({ notices: all.filter((notice) => notice.kind !== kind) })
      return taken
    },
```

and to `interface AppStore`:

```ts
  takeNotices<K extends Notice['kind']>(kind: K): Extract<Notice, { kind: K }>[]
```

`reduceBootstrap` keeps `notices` as it is (its `...state` already does).
In `reduceFrame`, the `web_error` case begins:

```ts
    case 'web_error': {
      const error = frame.payload as WebError
      if (error.session_id === '') {
        return { ...state, notices: pushNotice(state.notices, { kind: 'error', error }) }
      }
      // A subagent's id joins its parent message and call ids with "$$".
      const child = state.watchedChildren.includes(error.session_id) || error.session_id.includes('$')
      if (!child && error.session_id !== state.selectedSessionId) {
        // A top-level session the tab is not showing: its failure is a
        // toast or nothing, never the slot the session on screen owns.
        return backgroundErrorCodes.has(error.code)
          ? { ...state, notices: pushNotice(state.notices, { kind: 'error', error }) }
          : state
      }
      if (error.code !== unknownSessionCode || !state.watchedChildren.includes(error.session_id)) {
        return { ...state, error }
      }
```

(the rest of the case, the watched child's refusal, is unchanged).

- [ ] **Step 6: Let the toaster drain the queue**

In `web/src/app/toasts.ts`, delete `backgroundErrorCodes` and
`backgroundErrorText`, and replace `forwardGlobalErrors` with:

```ts
// forwardGlobalErrors turns the store's error notices into toasts: a global
// web_error as it is, and a background prompt, start or compact failure
// named after its session. A session's own error stays in the store, where
// the conversation shows it inline; a subagent's stays on its agent row.
export function forwardGlobalErrors(store: Store<AppState> & AppStore, toasts: Toasts): () => void {
  const check = () => {
    for (const { error } of store.takeNotices('error')) {
      if (error.session_id === '') {
        toasts.push('error', error.error)
        continue
      }
      const title = store.get().sessions.find((row) => row.id === error.session_id)?.title
      toasts.push('error', `${title === undefined || title === '' ? 'a session' : title}: ${error.error}`)
    }
  }
  check()
  return store.subscribe(check)
}
```

and remove the now unused `WebError` import if the compiler reports it.

- [ ] **Step 7: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/store src/app src/conversation src/composer && npm run typecheck; cd ..`
Expected: every test passes; typecheck quiet. Any other test that read a
background error out of `store.get().error` is a test of the old slot
rule: change it to read `store.takeNotices('error')`.

- [ ] **Step 8: Rebuild, check the budget, commit**

Run: `cd web && npm run build && npm run budget; cd ..`
Expected: the build writes `internal/web/dist`; the budget prints the
four lazy markers as lazy and first paint under 600 KiB.

```bash
git add internal/web web/src
git commit -m "fix(web): keep the session error when background errors land"
```

---
## Task 3: Request timeouts, so a run that never answers frees its session

M3 deferred (ledger, Task 11): a `/api/commands/run` request that never
settles leaves the session's pending guard held until the composer
remounts, and with it the prompt, the retry and every other run for that
session. The same holds for every composer request. The guard is already
released in each caller's `finally`; what is missing is a deadline. The
API client learns `timeoutMs`: past it the request is aborted and
rejects with `HttpError(0, 'timeout', 'Crush did not answer in time. Try
again.')`, which the callers already toast. The composer routes that
answer at once (they start work and return) get 60 s, the prompt 120 s
because it uploads up to 31 MiB, and the side question none, because it
waits for a model answer. Task 5 gives the interaction routes their own.

**Files:**
- Modify: `web/src/api/http.ts` (`RequestOptions.timeoutMs`,
  `timeoutCode`, `timeoutText`, `ApiClient.send`, `ApiClient.sendForm`)
- Modify: `web/src/api/http.test.ts`
- Modify: `web/src/composer/api.ts` (`composerRequestMs`,
  `promptRequestMs`, every route but `ask`, the lists and `createSession`)
- Modify: `web/src/composer/api.test.ts`,
  `web/src/composer/ComposerContainer.test.tsx`
- Modify: `internal/web/dist` (rebuilt)

**Interfaces:**
- Consumes: `ApiClient`, `HttpError` (`web/src/api/http.ts`).
- Produces:
  - `interface RequestOptions { signal?: AbortSignal; timeoutMs?: number }`
  - `const timeoutCode = 'timeout'`,
    `const timeoutText = 'Crush did not answer in time. Try again.'`
  - `ApiClient.sendForm<T>(path: string, form: FormData, options?: RequestOptions): Promise<T>`
  - `composerRequestMs = 60_000`, `promptRequestMs = 120_000`
    (`web/src/composer/api.ts`)

- [ ] **Step 1: Write the failing tests**

Append to `web/src/api/http.test.ts` (add `afterEach` and `vi` to its
`vitest` import and `timeoutCode`, `timeoutText` to the `./http` import
when they are not there yet):

```ts
// hanging is a fetch that never answers on its own: it settles only when
// its signal aborts, the way a real fetch does.
function hanging() {
  return vi.fn(
    (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')), {
          once: true,
        })
      }),
  )
}

describe('request deadlines', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('rejects a request that outlives its deadline with the timeout error', async () => {
    vi.useFakeTimers()
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl: hanging() })
    const request = client.send('POST', '/api/commands/run', {}, { timeoutMs: 1000 })
    const settled = expect(request).rejects.toMatchObject({ status: 0, code: timeoutCode, message: timeoutText })
    await vi.advanceTimersByTimeAsync(1000)
    await settled
  })

  it('puts a deadline on a form too', async () => {
    vi.useFakeTimers()
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl: hanging() })
    const request = client.sendForm('/api/sessions/s1/prompt', new FormData(), { timeoutMs: 1000 })
    const settled = expect(request).rejects.toMatchObject({ code: timeoutCode })
    await vi.advanceTimersByTimeAsync(1000)
    await settled
  })

  it("keeps the caller's own abort an abort", async () => {
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl: hanging() })
    const controller = new AbortController()
    const request = client.get('/api/commands', { signal: controller.signal, timeoutMs: 60_000 })
    controller.abort()
    await expect(request).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('clears the deadline once the answer is read', async () => {
    vi.useFakeTimers()
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }))
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl })
    await expect(client.send('POST', '/api/x', {}, { timeoutMs: 1000 })).resolves.toEqual({ ok: true })
    expect(vi.getTimerCount()).toBe(0)
  })
})
```

Append to `web/src/composer/api.test.ts` (add `afterEach` to the
`vitest` import, and `composerRequestMs`, `promptRequestMs` to the
`./api` import):

```ts
describe('composer deadlines', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  function hangingApi() {
    const fetchImpl = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
        }),
    )
    return createComposerApi(new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl }))
  }

  it('lets a command run go after its deadline', async () => {
    vi.useFakeTimers()
    const run = hangingApi().runCommand('s1', 'user:fix', {})
    const settled = expect(run).rejects.toMatchObject({ code: 'timeout' })
    await vi.advanceTimersByTimeAsync(composerRequestMs)
    await settled
  })

  it('gives a prompt longer, for its files', async () => {
    vi.useFakeTimers()
    const send = hangingApi().sendPrompt('s1', { text: 'x', files: [], mentions: [] })
    let done = false
    void send.catch(() => {
      done = true
    })
    await vi.advanceTimersByTimeAsync(composerRequestMs)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(promptRequestMs - composerRequestMs)
    expect(done).toBe(true)
  })

  it('never times out the side question, which waits for a model', async () => {
    vi.useFakeTimers()
    const ask = hangingApi().ask('s1', 'why?')
    let done = false
    void ask.catch(() => {
      done = true
    })
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(done).toBe(false)
  })
})
```

Append to `describe('ComposerContainer')` in
`web/src/composer/ComposerContainer.test.tsx` (add `afterEach` to the
`vitest` import and `promptRequestMs` from `./api`; `gated`, `box`,
`typeText`, `pressKey` and `act` are already there):

```tsx
  it('frees the session when a prompt never answers', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const { client, store, toasts, calls } = gated({}, ['POST /api/sessions/s1/prompt'])
      render(
        <ToastContext.Provider value={toasts}>
          <ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />
        </ToastContext.Provider>,
      )
      typeText(box(), 'Port the parser')
      pressKey(box(), 'Enter')
      await waitFor(() => expect(calls).toHaveLength(1))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(promptRequestMs)
      })
      await waitFor(() =>
        expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'Crush did not answer in time. Try again.' }]),
      )
      // The draft stayed, and the guard is free: the next Enter sends again.
      pressKey(box(), 'Enter')
      await waitFor(() => expect(calls).toHaveLength(2))
    } finally {
      vi.useRealTimers()
    }
  })
```

(`ToastContext` is imported at the top of that file already.)

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/api/http.test.ts src/composer/api.test.ts src/composer/ComposerContainer.test.tsx; cd ..`
Expected: FAIL: `timeoutCode` is not exported, the hanging requests
never settle (the test times out), and the container case never toasts.

- [ ] **Step 3: Add the deadline to the client**

In `web/src/api/http.ts`, replace `RequestOptions` with:

```ts
// RequestOptions carries what a caller may add to one request. Signal lets
// a menu cancel a list it no longer shows; timeoutMs lets a request that
// starts work give up when the gateway never answers, so the session it
// holds is freed.
export interface RequestOptions {
  signal?: AbortSignal
  timeoutMs?: number
}

// timeoutCode and timeoutText are what a request past its deadline rejects
// with. The status is 0: no answer arrived.
export const timeoutCode = 'timeout'
export const timeoutText = 'Crush did not answer in time. Try again.'

interface Deadline {
  signal: AbortSignal | undefined
  expired(): boolean
  dispose(): void
}

// deadline joins the caller's signal and the timeout into the one signal
// fetch reads. Without a timeout the caller's signal is used as it is.
function deadline(options: RequestOptions): Deadline {
  const { signal, timeoutMs } = options
  if (timeoutMs === undefined) {
    return { signal, expired: () => false, dispose: () => undefined }
  }
  const controller = new AbortController()
  let expired = false
  const forward = () => controller.abort(signal?.reason)
  if (signal?.aborted) {
    controller.abort(signal.reason)
  } else {
    signal?.addEventListener('abort', forward, { once: true })
  }
  const timer = setTimeout(() => {
    expired = true
    controller.abort()
  }, timeoutMs)
  return {
    signal: controller.signal,
    expired: () => expired,
    dispose: () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', forward)
    },
  }
}
```

Replace `send` and `sendForm` with:

```ts
  async send<T>(method: string, path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
    if (this.token === null) {
      throw new HttpError(401, 'unauthorized', 'the tab has no token')
    }
    const headers: Record<string, string> = { Authorization: `Bearer ${this.token}` }
    const init: RequestInit = { method, headers }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      init.body = JSON.stringify(body)
    }
    return this.fetchWithin<T>(path, init, options)
  }

  // sendForm posts multipart form data: the prompt route takes files. The
  // browser writes the Content-Type with its boundary, so none is set here.
  async sendForm<T>(path: string, form: FormData, options: RequestOptions = {}): Promise<T> {
    if (this.token === null) {
      throw new HttpError(401, 'unauthorized', 'the tab has no token')
    }
    const init: RequestInit = { method: 'POST', headers: { Authorization: `Bearer ${this.token}` }, body: form }
    return this.fetchWithin<T>(path, init, options)
  }

  // fetchWithin sends one request and reads its answer inside the
  // deadline: a body that stalls is cut off as surely as a missing
  // answer.
  private async fetchWithin<T>(path: string, init: RequestInit, options: RequestOptions): Promise<T> {
    const limit = deadline(options)
    try {
      const response = await this.fetchImpl(path, { ...init, signal: limit.signal })
      return await readBody<T>(response)
    } catch (cause) {
      if (limit.expired()) {
        throw new HttpError(0, timeoutCode, timeoutText)
      }
      throw cause
    } finally {
      limit.dispose()
    }
  }
```

(`get` already calls `send`, so it takes the option too.)

- [ ] **Step 4: Give the composer routes their deadlines**

In `web/src/composer/api.ts`, after `PromptPayload`:

```ts
// composerRequestMs bounds a composer request that starts work and answers
// at once; promptRequestMs is longer because a prompt uploads up to 31 MiB.
// The side question has none: it answers when the model has.
export const composerRequestMs = 60_000
export const promptRequestMs = 120_000

const quick = { timeoutMs: composerRequestMs }
```

and pass the option on every mutating route except `ask` and
`createSession`:

```ts
      const answer = await client.sendForm<unknown>(session(sessionId, 'prompt'), form, { timeoutMs: promptRequestMs })
```

```ts
    cancel: async (sessionId) => {
      await client.send('POST', session(sessionId, 'cancel'), undefined, quick)
    },
    clearQueue: async (sessionId) => {
      await client.send('DELETE', session(sessionId, 'queue'), undefined, quick)
    },
```

```ts
    runCommand: async (sessionId, id, args) => {
      await client.send('POST', '/api/commands/run', { session_id: sessionId, id, args }, quick)
    },
```

```ts
    runMcpPrompt: async (sessionId, prompt, args) => {
      await client.send(
        'POST',
        '/api/mcp/prompts/run',
        { session_id: sessionId, client_id: prompt.client_id, prompt_id: prompt.prompt_id, args },
        quick,
      )
    },
```

and the same `quick` fourth argument for `attachSkill`
(`client.send('POST', …/attach, undefined, quick)`), `selectModel`,
`setReasoning`, `setPermissionMode`, `setInputMode`, `handoffPlan`,
`summarize`, `exportSession`, `automation` and `addNote`. `ask`,
`createSession` and the list routes (`listCommands`, `listMcpPrompts`,
`listSkills`, `completeFiles`, `providers`) keep no deadline: the lists
are cancelled by their menus and change no session.

- [ ] **Step 5: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/api src/composer src/conversation && npm run typecheck; cd ..`
Expected: every test passes; typecheck quiet.

- [ ] **Step 6: Rebuild, check the budget, commit**

Run: `cd web && npm run build && npm run budget; cd ..`
Expected: the build writes `internal/web/dist`; first paint under
600 KiB with the four markers lazy.

```bash
git add web/src internal/web/dist
git commit -m "fix(web): give composer requests a deadline"
```

---
## Task 4: Interaction wire schemas and store state

The frames and the bootstrap fields exist; the tab parses most of them as
`unknown` and keeps none. This task gives each a schema that pins the
fields the cards read, and keeps the open requests in the app store,
global like the frames: permissions and question batches in arrival
order, the open secure prompts, the sign-in state and the AWS SSO
refresh. A request leaves the store when its notification arrives, when
the run of its session (or its top-level session) completes, or when the
tab answered it (Task 5). Re-authentication and the AWS SSO result are
one-off news, so they join the notice queue Task 2 built.

**Files:**
- Modify: `web/src/api/wire.ts` (`rowsOf`, `permissionRequestSchema`,
  `permissionNotificationSchema`, `questionTypeSchema`,
  `questionItemSchema`, `questionBatchSchema`,
  `questionNotificationSchema`, `securePromptSchema`, `awsSsoSchema`,
  `agentEventSchema`, `bootstrapSchema`, `payloadSchemas`; move
  `signInStateSchema` above `bootstrapSchema`)
- Modify: `web/src/api/wire.golden.test.ts`
- Modify: `web/src/store/app.ts` (`Notice`, `AppState`, `AppStore`,
  `reduceBootstrap`, `reduceFrame`, `ownerSession`, `permissionFor`,
  `permissionCount`, `questionFor`, `secureDialogPrompt`, `touchPrompt`)
- Modify: `web/src/store/app.test.ts`
- Modify: `internal/web/dist` (rebuilt)

**Interfaces:**
- Consumes: the Task 1 `root_session_id`; `Notice`, `pushNotice`,
  `takeNotices` (Task 2).
- Produces (`web/src/api/wire.ts`), each a `z.infer` type of its schema:
  - `rowsOf<T extends ZodTypeAny>(schema: T)`: an array schema that drops
    the rows `schema` refuses.
  - `PermissionRequest` `{ id; session_id; tool_call_id; tool_name;
    description; action; params?: unknown; path; danger; root_session_id }`
    (every string but `id`, `session_id` and `tool_name` defaults to `''`)
  - `PermissionNotification` `{ session_id; tool_call_id; granted; denied; cancelled }`
  - `QuestionType = 'yes_no' | 'single_choice' | 'multi_choice' | 'free_text'`
  - `QuestionItem` `{ id; type: QuestionType; label; question;
    description; choices: { id; label; description }[] }`
  - `QuestionBatch` `{ id; session_id; tool_call_id; questions:
    QuestionItem[]; confirm_title; confirm_description; root_session_id }`
  - `SecurePrompt` `{ source: 'pinentry' | 'ssh'; id; kind; title;
    message; details: string[]; retry }`
  - `AwsSso` `{ command; url }`
  - `AgentEvent` `{ type; session_id; provider_id; aws_sso_command;
    aws_sso_url; error }`
  - `Bootstrap` gains `permissions`, `questions`, `secure_prompts`
    (default `[]`), `signin?: SignInState`, `aws_sso?: AwsSso`.
- Produces (`web/src/store/app.ts`):
  - `Notice` gains `{ kind: 'reauth'; provider: string }` and
    `{ kind: 'aws_sso_result'; error: string }`
  - `AppState` gains `permissions: PermissionRequest[]`,
    `questions: QuestionBatch[]`, `securePrompts: SecurePrompt[]`,
    `signIn: SignInState | null`, `awsSso: AwsSso | null`
  - `AppStore` gains `resolvePermission(id: string): void`,
    `resolveQuestion(batchId: string): void`,
    `resolveSecurePrompt(source: string, id: string): void`,
    `applySignIn(signIn: SignInState): void`
  - `ownerSession(entry: { session_id: string; root_session_id?: string }): string`
  - `permissionFor(state: AppState, sessionId: string | null): PermissionRequest | null`
  - `permissionCount(state: AppState, sessionId: string | null): number`
  - `questionFor(state: AppState, sessionId: string | null): QuestionBatch | null`
  - `secureDialogPrompt(state: AppState): SecurePrompt | null` (the first
    prompt that is not a touch)
  - `touchPrompt(state: AppState): SecurePrompt | null`

- [ ] **Step 1: Write the failing tests**

Append to `web/src/api/wire.golden.test.ts` (it imports `parseFrame`
already; add `bootstrapSchema` to that import):

```ts
describe('interaction schemas', () => {
  it('reads a subagent request with its top-level session', () => {
    const frame = parseFrame(
      JSON.stringify({
        seq: 1,
        type: 'permission_request',
        payload: {
          type: 'created',
          payload: { id: 'p1', session_id: 'm$$c', tool_name: 'bash', params: { command: 'ls' }, root_session_id: 's1' },
        },
      }),
    )
    const request = (frame.payload as { payload: Record<string, unknown> }).payload
    expect(request).toMatchObject({ id: 'p1', session_id: 'm$$c', root_session_id: 's1', danger: '', description: '' })
  })

  it('reads an unknown question type as free text', () => {
    const frame = parseFrame(
      JSON.stringify({
        seq: 1,
        type: 'question_batch_request',
        payload: { type: 'created', payload: { id: 'q', session_id: 's1', questions: [{ id: 'a', type: 'slider', question: 'How much?' }] } },
      }),
    )
    const batch = (frame.payload as { payload: { questions: { type: string; choices: unknown[] }[] } }).payload
    expect(batch.questions[0]).toMatchObject({ type: 'free_text', choices: [] })
  })

  it('drops one unreadable request instead of the whole bootstrap', () => {
    const golden = structuredClone(frames.bootstrap) as { payload: Record<string, unknown> }
    golden.payload.permissions = [{ id: 'p1', session_id: 's1', tool_name: 'bash' }, { nope: true }]
    golden.payload.secure_prompts = [{ source: 'ssh', id: 'x', kind: 'password', title: 'SSH', message: 'pw' }]
    const parsed = bootstrapSchema.parse(golden.payload)
    expect(parsed.permissions.map((entry) => entry.id)).toEqual(['p1'])
    expect(parsed.questions).toEqual([])
    expect(parsed.secure_prompts[0]).toMatchObject({ details: [], retry: '' })
  })
})
```

(`frames` is the golden the file already loads.)

Append to `web/src/store/app.test.ts` (add `ownerSession`,
`permissionFor`, `permissionCount`, `questionFor`, `secureDialogPrompt`
and `touchPrompt` to the `./app` import):

```ts
describe('interactions', () => {
  const rows = [
    { id: 's1', parent_session_id: '', title: 'Parser refactor', message_count: 2, updated_at: 20, status: 'idle' as const },
    { id: 's2', parent_session_id: '', title: 'Tests', message_count: 0, updated_at: 10, status: 'idle' as const },
  ]
  const permission = (id: string, sessionId: string, extra: Record<string, unknown> = {}) => ({
    id,
    session_id: sessionId,
    tool_call_id: `tc-${id}`,
    tool_name: 'bash',
    description: '',
    action: 'execute',
    path: '',
    danger: '',
    root_session_id: sessionId,
    ...extra,
  })
  const batch = (id: string, sessionId: string) => ({
    id,
    session_id: sessionId,
    tool_call_id: `tc-${id}`,
    questions: [{ id: 'q1', type: 'free_text', label: '', question: 'Which?', description: '', choices: [] }],
    confirm_title: '',
    confirm_description: '',
    root_session_id: sessionId,
  })
  const created = (type: string, payload: unknown, seq = 1) => frame(type, { type: 'created', payload }, seq)
  function seeded() {
    const store = createAppStore(memoryStorage())
    store.set({ sessions: rows, selectedSessionId: 's1' })
    return store
  }

  it('restores the open requests from a bootstrap, so a reload keeps the card', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap({
      ...bootstrap,
      permissions: [permission('p1', 's1')],
      questions: [batch('b1', 's2')],
      secure_prompts: [{ source: 'pinentry', id: 'g1', kind: 'passphrase', title: 'GPG passphrase', message: 'Unlock', details: [], retry: '' }],
      signin: { flow_id: 'f1', state: 'waiting', kind: 'device', user_code: 'AB-CD' },
      aws_sso: { command: 'aws sso login', url: '' },
    } as Bootstrap)
    const state = store.get()
    expect(permissionFor(state, 's1')?.id).toBe('p1')
    expect(questionFor(state, 's2')?.id).toBe('b1')
    expect(secureDialogPrompt(state)?.id).toBe('g1')
    expect(state.signIn?.user_code).toBe('AB-CD')
    expect(state.awsSso).toEqual({ command: 'aws sso login', url: '' })
  })

  it('reads a bootstrap without the fields as nothing open', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    expect(store.get()).toMatchObject({ permissions: [], questions: [], securePrompts: [], signIn: null, awsSso: null })
  })

  it('closes a request answered elsewhere', () => {
    const store = seeded()
    store.applyFrame(created('permission_request', permission('p1', 's1')))
    store.applyFrame(created('permission_request', permission('p2', 's1'), 2))
    expect(permissionCount(store.get(), 's1')).toBe(2)
    store.applyFrame(frame('permission_notification', { type: 'updated', payload: { session_id: 's1', tool_call_id: 'tc-p1', granted: true } }, 3))
    expect(permissionFor(store.get(), 's1')?.id).toBe('p2')
    store.applyFrame(frame('permission_notification', { type: 'updated', payload: { session_id: 's1', tool_call_id: '' } }, 4))
    expect(permissionCount(store.get(), 's1')).toBe(1)
  })

  it('closes a question batch answered elsewhere, and keeps one request per id', () => {
    const store = seeded()
    store.applyFrame(created('question_batch_request', batch('b1', 's1')))
    store.applyFrame(created('question_batch_request', batch('b1', 's1'), 2))
    expect(store.get().questions).toHaveLength(1)
    store.applyFrame(frame('question_batch_notification', { type: 'updated', payload: { batch_id: 'b1', session_id: 's1' } }, 3))
    expect(questionFor(store.get(), 's1')).toBeNull()
  })

  it('closes what a finished run asked, its subagents included', () => {
    const store = seeded()
    store.applyFrame(created('permission_request', permission('p1', 's1')))
    store.applyFrame(created('permission_request', permission('p2', 'm$$c', { root_session_id: 's1' }), 2))
    store.applyFrame(created('question_batch_request', batch('b2', 's2'), 3))
    store.applyFrame(frame('run_complete', { type: 'created', payload: { session_id: 's1', message_id: 'a1' } }, 4, 's1'))
    expect(store.get().permissions).toEqual([])
    expect(questionFor(store.get(), 's2')?.id).toBe('b2')
  })

  it("shows a subagent's request on its parent, and nowhere else", () => {
    const store = seeded()
    store.applyFrame(created('permission_request', permission('p2', 'm$$c', { root_session_id: 's1' })))
    expect(ownerSession(store.get().permissions[0])).toBe('s1')
    expect(permissionFor(store.get(), 's1')?.id).toBe('p2')
    expect(permissionFor(store.get(), 's2')).toBeNull()
  })

  it('shows a request whose session no row lists wherever the person is', () => {
    const store = seeded()
    store.applyFrame(created('permission_request', permission('p9', 'title-s1')))
    expect(permissionFor(store.get(), 's2')?.id).toBe('p9')
    expect(permissionFor(store.get(), null)?.id).toBe('p9')
  })

  it('drops a request the tab answered, once', () => {
    const store = seeded()
    store.applyFrame(created('permission_request', permission('p1', 's1')))
    store.applyFrame(created('question_batch_request', batch('b1', 's1'), 2))
    store.resolvePermission('p1')
    store.resolveQuestion('b1')
    expect(store.get()).toMatchObject({ permissions: [], questions: [] })
    let calls = 0
    store.subscribe(() => {
      calls += 1
    })
    store.resolvePermission('p1')
    expect(calls).toBe(0)
  })

  it('keeps the whole open set of secure prompts, touches apart', () => {
    const store = seeded()
    const touch = { source: 'ssh', id: 't1', kind: 'touch', title: 'Security key', message: 'Touch it', details: [], retry: '' }
    const pass = { source: 'ssh', id: 'p1', kind: 'password', title: 'SSH', message: 'Password', details: [], retry: '' }
    store.applyFrame(frame('secure_prompt', { prompts: [touch, pass] }))
    expect(secureDialogPrompt(store.get())?.id).toBe('p1')
    expect(touchPrompt(store.get())?.id).toBe('t1')
    store.resolveSecurePrompt('ssh', 'p1')
    expect(secureDialogPrompt(store.get())).toBeNull()
    store.applyFrame(frame('secure_prompt', { prompts: [] }, 2))
    expect(touchPrompt(store.get())).toBeNull()
  })

  it('never lets an older sign-in answer undo a newer frame', () => {
    const store = seeded()
    store.applyFrame(frame('signin', { flow_id: 'f1', state: 'done', provider_name: 'GitHub Copilot' }))
    store.applySignIn({ flow_id: 'f1', state: 'waiting', user_code: 'AB-CD' })
    expect(store.get().signIn?.state).toBe('done')
    store.applySignIn({ flow_id: 'f2', state: 'waiting', user_code: 'EF-GH' })
    expect(store.get().signIn?.flow_id).toBe('f2')
  })

  it('follows an AWS SSO refresh and announces its end', () => {
    const store = seeded()
    const event = (payload: Record<string, unknown>, seq: number) =>
      frame('agent_event', { type: 'created', payload: { type: 'aws_sso_auth', ...payload } }, seq)
    store.applyFrame(event({ aws_sso_command: 'aws sso login --profile dev' }, 1))
    store.applyFrame(event({ aws_sso_url: 'https://device.sso.example/?code=AB' }, 2))
    expect(store.get().awsSso).toEqual({ command: 'aws sso login --profile dev', url: 'https://device.sso.example/?code=AB' })
    store.applyFrame(frame('agent_event', { type: 'created', payload: { type: 'aws_sso_auth_result', error: '' } }, 3))
    expect(store.get().awsSso).toBeNull()
    expect(store.takeNotices('aws_sso_result')).toEqual([{ kind: 'aws_sso_result', error: '' }])
  })

  it('turns a re-authentication event into a notice', () => {
    const store = seeded()
    store.applyFrame(frame('agent_event', { type: 'created', payload: { type: 're_authenticate', provider_id: 'anthropic' } }))
    expect(store.takeNotices('reauth')).toEqual([{ kind: 'reauth', provider: 'anthropic' }])
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/api/wire.golden.test.ts src/store/app.test.ts; cd ..`
Expected: FAIL: `permissionFor` and the other selectors are not exported,
`bootstrapSchema.parse(...).permissions` is undefined, and the unknown
question type is kept.

- [ ] **Step 3: Write the schemas**

In `web/src/api/wire.ts`, insert before `bootstrapSchema` (and move the
existing `signInStateSchema` block, unchanged, to just above this
insert):

```ts
// rowsOf reads a list row by row: one unreadable entry must not cost the
// tab every entry beside it, so a row that fails is dropped instead of
// failing the whole bootstrap or frame.
export function rowsOf<T extends ZodTypeAny>(schema: T) {
  return z.array(z.unknown()).transform((rows) => {
    const out: z.output<T>[] = []
    for (const row of rows) {
      const parsed = schema.safeParse(row)
      if (parsed.success) {
        out.push(parsed.data)
      }
    }
    return out
  })
}

// permissionRequestSchema is one tool asking to run. session_id names the
// session that asked, a subagent's own when one did; root_session_id is the
// top-level session the card shows on (Task 1 of M4). params is the tool's
// own shape, read per tool by the card.
export const permissionRequestSchema = z
  .object({
    id: z.string(),
    session_id: z.string(),
    tool_call_id: z.string().optional().default(''),
    tool_name: z.string(),
    description: z.string().optional().default(''),
    action: z.string().optional().default(''),
    params: z.unknown().optional(),
    path: z.string().optional().default(''),
    danger: z.string().optional().default(''),
    root_session_id: z.string().optional().default(''),
  })
  .passthrough()
export type PermissionRequest = z.infer<typeof permissionRequestSchema>

export const permissionNotificationSchema = z
  .object({
    session_id: z.string(),
    tool_call_id: z.string(),
    granted: z.boolean().optional().default(false),
    denied: z.boolean().optional().default(false),
    cancelled: z.boolean().optional().default(false),
  })
  .passthrough()
export type PermissionNotification = z.infer<typeof permissionNotificationSchema>

export const questionTypeSchema = z.enum(['yes_no', 'single_choice', 'multi_choice', 'free_text'])
export type QuestionType = z.infer<typeof questionTypeSchema>

const questionChoiceSchema = z
  .object({ id: z.string(), label: z.string(), description: z.string().optional().default('') })
  .passthrough()

// questionItemSchema is one question of a batch. A type a later Crush adds
// reads as free text, the one answer every question can take.
export const questionItemSchema = z
  .object({
    id: z.string(),
    type: questionTypeSchema.catch('free_text'),
    label: z.string().optional().default(''),
    question: z.string(),
    description: z.string().optional().default(''),
    choices: z.array(questionChoiceSchema).optional().default([]),
  })
  .passthrough()
export type QuestionItem = z.infer<typeof questionItemSchema>

export const questionBatchSchema = z
  .object({
    id: z.string(),
    session_id: z.string(),
    tool_call_id: z.string().optional().default(''),
    questions: z.array(questionItemSchema),
    confirm_title: z.string().optional().default(''),
    confirm_description: z.string().optional().default(''),
    root_session_id: z.string().optional().default(''),
  })
  .passthrough()
export type QuestionBatch = z.infer<typeof questionBatchSchema>

export const questionNotificationSchema = z
  .object({ batch_id: z.string(), session_id: z.string() })
  .passthrough()

// securePromptSchema is one GPG or SSH prompt. It never carries a secret:
// the answer goes out in a request body and comes back nowhere.
export const securePromptSchema = z
  .object({
    source: z.enum(['pinentry', 'ssh']),
    id: z.string(),
    kind: z.string(),
    title: z.string(),
    message: z.string(),
    details: z.array(z.string()).optional().default([]),
    retry: z.string().optional().default(''),
  })
  .passthrough()
export type SecurePrompt = z.infer<typeof securePromptSchema>

export const awsSsoSchema = z
  .object({ command: z.string(), url: z.string().optional().default('') })
  .passthrough()
export type AwsSso = z.infer<typeof awsSsoSchema>

// agentEventSchema reads the agent notifications the tab acts on:
// re_authenticate names a provider, aws_sso_auth carries the refresh
// command and later its URL, and aws_sso_auth_result its failure text.
export const agentEventSchema = z
  .object({
    type: z.string(),
    session_id: z.string().optional().default(''),
    provider_id: z.string().optional().default(''),
    aws_sso_command: z.string().optional().default(''),
    aws_sso_url: z.string().optional().default(''),
    error: z.string().optional().default(''),
  })
  .passthrough()
export type AgentEvent = z.infer<typeof agentEventSchema>
```

Add to `bootstrapSchema`'s object, after `agent_runs`:

```ts
    // The interactions waiting for the person when the tab connects.
    permissions: rowsOf(permissionRequestSchema).optional().default([]),
    questions: rowsOf(questionBatchSchema).optional().default([]),
    secure_prompts: rowsOf(securePromptSchema).optional().default([]),
    signin: signInStateSchema.optional(),
    aws_sso: awsSsoSchema.optional(),
```

and in `payloadSchemas` replace the five interaction entries and
`agent_event`:

```ts
  secure_prompt: z.object({ prompts: rowsOf(securePromptSchema) }).passthrough(),
```

```ts
  permission_request: eventEnvelope(permissionRequestSchema),
  permission_notification: eventEnvelope(permissionNotificationSchema),
  permission_mode_changed: eventEnvelope(z.object({ mode: z.string() }).passthrough()),
  question_batch_request: eventEnvelope(questionBatchSchema),
  question_batch_notification: eventEnvelope(questionNotificationSchema),
  agent_event: eventEnvelope(agentEventSchema),
```

- [ ] **Step 4: Keep the requests in the store**

In `web/src/store/app.ts`, extend the wire import with `AgentEvent`,
`AwsSso`, `PermissionNotification`, `PermissionRequest`, `QuestionBatch`,
`SecurePrompt`, `SignInState`; widen `Notice`:

```ts
export type Notice =
  | { kind: 'error'; error: WebError }
  | { kind: 'reauth'; provider: string }
  | { kind: 'aws_sso_result'; error: string }
```

Add to `AppState`, after `planReadySessionId`:

```ts
  // permissions and questions are the requests waiting for the person,
  // in arrival order, for every session: the frames are global.
  permissions: PermissionRequest[]
  questions: QuestionBatch[]
  // securePrompts is the open GPG and SSH set, as the gateway last sent it.
  securePrompts: SecurePrompt[]
  // signIn is the gateway's one sign-in flow, current or last.
  signIn: SignInState | null
  // awsSso is a running AWS SSO refresh.
  awsSso: AwsSso | null
```

with `permissions: [], questions: [], securePrompts: [], signIn: null,
awsSso: null,` in the initial state. Add to the store object, after
`takeNotices`:

```ts
    // The resolve actions drop a request the tab answered at once, without
    // waiting for the notification; the frame that follows changes
    // nothing.
    resolvePermission: (id: string) =>
      store.set((state) => {
        const permissions = state.permissions.filter((entry) => entry.id !== id)
        return permissions.length === state.permissions.length ? {} : { permissions }
      }),
    resolveQuestion: (batchId: string) =>
      store.set((state) => {
        const questions = state.questions.filter((entry) => entry.id !== batchId)
        return questions.length === state.questions.length ? {} : { questions }
      }),
    resolveSecurePrompt: (source: string, id: string) =>
      store.set((state) => {
        const securePrompts = state.securePrompts.filter((entry) => entry.source !== source || entry.id !== id)
        return securePrompts.length === state.securePrompts.length ? {} : { securePrompts }
      }),
    // applySignIn writes a sign-in route's answer. A frame for the same
    // flow that already moved past waiting is newer than the answer, which
    // a fast flow can beat to the tab.
    applySignIn: (signIn: SignInState) =>
      store.set((state) => {
        const current = state.signIn
        if (current !== null && current.flow_id === signIn.flow_id && current.state !== 'waiting') {
          return {}
        }
        return { signIn }
      }),
```

and the four signatures to `interface AppStore`.

In `reduceBootstrap`, after `planReadySessionId: payload.plan_ready_session_id,`:

```ts
    // A test fixture may cast a bootstrap without these, so each falls
    // back to nothing open.
    permissions: payload.permissions ?? [],
    questions: payload.questions ?? [],
    securePrompts: payload.secure_prompts ?? [],
    signIn: payload.signin ?? null,
    awsSso: payload.aws_sso ?? null,
```

Add these cases to `reduceFrame` before `default`:

```ts
    case 'permission_request': {
      const request = (frame.payload as { payload: PermissionRequest }).payload
      return { ...state, permissions: upsertById(state.permissions, request) }
    }
    case 'permission_notification': {
      // The service answers by tool call; an empty one would match every
      // request that lacks one, as the gateway's own pending store knows.
      const note = (frame.payload as { payload: PermissionNotification }).payload
      if (note.tool_call_id === '') {
        return state
      }
      const permissions = state.permissions.filter((entry) => entry.tool_call_id !== note.tool_call_id)
      return permissions.length === state.permissions.length ? state : { ...state, permissions }
    }
    case 'question_batch_request': {
      const batch = (frame.payload as { payload: QuestionBatch }).payload
      return { ...state, questions: upsertById(state.questions, batch) }
    }
    case 'question_batch_notification': {
      const batchId = (frame.payload as { payload: { batch_id: string } }).payload.batch_id
      const questions = state.questions.filter((entry) => entry.id !== batchId)
      return questions.length === state.questions.length ? state : { ...state, questions }
    }
    case 'run_complete': {
      // The run that asked is over, so nothing it asked can be answered;
      // a top-level run takes its subagents' requests with it.
      const sessionId = (frame.payload as { payload: { session_id: string } }).payload.session_id
      const ended = (entry: { session_id: string; root_session_id?: string }) =>
        entry.session_id === sessionId || ownerSession(entry) === sessionId
      const permissions = state.permissions.filter((entry) => !ended(entry))
      const questions = state.questions.filter((entry) => !ended(entry))
      if (permissions.length === state.permissions.length && questions.length === state.questions.length) {
        return state
      }
      return { ...state, permissions, questions }
    }
    case 'secure_prompt': {
      return { ...state, securePrompts: (frame.payload as { prompts: SecurePrompt[] }).prompts }
    }
    case 'signin': {
      return { ...state, signIn: frame.payload as SignInState }
    }
    case 'agent_event': {
      const event = (frame.payload as { payload: AgentEvent }).payload
      if (event.type === 'aws_sso_auth') {
        return { ...state, awsSso: followAwsSso(state.awsSso, event) }
      }
      if (event.type === 'aws_sso_auth_result') {
        return {
          ...state,
          awsSso: null,
          notices: pushNotice(state.notices, { kind: 'aws_sso_result', error: event.error ?? '' }),
        }
      }
      if (event.type === 're_authenticate' && (event.provider_id ?? '') !== '') {
        return { ...state, notices: pushNotice(state.notices, { kind: 'reauth', provider: event.provider_id }) }
      }
      return state
    }
```

and these helpers and selectors after `upsertMessage`:

```ts
// upsertById replaces an entry with the same id in place, or appends it.
function upsertById<T extends { id: string }>(entries: T[], next: T): T[] {
  const index = entries.findIndex((entry) => entry.id === next.id)
  if (index < 0) {
    return [...entries, next]
  }
  const copy = entries.slice()
  copy[index] = next
  return copy
}

// followAwsSso folds one aws_sso_auth event into the refresh, the way the
// gateway's pending store does: a command starts or replaces it, a URL
// fills it in, and an event with neither changes nothing.
function followAwsSso(current: AwsSso | null, event: AgentEvent): AwsSso | null {
  const command = event.aws_sso_command ?? ''
  const url = event.aws_sso_url ?? ''
  if (command === '' && url === '') {
    return current
  }
  return {
    command: command !== '' ? command : (current?.command ?? ''),
    url: url !== '' ? url : (current?.url ?? ''),
  }
}

// ownerSession is the session a request shows on: the top-level session
// the gateway resolved, or the one that asked when it sent none.
export function ownerSession(entry: { session_id: string; root_session_id?: string }): string {
  return entry.root_session_id || entry.session_id
}

// shownIn reports whether a request belongs on the view of sessionId. A
// request whose session no row lists (a title session, a failed list)
// shows wherever the person is: otherwise nobody could answer it.
function shownIn(state: AppState, entry: { session_id: string; root_session_id?: string }, sessionId: string | null) {
  const owner = ownerSession(entry)
  return owner === sessionId || !state.sessions.some((row) => row.id === owner)
}

export function permissionFor(state: AppState, sessionId: string | null): PermissionRequest | null {
  return state.permissions.find((entry) => shownIn(state, entry, sessionId)) ?? null
}

export function permissionCount(state: AppState, sessionId: string | null): number {
  return state.permissions.filter((entry) => shownIn(state, entry, sessionId)).length
}

export function questionFor(state: AppState, sessionId: string | null): QuestionBatch | null {
  return state.questions.find((entry) => shownIn(state, entry, sessionId)) ?? null
}

// A touch is answered by the key itself, so it is a notice, never a
// dialog the person could be stuck in.
export function secureDialogPrompt(state: AppState): SecurePrompt | null {
  return state.securePrompts.find((entry) => entry.kind !== 'touch') ?? null
}

export function touchPrompt(state: AppState): SecurePrompt | null {
  return state.securePrompts.find((entry) => entry.kind === 'touch') ?? null
}
```

- [ ] **Step 5: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/api src/store src/app && npm run typecheck; cd ..`
Expected: every test passes, including the golden walk (the golden's
permission and question entries carry `root_session_id` since Task 1);
typecheck quiet.

- [ ] **Step 6: Rebuild, check the budget, commit**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: the whole suite passes; first paint under 600 KiB, four
markers lazy.

```bash
git add web/src internal/web/dist
git commit -m "feat(web): keep the open interactions in the store"
```

---
## Task 5: The interactions API client and the resolver

One typed client for every interaction route, validated at this
boundary as the composer's client is, and one resolver the cards share:
it answers, drops the request from the store on success, turns a
`not_pending` refusal (the terminal, another tab or the run's end got
there first) into an info toast and a closed card, and toasts anything
else while leaving the card open for another try.

**Files:**
- Create: `web/src/interactions/api.ts`, `web/src/interactions/api.test.ts`
- Create: `web/src/interactions/resolve.ts`, `web/src/interactions/resolve.test.ts`

**Interfaces:**
- Consumes: `ApiClient.send`/`get` with `timeoutMs` (Task 3);
  `HttpError`; `signInStateSchema`, `SignInState`, `SecurePrompt`,
  `PermissionRequest`, `QuestionBatch` (Task 4); `AppStore.resolvePermission`,
  `resolveQuestion` (Task 4); `Toasts`, `errorText` (`web/src/app/toasts.ts`).
- Produces (`web/src/interactions/api.ts`):
  - `type GrantAction = 'allow' | 'allow_session' | 'deny'`
  - `interface QuestionAnswer { question_id: string; selected_ids?: string[]; fill_in_text?: string; yes?: boolean }`
  - `type SignInTarget = { id: string; name: string; configured: boolean; methods: string[]; oauth_kind: string }`
  - `type KeySignInResult = { signed_in: boolean; model_applied: boolean; reason: string }`
  - `const interactionRequestMs = 30_000`, `const signInRequestMs = 45_000`
  - `isNotPending(cause: unknown): boolean`
  - `interface InteractionApi { grant(id: string, action: GrantAction): Promise<void>; answerQuestions(batchId: string, answers: QuestionAnswer[]): Promise<void>; cancelQuestions(batchId: string): Promise<void>; answerSecure(source: SecurePrompt['source'], id: string, secret: string | null): Promise<void>; cancelSecure(source: SecurePrompt['source'], id: string): Promise<void>; signInProviders(signal?: AbortSignal): Promise<SignInTarget[]>; signInKey(provider: string, apiKey: string): Promise<KeySignInResult>; signInStart(provider: string): Promise<SignInState>; signInStatus(): Promise<SignInState | null>; signInCancel(flowId: string): Promise<void>; signInCode(flowId: string, code: string): Promise<void> }`
  - `createInteractionApi(client: ApiClient): InteractionApi`
- Produces (`web/src/interactions/resolve.ts`):
  - `const answeredElsewhereText = 'That request was already answered.'`
  - `interface Resolver { permission(request: PermissionRequest, action: GrantAction): Promise<void>; answer(batch: QuestionBatch, answers: QuestionAnswer[]): Promise<void>; dismiss(batch: QuestionBatch): Promise<void> }`
  - `createResolver(api: InteractionApi, store: Store<AppState> & AppStore, toasts: Toasts): Resolver`
    (each method resolves once the request is settled or handled, and
    rejects only for a failure the card should let the person retry)

- [ ] **Step 1: Write the failing tests**

`web/src/interactions/api.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest'

import { ApiClient, HttpError } from '../api/http'
import { memoryStorage } from '../app/storage'
import { createInteractionApi, isNotPending } from './api'

interface Call {
  path: string
  method: string
  body: unknown
}

function fake(answers: Record<string, Response | unknown>) {
  const calls: Call[] = []
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input)
    const method = init?.method ?? 'GET'
    calls.push({ path, method, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const answer = answers[`${method} ${path}`]
    if (answer instanceof Response) {
      return answer
    }
    return answer === undefined ? new Response(null, { status: 204 }) : new Response(JSON.stringify(answer), { status: 200 })
  })
  const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl })
  return { api: createInteractionApi(client), calls }
}

describe('createInteractionApi', () => {
  it('grants, answers and cancels by id', async () => {
    const { api, calls } = fake({
      'POST /api/permissions/grant': { resolved: true },
      'POST /api/questions/answer': { resolved: true },
      'POST /api/questions/cancel': { resolved: true },
    })
    await api.grant('p1', 'allow_session')
    await api.answerQuestions('b1', [{ question_id: 'q1', selected_ids: ['a'] }])
    await api.cancelQuestions('b2')
    expect(calls).toEqual([
      { path: '/api/permissions/grant', method: 'POST', body: { id: 'p1', action: 'allow_session' } },
      { path: '/api/questions/answer', method: 'POST', body: { batch_id: 'b1', answers: [{ question_id: 'q1', selected_ids: ['a'] }] } },
      { path: '/api/questions/cancel', method: 'POST', body: { batch_id: 'b2' } },
    ])
  })

  it('sends a secret in the body of its own source route, and a confirm without one', async () => {
    const { api, calls } = fake({})
    await api.answerSecure('pinentry', 'g1', 'hunter2')
    await api.answerSecure('ssh', 'c1', null)
    await api.cancelSecure('ssh', 's1')
    expect(calls).toEqual([
      { path: '/api/pinentry/answer', method: 'POST', body: { id: 'g1', secret: 'hunter2' } },
      { path: '/api/ssh/answer', method: 'POST', body: { id: 'c1' } },
      { path: '/api/ssh/cancel', method: 'POST', body: { id: 's1' } },
    ])
    expect(calls.some((call) => call.path.includes('hunter2'))).toBe(false)
  })

  it('reads the sign-in routes through their schemas', async () => {
    const { api, calls } = fake({
      'GET /api/auth/providers': { providers: [{ id: 'copilot', name: 'GitHub Copilot', configured: false, methods: ['oauth'], oauth_kind: 'device' }] },
      'POST /api/auth/provider/key': { signed_in: true, model_applied: false },
      'POST /api/auth/provider/oauth/start': { flow_id: 'f1', provider: 'copilot', state: 'waiting', kind: 'device', user_code: 'AB-CD' },
    })
    expect((await api.signInProviders())[0]).toMatchObject({ id: 'copilot', oauth_kind: 'device' })
    expect(await api.signInKey('anthropic', 'sk-x')).toEqual({ signed_in: true, model_applied: false, reason: '' })
    expect((await api.signInStart('copilot')).user_code).toBe('AB-CD')
    await api.signInCode('f1', 'good-code')
    await api.signInCancel('f1')
    expect(calls.slice(1).map((call) => [call.path, call.body])).toEqual([
      ['/api/auth/provider/key', { provider: 'anthropic', api_key: 'sk-x' }],
      ['/api/auth/provider/oauth/start', { provider: 'copilot' }],
      ['/api/auth/provider/oauth/code', { flow_id: 'f1', code: 'good-code' }],
      ['/api/auth/provider/oauth/cancel', { flow_id: 'f1' }],
    ])
  })

  it('answers null when no sign-in has started', async () => {
    const { api } = fake({
      'GET /api/auth/provider/oauth/status': new Response(JSON.stringify({ code: 'no_flow', error: 'no sign-in has started' }), { status: 404 }),
    })
    expect(await api.signInStatus()).toBeNull()
  })

  it('tells a request answered elsewhere from a failure', () => {
    expect(isNotPending(new HttpError(404, 'not_pending', 'permission request is no longer pending'))).toBe(true)
    expect(isNotPending(new HttpError(409, 'not_pending', 'The prompt was already answered or has expired.'))).toBe(true)
    expect(isNotPending(new HttpError(500, 'internal', 'x'))).toBe(false)
    expect(isNotPending(new TypeError('Failed to fetch'))).toBe(false)
  })
})
```

`web/src/interactions/resolve.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import type { PermissionRequest, QuestionBatch } from '../api/wire'
import { memoryStorage } from '../app/storage'
import { createToasts } from '../app/toasts'
import { createAppStore } from '../store/app'
import type { InteractionApi } from './api'
import { answeredElsewhereText, createResolver } from './resolve'

const request: PermissionRequest = {
  id: 'p1',
  session_id: 's1',
  tool_call_id: 'tc1',
  tool_name: 'bash',
  description: '',
  action: 'execute',
  path: '',
  danger: '',
  root_session_id: 's1',
}

const batch: QuestionBatch = {
  id: 'b1',
  session_id: 's1',
  tool_call_id: 'tc2',
  questions: [],
  confirm_title: '',
  confirm_description: '',
  root_session_id: 's1',
}

function setup(api: Partial<InteractionApi>) {
  const store = createAppStore(memoryStorage())
  store.set({ permissions: [request], questions: [batch] })
  const toasts = createToasts()
  return { store, toasts, resolver: createResolver(api as InteractionApi, store, toasts) }
}

describe('createResolver', () => {
  it('drops a granted request at once', async () => {
    const grant = vi.fn(async () => undefined)
    const { store, resolver } = setup({ grant })
    await resolver.permission(request, 'allow')
    expect(grant).toHaveBeenCalledWith('p1', 'allow')
    expect(store.get().permissions).toEqual([])
  })

  it('closes a request answered elsewhere with a note, not an error', async () => {
    const { store, toasts, resolver } = setup({
      grant: async () => {
        throw new HttpError(404, 'not_pending', 'permission request is no longer pending')
      },
      answerQuestions: async () => {
        throw new HttpError(404, 'not_pending', 'question batch is no longer pending')
      },
    })
    await resolver.permission(request, 'deny')
    await resolver.answer(batch, [])
    expect(store.get()).toMatchObject({ permissions: [], questions: [] })
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: answeredElsewhereText }])
  })

  it('keeps the card open and toasts a failure the person can retry', async () => {
    const { store, toasts, resolver } = setup({
      cancelQuestions: async () => {
        throw new TypeError('Failed to fetch')
      },
    })
    await expect(resolver.dismiss(batch)).rejects.toThrow('Failed to fetch')
    expect(store.get().questions).toHaveLength(1)
    expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'Crush could not be reached. Try again.' }])
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/interactions; cd ..`
Expected: FAIL: `Failed to resolve import "./api"` and `"./resolve"`.

- [ ] **Step 3: Write the client**

`web/src/interactions/api.ts`:

```ts
import { z } from 'zod'

import { HttpError, type ApiClient } from '../api/http'
import { signInStateSchema, type SecurePrompt, type SignInState } from '../api/wire'

export type GrantAction = 'allow' | 'allow_session' | 'deny'

// QuestionAnswer is one answer of a batch, in the shape the question
// service reads: the chosen choice ids, typed text, or a yes or no. A
// skipped question carries its id alone.
export interface QuestionAnswer {
  question_id: string
  selected_ids?: string[]
  fill_in_text?: string
  yes?: boolean
}

const signInTargetSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    configured: z.boolean(),
    methods: z.array(z.string()),
    oauth_kind: z.string().optional().default(''),
  })
  .passthrough()
export type SignInTarget = z.infer<typeof signInTargetSchema>

const keySignInSchema = z
  .object({
    signed_in: z.boolean(),
    model_applied: z.boolean().optional().default(false),
    reason: z.string().optional().default(''),
  })
  .passthrough()
export type KeySignInResult = z.infer<typeof keySignInSchema>

// interactionRequestMs bounds an answer to a waiting request; the sign-in
// routes wait on a provider the gateway itself gives 30 s, so theirs is
// longer.
export const interactionRequestMs = 30_000
export const signInRequestMs = 45_000

const within = { timeoutMs: interactionRequestMs }
const provider = { timeoutMs: signInRequestMs }

// isNotPending reports a request someone else answered first: the terminal,
// another tab, or the run ending. The grant and question routes answer it
// 404, the secure prompt routes 409; the code is the same.
export function isNotPending(cause: unknown): boolean {
  return cause instanceof HttpError && cause.code === 'not_pending'
}

export interface InteractionApi {
  grant(id: string, action: GrantAction): Promise<void>
  answerQuestions(batchId: string, answers: QuestionAnswer[]): Promise<void>
  cancelQuestions(batchId: string): Promise<void>
  answerSecure(source: SecurePrompt['source'], id: string, secret: string | null): Promise<void>
  cancelSecure(source: SecurePrompt['source'], id: string): Promise<void>
  signInProviders(signal?: AbortSignal): Promise<SignInTarget[]>
  signInKey(provider: string, apiKey: string): Promise<KeySignInResult>
  signInStart(provider: string): Promise<SignInState>
  signInStatus(): Promise<SignInState | null>
  signInCancel(flowId: string): Promise<void>
  signInCode(flowId: string, code: string): Promise<void>
}

// createInteractionApi wraps every route a card or a dialog drives. A
// secret only ever travels in a request body: the gateway refuses one in a
// query string.
export function createInteractionApi(client: ApiClient): InteractionApi {
  return {
    grant: async (id, action) => {
      await client.send('POST', '/api/permissions/grant', { id, action }, within)
    },
    answerQuestions: async (batchId, answers) => {
      await client.send('POST', '/api/questions/answer', { batch_id: batchId, answers }, within)
    },
    cancelQuestions: async (batchId) => {
      await client.send('POST', '/api/questions/cancel', { batch_id: batchId }, within)
    },
    answerSecure: async (source, id, secret) => {
      await client.send('POST', `/api/${source}/answer`, secret === null ? { id } : { id, secret }, within)
    },
    cancelSecure: async (source, id) => {
      await client.send('POST', `/api/${source}/cancel`, { id }, within)
    },
    signInProviders: async (signal) =>
      z
        .object({ providers: z.array(signInTargetSchema) })
        .parse(await client.get('/api/auth/providers', { signal, timeoutMs: signInRequestMs })).providers,
    signInKey: async (id, apiKey) =>
      keySignInSchema.parse(await client.send('POST', '/api/auth/provider/key', { provider: id, api_key: apiKey }, provider)),
    signInStart: async (id) =>
      signInStateSchema.parse(await client.send('POST', '/api/auth/provider/oauth/start', { provider: id }, provider)),
    signInStatus: async () => {
      try {
        return signInStateSchema.parse(await client.get('/api/auth/provider/oauth/status', within))
      } catch (cause) {
        if (cause instanceof HttpError && cause.code === 'no_flow') {
          return null
        }
        throw cause
      }
    },
    signInCancel: async (flowId) => {
      await client.send('POST', '/api/auth/provider/oauth/cancel', { flow_id: flowId }, within)
    },
    signInCode: async (flowId, code) => {
      await client.send('POST', '/api/auth/provider/oauth/code', { flow_id: flowId, code }, provider)
    },
  }
}
```

- [ ] **Step 4: Write the resolver**

`web/src/interactions/resolve.ts`:

```ts
import type { PermissionRequest, QuestionBatch } from '../api/wire'
import { errorText, type Toasts } from '../app/toasts'
import type { AppState, AppStore } from '../store/app'
import type { Store } from '../store/store'
import { isNotPending, type GrantAction, type InteractionApi, type QuestionAnswer } from './api'

export const answeredElsewhereText = 'That request was already answered.'

export interface Resolver {
  permission(request: PermissionRequest, action: GrantAction): Promise<void>
  answer(batch: QuestionBatch, answers: QuestionAnswer[]): Promise<void>
  dismiss(batch: QuestionBatch): Promise<void>
}

// createResolver is the one answer path the cards share. A request answered
// elsewhere is closed with a note; any other failure is toasted and thrown,
// so the card lets the person try again.
export function createResolver(api: InteractionApi, store: Store<AppState> & AppStore, toasts: Toasts): Resolver {
  const settle = async (request: () => Promise<void>, drop: () => void) => {
    try {
      await request()
      drop()
    } catch (cause) {
      if (isNotPending(cause)) {
        drop()
        toasts.push('info', answeredElsewhereText)
        return
      }
      toasts.push('error', errorText(cause))
      throw cause
    }
  }
  return {
    permission: (request, action) =>
      settle(
        () => api.grant(request.id, action),
        () => store.resolvePermission(request.id),
      ),
    answer: (batch, answers) =>
      settle(
        () => api.answerQuestions(batch.id, answers),
        () => store.resolveQuestion(batch.id),
      ),
    dismiss: (batch) =>
      settle(
        () => api.cancelQuestions(batch.id),
        () => store.resolveQuestion(batch.id),
      ),
  }
}
```

- [ ] **Step 5: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/interactions && npm run typecheck; cd ..`
Expected: PASS; typecheck quiet.

- [ ] **Step 6: Commit**

No bundle change yet: nothing imports the new modules.

```bash
git add web/src/interactions
git commit -m "feat(web): add the interactions client and resolver"
```

---
## Task 6: The approval card

DSH's approval card (`ui-approval`) is a composer takeover: a warning
strip ("Waiting for approval"), the request's headline and detail, and
Reject / Allow once / Always allow, with Enter approving and Escape
rejecting from the card itself, guarded against an IME commit and a
held key. Crush's answers are Deny, Allow for session and Allow (the
TUI's three buttons). The card renders the request's detail the way the
TUI's permission dialog does, per tool: the command for `bash`, a diff
for the file writers, the path for `view` and `ls`, the address for the
fetchers, and the parameters as text otherwise. A request with a danger
note keeps the TUI's rule that answering by reflex refuses: Enter denies
it, and its approving buttons wear the error ink.

**Files:**
- Create: `web/src/interactions/PermissionDetail.tsx`,
  `web/src/interactions/PermissionDetail.test.tsx`
- Create: `web/src/interactions/ApprovalCard.tsx`,
  `web/src/interactions/ApprovalCard.module.css`,
  `web/src/interactions/ApprovalCard.test.tsx`
- Create: `web/src/theme/interactionColors.test.ts`
- Modify: `web/THIRD_PARTY_NOTICES.md`

**Interfaces:**
- Consumes: `PermissionRequest` (Task 4); `GrantAction` (Task 5);
  `diffVersions` (`web/src/tools/diff.ts`); `DiffView`
  (`web/src/tools/DiffView.tsx`); `contrast`, `rgbOf`, `vars`.
- Produces:
  - `type Detail = { kind: 'command'; command: string; workingDir: string } | { kind: 'diff'; path: string; before: string; after: string } | { kind: 'path'; path: string } | { kind: 'url'; url: string; note: string } | { kind: 'generic'; text: string }`
  - `detailOf(request: PermissionRequest): Detail`, `maxGenericChars = 4000`
    (`PermissionDetail.tsx`)
  - `PermissionDetail({ request }: { request: PermissionRequest })`
  - `interface ApprovalCardProps { request: PermissionRequest; position: number; total: number; subagent: boolean; onAnswer(action: GrantAction): Promise<void> }`
  - `ApprovalCard`, a `forwardRef<HTMLElement, ApprovalCardProps>`
    component; its root is a focusable `section` (`tabIndex={-1}`) named
    by its headline, so the dock can move the focus to it.

- [ ] **Step 1: Write the failing tests**

`web/src/interactions/PermissionDetail.test.tsx`:

```tsx
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { PermissionRequest } from '../api/wire'
import PermissionDetail, { detailOf, maxGenericChars } from './PermissionDetail'

function request(tool: string, params: unknown, extra: Partial<PermissionRequest> = {}): PermissionRequest {
  return {
    id: 'p1',
    session_id: 's1',
    tool_call_id: 'tc1',
    tool_name: tool,
    description: '',
    action: 'execute',
    path: '/repo',
    danger: '',
    root_session_id: 's1',
    params,
    ...extra,
  }
}

describe('detailOf', () => {
  it('reads each tool the way the terminal dialog does', () => {
    expect(detailOf(request('bash', { command: 'go test ./...', working_dir: '/repo/sub' }))).toEqual({
      kind: 'command',
      command: 'go test ./...',
      workingDir: '/repo/sub',
    })
    for (const tool of ['edit', 'write', 'multiedit', 'apply_patch', 'lsp_replace_symbol']) {
      expect(detailOf(request(tool, { file_path: 'a.go', old_content: 'a', new_content: 'b' })), tool).toEqual({
        kind: 'diff',
        path: 'a.go',
        before: 'a',
        after: 'b',
      })
    }
    expect(detailOf(request('view', { file_path: 'b.go' }))).toEqual({ kind: 'path', path: 'b.go' })
    expect(detailOf(request('ls', { path: 'internal' }))).toEqual({ kind: 'path', path: 'internal' })
    expect(detailOf(request('download', { url: 'https://x.test/a', file_path: 'a.bin' }))).toEqual({
      kind: 'url',
      url: 'https://x.test/a',
      note: 'Saves to a.bin',
    })
    expect(detailOf(request('agentic_fetch', { url: 'https://x.test', prompt: 'Find the docs' }))).toEqual({
      kind: 'url',
      url: 'https://x.test',
      note: 'Find the docs',
    })
    expect(detailOf(request('mcp_fs_write', { path: 'x' }))).toEqual({ kind: 'generic', text: '{\n  "path": "x"\n}' })
  })

  it('falls back to the request path, and clips huge parameters', () => {
    expect(detailOf(request('edit', null))).toEqual({ kind: 'diff', path: '/repo', before: '', after: '' })
    const text = (detailOf(request('custom', { blob: 'x'.repeat(maxGenericChars * 2) })) as { text: string }).text
    expect(text.length).toBeLessThanOrEqual(maxGenericChars + 1)
    expect(text.endsWith('…')).toBe(true)
  })
})

describe('PermissionDetail', () => {
  it('draws an edit as a diff', () => {
    const { container } = render(
      <PermissionDetail request={request('edit', { file_path: 'a.go', old_content: 'one\n', new_content: 'two\n' })} />,
    )
    expect(screen.getByText('a.go')).toBeInTheDocument()
    expect(container.querySelector('[data-kind="add"]')).not.toBeNull()
    expect(container.querySelector('[data-kind="del"]')).not.toBeNull()
  })

  it('shows an address as text, never as a link it could follow', () => {
    render(<PermissionDetail request={request('fetch', { url: 'javascript:alert(1)' })} />)
    expect(screen.getByText('javascript:alert(1)')).toBeInTheDocument()
    expect(screen.queryByRole('link')).toBeNull()
  })
})
```

`web/src/interactions/ApprovalCard.test.tsx`:

```tsx
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import type { PermissionRequest } from '../api/wire'
import type { GrantAction } from './api'
import { ApprovalCard } from './ApprovalCard'

const bash: PermissionRequest = {
  id: 'p1',
  session_id: 's1',
  tool_call_id: 'tc1',
  tool_name: 'bash',
  description: 'Run the test suite',
  action: 'execute',
  path: '/repo',
  danger: '',
  root_session_id: 's1',
  params: { command: 'go test ./...' },
}

function deferred() {
  let resolve: () => void = () => undefined
  let reject: (cause: unknown) => void = () => undefined
  const promise = new Promise<void>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

function renderCard(request: PermissionRequest = bash, onAnswer = vi.fn(async (_action: GrantAction) => undefined)) {
  render(<ApprovalCard request={request} position={1} total={1} subagent={false} onAnswer={onAnswer} />)
  return { onAnswer, card: screen.getByRole('region', { name: 'Allow Bash to execute?' }) }
}

describe('ApprovalCard', () => {
  it('shows the request and answers Enter with Allow and Escape with Deny', () => {
    const { onAnswer, card } = renderCard()
    expect(screen.getByText('Waiting for approval')).toBeInTheDocument()
    expect(screen.getByText('Run the test suite')).toBeInTheDocument()
    expect(screen.getByText('$ go test ./...')).toBeInTheDocument()
    fireEvent.keyDown(card, { key: 'Enter' })
    expect(onAnswer).toHaveBeenCalledWith('allow')
  })

  it('denies on Escape', () => {
    const { onAnswer, card } = renderCard()
    fireEvent.keyDown(card, { key: 'Escape' })
    expect(onAnswer).toHaveBeenCalledWith('deny')
  })

  it('answers each button once', async () => {
    const { onAnswer } = renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Allow for session' }))
    expect(onAnswer).toHaveBeenCalledWith('allow_session')
  })

  describe('reflex', () => {
    it('ignores a held Enter', () => {
      const { onAnswer, card } = renderCard()
      fireEvent.keyDown(card, { key: 'Enter', repeat: true })
      expect(onAnswer).not.toHaveBeenCalled()
    })

    it('ignores an Enter that ends an IME composition', () => {
      const { onAnswer, card } = renderCard()
      fireEvent.keyDown(card, { key: 'Enter', isComposing: true })
      fireEvent.keyDown(card, { key: 'Enter', keyCode: 229 })
      fireEvent.compositionStart(card)
      fireEvent.compositionEnd(card)
      // Safari sends the committing Enter after compositionend.
      fireEvent.keyDown(card, { key: 'Enter' })
      expect(onAnswer).not.toHaveBeenCalled()
      fireEvent.keyUp(card, { key: 'Enter' })
      fireEvent.keyDown(card, { key: 'Enter' })
      expect(onAnswer).toHaveBeenCalledTimes(1)
    })

    it('sends one answer while the first is in flight', () => {
      const pending = deferred()
      const { onAnswer, card } = renderCard(bash, vi.fn(() => pending.promise))
      fireEvent.keyDown(card, { key: 'Enter' })
      fireEvent.keyDown(card, { key: 'Enter' })
      fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
      expect(onAnswer).toHaveBeenCalledTimes(1)
      expect(card).toHaveAttribute('aria-busy', 'true')
      expect(screen.getByRole('button', { name: 'Allow' })).toHaveAttribute('aria-disabled', 'true')
    })

    it('denies a flagged request on Enter', () => {
      const { onAnswer, card } = renderCard({ ...bash, danger: 'Deletes files outside the build directory' })
      expect(screen.getByText('Potentially dangerous: Deletes files outside the build directory')).toBeInTheDocument()
      expect(screen.getByText('Enter or Escape denies')).toBeInTheDocument()
      fireEvent.keyDown(card, { key: 'Enter' })
      expect(onAnswer).toHaveBeenCalledWith('deny')
    })

    it('leaves an Enter on a button to the button', async () => {
      const { onAnswer } = renderCard()
      screen.getByRole('button', { name: 'Deny' }).focus()
      await userEvent.keyboard('{Enter}')
      expect(onAnswer).toHaveBeenCalledTimes(1)
      expect(onAnswer).toHaveBeenCalledWith('deny')
    })
  })

  it('lets the person try again after a failure', async () => {
    const failing = deferred()
    const onAnswer = vi.fn(() => failing.promise)
    const { card } = renderCard(bash, onAnswer)
    fireEvent.keyDown(card, { key: 'Enter' })
    await act(async () => {
      failing.reject(new Error('refused'))
      await failing.promise.catch(() => undefined)
    })
    expect(card).toHaveAttribute('aria-busy', 'false')
    fireEvent.keyDown(card, { key: 'Enter' })
    expect(onAnswer).toHaveBeenCalledTimes(2)
  })

  it('counts the requests behind it and names a subagent', () => {
    render(<ApprovalCard request={bash} position={2} total={3} subagent onAnswer={vi.fn()} />)
    expect(screen.getByText('A subagent is waiting for approval · 2 of 3')).toBeInTheDocument()
  })

  it('renders a hostile description as text', () => {
    const { container } = render(
      <ApprovalCard
        request={{ ...bash, description: '<img src=x onerror=alert(1)>' }}
        position={1}
        total={1}
        subagent={false}
        onAnswer={vi.fn()}
      />,
    )
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument()
  })
})
```

`web/src/theme/interactionColors.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import approvalCss from '../interactions/ApprovalCard.module.css?raw'
import { contrast, rgbOf, vars } from './contrast'
import app from './app.css?raw'
import design from './design-platform.css?raw'

const light = new Map([...vars(design, 'light'), ...vars(app, 'light')])
const dark = new Map([...vars(design, 'dark'), ...vars(app, 'dark')])

// below answers every ink of pairs under 4.5:1 on its surface. A pair names
// custom properties of the local sheet or a literal token.
export function below(sheet: Map<string, string>, local: Map<string, string>, pairs: [string, string][]) {
  return pairs
    .map(([ink, surface]) => {
      const ratio = contrast(rgbOf(local.get(ink) ?? ink, sheet), rgbOf(local.get(surface) ?? surface, sheet))
      return { ink, surface, ratio: Number(ratio.toFixed(2)) }
    })
    .filter((entry) => entry.ratio < 4.5)
}

// themes reads a sheet's light block, and its dark block on top of it.
export function themes(css: string) {
  const lightLocal = vars(css, 'light')
  return { lightLocal, darkLocal: new Map([...lightLocal, ...vars(css, 'dark')]) }
}

describe('approval card colours', () => {
  const pairs: [string, string][] = [
    ['approval-fg', 'approval-surface'],
    ['approval-detail-fg', 'approval-surface'],
    ['approval-strip-fg', 'approval-strip-bg'],
    ['approval-danger-fg', 'approval-surface'],
    ['approval-allow-fg', 'approval-allow-bg'],
  ]
  const { lightLocal, darkLocal } = themes(approvalCss)

  it('keeps every ink at 4.5:1 in the light theme', () => {
    expect(below(light, lightLocal, pairs)).toEqual([])
  })

  it('keeps every ink at 4.5:1 in the dark theme', () => {
    expect(below(dark, darkLocal, pairs)).toEqual([])
  })

  // The warning token is 1.99:1 on its own tint in the light theme, so the
  // strip ink is mixed halfway toward the deep end of the amber ramp
  // (5.02:1); the dark theme's amber-500 is 7.20:1 on amber-900 as it is.
  it('pins the strip and danger inks', () => {
    expect(lightLocal.get('approval-strip-fg')).toBe(
      'color-mix(in srgb, var(--dsw-static-amber-500) 50%, var(--dsw-static-amber-900))',
    )
    expect(darkLocal.get('approval-strip-fg')).toBe('var(--dsw-static-amber-500)')
    expect(lightLocal.get('approval-danger-fg')).toBe(
      'color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-900))',
    )
    expect(darkLocal.get('approval-danger-fg')).toBe(
      'color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-100))',
    )
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/interactions src/theme/interactionColors.test.ts; cd ..`
Expected: FAIL: `Failed to resolve import "./PermissionDetail"`,
`"./ApprovalCard"` and `"../interactions/ApprovalCard.module.css?raw"`.

- [ ] **Step 3: Write the detail view**

`web/src/interactions/PermissionDetail.tsx`:

```tsx
import { useMemo } from 'react'

import type { PermissionRequest } from '../api/wire'
import { diffVersions } from '../tools/diff'
import DiffView from '../tools/DiffView'
import styles from './ApprovalCard.module.css'

export type Detail =
  | { kind: 'command'; command: string; workingDir: string }
  | { kind: 'diff'; path: string; before: string; after: string }
  | { kind: 'path'; path: string }
  | { kind: 'url'; url: string; note: string }
  | { kind: 'generic'; text: string }

// maxGenericChars bounds the parameters an unknown tool shows: a request
// carrying a whole file must not stretch the card past the screen.
export const maxGenericChars = 4000

// field reads one string parameter, or '' when the tool sent another type.
function field(params: unknown, key: string): string {
  if (typeof params !== 'object' || params === null) {
    return ''
  }
  const value = (params as Record<string, unknown>)[key]
  return typeof value === 'string' ? value : ''
}

function genericText(params: unknown): string {
  if (params === undefined || params === null) {
    return ''
  }
  const text = typeof params === 'string' ? params : JSON.stringify(params, null, 2)
  return text.length > maxGenericChars ? `${text.slice(0, maxGenericChars)}…` : text
}

// detailOf reads a request per tool, the way the terminal's permission
// dialog does (internal/ui/dialog/permissions.go renderContent).
export function detailOf(request: PermissionRequest): Detail {
  const params = request.params
  switch (request.tool_name) {
    case 'bash':
      return { kind: 'command', command: field(params, 'command'), workingDir: field(params, 'working_dir') }
    case 'edit':
    case 'write':
    case 'multiedit':
    case 'apply_patch':
    case 'lsp_replace_symbol':
      return {
        kind: 'diff',
        path: field(params, 'file_path') || request.path,
        before: field(params, 'old_content'),
        after: field(params, 'new_content'),
      }
    case 'view':
      return { kind: 'path', path: field(params, 'file_path') || request.path }
    case 'ls':
      return { kind: 'path', path: field(params, 'path') || request.path }
    case 'download': {
      const target = field(params, 'file_path')
      return { kind: 'url', url: field(params, 'url'), note: target === '' ? '' : `Saves to ${target}` }
    }
    case 'fetch':
      return { kind: 'url', url: field(params, 'url'), note: '' }
    case 'agentic_fetch':
      return { kind: 'url', url: field(params, 'url'), note: field(params, 'prompt') }
  }
  return { kind: 'generic', text: genericText(params) }
}

function DiffDetail({ path, before, after }: { path: string; before: string; after: string }) {
  const diff = useMemo(() => diffVersions(before, after), [before, after])
  return (
    <>
      <p className={styles.path}>{path}</p>
      {before === '' && after === '' ? null : diff.tooLarge ? (
        <p className={styles.note}>The change is too large to show here.</p>
      ) : (
        <DiffView lines={diff.lines} />
      )}
    </>
  )
}

// PermissionDetail draws what the request would do. Every value is text: an
// address is never a link the card could follow, and nothing is markup.
export default function PermissionDetail({ request }: { request: PermissionRequest }) {
  const detail = detailOf(request)
  switch (detail.kind) {
    case 'command':
      return (
        <>
          <pre className={styles.command}>
            <code>{`$ ${detail.command}`}</code>
          </pre>
          {detail.workingDir === '' ? null : <p className={styles.note}>in {detail.workingDir}</p>}
        </>
      )
    case 'diff':
      return <DiffDetail path={detail.path} before={detail.before} after={detail.after} />
    case 'path':
      return <p className={styles.path}>{detail.path}</p>
    case 'url':
      return (
        <>
          <p className={styles.path}>{detail.url}</p>
          {detail.note === '' ? null : <p className={styles.note}>{detail.note}</p>}
        </>
      )
    case 'generic':
      return detail.text === '' ? null : (
        <pre className={styles.command}>
          <code>{detail.text}</code>
        </pre>
      )
  }
}
```

- [ ] **Step 4: Write the card and its sheet**

`web/src/interactions/ApprovalCard.module.css`:

```css
/* Adapted from DeepSeek Harness
 * packages/client/ui-approval/src/client/ApprovalPanel.module.css at
 * 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT; see
 * web/THIRD_PARTY_NOTICES.md). Changed: the warning popover, the subject
 * row and the --dsh-* layout variables are gone (the card sits in the
 * conversation column at its width); the shadow token Crush lacks is
 * dropped; every ink is a local property pinned by
 * theme/interactionColors.test.ts: the strip ink mixes toward amber-900 in
 * the light theme (the warning token is 1.99:1 on its tint), the detail
 * text is label-secondary (label-tertiary is 3.71:1 on white), and a
 * flagged request paints its approving buttons in a mixed error ink. */
.root {
  --approval-surface: var(--dsw-specific-input-major);
  --approval-fg: var(--dsw-alias-label-primary);
  --approval-detail-fg: var(--dsw-alias-label-secondary);
  --approval-strip-bg: var(--dsw-alias-state-warn-tertiary);
  --approval-strip-fg: color-mix(in srgb, var(--dsw-static-amber-500) 50%, var(--dsw-static-amber-900));
  --approval-danger-fg: color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-900));
  --approval-allow-bg: color-mix(in srgb, var(--dsw-static-deepseek-500) 70%, var(--dsw-static-deepseek-900));
  --approval-allow-fg: #ffffff;
  display: flex;
  flex-direction: column;
  padding: 8px 16px 12px;
}

[data-ds-theme='dark'] .root {
  --approval-strip-fg: var(--dsw-static-amber-500);
  --approval-danger-fg: color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-100));
  --approval-allow-bg: var(--dsw-alias-state-business-primary);
  --approval-allow-fg: color-mix(in srgb, var(--dsw-static-deepseek-800) 50%, var(--dsw-static-deepseek-900));
}

.root:focus-visible {
  outline: none;
}

.root:focus-visible .card {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 2px;
}

.card {
  overflow: hidden;
  border: 1px solid var(--dsw-alias-state-warn-secondary);
  border-radius: var(--dsw-radius-xl);
  background: var(--approval-surface);
  color: var(--approval-fg);
}

.danger {
  border-color: var(--approval-danger-fg);
}

.strip {
  margin: 0;
  padding: 10px 16px;
  background: var(--approval-strip-bg);
  color: var(--approval-strip-fg);
  font-size: 13px;
  line-height: 18px;
}

.body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 40vh;
  overflow-y: auto;
  padding: 12px 16px 0;
}

.headline {
  margin: 0;
  font-size: 15px;
  font-weight: 500;
  line-height: 24px;
}

.warning {
  margin: 0;
  color: var(--approval-danger-fg);
  font-size: 13px;
  line-height: 20px;
}

.description,
.note {
  margin: 0;
  color: var(--approval-detail-fg);
  font-size: 13px;
  line-height: 20px;
}

.path,
.command {
  margin: 0;
  color: var(--approval-detail-fg);
  font-family: var(--ds-font-family-code);
  font-size: 13px;
  line-height: 20px;
  white-space: pre-wrap;
  word-break: break-all;
}

.actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  padding: 14px 16px 4px;
}

.button,
.allow {
  min-height: 32px;
  padding: 0 14px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--approval-fg);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.allow {
  border-color: transparent;
  background: var(--approval-allow-bg);
  color: var(--approval-allow-fg);
}

.danger .approve {
  border-color: var(--approval-danger-fg);
  background: transparent;
  color: var(--approval-danger-fg);
}

.button[aria-disabled='true'],
.allow[aria-disabled='true'] {
  cursor: default;
  opacity: 0.7;
}

@media (hover: hover) {
  .reject:hover:not([aria-disabled='true']) {
    background: var(--dsw-alias-interactive-bg-hover-danger);
  }
}

.hint {
  margin: 0;
  padding: 0 16px 12px;
  color: var(--approval-detail-fg);
  font-size: 12px;
  line-height: 18px;
  text-align: right;
}
```

`web/src/interactions/ApprovalCard.tsx`:

```tsx
import { clsx } from 'clsx'
import { forwardRef, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'

import type { PermissionRequest } from '../api/wire'
import type { GrantAction } from './api'
import styles from './ApprovalCard.module.css'
import PermissionDetail from './PermissionDetail'

export interface ApprovalCardProps {
  request: PermissionRequest
  // position and total count the requests waiting for this session.
  position: number
  total: number
  // subagent says a subagent of the session asked, not the session itself.
  subagent: boolean
  // onAnswer settles one answer: it resolves once the request is handled
  // and rejects for a failure the person can retry.
  onAnswer(action: GrantAction): Promise<void>
}

// toolLabel names a tool the way the terminal does: underscores and dashes
// become spaces and the first letter is capitalised.
function toolLabel(name: string): string {
  const spaced = name.replace(/[_-]/g, ' ')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

// inField reports a key that belongs to a text field inside the card.
function inField(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('input, textarea, select, [contenteditable]') !== null
}

// ApprovalCard asks for one permission. Enter allows and Escape denies from
// the card, and Enter denies a flagged request, as the terminal's dialog
// starts on Deny for one. A held key, an IME commit and a second key while
// the first answer is in flight send nothing more. Buttons use
// aria-disabled, not disabled, so the focus stays where it is.
export const ApprovalCard = forwardRef<HTMLElement, ApprovalCardProps>(function ApprovalCard(
  { request, position, total, subagent, onAnswer },
  ref,
) {
  const titleId = useId()
  const hintId = useId()
  const [busy, setBusy] = useState(false)
  const waiting = useRef(false)
  const mounted = useRef(true)
  const composing = useRef(false)
  // compositionEnded holds from compositionend to the next keyup: Safari
  // delivers the Enter that committed a composition after compositionend.
  const compositionEnded = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const danger = request.danger !== ''

  const answer = (action: GrantAction) => {
    if (waiting.current) {
      return
    }
    waiting.current = true
    setBusy(true)
    onAnswer(action).catch(() => {
      if (mounted.current) {
        waiting.current = false
        setBusy(false)
      }
    })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || inField(event.target)) {
      return
    }
    if (event.key !== 'Enter' && event.key !== 'Escape') {
      return
    }
    if (event.key === 'Enter' && event.target instanceof Element && event.target.closest('button, a[href]') !== null) {
      return
    }
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    const native = event.nativeEvent
    if (event.repeat || composing.current || compositionEnded.current || native.isComposing || native.keyCode === 229) {
      return
    }
    answer(event.key === 'Enter' && !danger ? 'allow' : 'deny')
  }

  const strip = `${subagent ? 'A subagent is waiting for approval' : 'Waiting for approval'}${total > 1 ? ` · ${position} of ${total}` : ''}`
  const headline = `Allow ${toolLabel(request.tool_name)} to ${request.action === '' ? 'run' : request.action}?`

  return (
    <section
      ref={ref}
      className={styles.root}
      aria-labelledby={titleId}
      aria-describedby={hintId}
      aria-busy={busy}
      tabIndex={-1}
      data-approval={request.id}
      onKeyDown={onKeyDown}
      onKeyUpCapture={() => {
        compositionEnded.current = false
      }}
      onCompositionStartCapture={() => {
        composing.current = true
      }}
      onCompositionEndCapture={() => {
        composing.current = false
        compositionEnded.current = true
      }}
    >
      <div className={clsx(styles.card, danger && styles.danger)}>
        <p className={styles.strip}>{strip}</p>
        <div className={styles.body} role="group" aria-label="Approval details" tabIndex={0}>
          <h2 id={titleId} className={styles.headline}>
            {headline}
          </h2>
          {danger ? <p className={styles.warning}>Potentially dangerous: {request.danger}</p> : null}
          {request.description === '' ? null : <p className={styles.description}>{request.description}</p>}
          <PermissionDetail request={request} />
        </div>
        <div className={styles.actions}>
          <button
            type="button"
            className={clsx(styles.button, styles.reject)}
            aria-disabled={busy}
            onClick={() => answer('deny')}
          >
            Deny
          </button>
          <button
            type="button"
            className={clsx(styles.button, styles.approve)}
            aria-disabled={busy}
            onClick={() => answer('allow_session')}
          >
            Allow for session
          </button>
          <button
            type="button"
            className={clsx(styles.allow, styles.approve)}
            aria-disabled={busy}
            onClick={() => answer('allow')}
          >
            Allow
          </button>
        </div>
        <p id={hintId} className={styles.hint}>
          {danger ? 'Enter or Escape denies' : 'Enter allows, Escape denies'}
        </p>
      </div>
    </section>
  )
})
```

In `web/THIRD_PARTY_NOTICES.md`, add to the list of copied files, after
the `TriggerMenu.module.css` entry:

```markdown
- `web/src/interactions/ApprovalCard.module.css`
  (`packages/client/ui-approval/src/client/ApprovalPanel.module.css`).
```

- [ ] **Step 5: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/interactions src/theme && npm run typecheck; cd ..`
Expected: PASS. A failing contrast case names the ink and its ratio: fix
the sheet, never the test.

- [ ] **Step 6: Commit**

Nothing mounts the card until Task 8, so the bundle does not change.

```bash
git add web/src/interactions web/src/theme/interactionColors.test.ts web/THIRD_PARTY_NOTICES.md
git commit -m "feat(web): add the approval card"
```

---
## Task 7: The question card

DSH's question card (`ui-user-questions`) pages through a batch one
question at a time with a pager ("2 / 3"), options as radios or
checkboxes, a typed answer beside them, Skip and Next, and a Dismiss for
the whole batch. Crush's batch has four question types (`yes_no`,
`single_choice`, `multi_choice`, `free_text`); the TUI lets a choice
question take a typed answer too ("fill in"), and a batch of more than
one question ends on a confirm step showing `confirm_title` and
`confirm_description`. The card keeps no state of its own beyond "a
request is in flight": its progress (the page and the answers so far) is
owned by the dock (Task 8), in memory per batch, so a session switch and
back finds the answers where the person left them. Answers are not
secrets, so the fields are controlled, but they never reach storage.

**Files:**
- Create: `web/src/interactions/questions.ts`, `web/src/interactions/questions.test.ts`
- Create: `web/src/interactions/QuestionCard.tsx`,
  `web/src/interactions/QuestionCard.module.css`,
  `web/src/interactions/QuestionCard.test.tsx`
- Modify: `web/src/theme/interactionColors.test.ts`,
  `web/THIRD_PARTY_NOTICES.md`

**Interfaces:**
- Consumes: `QuestionBatch`, `QuestionItem` (Task 4); `QuestionAnswer`
  (Task 5); `below`, `themes` (Task 6, `interactionColors.test.ts`).
- Produces (`questions.ts`):
  - `interface QuestionDraft { selected: string[]; text: string; yes: boolean | null; skipped: boolean }`
  - `interface QuestionProgress { index: number; drafts: QuestionDraft[] }`
    (`index === questions.length` is the confirm step)
  - `emptyQuestionDraft: QuestionDraft`
  - `initialProgress(batch: QuestionBatch): QuestionProgress`
  - `progressFor(batch: QuestionBatch, stored: QuestionProgress | undefined): QuestionProgress`
    (a stored progress whose shape no longer fits the batch starts over)
  - `hasConfirmStep(batch: QuestionBatch): boolean`
  - `isAnswered(item: QuestionItem, draft: QuestionDraft): boolean`
  - `answerOf(item: QuestionItem, draft: QuestionDraft): QuestionAnswer`
  - `answersOf(batch: QuestionBatch, progress: QuestionProgress): QuestionAnswer[]`
  - `summaryOf(item: QuestionItem, draft: QuestionDraft): string`
- Produces (`QuestionCard.tsx`):
  - `interface QuestionCardProps { batch: QuestionBatch; progress: QuestionProgress; onProgress(progress: QuestionProgress): void; onSubmit(answers: QuestionAnswer[]): Promise<void>; onDismiss(): Promise<void> }`
  - `QuestionCard`, a `forwardRef<HTMLElement, QuestionCardProps>`
    component with a focusable `section` root (`tabIndex={-1}`).

- [ ] **Step 1: Write the failing tests**

`web/src/interactions/questions.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import type { QuestionBatch, QuestionItem } from '../api/wire'
import { answerOf, answersOf, emptyQuestionDraft, initialProgress, isAnswered, progressFor, summaryOf } from './questions'

const item = (type: QuestionItem['type'], extra: Partial<QuestionItem> = {}): QuestionItem => ({
  id: type,
  type,
  label: '',
  question: `A ${type} question`,
  description: '',
  choices: [
    { id: 'a', label: 'Alpha', description: '' },
    { id: 'b', label: 'Beta', description: '' },
  ],
  ...extra,
})

describe('questions', () => {
  it('knows when a question is answered', () => {
    expect(isAnswered(item('yes_no'), { ...emptyQuestionDraft, yes: false })).toBe(true)
    expect(isAnswered(item('free_text'), { ...emptyQuestionDraft, text: '  ' })).toBe(false)
    expect(isAnswered(item('single_choice'), { ...emptyQuestionDraft, text: 'Gamma' })).toBe(true)
    expect(isAnswered(item('multi_choice'), emptyQuestionDraft)).toBe(false)
  })

  it('answers each type the way the question service reads it', () => {
    expect(answerOf(item('yes_no'), { ...emptyQuestionDraft, yes: true })).toEqual({ question_id: 'yes_no', yes: true })
    expect(answerOf(item('free_text'), { ...emptyQuestionDraft, text: ' Use the lexer ' })).toEqual({
      question_id: 'free_text',
      fill_in_text: 'Use the lexer',
    })
    expect(answerOf(item('single_choice'), { ...emptyQuestionDraft, selected: ['b'] })).toEqual({
      question_id: 'single_choice',
      selected_ids: ['b'],
    })
    // A typed answer to a single choice replaces the pick, as the TUI's
    // fill-in does.
    expect(answerOf(item('single_choice'), { ...emptyQuestionDraft, selected: ['b'], text: 'Gamma' })).toEqual({
      question_id: 'single_choice',
      fill_in_text: 'Gamma',
    })
    expect(answerOf(item('multi_choice'), { ...emptyQuestionDraft, selected: ['a', 'b'], text: 'and Gamma' })).toEqual({
      question_id: 'multi_choice',
      selected_ids: ['a', 'b'],
      fill_in_text: 'and Gamma',
    })
    expect(answerOf(item('multi_choice'), { ...emptyQuestionDraft, selected: ['a'], skipped: true })).toEqual({
      question_id: 'multi_choice',
    })
  })

  it('summarises an answer for the confirm step', () => {
    expect(summaryOf(item('multi_choice'), { ...emptyQuestionDraft, selected: ['a', 'b'] })).toBe('Alpha, Beta')
    expect(summaryOf(item('yes_no'), { ...emptyQuestionDraft, yes: false })).toBe('No')
    expect(summaryOf(item('free_text'), { ...emptyQuestionDraft, skipped: true })).toBe('Skipped')
  })

  it('starts over when a stored progress no longer fits the batch', () => {
    const batch = {
      id: 'b1',
      session_id: 's1',
      tool_call_id: '',
      questions: [item('yes_no'), item('free_text')],
      confirm_title: '',
      confirm_description: '',
      root_session_id: 's1',
    } satisfies QuestionBatch
    expect(progressFor(batch, { index: 5, drafts: [emptyQuestionDraft] })).toEqual(initialProgress(batch))
    const kept = { index: 1, drafts: [{ ...emptyQuestionDraft, yes: true }, emptyQuestionDraft] }
    expect(progressFor(batch, kept)).toBe(kept)
    expect(answersOf(batch, kept)).toEqual([{ question_id: 'yes_no', yes: true }, { question_id: 'free_text' }])
  })
})
```

`web/src/interactions/QuestionCard.test.tsx`:

```tsx
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import type { QuestionBatch } from '../api/wire'
import type { QuestionAnswer } from './api'
import { QuestionCard } from './QuestionCard'
import { initialProgress, type QuestionProgress } from './questions'

const flavor: QuestionBatch = {
  id: 'b1',
  session_id: 's1',
  tool_call_id: 'tc1',
  questions: [
    {
      id: 'flavor',
      type: 'single_choice',
      label: '',
      question: 'Which theme should the hologram use?',
      description: 'Pick one; the agent continues with your choice.',
      choices: [
        { id: 'cyan', label: 'Cyan', description: '' },
        { id: 'magenta', label: 'Magenta', description: 'The bright one' },
      ],
    },
  ],
  confirm_title: '',
  confirm_description: '',
  root_session_id: 's1',
}

const survey: QuestionBatch = {
  ...flavor,
  id: 'b2',
  questions: [
    {
      id: 'parts',
      type: 'multi_choice',
      label: 'Scope',
      question: 'Which packages?',
      description: '',
      choices: [
        { id: 'lexer', label: 'lexer', description: '' },
        { id: 'parser', label: 'parser', description: '' },
      ],
    },
    { id: 'why', type: 'free_text', label: '', question: 'Why now?', description: '', choices: [] },
  ],
  confirm_title: 'Send the answers?',
  confirm_description: 'The agent starts the port with them.',
}

function Harness({
  batch,
  onSubmit = vi.fn(async (_answers: QuestionAnswer[]) => undefined),
  onDismiss = vi.fn(async () => undefined),
  start,
}: {
  batch: QuestionBatch
  onSubmit?: (answers: QuestionAnswer[]) => Promise<void>
  onDismiss?: () => Promise<void>
  start?: QuestionProgress
}) {
  const [progress, setProgress] = useState(start ?? initialProgress(batch))
  return <QuestionCard batch={batch} progress={progress} onProgress={setProgress} onSubmit={onSubmit} onDismiss={onDismiss} />
}

describe('QuestionCard', () => {
  it('sends the picked choice', async () => {
    const onSubmit = vi.fn(async () => undefined)
    render(<Harness batch={flavor} onSubmit={onSubmit} />)
    expect(screen.getByRole('heading', { name: 'Which theme should the hologram use?' })).toBeInTheDocument()
    expect(screen.getByText('Pick one; the agent continues with your choice.')).toBeInTheDocument()
    const submit = screen.getByRole('button', { name: 'Submit' })
    expect(submit).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(submit)
    expect(onSubmit).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('radio', { name: /Magenta/ }))
    await userEvent.click(submit)
    expect(onSubmit).toHaveBeenCalledWith([{ question_id: 'flavor', selected_ids: ['magenta'] }])
  })

  it('takes a typed answer instead of a choice', async () => {
    const onSubmit = vi.fn(async () => undefined)
    render(<Harness batch={flavor} onSubmit={onSubmit} />)
    await userEvent.type(screen.getByRole('textbox', { name: 'Another answer' }), 'Amber{Enter}')
    expect(onSubmit).toHaveBeenCalledWith([{ question_id: 'flavor', fill_in_text: 'Amber' }])
  })

  it('walks a batch, then confirms it', async () => {
    const onSubmit = vi.fn(async () => undefined)
    render(<Harness batch={survey} onSubmit={onSubmit} />)
    expect(screen.getByText('1 / 2')).toBeInTheDocument()
    expect(screen.getByText('Scope')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('checkbox', { name: 'lexer' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'parser' }))
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Your answer' }), 'The release is close{Enter}')
    expect(screen.getByRole('heading', { name: 'Send the answers?' })).toBeInTheDocument()
    expect(screen.getByText('The agent starts the port with them.')).toBeInTheDocument()
    expect(screen.getByText('lexer, parser')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(onSubmit).toHaveBeenCalledWith([
      { question_id: 'parts', selected_ids: ['lexer', 'parser'] },
      { question_id: 'why', fill_in_text: 'The release is close' },
    ])
  })

  it('skips a question with its id alone', async () => {
    const onSubmit = vi.fn(async () => undefined)
    render(<Harness batch={survey} onSubmit={onSubmit} />)
    await userEvent.click(screen.getByRole('button', { name: 'Skip' }))
    await userEvent.click(screen.getByRole('button', { name: 'Skip' }))
    expect(screen.getAllByText('Skipped')).toHaveLength(2)
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(onSubmit).toHaveBeenCalledWith([{ question_id: 'parts' }, { question_id: 'why' }])
  })

  it('opens where the person left off', () => {
    render(
      <Harness
        batch={survey}
        start={{ index: 1, drafts: [{ selected: ['lexer'], text: '', yes: null, skipped: false }, { selected: [], text: 'Soon', yes: null, skipped: false }] }}
      />,
    )
    expect(screen.getByRole('heading', { name: 'Why now?' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Your answer' })).toHaveValue('Soon')
  })

  it('dismisses the batch on Escape and from its button', async () => {
    const onDismiss = vi.fn(async () => undefined)
    const { unmount } = render(<Harness batch={flavor} onDismiss={onDismiss} />)
    fireEvent.keyDown(screen.getByRole('region', { name: 'Which theme should the hologram use?' }), { key: 'Escape' })
    expect(onDismiss).toHaveBeenCalledTimes(1)
    // A dismiss that went through holds the card until the dock removes it.
    fireEvent.keyDown(screen.getByRole('region', { name: 'Which theme should the hologram use?' }), { key: 'Escape' })
    expect(onDismiss).toHaveBeenCalledTimes(1)
    unmount()
    render(<Harness batch={flavor} onDismiss={onDismiss} />)
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss the questions' }))
    expect(onDismiss).toHaveBeenCalledTimes(2)
  })

  it('lets the person submit again after a failure', async () => {
    let fail: (cause: unknown) => void = () => undefined
    const onSubmit = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          fail = reject
        }),
    )
    render(<Harness batch={flavor} onSubmit={onSubmit} />)
    await userEvent.click(screen.getByRole('radio', { name: /Cyan/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
    await act(async () => {
      fail(new Error('refused'))
    })
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(onSubmit).toHaveBeenCalledTimes(2)
  })

  it('renders a hostile question as text', () => {
    const { container } = render(
      <Harness batch={{ ...flavor, questions: [{ ...flavor.questions[0], question: '<img src=x onerror=alert(1)>' }] }} />,
    )
    expect(container.querySelector('img')).toBeNull()
  })
})
```

Append to `web/src/theme/interactionColors.test.ts` (add the import
`import questionCss from '../interactions/QuestionCard.module.css?raw'`
beside the others):

```ts
describe('question card colours', () => {
  const pairs: [string, string][] = [
    ['question-fg', 'question-surface'],
    ['question-secondary-fg', 'question-surface'],
    ['question-primary-fg', 'question-primary-bg'],
    ['question-fg', 'question-selected-bg'],
  ]
  const { lightLocal, darkLocal } = themes(questionCss)

  it('keeps every ink at 4.5:1 in the light theme', () => {
    expect(below(light, lightLocal, pairs)).toEqual([])
  })

  it('keeps every ink at 4.5:1 in the dark theme', () => {
    expect(below(dark, darkLocal, pairs)).toEqual([])
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/interactions src/theme/interactionColors.test.ts; cd ..`
Expected: FAIL: `Failed to resolve import "./questions"`,
`"./QuestionCard"` and the `?raw` sheet.

- [ ] **Step 3: Write the model**

`web/src/interactions/questions.ts`:

```ts
import type { QuestionBatch, QuestionItem } from '../api/wire'
import type { QuestionAnswer } from './api'

// QuestionDraft is one question's answer so far: the chosen choice ids,
// the typed text, a yes or no, or a skip.
export interface QuestionDraft {
  selected: string[]
  text: string
  yes: boolean | null
  skipped: boolean
}

// QuestionProgress is where a batch stands: the page on screen and every
// answer so far. index equal to the question count is the confirm step.
export interface QuestionProgress {
  index: number
  drafts: QuestionDraft[]
}

export const emptyQuestionDraft: QuestionDraft = { selected: [], text: '', yes: null, skipped: false }

export function initialProgress(batch: QuestionBatch): QuestionProgress {
  return { index: 0, drafts: batch.questions.map(() => emptyQuestionDraft) }
}

// progressFor answers the stored progress when it still fits the batch,
// and a fresh start otherwise.
export function progressFor(batch: QuestionBatch, stored: QuestionProgress | undefined): QuestionProgress {
  if (
    stored === undefined ||
    stored.drafts.length !== batch.questions.length ||
    stored.index < 0 ||
    stored.index > batch.questions.length
  ) {
    return initialProgress(batch)
  }
  return stored
}

// A batch of one question sends on its own page; a longer one ends on a
// confirm step, as the TUI's form does.
export function hasConfirmStep(batch: QuestionBatch): boolean {
  return batch.questions.length > 1
}

export function isAnswered(item: QuestionItem, draft: QuestionDraft): boolean {
  switch (item.type) {
    case 'yes_no':
      return draft.yes !== null
    case 'free_text':
      return draft.text.trim() !== ''
    default:
      return draft.selected.length > 0 || draft.text.trim() !== ''
  }
}

// answerOf builds the service's answer. A typed answer to a single choice
// replaces the pick; a multiple choice sends both. A skip is the id alone.
export function answerOf(item: QuestionItem, draft: QuestionDraft): QuestionAnswer {
  const answer: QuestionAnswer = { question_id: item.id }
  if (draft.skipped) {
    return answer
  }
  const text = draft.text.trim()
  switch (item.type) {
    case 'yes_no':
      if (draft.yes !== null) {
        answer.yes = draft.yes
      }
      return answer
    case 'free_text':
      if (text !== '') {
        answer.fill_in_text = text
      }
      return answer
    case 'single_choice':
      if (text !== '') {
        answer.fill_in_text = text
      } else if (draft.selected.length > 0) {
        answer.selected_ids = [draft.selected[0]]
      }
      return answer
    case 'multi_choice':
      if (draft.selected.length > 0) {
        answer.selected_ids = [...draft.selected]
      }
      if (text !== '') {
        answer.fill_in_text = text
      }
      return answer
  }
}

export function answersOf(batch: QuestionBatch, progress: QuestionProgress): QuestionAnswer[] {
  return batch.questions.map((item, index) => answerOf(item, progress.drafts[index] ?? emptyQuestionDraft))
}

// summaryOf is one line of the confirm step: what will be sent.
export function summaryOf(item: QuestionItem, draft: QuestionDraft): string {
  if (draft.skipped || !isAnswered(item, draft)) {
    return 'Skipped'
  }
  if (item.type === 'yes_no') {
    return draft.yes ? 'Yes' : 'No'
  }
  const labels = item.choices.filter((choice) => draft.selected.includes(choice.id)).map((choice) => choice.label)
  const text = draft.text.trim()
  if (item.type === 'single_choice' && text !== '') {
    return text
  }
  return [...labels, ...(text === '' ? [] : [text])].join(', ')
}
```

- [ ] **Step 4: Write the card and its sheet**

`web/src/interactions/QuestionCard.module.css`:

```css
/* Adapted from DeepSeek Harness
 * packages/client/ui-user-questions/src/client/QuestionComposer.module.css
 * at 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT; see
 * web/THIRD_PARTY_NOTICES.md). Kept: the card, header, body, option row,
 * custom answer field and footer with its pager. Changed: the countdown,
 * the minimise toggle, the recommended badge, the copy expanders and the
 * auto-growing mirror are gone; the selected option is a tinted surface
 * with a brand border instead of an icon; every ink is a local property
 * pinned by theme/interactionColors.test.ts. */
.root {
  --question-surface: var(--dsw-specific-input-major);
  --question-fg: var(--dsw-alias-label-primary);
  --question-secondary-fg: var(--dsw-alias-label-secondary);
  --question-selected-bg: var(--dsw-alias-bg-base);
  --question-primary-bg: color-mix(in srgb, var(--dsw-static-deepseek-500) 70%, var(--dsw-static-deepseek-900));
  --question-primary-fg: #ffffff;
  display: flex;
  flex-direction: column;
  padding: 8px 16px 12px;
}

[data-ds-theme='dark'] .root {
  --question-selected-bg: var(--dsw-alias-bg-layer-1);
  --question-primary-bg: var(--dsw-alias-state-business-primary);
  --question-primary-fg: color-mix(in srgb, var(--dsw-static-deepseek-800) 50%, var(--dsw-static-deepseek-900));
}

.root:focus-visible {
  outline: none;
}

.root:focus-visible .card {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 2px;
}

.card {
  overflow: hidden;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-xl);
  background: var(--question-surface);
  color: var(--question-fg);
}

.header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px 0;
  color: var(--question-secondary-fg);
  font-size: 13px;
  line-height: 18px;
}

.eyebrow {
  flex: 1;
}

.body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 45vh;
  overflow-y: auto;
  padding: 8px 16px 0;
}

.title {
  margin: 0;
  font-size: 15px;
  font-weight: 500;
  line-height: 24px;
  overflow-wrap: anywhere;
}

.description {
  margin: 0;
  color: var(--question-secondary-fg);
  font-size: 13px;
  line-height: 20px;
}

.options {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  border: 0;
}

.legend {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.option {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 2px 10px;
  align-items: start;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: var(--dsw-radius-lg);
  cursor: pointer;
}

.option:has(input:checked) {
  border-color: var(--dsw-alias-state-business-primary);
  background: var(--question-selected-bg);
}

.optionLabel {
  font-size: 14px;
  line-height: 20px;
}

.optionDescription {
  grid-column: 2;
  color: var(--question-secondary-fg);
  font-size: 12px;
  line-height: 18px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  color: var(--question-secondary-fg);
  font-size: 12px;
}

.input {
  box-sizing: border-box;
  width: 100%;
  padding: 6px 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  background: var(--question-surface);
  color: var(--question-fg);
  font: inherit;
  font-size: 14px;
  resize: vertical;
}

.summary {
  margin: 0;
  padding: 0 0 0 18px;
  font-size: 13px;
  line-height: 20px;
}

.summaryAnswer {
  color: var(--question-secondary-fg);
}

.footer {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 16px;
}

.progress {
  color: var(--question-secondary-fg);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.actions {
  display: flex;
  gap: 8px;
  margin-left: auto;
}

.button,
.primary,
.dismiss {
  min-height: 32px;
  padding: 0 14px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--question-fg);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.dismiss {
  min-height: 28px;
  padding: 0 10px;
}

.primary {
  border-color: transparent;
  background: var(--question-primary-bg);
  color: var(--question-primary-fg);
}

.button[aria-disabled='true'],
.primary[aria-disabled='true'],
.dismiss[aria-disabled='true'] {
  cursor: default;
  opacity: 0.7;
}
```

`web/src/interactions/QuestionCard.tsx`:

```tsx
import { forwardRef, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'

import type { QuestionBatch, QuestionItem } from '../api/wire'
import type { QuestionAnswer } from './api'
import styles from './QuestionCard.module.css'
import {
  answersOf,
  emptyQuestionDraft,
  hasConfirmStep,
  isAnswered,
  summaryOf,
  type QuestionDraft,
  type QuestionProgress,
} from './questions'

export interface QuestionCardProps {
  batch: QuestionBatch
  progress: QuestionProgress
  onProgress(progress: QuestionProgress): void
  onSubmit(answers: QuestionAnswer[]): Promise<void>
  onDismiss(): Promise<void>
}

// isComposing is the IME guard for the text fields: an Enter that commits
// a composition is the input method's, not the card's.
function isComposing(event: KeyboardEvent): boolean {
  return event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
}

// QuestionCard asks one batch, a page per question. Next stays disabled
// until the page is answered, so no validation message is needed; a skip
// sends the question's id alone. Escape dismisses the whole batch, as the
// terminal's form does. Buttons use aria-disabled so the focus stays.
export const QuestionCard = forwardRef<HTMLElement, QuestionCardProps>(function QuestionCard(
  { batch, progress, onProgress, onSubmit, onDismiss },
  ref,
) {
  const titleId = useId()
  const [busy, setBusy] = useState(false)
  const waiting = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const count = batch.questions.length
  const confirming = progress.index >= count
  const item: QuestionItem | undefined = batch.questions[progress.index]
  const draft = progress.drafts[progress.index] ?? emptyQuestionDraft
  const last = progress.index === count - 1

  const run = (request: () => Promise<void>) => {
    if (waiting.current) {
      return
    }
    waiting.current = true
    setBusy(true)
    request().catch(() => {
      if (mounted.current) {
        waiting.current = false
        setBusy(false)
      }
    })
  }
  const submit = (next: QuestionProgress) => run(() => onSubmit(answersOf(batch, next)))
  const dismiss = () => run(onDismiss)

  const write = (patch: Partial<QuestionDraft>, index = progress.index) => {
    const drafts = progress.drafts.map((entry, at) =>
      at === progress.index ? { ...entry, ...patch, skipped: false } : entry,
    )
    onProgress({ index, drafts })
  }

  // advance leaves the page: to the next question, to the confirm step, or
  // straight to the gateway for a one-question batch.
  const advance = (next: QuestionProgress) => {
    if (next.index + 1 < count) {
      onProgress({ ...next, index: next.index + 1 })
    } else if (hasConfirmStep(batch)) {
      onProgress({ ...next, index: count })
    } else {
      submit(next)
    }
  }

  const onNext = () => {
    if (busy || item === undefined || !isAnswered(item, draft)) {
      return
    }
    advance(progress)
  }

  const onSkip = () => {
    if (busy) {
      return
    }
    const drafts = progress.drafts.map((entry, at) => (at === progress.index ? { ...emptyQuestionDraft, skipped: true } : entry))
    advance({ index: progress.index, drafts })
  }

  const onFieldKey = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || isComposing(event)) {
      return
    }
    event.preventDefault()
    onNext()
  }

  const onCardKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || isComposing(event)) {
      return
    }
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    dismiss()
  }

  const heading = confirming ? batch.confirm_title || 'Send these answers?' : (item?.question ?? '')
  const name = `${batch.id}-${progress.index}`

  return (
    <section
      ref={ref}
      className={styles.root}
      aria-labelledby={titleId}
      aria-busy={busy}
      tabIndex={-1}
      data-question={batch.id}
      onKeyDown={onCardKey}
    >
      <div className={styles.card}>
        <div className={styles.header}>
          <span className={styles.eyebrow}>{confirming ? 'Review your answers' : item?.label || 'Crush has a question'}</span>
          <button type="button" className={styles.dismiss} aria-disabled={busy} onClick={dismiss}>
            Dismiss the questions
          </button>
        </div>
        <div className={styles.body}>
          <h2 id={titleId} className={styles.title}>
            {heading}
          </h2>
          {confirming ? (
            <>
              {batch.confirm_description === '' ? null : <p className={styles.description}>{batch.confirm_description}</p>}
              <ol className={styles.summary}>
                {batch.questions.map((entry, index) => (
                  <li key={entry.id}>
                    {entry.question}{' '}
                    <span className={styles.summaryAnswer}>{summaryOf(entry, progress.drafts[index] ?? emptyQuestionDraft)}</span>
                  </li>
                ))}
              </ol>
            </>
          ) : item === undefined ? null : (
            <>
              {item.description === '' ? null : <p className={styles.description}>{item.description}</p>}
              <QuestionFields item={item} draft={draft} name={name} onWrite={write} onFieldKey={onFieldKey} />
            </>
          )}
        </div>
        <div className={styles.footer}>
          {count > 1 ? (
            <span className={styles.progress}>
              {Math.min(progress.index + 1, count)} / {count}
            </span>
          ) : null}
          <div className={styles.actions}>
            {progress.index > 0 ? (
              <button
                type="button"
                className={styles.button}
                aria-disabled={busy}
                onClick={() => !busy && onProgress({ ...progress, index: progress.index - 1 })}
              >
                Back
              </button>
            ) : null}
            {confirming ? (
              <button type="button" className={styles.primary} aria-disabled={busy} onClick={() => submit(progress)}>
                Submit
              </button>
            ) : (
              <>
                <button type="button" className={styles.button} aria-disabled={busy} onClick={onSkip}>
                  Skip
                </button>
                <button
                  type="button"
                  className={styles.primary}
                  aria-disabled={busy || item === undefined || !isAnswered(item, draft)}
                  onClick={onNext}
                >
                  {last && !hasConfirmStep(batch) ? 'Submit' : 'Next'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  )
})

interface QuestionFieldsProps {
  item: QuestionItem
  draft: QuestionDraft
  name: string
  onWrite(patch: Partial<QuestionDraft>): void
  onFieldKey(event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>): void
}

// QuestionFields draws one question's controls: native radios and
// checkboxes in a fieldset, so the browser owns the arrow keys and the
// screen reader owns the group, and a text field for typed answers.
function QuestionFields({ item, draft, name, onWrite, onFieldKey }: QuestionFieldsProps) {
  const descriptionPrefix = useId()
  if (item.type === 'free_text') {
    return (
      <label className={styles.field}>
        Your answer
        <textarea
          className={styles.input}
          rows={3}
          value={draft.text}
          onChange={(event) => onWrite({ text: event.target.value })}
          onKeyDown={onFieldKey}
        />
      </label>
    )
  }
  if (item.type === 'yes_no') {
    return (
      <fieldset className={styles.options}>
        <legend className={styles.legend}>{item.question}</legend>
        {[true, false].map((value) => (
          <label key={String(value)} className={styles.option}>
            <input type="radio" name={name} checked={draft.yes === value} onChange={() => onWrite({ yes: value })} />
            <span className={styles.optionLabel}>{value ? 'Yes' : 'No'}</span>
          </label>
        ))}
      </fieldset>
    )
  }
  const multi = item.type === 'multi_choice'
  return (
    <>
      <fieldset className={styles.options}>
        <legend className={styles.legend}>{item.question}</legend>
        {item.choices.map((choice) => {
          const descriptionId = `${descriptionPrefix}-${choice.id}`
          const checked = draft.selected.includes(choice.id) && (multi || draft.text.trim() === '')
          return (
            <label key={choice.id} className={styles.option}>
              <input
                type={multi ? 'checkbox' : 'radio'}
                name={name}
                checked={checked}
                aria-describedby={choice.description === '' ? undefined : descriptionId}
                onChange={() =>
                  onWrite(
                    multi
                      ? {
                          selected: draft.selected.includes(choice.id)
                            ? draft.selected.filter((id) => id !== choice.id)
                            : [...draft.selected, choice.id],
                        }
                      : { selected: [choice.id], text: '' },
                  )
                }
              />
              <span className={styles.optionLabel}>{choice.label}</span>
              {choice.description === '' ? null : (
                <span id={descriptionId} className={styles.optionDescription}>
                  {choice.description}
                </span>
              )}
            </label>
          )
        })}
      </fieldset>
      <label className={styles.field}>
        Another answer
        <input
          className={styles.input}
          type="text"
          value={draft.text}
          onChange={(event) => onWrite(multi ? { text: event.target.value } : { text: event.target.value, selected: [] })}
          onKeyDown={onFieldKey}
        />
      </label>
    </>
  )
}
```

In `web/THIRD_PARTY_NOTICES.md`, add after the approval entry:

```markdown
- `web/src/interactions/QuestionCard.module.css`
  (`packages/client/ui-user-questions/src/client/QuestionComposer.module.css`).
```

- [ ] **Step 5: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/interactions src/theme && npm run typecheck; cd ..`
Expected: PASS; typecheck quiet.

- [ ] **Step 6: Commit**

```bash
git add web/src/interactions web/src/theme/interactionColors.test.ts web/THIRD_PARTY_NOTICES.md
git commit -m "feat(web): add the question card"
```

---
## Task 8: The interaction dock hides the composer

The spec puts the cards "over the composer while active … the composer
is hidden with CSS, not unmounted, so its draft and attachments stay".
`InteractionDock` reads the selected session's first permission (then
its first question batch) from the store and renders the card between
the conversation and the composer; `ConversationContainer` tells the
composer to conceal itself while a card shows. The composer keeps its
editor, its stored draft autosave, its attachment rail and its undo
history, because nothing unmounts. Focus follows the person: a card that
arrives while the focus is in the composer (or nowhere) takes it, since
the hidden editor cannot keep it; one that arrives while the person is
elsewhere leaves the focus there and raises an info toast instead (the
four live regions stay four). When the last card goes and it held the
focus, the editor takes it back through the container's existing
`editorFocus` counter. Question progress lives in the dock, in memory,
keyed by batch, so a session switch and back finds the answers as left.

**Files:**
- Create: `web/src/interactions/InteractionDock.tsx`,
  `web/src/interactions/InteractionDock.test.tsx`
- Modify: `web/src/conversation/ConversationContainer.tsx`
- Modify: `web/src/composer/ComposerContainer.tsx` (`concealed` prop)
- Modify: `web/src/composer/Composer.tsx` (`concealed` prop, the root's
  `data-composer` and `data-concealed`), `web/src/composer/Composer.module.css`
- Modify: `web/src/composer/Composer.test.tsx`
- Modify: `internal/web/dist` (rebuilt)

**Interfaces:**
- Consumes: `permissionFor`, `permissionCount`, `questionFor`,
  `ownerSession` (Task 4); `createInteractionApi` (Task 5);
  `createResolver`, `Resolver` (Task 5); `ApprovalCard` (Task 6);
  `QuestionCard`, `progressFor`, `QuestionProgress` (Task 7);
  `useToasts` (`web/src/app/toasts.ts`).
- Produces:
  - `interface InteractionDockProps { sessionId: string | null; store: Store<AppState> & AppStore; resolver: Resolver; onCardClosed(): void }`
  - `InteractionDock(props: InteractionDockProps)` (default export)
  - `const approvalArrivalText = 'Crush is waiting for your approval.'`,
    `const questionArrivalText = 'Crush has a question for you.'`
  - `ComposerContainerProps.concealed?: boolean`,
    `ComposerProps.concealed?: boolean`; the composer root carries
    `data-composer=""` and `data-concealed="true" | "false"`.

- [ ] **Step 1: Write the failing tests**

Append to `describe('Composer')` in `web/src/composer/Composer.test.tsx`
(it imports `render`, `memoryStorage` and `typeText` already):

```tsx
  it('conceals itself without unmounting the editor', () => {
    const { rerender } = render(
      <Composer sessionId="s1" status="idle" queued={[]} agentReady storage={memoryStorage()} onSubmit={async () => true} onStop={() => undefined} onClearQueue={() => undefined} />,
    )
    const editor = screen.getByRole('textbox', { name: 'Message' })
    typeText(editor, 'half a thought')
    rerender(
      <Composer sessionId="s1" status="idle" queued={[]} agentReady storage={memoryStorage()} onSubmit={async () => true} onStop={() => undefined} onClearQueue={() => undefined} concealed />,
    )
    const root = editor.closest('[data-composer]')
    expect(root).toHaveAttribute('data-concealed', 'true')
    expect(screen.getByRole('textbox', { name: 'Message', hidden: true })).toBe(editor)
    expect(editor).toHaveTextContent('half a thought')
  })
```

`web/src/interactions/InteractionDock.test.tsx`:

```tsx
import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ApiClient } from '../api/http'
import { bootstrapSchema, type ParsedFrame } from '../api/wire'
import { memoryStorage } from '../app/storage'
import { ToastContext, createToasts } from '../app/toasts'
import { typeText } from '../composer/testing'
import ConversationContainer from '../conversation/ConversationContainer'
import { createAppStore } from '../store/app'
import { stubLayout } from '../test/layout'
import { approvalArrivalText } from './InteractionDock'

let restore: () => void = () => undefined
beforeEach(() => {
  restore = stubLayout({ viewport: 600, row: 60 })
})
afterEach(() => {
  restore()
})

const bootstrap = bootstrapSchema.parse({
  version: '0.1',
  working_dir: '/repo',
  current_session_id: 's1',
  sessions: [
    { id: 's1', parent_session_id: '', title: 'Port the parser', message_count: 0, updated_at: 10, status: 'idle' },
    { id: 's2', parent_session_id: '', title: 'Write the tests', message_count: 0, updated_at: 5, status: 'idle' },
  ],
  model: { id: 'm1', name: 'Model', provider: 'fake', context_window: 1, agent_ready: true },
  agent_ready: true,
  permission_mode: 'normal',
  input_mode: 'code',
  lsp: {},
  mcp: {},
  agent_runs: [],
})

function permissionFrame(id: string, sessionId: string, root = sessionId): ParsedFrame {
  return {
    seq: 1,
    type: 'permission_request',
    payload: {
      type: 'created',
      payload: {
        id,
        session_id: sessionId,
        tool_call_id: `tc-${id}`,
        tool_name: 'bash',
        description: 'Run the tests',
        action: 'execute',
        path: '/repo',
        danger: '',
        root_session_id: root,
        params: { command: 'go test ./...' },
      },
    },
  }
}

function questionFrame(id: string, sessionId: string): ParsedFrame {
  return {
    seq: 2,
    type: 'question_batch_request',
    payload: {
      type: 'created',
      payload: {
        id,
        session_id: sessionId,
        tool_call_id: `tc-${id}`,
        questions: [
          {
            id: 'flavor',
            type: 'single_choice',
            label: '',
            question: 'Which theme?',
            description: '',
            choices: [
              { id: 'cyan', label: 'Cyan', description: '' },
              { id: 'magenta', label: 'Magenta', description: '' },
            ],
          },
        ],
        confirm_title: '',
        confirm_description: '',
        root_session_id: sessionId,
      },
    },
  }
}

function setup() {
  const send = vi.fn(async () => ({ resolved: true }))
  const client = {
    get: vi.fn(async () => ({ messages: [], has_more: false })),
    send,
    sendForm: vi.fn(async () => ({ accepted: true })),
  } as unknown as ApiClient
  const store = createAppStore(memoryStorage())
  store.applyBootstrap(bootstrap)
  act(() => store.selectSession('s1'))
  const toasts = createToasts()
  render(
    <ToastContext.Provider value={toasts}>
      <button type="button">Elsewhere</button>
      <ConversationContainer client={client} store={store} storage={memoryStorage()} />
    </ToastContext.Provider>,
  )
  return { store, toasts, send }
}

function editor(): HTMLElement {
  return screen.getByRole('textbox', { name: 'Message', hidden: true })
}

describe('InteractionDock', () => {
  it('keeps the draft while a card hides the composer, and gives the editor back', async () => {
    const { store, send } = setup()
    const box = editor()
    typeText(box, 'half a thought')
    box.focus()
    act(() => store.applyFrame(permissionFrame('p1', 's1')))
    const card = screen.getByRole('region', { name: 'Allow Bash to execute?' })
    expect(box.closest('[data-composer]')).toHaveAttribute('data-concealed', 'true')
    expect(document.activeElement).toBe(card)

    act(() => {
      card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await waitFor(() => expect(send).toHaveBeenCalledWith('POST', '/api/permissions/grant', { id: 'p1', action: 'deny' }, expect.anything()))
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Allow Bash to execute?' })).toBeNull())
    expect(editor()).toBe(box)
    expect(box.closest('[data-composer]')).toHaveAttribute('data-concealed', 'false')
    expect(box).toHaveTextContent('half a thought')
    await waitFor(() => expect(document.activeElement).toBe(box))
  })

  it('leaves the focus where the person is and says a card arrived', () => {
    const { store, toasts } = setup()
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' })
    elsewhere.focus()
    act(() => store.applyFrame(permissionFrame('p1', 's1')))
    expect(document.activeElement).toBe(elsewhere)
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: approvalArrivalText }])
  })

  it("shows only the selected session's card", () => {
    const { store } = setup()
    act(() => store.applyFrame(permissionFrame('p2', 's2')))
    expect(screen.queryByRole('region', { name: 'Allow Bash to execute?' })).toBeNull()
    act(() => store.selectSession('s2'))
    expect(screen.getByRole('region', { name: 'Allow Bash to execute?' })).toBeInTheDocument()
  })

  it("puts a subagent's request on its parent", () => {
    const { store } = setup()
    act(() => store.applyFrame(permissionFrame('p3', 'm1$$tc-sub', 's1')))
    expect(screen.getByText('A subagent is waiting for approval')).toBeInTheDocument()
  })

  it('keeps the answers of a question across a session switch', () => {
    const { store } = setup()
    act(() => store.applyFrame(questionFrame('b1', 's1')))
    act(() => screen.getByRole('radio', { name: 'Magenta' }).click())
    act(() => store.selectSession('s2'))
    expect(screen.queryByRole('radio', { name: 'Magenta' })).toBeNull()
    act(() => store.selectSession('s1'))
    expect(screen.getByRole('radio', { name: 'Magenta' })).toBeChecked()
  })

  it('shows the permission first, then the question behind it', () => {
    const { store } = setup()
    act(() => {
      store.applyFrame(questionFrame('b1', 's1'))
      store.applyFrame(permissionFrame('p1', 's1'))
    })
    expect(screen.getByRole('region', { name: 'Allow Bash to execute?' })).toBeInTheDocument()
    act(() => store.resolvePermission('p1'))
    expect(screen.getByRole('region', { name: 'Which theme?' })).toBeInTheDocument()
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/interactions/InteractionDock.test.tsx src/composer/Composer.test.tsx; cd ..`
Expected: FAIL: `Failed to resolve import "./InteractionDock"`, and the
composer root has no `data-composer`.

- [ ] **Step 3: Let the composer conceal itself**

In `web/src/composer/Composer.tsx`, add to `ComposerProps` after
`focusEditor`:

```ts
  // concealed hides the composer while an approval or question card
  // stands in for it. It is a class, never an unmount: the editor keeps
  // its draft, its selection, its attachments and its undo history.
  concealed?: boolean
```

destructure `concealed = false` with the other props, and give the root
its markers:

```tsx
    <div
      className={clsx(styles.composer, concealed && styles.concealed)}
      data-composer=""
      data-concealed={concealed ? 'true' : 'false'}
      onKeyDown={onComposerKeyDown}
    >
```

In `web/src/composer/Composer.module.css`, after the `.composer` rule's
dark block:

```css
/* A card stands in for the composer; the editor stays mounted under it. */
.concealed {
  display: none;
}
```

In `web/src/composer/ComposerContainer.tsx`, add to
`ComposerContainerProps`:

```ts
  // concealed hides the composer while a card for the session shows.
  concealed?: boolean
```

destructure `concealed = false`, and pass `concealed={concealed}` to
`<Composer>`.

- [ ] **Step 4: Write the dock**

`web/src/interactions/InteractionDock.tsx`:

```tsx
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { useToasts } from '../app/toasts'
import { ownerSession, permissionCount, permissionFor, questionFor, type AppState, type AppStore } from '../store/app'
import { useStore, type Store } from '../store/store'
import { ApprovalCard } from './ApprovalCard'
import { QuestionCard } from './QuestionCard'
import { progressFor, type QuestionProgress } from './questions'
import type { Resolver } from './resolve'

export interface InteractionDockProps {
  sessionId: string | null
  store: Store<AppState> & AppStore
  resolver: Resolver
  // onCardClosed hands the focus back to the editor: the last card left
  // while it held the focus.
  onCardClosed(): void
}

export const approvalArrivalText = 'Crush is waiting for your approval.'
export const questionArrivalText = 'Crush has a question for you.'

// takesFocus reports whether a new card may take the focus: the person was
// in the composer the card hides, nowhere at all, or on the card before it.
function takesFocus(previousHadFocus: boolean): boolean {
  const active = document.activeElement
  return (
    previousHadFocus ||
    active === null ||
    active === document.body ||
    (active instanceof Element && active.closest('[data-composer]') !== null)
  )
}

// InteractionDock shows the selected session's waiting request: its first
// permission, then its first question batch. The composer below it is
// concealed by the container while a card shows; nothing here unmounts it.
export default function InteractionDock({ sessionId, store, resolver, onCardClosed }: InteractionDockProps) {
  const permission = useStore(store, (state) => permissionFor(state, sessionId))
  const total = useStore(store, (state) => permissionCount(state, sessionId))
  const question = useStore(store, (state) => questionFor(state, sessionId))
  const questions = useStore(store, (state) => state.questions)
  const toasts = useToasts()
  // progress is each batch's page and answers, in memory only, so a session
  // switch and back finds them as the person left them.
  const [progress] = useState(() => new Map<string, QuestionProgress>())
  const [, redraw] = useState(0)
  const card = useRef<HTMLElement>(null)
  const hadFocus = useRef(false)

  const key = permission !== null ? `p:${permission.id}` : question !== null ? `q:${question.id}` : null

  // The focus decision runs before paint, while the hidden composer may
  // still hold the focus it is about to lose.
  useLayoutEffect(() => {
    if (key === null) {
      if (hadFocus.current) {
        hadFocus.current = false
        onCardClosed()
      }
      return
    }
    if (takesFocus(hadFocus.current)) {
      card.current?.focus()
      return
    }
    toasts.push('info', key.startsWith('p:') ? approvalArrivalText : questionArrivalText)
    // Only a new card decides; the callbacks and the toasts keep their
    // identity for the dock's life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  // A batch that left the store, answered here or elsewhere, takes its
  // answers with it.
  useEffect(() => {
    for (const id of progress.keys()) {
      if (!questions.some((entry) => entry.id === id)) {
        progress.delete(id)
      }
    }
  }, [progress, questions])

  return (
    <div
      data-interactions=""
      onFocusCapture={() => {
        hadFocus.current = true
      }}
      onBlurCapture={(event) => {
        // A blur with no next target is the card being removed (Chrome
        // fires one, Firefox does not) or the window losing the focus;
        // only a move to another element gives the focus away.
        const next = event.relatedTarget as Node | null
        if (next !== null && !event.currentTarget.contains(next)) {
          hadFocus.current = false
        }
      }}
    >
      {permission !== null ? (
        <ApprovalCard
          key={permission.id}
          ref={card}
          request={permission}
          position={1}
          total={total}
          subagent={permission.session_id !== ownerSession(permission)}
          onAnswer={(action) => resolver.permission(permission, action)}
        />
      ) : question !== null ? (
        <QuestionCard
          key={question.id}
          ref={card}
          batch={question}
          progress={progressFor(question, progress.get(question.id))}
          onProgress={(next) => {
            progress.set(question.id, next)
            redraw((tick) => tick + 1)
          }}
          onSubmit={(answers) => resolver.answer(question, answers)}
          onDismiss={() => resolver.dismiss(question)}
        />
      ) : null}
    </div>
  )
}
```

(The `eslint-disable` comment is harmless when the repository runs no
ESLint on `web/`; drop it if the reviewer prefers.)

- [ ] **Step 5: Mount the dock**

In `web/src/conversation/ConversationContainer.tsx`, add the imports:

```ts
import { createInteractionApi } from '../interactions/api'
import InteractionDock from '../interactions/InteractionDock'
import { createResolver } from '../interactions/resolve'
import { permissionFor, questionFor } from '../store/app'
```

(merge `permissionFor` and `questionFor` into the existing `../store/app`
import). In `ConversationContainer`, after `dismissError`:

```tsx
  const toasts = useToasts()
  const resolver = useMemo(
    () => createResolver(createInteractionApi(client), store, toasts),
    [client, store, toasts],
  )
  // A card for the session on screen stands in for the composer.
  const concealed = useStore(
    store,
    (state) => permissionFor(state, sessionId) !== null || questionFor(state, sessionId) !== null,
  )
  const giveEditorFocus = useCallback(() => setEditorFocus((tick) => tick + 1), [])
```

and render the dock between the conversation and the composer:

```tsx
      <InteractionDock sessionId={sessionId} store={store} resolver={resolver} onCardClosed={giveEditorFocus} />
      <ComposerContainer
        sessionId={sessionId}
        client={client}
        store={store}
        storage={storage}
        pending={pending}
        onSent={onSent}
        onRun={onRun}
        editorFocus={editorFocus}
        concealed={concealed}
      />
```

- [ ] **Step 6: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/interactions src/composer src/conversation && npm run typecheck; cd ..`
Expected: PASS; typecheck quiet.

- [ ] **Step 7: Rebuild, check the budget, commit**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: the suite passes; first paint grows by the two cards and the
dock (a few KiB) and stays under 600 KiB with the four markers lazy.

```bash
git add web/src internal/web/dist
git commit -m "feat(web): show approval and question cards over the composer"
```

---
## Task 9: The modal layer, the secure prompt dialog and the touch notice

A GPG passphrase, a security key PIN, an SSH password or an SSH host
confirmation blocks a running command (git, ssh) until it is answered,
so it is modal: the dialog takes the focus, the app shell behind it is
`inert` (the toasts stay outside the shell so their region keeps
speaking), Escape cancels, and the focus returns where it was when the
dialog closes. The secret is read once from an uncontrolled password
field, the field is emptied before the request leaves, and nothing else
ever holds it. A wrong passphrase comes back as the same prompt with a
`retry` line; the dialog ties the line to the field and focuses the field
again so a screen reader reads it (no new live region). A security key
touch cannot be answered or dismissed from a tab (the key answers it), so
it is never modal: it is a notice in the conversation column, announced
once by an info toast.

**Files:**
- Create: `web/src/interactions/Modal.tsx`, `web/src/interactions/Modal.module.css`,
  `web/src/interactions/Modal.test.tsx`
- Create: `web/src/interactions/SecurePromptDialog.tsx`,
  `web/src/interactions/SecurePromptDialog.test.tsx`
- Create: `web/src/interactions/GlobalNotices.tsx`,
  `web/src/interactions/GlobalNotices.module.css`,
  `web/src/interactions/GlobalNotices.test.tsx`
- Modify: `web/src/App.tsx`, `web/src/App.test.tsx`
- Modify: `web/src/conversation/ConversationContainer.tsx`
- Modify: `web/src/theme/interactionColors.test.ts`
- Modify: `internal/web/dist` (rebuilt)

**Interfaces:**
- Consumes: `secureDialogPrompt`, `touchPrompt`, `resolveSecurePrompt`
  (Task 4); `InteractionApi.answerSecure`, `cancelSecure`, `isNotPending`
  (Task 5); `useToasts`, `errorText`.
- Produces:
  - `interface ModalProps { labelledBy: string; describedBy?: string; busy?: boolean; onEscape?(): void; children: ReactNode }`,
    `Modal(props)` (default export): a `role="dialog"` `aria-modal`
    panel over a backdrop that focuses its first `[data-autofocus]`
    element (or itself), keeps Tab inside, answers Escape, and gives the
    focus back to the element that had it once the shell is live again.
  - `secretLabel(kind: string): string` (`pin` → `PIN`, `password` →
    `Password`, anything else → `Passphrase`)
  - `const secureExpiredText = 'The prompt was already answered or has expired.'`
  - `interface SecurePromptDialogProps { prompt: SecurePrompt; api: InteractionApi; store: Store<AppState> & AppStore }`,
    `SecurePromptDialog(props)` (default export)
  - `const touchArrivalText = 'Touch your security key to continue.'`
  - `GlobalNotices({ store }: { store: Store<AppState> & AppStore })`
    (default export; Task 13 adds the AWS SSO card to it)

- [ ] **Step 1: Write the failing tests**

`web/src/interactions/Modal.test.tsx`:

```tsx
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import Modal from './Modal'

function Harness({ onEscape }: { onEscape?: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {open ? (
        <Modal labelledBy="t" onEscape={onEscape ?? (() => setOpen(false))}>
          <h2 id="t">Unlock</h2>
          <input aria-label="Passphrase" data-autofocus="" />
          <button type="button" onClick={() => setOpen(false)}>
            Close
          </button>
        </Modal>
      ) : null}
    </>
  )
}

describe('Modal', () => {
  it('takes the focus, keeps Tab inside and gives the focus back', async () => {
    render(<Harness />)
    const opener = screen.getByRole('button', { name: 'Open' })
    await userEvent.click(opener)
    const dialog = screen.getByRole('dialog', { name: 'Unlock' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(document.activeElement).toBe(screen.getByLabelText('Passphrase'))
    await userEvent.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
    await userEvent.tab()
    expect(document.activeElement).toBe(screen.getByLabelText('Passphrase'))
    await userEvent.tab({ shift: true })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    await vi.waitFor(() => expect(document.activeElement).toBe(opener))
  })

  it('keeps an Escape that ends a composition', () => {
    const onEscape = vi.fn()
    render(
      <Modal labelledBy="t" onEscape={onEscape}>
        <h2 id="t">Unlock</h2>
      </Modal>,
    )
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', isComposing: true })
    expect(onEscape).not.toHaveBeenCalled()
  })
})
```

`web/src/interactions/SecurePromptDialog.test.tsx`:

```tsx
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import type { SecurePrompt } from '../api/wire'
import { memoryStorage } from '../app/storage'
import { ToastContext, createToasts } from '../app/toasts'
import { createAppStore } from '../store/app'
import type { InteractionApi } from './api'
import SecurePromptDialog, { secureExpiredText } from './SecurePromptDialog'

const gpg: SecurePrompt = {
  source: 'pinentry',
  id: 'g1',
  kind: 'passphrase',
  title: 'GPG passphrase',
  message: 'Please enter the passphrase for your GPG key:',
  details: ['Key: ABCDEF0123456789', 'Holder: <img src=x onerror=alert(1)>'],
  retry: '',
}

function deferred() {
  let resolve: () => void = () => undefined
  let reject: (cause: unknown) => void = () => undefined
  const promise = new Promise<void>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

function setup(prompt: SecurePrompt, api: Partial<InteractionApi>) {
  const storage = memoryStorage()
  const store = createAppStore(storage)
  store.set({ securePrompts: [prompt] })
  const toasts = createToasts()
  const view = render(
    <ToastContext.Provider value={toasts}>
      <SecurePromptDialog prompt={prompt} api={api as InteractionApi} store={store} />
    </ToastContext.Provider>,
  )
  return { store, storage, toasts, view }
}

describe('SecurePromptDialog', () => {
  it('leaves no trace of the passphrase once it is sent', async () => {
    const pending = deferred()
    const answerSecure = vi.fn(() => pending.promise)
    const { store, storage, toasts } = setup(gpg, { answerSecure })
    const field = screen.getByLabelText('Passphrase') as HTMLInputElement
    expect(document.activeElement).toBe(field)
    expect(field).toHaveAttribute('type', 'password')
    expect(field).toHaveAttribute('autocomplete', 'off')
    await userEvent.type(field, 'hunter2{Enter}')
    expect(answerSecure).toHaveBeenCalledWith('pinentry', 'g1', 'hunter2')
    expect(field.value).toBe('')
    expect(document.body.innerHTML).not.toContain('hunter2')
    expect(JSON.stringify(store.get())).not.toContain('hunter2')
    expect(JSON.stringify(toasts.get())).not.toContain('hunter2')
    const stored = Array.from({ length: storage.length }, (_, index) => storage.getItem(storage.key(index) ?? '') ?? '')
    expect(stored.join('')).not.toContain('hunter2')
    await act(async () => {
      pending.resolve()
    })
    expect(store.get().securePrompts).toEqual([])
  })

  it('keeps the field empty and the dialog open after a failure', async () => {
    const { store, toasts } = setup(gpg, {
      answerSecure: async () => {
        throw new TypeError('Failed to fetch')
      },
    })
    const field = screen.getByLabelText('Passphrase') as HTMLInputElement
    await userEvent.type(field, 'hunter2{Enter}')
    expect(field.value).toBe('')
    expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'Crush could not be reached. Try again.' }])
    expect(store.get().securePrompts).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Unlock' })).toHaveAttribute('aria-disabled', 'false')
  })

  it('closes a prompt answered in the terminal with a note', async () => {
    const { store, toasts } = setup(gpg, {
      answerSecure: async () => {
        throw new HttpError(409, 'not_pending', 'The prompt was already answered or has expired.')
      },
    })
    await userEvent.type(screen.getByLabelText('Passphrase'), 'x{Enter}')
    expect(store.get().securePrompts).toEqual([])
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: secureExpiredText }])
  })

  it('cancels on Escape and empties the field', async () => {
    const cancelSecure = vi.fn(async () => undefined)
    setup(gpg, { cancelSecure })
    const field = screen.getByLabelText('Passphrase') as HTMLInputElement
    await userEvent.type(field, 'half')
    await userEvent.keyboard('{Escape}')
    expect(cancelSecure).toHaveBeenCalledWith('pinentry', 'g1')
    expect(field.value).toBe('')
  })

  it('answers a host confirmation without a field', async () => {
    const answerSecure = vi.fn(async () => undefined)
    setup(
      { ...gpg, source: 'ssh', id: 'c1', kind: 'confirm', title: 'SSH', message: 'Continue connecting?', details: [] },
      { answerSecure },
    )
    expect(screen.queryByLabelText('Passphrase')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Yes' }))
    expect(answerSecure).toHaveBeenCalledWith('ssh', 'c1', null)
  })

  it('ties a retry line to the field and names the field by kind', () => {
    setup({ ...gpg, kind: 'pin', retry: 'Bad PIN (try 2 of 3)' }, {})
    const field = screen.getByLabelText('PIN')
    expect(field).toHaveAccessibleDescription('Bad PIN (try 2 of 3)')
    expect(document.activeElement).toBe(field)
  })

  it('renders the key details as text', () => {
    const { view } = setup(gpg, {})
    expect(screen.getByText('Holder: <img src=x onerror=alert(1)>')).toBeInTheDocument()
    expect(view.container.querySelector('img')).toBeNull()
  })

  it('empties the field when it closes', async () => {
    const { view } = setup(gpg, {})
    const field = screen.getByLabelText('Passphrase') as HTMLInputElement
    await userEvent.type(field, 'half')
    view.unmount()
    expect(field.value).toBe('')
  })
})
```

`web/src/interactions/GlobalNotices.test.tsx`:

```tsx
import { act, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { memoryStorage } from '../app/storage'
import { ToastContext, createToasts } from '../app/toasts'
import { createAppStore } from '../store/app'
import GlobalNotices, { touchArrivalText } from './GlobalNotices'

describe('GlobalNotices', () => {
  it('shows a security key touch and says so once', () => {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    render(
      <ToastContext.Provider value={toasts}>
        <GlobalNotices store={store} />
      </ToastContext.Provider>,
    )
    act(() =>
      store.applyFrame({
        seq: 1,
        type: 'secure_prompt',
        payload: {
          prompts: [{ source: 'ssh', id: 't1', kind: 'touch', title: 'Security key', message: 'Confirm user presence for key ED25519-SK', details: [], retry: '' }],
        },
      }),
    )
    expect(screen.getByRole('region', { name: 'Security key' })).toHaveTextContent('Confirm user presence for key ED25519-SK')
    expect(screen.queryByRole('button')).toBeNull()
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: touchArrivalText }])
    act(() => store.applyFrame({ seq: 2, type: 'secure_prompt', payload: { prompts: [] } }))
    expect(screen.queryByRole('region', { name: 'Security key' })).toBeNull()
  })
})
```

Append to `describe('App')` in `web/src/App.test.tsx`:

```tsx
  it('puts the shell behind an open secure prompt', () => {
    const store = createAppStore(memoryStorage())
    vi.mocked(useGateway).mockReturnValue(gateway({ store }))
    render(<App />)
    act(() => {
      store.applyFrame({
        seq: 1,
        type: 'secure_prompt',
        payload: { prompts: [{ source: 'pinentry', id: 'g1', kind: 'passphrase', title: 'GPG passphrase', message: 'Unlock', details: [], retry: '' }] },
      })
    })
    expect(screen.getByRole('dialog', { name: 'GPG passphrase' })).toBeInTheDocument()
    expect(screen.getByTestId('app-frame').closest('[data-shell]')).toHaveAttribute('inert')
    expect(screen.getByRole('region', { name: 'Notifications' }).closest('[inert]')).toBeNull()
  })
```

Append to `web/src/theme/interactionColors.test.ts` (imports
`modalCss from '../interactions/Modal.module.css?raw'` and
`noticesCss from '../interactions/GlobalNotices.module.css?raw'`):

```ts
describe('dialog and notice colours', () => {
  const sheets: [string, string, [string, string][]][] = [
    [
      'modal',
      modalCss,
      [
        ['modal-fg', 'modal-surface'],
        ['modal-secondary-fg', 'modal-surface'],
        ['modal-error-fg', 'modal-surface'],
        ['modal-primary-fg', 'modal-primary-bg'],
      ],
    ],
    [
      'notices',
      noticesCss,
      [
        ['notice-fg', 'notice-surface'],
        ['notice-secondary-fg', 'notice-surface'],
      ],
    ],
  ]
  for (const [name, css, pairs] of sheets) {
    const { lightLocal, darkLocal } = themes(css)
    it(`keeps the ${name} inks at 4.5:1 in both themes`, () => {
      expect(below(light, lightLocal, pairs)).toEqual([])
      expect(below(dark, darkLocal, pairs)).toEqual([])
    })
  }
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/interactions src/App.test.tsx src/theme/interactionColors.test.ts; cd ..`
Expected: FAIL: the new modules do not resolve, and no dialog opens.

- [ ] **Step 3: Write the modal layer**

`web/src/interactions/Modal.module.css`:

```css
/* The modal surface is opaque: it sits over the shell. Its inks are
 * pinned by theme/interactionColors.test.ts; the error ink mixes toward
 * the higher-contrast end of the red ramp in each theme, as the toast's
 * does. The backdrop sits under the toasts (z-index 200), which stay
 * outside the inert shell so their region keeps speaking. */
.backdrop {
  --modal-surface: var(--dsw-alias-bg-layer-1);
  --modal-fg: var(--dsw-alias-label-primary);
  --modal-secondary-fg: var(--dsw-alias-label-secondary);
  --modal-error-fg: color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-900));
  --modal-primary-bg: color-mix(in srgb, var(--dsw-static-deepseek-500) 70%, var(--dsw-static-deepseek-900));
  --modal-primary-fg: #ffffff;
  position: fixed;
  inset: 0;
  z-index: 150;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: color-mix(in srgb, var(--dsw-static-neutral-bluish-1000) 40%, transparent);
}

[data-ds-theme='dark'] .backdrop {
  --modal-surface: var(--dsw-alias-bg-layer-2);
  --modal-error-fg: color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-100));
  --modal-primary-bg: var(--dsw-alias-state-business-primary);
  --modal-primary-fg: color-mix(in srgb, var(--dsw-static-deepseek-800) 50%, var(--dsw-static-deepseek-900));
}

.dialog {
  box-sizing: border-box;
  width: min(440px, 100%);
  max-height: calc(100dvh - 32px);
  overflow-y: auto;
  padding: 20px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-xl);
  background: var(--modal-surface);
  color: var(--modal-fg);
}

.dialog:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
}

.form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.title {
  margin: 0;
  font-size: 16px;
  font-weight: 500;
  line-height: 24px;
}

.message,
.details {
  margin: 0;
  color: var(--modal-secondary-fg);
  font-size: 13px;
  line-height: 20px;
  overflow-wrap: anywhere;
}

.details {
  padding: 0;
  list-style: none;
  font-family: var(--ds-font-family-code);
}

.error {
  margin: 0;
  color: var(--modal-error-fg);
  font-size: 13px;
  line-height: 20px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 13px;
}

.input {
  box-sizing: border-box;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  background: var(--modal-surface);
  color: var(--modal-fg);
  font: inherit;
}

.actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 4px;
}

.button,
.primary {
  min-height: 32px;
  padding: 0 14px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--modal-fg);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.primary {
  border-color: transparent;
  background: var(--modal-primary-bg);
  color: var(--modal-primary-fg);
}

.button[aria-disabled='true'],
.primary[aria-disabled='true'] {
  cursor: default;
  opacity: 0.7;
}
```

`web/src/interactions/Modal.tsx`:

```tsx
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'

import styles from './Modal.module.css'

export interface ModalProps {
  labelledBy: string
  describedBy?: string
  busy?: boolean
  onEscape?(): void
  children: ReactNode
}

const focusable =
  'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'

// Modal is the one dialog layer: the secure prompt and the sign-in dialog.
// The app shell behind it is made inert by App, so Tab only has the
// dialog to walk; the trap below keeps it from leaving through the
// toasts, which stay live outside the shell.
export default function Modal({ labelledBy, describedBy, busy = false, onEscape, children }: ModalProps) {
  const dialog = useRef<HTMLDivElement>(null)
  const opener = useRef<Element | null>(null)

  useLayoutEffect(() => {
    const node = dialog.current
    // StrictMode runs this twice; the second run finds the focus already
    // inside and keeps the first opener.
    if (node !== null && !node.contains(document.activeElement)) {
      opener.current = document.activeElement
    }
    const first = node?.querySelector<HTMLElement>('[data-autofocus]') ?? node
    first?.focus()
    return () => {
      const back = opener.current
      // The shell is still inert while this runs; the focus moves once the
      // commit that closes the dialog has made it live again.
      queueMicrotask(() => {
        if (back instanceof HTMLElement && back.isConnected) {
          back.focus()
        }
      })
    }
  }, [])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      if (event.nativeEvent.isComposing || event.repeat) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      onEscape?.()
      return
    }
    if (event.key !== 'Tab' || dialog.current === null) {
      return
    }
    const items = [...dialog.current.querySelectorAll<HTMLElement>(focusable)]
    if (items.length === 0) {
      event.preventDefault()
      return
    }
    const first = items[0]
    const last = items[items.length - 1]
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <div className={styles.backdrop}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        aria-busy={busy}
        tabIndex={-1}
        className={styles.dialog}
        onKeyDown={onKeyDown}
      >
        {children}
      </div>
    </div>
  )
}
```

- [ ] **Step 4: Write the secure prompt dialog**

`web/src/interactions/SecurePromptDialog.tsx`:

```tsx
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'

import type { SecurePrompt } from '../api/wire'
import { errorText, useToasts } from '../app/toasts'
import type { AppState, AppStore } from '../store/app'
import type { Store } from '../store/store'
import { isNotPending, type InteractionApi } from './api'
import Modal from './Modal'
import styles from './Modal.module.css'

export interface SecurePromptDialogProps {
  prompt: SecurePrompt
  api: InteractionApi
  store: Store<AppState> & AppStore
}

export const secureExpiredText = 'The prompt was already answered or has expired.'

export function secretLabel(kind: string): string {
  if (kind === 'pin') {
    return 'PIN'
  }
  if (kind === 'password') {
    return 'Password'
  }
  return 'Passphrase'
}

// SecurePromptDialog answers one GPG or SSH prompt. The secret lives in the
// field's DOM value only until it is sent: read once, the field emptied,
// the request made. It never reaches React state, the store or a toast.
export default function SecurePromptDialog({ prompt, api, store }: SecurePromptDialogProps) {
  const titleId = useId()
  const messageId = useId()
  const retryId = useId()
  const field = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const waiting = useRef(false)
  const toasts = useToasts()
  const confirm = prompt.kind === 'confirm'

  // A wrong passphrase comes back as the same prompt with a retry line. The
  // field takes the focus again, so a screen reader reads the line it now
  // describes.
  useEffect(() => {
    const node = field.current
    if (prompt.retry !== '' && node !== null) {
      node.blur()
      node.focus()
    }
  }, [prompt.retry])

  // A dialog that closes empties its field, whatever closed it.
  useEffect(() => {
    const node = field.current
    return () => {
      if (node !== null) {
        node.value = ''
      }
    }
  }, [])

  const settle = async (request: () => Promise<void>) => {
    if (waiting.current) {
      return
    }
    waiting.current = true
    setBusy(true)
    try {
      await request()
      store.resolveSecurePrompt(prompt.source, prompt.id)
    } catch (cause) {
      if (isNotPending(cause)) {
        store.resolveSecurePrompt(prompt.source, prompt.id)
        toasts.push('info', secureExpiredText)
        return
      }
      toasts.push('error', errorText(cause))
      waiting.current = false
      setBusy(false)
      field.current?.focus()
    }
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (confirm) {
      void settle(() => api.answerSecure(prompt.source, prompt.id, null))
      return
    }
    const node = field.current
    if (node === null || waiting.current) {
      return
    }
    const secret = node.value
    node.value = ''
    void settle(() => api.answerSecure(prompt.source, prompt.id, secret))
  }

  const onCancel = () => {
    if (field.current !== null) {
      field.current.value = ''
    }
    void settle(() => api.cancelSecure(prompt.source, prompt.id))
  }

  return (
    <Modal labelledBy={titleId} describedBy={messageId} busy={busy} onEscape={onCancel}>
      <form className={styles.form} onSubmit={onSubmit}>
        <h2 id={titleId} className={styles.title}>
          {prompt.title}
        </h2>
        <p id={messageId} className={styles.message}>
          {prompt.message}
        </p>
        {prompt.details.length === 0 ? null : (
          <ul className={styles.details}>
            {prompt.details.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
        )}
        {prompt.retry === '' ? null : (
          <p id={retryId} className={styles.error}>
            {prompt.retry}
          </p>
        )}
        {confirm ? null : (
          <label className={styles.field}>
            {secretLabel(prompt.kind)}
            <input
              ref={field}
              className={styles.input}
              type="password"
              autoComplete="off"
              spellCheck={false}
              data-autofocus=""
              aria-describedby={prompt.retry === '' ? undefined : retryId}
            />
          </label>
        )}
        <div className={styles.actions}>
          <button type="button" className={styles.button} aria-disabled={busy} onClick={onCancel}>
            {confirm ? 'No' : 'Cancel'}
          </button>
          <button
            type="submit"
            className={styles.primary}
            aria-disabled={busy}
            data-autofocus={confirm ? '' : undefined}
          >
            {confirm ? 'Yes' : 'Unlock'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
```

- [ ] **Step 5: Write the notice strip**

`web/src/interactions/GlobalNotices.module.css`:

```css
/* Notices sit in the conversation column for every session: a security
 * key waiting for a touch and (Task 13) an AWS SSO refresh. The surface
 * is opaque; the inks are pinned by theme/interactionColors.test.ts. */
.notices {
  --notice-surface: var(--dsw-alias-bg-layer-1);
  --notice-fg: var(--dsw-alias-label-primary);
  --notice-secondary-fg: var(--dsw-alias-label-secondary);
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 0 16px 8px;
}

[data-ds-theme='dark'] .notices {
  --notice-surface: var(--dsw-alias-bg-layer-2);
}

.notice {
  padding: 10px 14px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-lg);
  background: var(--notice-surface);
  color: var(--notice-fg);
  font-size: 13px;
  line-height: 20px;
}

.title {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
}

.message {
  margin: 0;
  color: var(--notice-secondary-fg);
  overflow-wrap: anywhere;
}
```

`web/src/interactions/GlobalNotices.tsx`:

```tsx
import { useEffect, useId } from 'react'

import { useToasts } from '../app/toasts'
import { touchPrompt, type AppState, type AppStore } from '../store/app'
import { useStore, type Store } from '../store/store'
import styles from './GlobalNotices.module.css'

export const touchArrivalText = 'Touch your security key to continue.'

// GlobalNotices shows what waits on the person outside any session: a
// security key touch, which only the key can answer, so the notice has no
// control and the toast says it arrived.
export default function GlobalNotices({ store }: { store: Store<AppState> & AppStore }) {
  const touch = useStore(store, touchPrompt)
  const toasts = useToasts()
  const touchTitleId = useId()
  const touchId = touch === null ? null : `${touch.source}:${touch.id}`
  useEffect(() => {
    if (touchId !== null) {
      toasts.push('info', touchArrivalText)
    }
  }, [toasts, touchId])
  if (touch === null) {
    return null
  }
  return (
    <div className={styles.notices}>
      <section className={styles.notice} aria-labelledby={touchTitleId} data-notice="touch">
        <h2 id={touchTitleId} className={styles.title}>
          {touch.title}
        </h2>
        <p className={styles.message}>{touch.message}</p>
        {touch.details.map((line, index) => (
          <p key={index} className={styles.message}>
            {line}
          </p>
        ))}
      </section>
    </div>
  )
}
```

- [ ] **Step 6: Mount the dialog and the notices**

In `web/src/conversation/ConversationContainer.tsx`, import
`GlobalNotices from '../interactions/GlobalNotices'` and render
`<GlobalNotices store={store} />` just above `<InteractionDock … />`.

In `web/src/App.tsx`, move the ready shell into a component so it can
read the store, and add the modal:

```tsx
import { useEffect, useMemo, useState } from 'react'

import type { ApiClient } from './api/http'
import ConnectionStatus from './app/ConnectionStatus'
import { safeStorage } from './app/storage'
import Toaster from './app/Toaster'
import { ToastContext, createToasts, forwardGlobalErrors, type Toasts } from './app/toasts'
import Unauthorized from './app/Unauthorized'
import Unreachable from './app/Unreachable'
import { useGateway } from './app/useGateway'
import ConversationContainer from './conversation/ConversationContainer'
import { createInteractionApi } from './interactions/api'
import SecurePromptDialog from './interactions/SecurePromptDialog'
import AppFrame from './layout/AppFrame'
import SidebarContainer from './sidebar/SidebarContainer'
import { secureDialogPrompt, type AppState, type AppStore } from './store/app'
import { useStore, type Store } from './store/store'

export default function App() {
  const gateway = useGateway()
  const [toasts] = useState(createToasts)
  const [storage] = useState(() => safeStorage('local'))
  // The store outlives StrictMode's double effect, so the second subscribe
  // simply replaces the first.
  useEffect(() => forwardGlobalErrors(gateway.store, toasts), [gateway.store, toasts])

  if (gateway.state === 'authenticating') {
    return <p>Connecting to Crush…</p>
  }
  if (gateway.state === 'unreachable') {
    return <Unreachable message={gateway.error} />
  }
  if (gateway.state === 'unauthorized') {
    return <Unauthorized />
  }
  return (
    <ToastContext.Provider value={toasts}>
      <Shell client={gateway.client} store={gateway.store} storage={storage} toasts={toasts} />
    </ToastContext.Provider>
  )
}

interface ShellProps {
  client: ApiClient
  store: Store<AppState> & AppStore
  storage: Storage
  toasts: Toasts
}

// Shell is the ready tab. A modal makes the frame inert, and only the
// frame: the toasts stay outside it, so their region keeps speaking while a
// dialog is open.
function Shell({ client, store, storage, toasts }: ShellProps) {
  const interactions = useMemo(() => createInteractionApi(client), [client])
  const securePrompt = useStore(store, secureDialogPrompt)
  const modal = securePrompt !== null
  // React 18 does not know the inert attribute, so it goes through as an
  // unknown string attribute.
  const inert = modal ? { inert: '' } : {}
  return (
    <>
      <div data-shell="" {...inert}>
        <AppFrame
          sidebar={<SidebarContainer client={client} store={store} />}
          status={<ConnectionStatus store={store} />}
        >
          <ConversationContainer client={client} store={store} storage={storage} />
        </AppFrame>
      </div>
      <Toaster toasts={toasts} />
      {securePrompt !== null ? (
        <SecurePromptDialog
          key={`${securePrompt.source}:${securePrompt.id}`}
          prompt={securePrompt}
          api={interactions}
          store={store}
        />
      ) : null}
    </>
  )
}
```

(The comment the old `App` carried about the frame and the toaster moves
onto `Shell` unchanged.)

- [ ] **Step 7: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/interactions src/App.test.tsx src/theme src/conversation && npm run typecheck; cd ..`
Expected: PASS; typecheck quiet.

- [ ] **Step 8: Rebuild, check the budget, commit**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: the suite passes; first paint under 600 KiB, four markers
lazy.

```bash
git add web/src internal/web/dist
git commit -m "feat(web): answer GPG and SSH prompts in a modal dialog"
```

---
## Task 10: The sign-in dialog: the launcher, providers and API keys

The TUI signs in from its model dialog: pick a provider, then type an API
key or run the provider's OAuth flow. The gateway serves the same list
(`GET /api/auth/providers`: id, name, whether it is configured, its
methods, first one the default, and for OAuth whether the flow is a
device code or a browser page) and checks and saves a key in one request.
This task adds the dialog with the provider list and the API key form,
and one entry point, a footer button in the model picker; Task 11 adds
the OAuth flows to the same dialog, and Task 12 the re-authentication
toast and the starting-agent hint. The dialog is modal like the secure
prompt and shares its sheet; a secure prompt that arrives while it is
open sits on top and makes it inert too. The key is a secret: the field
is uncontrolled, read once and emptied before the request; a refusal is
the gateway's fixed sentence tied to the field, which takes the focus
again.

**Files:**
- Create: `web/src/interactions/signin/launcher.ts`,
  `web/src/interactions/signin/launcher.test.ts`
- Create: `web/src/interactions/signin/SignInDialog.tsx`,
  `web/src/interactions/signin/SignInDialog.module.css`,
  `web/src/interactions/signin/SignInDialog.test.tsx`
- Create: `web/src/interactions/signin/KeyForm.tsx`,
  `web/src/interactions/signin/KeyForm.test.tsx`
- Modify: `web/src/App.tsx`, `web/src/App.test.tsx`
- Modify: `web/src/composer/ModelPicker.tsx` (`onSignIn` prop),
  `web/src/composer/Picker.module.css` (`.footer`),
  `web/src/composer/ModelPicker.test.tsx`
- Modify: `web/src/composer/ComposerContainer.tsx`
- Modify: `internal/web/dist` (rebuilt)

**Interfaces:**
- Consumes: `Modal`, `Modal.module.css` classes (Task 9);
  `InteractionApi.signInProviders`, `signInKey`, `SignInTarget`
  (Task 5); `useToasts`, `errorText`.
- Produces (`launcher.ts`):
  - `interface SignInRequest { provider: string | null }`
  - `interface SignInLauncher { get(): SignInRequest | null; open(provider?: string | null): void; close(): void; subscribe(listener: () => void): () => void }`
  - `createSignInLauncher(): SignInLauncher`
  - `SignInContext` (default: a launcher that opens nothing),
    `useSignIn(): SignInLauncher`
- Produces (`KeyForm.tsx`):
  `interface KeyFormProps { target: SignInTarget; api: InteractionApi; titleId: string; onDone(): void; onBack(): void }`
  (`titleId` is the id the dialog is labelled by, given to the form's
  heading so the dialog keeps its name on every view),
  `KeyForm(props)` (default export)
- Produces (`SignInDialog.tsx`):
  - `interface SignInDialogProps { api: InteractionApi; store: Store<AppState> & AppStore; launcher: SignInLauncher; request: SignInRequest }`
  - `SignInDialog(props)` (default export)
  - `signedInText(name: string): string` → `Signed in to ${name}.`
  - `type SignInView = { kind: 'list' } | { kind: 'key'; target: SignInTarget }`
    (Task 11 adds `{ kind: 'oauth'; target: SignInTarget }`)
  - `offeredMethods: readonly string[] = ['api_key']` (Task 11 widens it)
- Produces (`ModelPicker.tsx`): `ModelPickerProps.onSignIn?(): void`; the
  panel's last row is a "Sign in to a provider…" button that closes the
  panel (the focus returns to the picker button) and calls it.

- [ ] **Step 1: Write the failing tests**

`web/src/interactions/signin/launcher.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import { createSignInLauncher } from './launcher'

describe('createSignInLauncher', () => {
  it('opens on a provider or on the list, and closes', () => {
    const launcher = createSignInLauncher()
    let calls = 0
    launcher.subscribe(() => {
      calls += 1
    })
    expect(launcher.get()).toBeNull()
    launcher.open('anthropic')
    expect(launcher.get()).toEqual({ provider: 'anthropic' })
    launcher.open()
    expect(launcher.get()).toEqual({ provider: null })
    launcher.close()
    launcher.close()
    expect(launcher.get()).toBeNull()
    expect(calls).toBe(3)
  })
})
```

`web/src/interactions/signin/KeyForm.test.tsx`:

```tsx
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { HttpError } from '../../api/http'
import type { InteractionApi, SignInTarget } from '../api'
import KeyForm from './KeyForm'

const anthropic: SignInTarget = { id: 'anthropic', name: 'Anthropic', configured: false, methods: ['api_key'], oauth_kind: '' }

function setup(signInKey: InteractionApi['signInKey']) {
  const onDone = vi.fn()
  const onBack = vi.fn()
  const view = render(
    <KeyForm target={anthropic} api={{ signInKey } as InteractionApi} titleId="t" onDone={onDone} onBack={onBack} />,
  )
  return { onDone, onBack, view, field: screen.getByLabelText('API key') as HTMLInputElement }
}

describe('KeyForm', () => {
  it('leaves no trace of the key once it is sent', async () => {
    let finish: () => void = () => undefined
    const signInKey = vi.fn(
      () =>
        new Promise<{ signed_in: boolean; model_applied: boolean; reason: string }>((resolve) => {
          finish = () => resolve({ signed_in: true, model_applied: false, reason: '' })
        }),
    )
    const { field, onDone } = setup(signInKey)
    expect(field).toHaveAttribute('type', 'password')
    expect(field).toHaveAttribute('autocomplete', 'off')
    await userEvent.type(field, 'sk-ant-123{Enter}')
    expect(signInKey).toHaveBeenCalledWith('anthropic', 'sk-ant-123')
    expect(field.value).toBe('')
    expect(document.body.innerHTML).not.toContain('sk-ant-123')
    finish()
    await vi.waitFor(() => expect(onDone).toHaveBeenCalled())
  })

  it('says a rejected key was rejected, without echoing it, and asks again', async () => {
    const { field } = setup(async () => {
      throw new HttpError(422, 'key_rejected', 'The provider did not accept this key.')
    })
    await userEvent.type(field, 'sk-bad{Enter}')
    expect(field).toHaveAccessibleDescription('The provider did not accept this key.')
    expect(field.value).toBe('')
    expect(document.activeElement).toBe(field)
    expect(document.body.innerHTML).not.toContain('sk-bad')
  })

  it('sends nothing for an empty key', async () => {
    const signInKey = vi.fn()
    const { field } = setup(signInKey)
    await userEvent.type(field, '   {Enter}')
    expect(signInKey).not.toHaveBeenCalled()
  })

  it('empties the field when it closes', async () => {
    const { field, view } = setup(vi.fn())
    await userEvent.type(field, 'sk-half')
    view.unmount()
    expect(field.value).toBe('')
  })
})
```

`web/src/interactions/signin/SignInDialog.test.tsx`:

```tsx
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { memoryStorage } from '../../app/storage'
import { ToastContext, createToasts } from '../../app/toasts'
import { createAppStore } from '../../store/app'
import type { InteractionApi, SignInTarget } from '../api'
import { createSignInLauncher } from './launcher'
import SignInDialog, { signedInText } from './SignInDialog'

const targets: SignInTarget[] = [
  { id: 'anthropic', name: 'Anthropic', configured: true, methods: ['api_key'], oauth_kind: '' },
  { id: 'openrouter', name: 'OpenRouter', configured: false, methods: ['api_key'], oauth_kind: '' },
]

function setup(api: Partial<InteractionApi>, provider: string | null = null) {
  const store = createAppStore(memoryStorage())
  const toasts = createToasts()
  const launcher = createSignInLauncher()
  launcher.open(provider)
  render(
    <ToastContext.Provider value={toasts}>
      <SignInDialog api={{ signInProviders: async () => targets, ...api } as InteractionApi} store={store} launcher={launcher} request={{ provider }} />
    </ToastContext.Provider>,
  )
  return { toasts, launcher }
}

describe('SignInDialog', () => {
  it('lists the providers and says which are signed in', async () => {
    setup({})
    expect(screen.getByRole('dialog', { name: 'Sign in to a provider' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Anthropic Signed in' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'OpenRouter' })).toBeInTheDocument()
  })

  it('signs in with a key, then closes and says so', async () => {
    const signInKey = vi.fn(async () => ({ signed_in: true, model_applied: false, reason: '' }))
    const { toasts, launcher } = setup({ signInKey })
    await userEvent.click(await screen.findByRole('button', { name: 'OpenRouter' }))
    expect(screen.getByRole('heading', { name: 'Sign in to OpenRouter' })).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('API key'), 'sk-or-1{Enter}')
    await vi.waitFor(() => expect(launcher.get()).toBeNull())
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: signedInText('OpenRouter') }])
  })

  it('opens on the provider it was asked for', async () => {
    setup({}, 'anthropic')
    expect(await screen.findByRole('heading', { name: 'Sign in to Anthropic' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('button', { name: 'OpenRouter' })).toBeInTheDocument()
  })

  it('says when the list is not available', async () => {
    const { HttpError } = await import('../../api/http')
    setup({
      signInProviders: async () => {
        throw new HttpError(502, 'providers_unavailable', 'The provider list is not available yet.')
      },
    })
    expect(await screen.findByText('The provider list is not available yet.')).toBeInTheDocument()
  })

  it('closes on Escape and from its Close button', async () => {
    const { launcher } = setup({})
    await screen.findByRole('button', { name: 'OpenRouter' })
    await userEvent.keyboard('{Escape}')
    expect(launcher.get()).toBeNull()
  })
})
```

Append to `describe('ModelPicker')` in
`web/src/composer/ModelPicker.test.tsx`:

```tsx
  it('offers to sign in to a provider from the panel', async () => {
    const onSignIn = vi.fn()
    render(<ModelPicker generation={noFrames} model={model} api={api()} onModel={vi.fn()} onSignIn={onSignIn} />)
    const button = screen.getByRole('button', { name: 'Model: Model One · low' })
    await userEvent.click(button)
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in to a provider…' }))
    expect(onSignIn).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog', { name: 'Model' })).toBeNull()
    expect(document.activeElement).toBe(button)
  })
```

Append to `describe('App')` in `web/src/App.test.tsx` (import
`createSignInLauncher` is not needed: the test goes through the model
picker's button):

```tsx
  it('opens the sign-in dialog from the model picker, over an inert shell', async () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap({
      version: 't',
      working_dir: '/w',
      current_session_id: '',
      sessions: [],
      model: { id: 'm', name: 'M', provider: 'p', context_window: 1, agent_ready: true, can_reason: false, effort_levels: [], reasoning_effort: '', think: false },
      agent_ready: true,
      permission_mode: 'normal',
      input_mode: 'code',
      plan_ready_session_id: '',
      lsp: {},
      mcp: {},
      agent_runs: [],
    } as unknown as Parameters<typeof store.applyBootstrap>[0])
    const get = vi.fn(async (path: string) =>
      path === '/api/auth/providers' ? { providers: [] } : path === '/api/providers' ? { choices: [] } : {},
    )
    vi.mocked(useGateway).mockReturnValue(gateway({ store, client: { get, send: vi.fn() } as unknown as ApiClient }))
    render(<App />)
    await userEvent.click(screen.getByRole('button', { name: /^Model:/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in to a provider…' }))
    expect(screen.getByRole('dialog', { name: 'Sign in to a provider' })).toBeInTheDocument()
    expect(screen.getByTestId('app-frame').closest('[data-shell]')).toHaveAttribute('inert')
  })
```

(add `import userEvent from '@testing-library/user-event'` to the file.)

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/interactions/signin src/composer/ModelPicker.test.tsx src/App.test.tsx; cd ..`
Expected: FAIL: the signin modules do not resolve and the picker has no
sign-in row.

- [ ] **Step 3: Write the launcher**

`web/src/interactions/signin/launcher.ts`:

```ts
import { createContext, useContext } from 'react'

// SignInRequest is an open sign-in dialog: on one provider, or on the list.
export interface SignInRequest {
  provider: string | null
}

export interface SignInLauncher {
  get(): SignInRequest | null
  open(provider?: string | null): void
  close(): void
  subscribe(listener: () => void): () => void
}

// createSignInLauncher is the tab's one sign-in dialog switch. The model
// picker, the re-authentication toast and the starting-agent hint open it;
// App renders the dialog while it is open.
export function createSignInLauncher(): SignInLauncher {
  let request: SignInRequest | null = null
  const listeners = new Set<() => void>()
  const set = (next: SignInRequest | null) => {
    if (next === null && request === null) {
      return
    }
    request = next
    for (const listener of listeners) {
      listener()
    }
  }
  return {
    get: () => request,
    open: (provider = null) => set({ provider }),
    close: () => set(null),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

const inert: SignInLauncher = {
  get: () => null,
  open: () => undefined,
  close: () => undefined,
  subscribe: () => () => undefined,
}

// SignInContext carries the tab's launcher. A component rendered without a
// provider (a unit test) opens nothing.
export const SignInContext = createContext<SignInLauncher>(inert)

export function useSignIn(): SignInLauncher {
  return useContext(SignInContext)
}
```

- [ ] **Step 4: Write the key form**

`web/src/interactions/signin/KeyForm.tsx`:

```tsx
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'

import { errorText } from '../../app/toasts'
import type { InteractionApi, SignInTarget } from '../api'
import styles from '../Modal.module.css'

export interface KeyFormProps {
  target: SignInTarget
  api: InteractionApi
  // titleId is the id the dialog is labelled by: the form's heading takes
  // it, so the dialog keeps its name on every view.
  titleId: string
  onDone(): void
  onBack(): void
}

// KeyForm checks and saves one provider key. The key lives in the field's
// DOM value only until it is sent; a refusal is the gateway's sentence,
// which never carries the key, tied to the emptied field.
export default function KeyForm({ target, api, titleId, onDone, onBack }: KeyFormProps) {
  const errorId = useId()
  const field = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const waiting = useRef(false)

  useEffect(() => {
    const node = field.current
    node?.focus()
    return () => {
      if (node !== null) {
        node.value = ''
      }
    }
  }, [])

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault()
    const node = field.current
    if (node === null || waiting.current) {
      return
    }
    const key = node.value.trim()
    node.value = ''
    if (key === '') {
      node.focus()
      return
    }
    waiting.current = true
    setBusy(true)
    try {
      await api.signInKey(target.id, key)
      onDone()
    } catch (cause) {
      waiting.current = false
      setBusy(false)
      setRefusal(errorText(cause))
      // The field takes the focus again, so a screen reader reads the
      // refusal it now describes.
      node.blur()
      node.focus()
    }
  }

  return (
    <form className={styles.form} onSubmit={(event) => void onSubmit(event)}>
      <h2 id={titleId} className={styles.title}>
        Sign in to {target.name}
      </h2>
      <p className={styles.message}>Crush checks the key with the provider and saves it in your global config.</p>
      <label className={styles.field}>
        API key
        <input
          ref={field}
          className={styles.input}
          type="password"
          autoComplete="off"
          spellCheck={false}
          aria-describedby={refusal === null ? undefined : errorId}
        />
      </label>
      {refusal === null ? null : (
        <p id={errorId} className={styles.error}>
          {refusal}
        </p>
      )}
      <div className={styles.actions}>
        <button type="button" className={styles.button} aria-disabled={busy} onClick={() => !busy && onBack()}>
          Back
        </button>
        <button type="submit" className={styles.primary} aria-disabled={busy}>
          {busy ? 'Checking…' : 'Save key'}
        </button>
      </div>
    </form>
  )
}
```

- [ ] **Step 5: Write the dialog**

`web/src/interactions/signin/SignInDialog.module.css`:

```css
/* The sign-in dialog draws on the modal's inks (Modal.module.css), which
 * theme/interactionColors.test.ts pins; this sheet only lays out the list. */
.list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.provider {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--modal-fg);
  font: inherit;
  font-size: 14px;
  text-align: left;
  cursor: pointer;
}

.status {
  color: var(--modal-secondary-fg);
  font-size: 12px;
}
```

`web/src/interactions/signin/SignInDialog.tsx`:

```tsx
import { useEffect, useId, useState } from 'react'

import { errorText, useToasts } from '../../app/toasts'
import type { AppState, AppStore } from '../../store/app'
import type { Store } from '../../store/store'
import type { InteractionApi, SignInTarget } from '../api'
import Modal from '../Modal'
import modal from '../Modal.module.css'
import KeyForm from './KeyForm'
import type { SignInLauncher, SignInRequest } from './launcher'
import styles from './SignInDialog.module.css'

export interface SignInDialogProps {
  api: InteractionApi
  store: Store<AppState> & AppStore
  launcher: SignInLauncher
  request: SignInRequest
}

export type SignInView = { kind: 'list' } | { kind: 'key'; target: SignInTarget }

// offeredMethods are the methods this dialog can run.
export const offeredMethods: readonly string[] = ['api_key']

export function signedInText(name: string): string {
  return `Signed in to ${name}.`
}

// viewFor opens a provider on its default method the dialog can run.
function viewFor(target: SignInTarget): SignInView {
  return { kind: 'key', target }
}

// SignInDialog lists the providers Crush can sign in to and runs one
// sign-in. It opens on the provider it was asked for, once the list says
// how that provider signs in.
export default function SignInDialog({ api, launcher, request }: SignInDialogProps) {
  const titleId = useId()
  const toasts = useToasts()
  const [targets, setTargets] = useState<SignInTarget[] | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [view, setView] = useState<SignInView>({ kind: 'list' })

  useEffect(() => {
    const controller = new AbortController()
    api
      .signInProviders(controller.signal)
      .then((list) => {
        const offered = list.filter((target) => target.methods.some((method) => offeredMethods.includes(method)))
        setTargets(offered)
        const asked = offered.find((target) => target.id === request.provider)
        if (asked !== undefined) {
          setView(viewFor(asked))
        }
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setFailure(errorText(cause))
        }
      })
    return () => controller.abort()
  }, [api, request.provider])

  const done = (target: SignInTarget) => {
    toasts.push('info', signedInText(target.name))
    launcher.close()
  }

  return (
    <Modal labelledBy={titleId} onEscape={launcher.close}>
      {view.kind === 'key' ? (
        <KeyForm
          target={view.target}
          api={api}
          titleId={titleId}
          onDone={() => done(view.target)}
          onBack={() => setView({ kind: 'list' })}
        />
      ) : (
        <div className={modal.form}>
          <h2 id={titleId} className={modal.title}>
            Sign in to a provider
          </h2>
          {failure !== null ? <p className={modal.error}>{failure}</p> : null}
          {targets === null && failure === null ? <p className={modal.message}>Loading providers…</p> : null}
          {targets !== null && targets.length === 0 ? <p className={modal.message}>No provider can be signed in to here.</p> : null}
          {targets === null || targets.length === 0 ? null : (
            <ul className={styles.list}>
              {targets.map((target) => (
                <li key={target.id}>
                  <button type="button" className={styles.provider} onClick={() => setView(viewFor(target))}>
                    {target.name}
                    {target.configured ? <span className={styles.status}> Signed in</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className={modal.actions}>
            <button type="button" className={modal.button} onClick={launcher.close}>
              Close
            </button>
          </div>
        </div>
      )}
    </Modal>
  )
}
```

(The dialog is labelled by whichever heading shows: the list's, or the
key form's, which takes the same id. `store` is in the props for
Task 11, which reads the flow from it; this task does not read it, so
leave it out of the destructuring to keep `noUnusedParameters` quiet.)

- [ ] **Step 6: Mount it and add the entry point**

In `web/src/composer/Picker.module.css`, after `.panel > .note`:

```css
/* The sign-in row closes the model panel; its ink is the option ink. */
.footer {
  padding: 6px 4px 2px;
  border: 0;
  border-top: 1px solid var(--dsw-alias-border-l2);
  background: transparent;
  color: var(--picker-option-fg);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
```

In `web/src/composer/ModelPicker.tsx`, add to `ModelPickerProps`:

```ts
  // onSignIn opens the sign-in dialog; the panel's last row offers it.
  onSignIn?(): void
```

destructure `onSignIn`, and add as the panel's last child, after the
reasoning controls:

```tsx
          {onSignIn === undefined ? null : (
            <button
              type="button"
              className={styles.footer}
              onClick={() => {
                // The panel closes first, so the focus is back on the
                // picker button for the dialog to return it to.
                popover.close()
                onSignIn()
              }}
            >
              Sign in to a provider…
            </button>
          )}
```

In `web/src/composer/ComposerContainer.tsx`, import `useSignIn` from
`../interactions/signin/launcher`, read `const signIn = useSignIn()` after
`const toasts = useToasts()`, and pass
`onSignIn={() => signIn.open()}` to `<ModelPicker>`.

In `web/src/App.tsx`, import `useSyncExternalStore`, `SignInDialog`,
`createSignInLauncher` and `SignInContext`, and in `Shell`:

```tsx
  const [launcher] = useState(createSignInLauncher)
  const signInRequest = useSyncExternalStore(launcher.subscribe, launcher.get)
  const securePrompt = useStore(store, secureDialogPrompt)
  const modal = securePrompt !== null || signInRequest !== null
  const inert = modal ? { inert: '' } : {}
  // A secure prompt blocks a running command, so it sits over the sign-in
  // dialog, which goes inert under it.
  const signInInert = securePrompt !== null ? { inert: '' } : {}
  return (
    <SignInContext.Provider value={launcher}>
      <div data-shell="" {...inert}>
        …the AppFrame, unchanged…
      </div>
      <Toaster toasts={toasts} />
      {signInRequest !== null ? (
        <div {...signInInert}>
          <SignInDialog api={interactions} store={store} launcher={launcher} request={signInRequest} />
        </div>
      ) : null}
      {securePrompt !== null ? (
        <SecurePromptDialog
          key={`${securePrompt.source}:${securePrompt.id}`}
          prompt={securePrompt}
          api={interactions}
          store={store}
        />
      ) : null}
    </SignInContext.Provider>
  )
```

(add `useState` and `useSyncExternalStore` to the `react` import.)

- [ ] **Step 7: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/interactions src/composer src/App.test.tsx && npm run typecheck; cd ..`
Expected: PASS; typecheck quiet.

- [ ] **Step 8: Rebuild, check the budget, commit**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: the suite passes; first paint under 600 KiB, four markers
lazy.

```bash
git add web/src internal/web/dist
git commit -m "feat(web): sign in to a provider with an API key"
```

---
## Task 11: The sign-in dialog: OAuth device code and loopback

The gateway runs one OAuth flow at a time (a start replaces the running
one) and publishes its state as the `signin` frame and in the bootstrap:
`waiting` with either a device code (`kind: 'device'`, `user_code`,
`verification_url`, `expires_at`) or a browser page (`kind: 'browser'`,
`verification_url`, and `code_entry` when the provider can take a code
pasted back from its page, as Grok's does); then `saving`, `done`,
`error` (one fixed sentence) or `cancelled`. Copilot may finish at once
by importing a VS Code login (`imported`). The dialog shows the flow,
follows the frames, offers Cancel while it waits, and cancels a waiting
flow when it closes, as the TUI's dialog does. A tab that opens the
dialog while a flow waits (a reload mid-flow, another tab's flow) picks
it up instead of starting another. The provider's page opens through a
link the person clicks (`target="_blank"`, `rel="noopener noreferrer"`),
and only an `http` or `https` address becomes a link. A pasted code is a
secret like a key.

**Files:**
- Create: `web/src/interactions/signin/links.ts`, `web/src/interactions/signin/links.test.ts`
- Create: `web/src/interactions/signin/OAuthFlow.tsx`,
  `web/src/interactions/signin/OAuthFlow.test.tsx`
- Modify: `web/src/interactions/signin/SignInDialog.tsx`,
  `web/src/interactions/signin/SignInDialog.module.css`,
  `web/src/interactions/signin/SignInDialog.test.tsx`
- Modify: `internal/web/dist` (rebuilt)

**Interfaces:**
- Consumes: `InteractionApi.signInStart`, `signInCancel`, `signInCode`
  (Task 5); `AppStore.applySignIn`, `AppState.signIn` (Task 4);
  `safeHref` (`web/src/chat/markdown/links.ts`); `SignInDialog`,
  `signedInText`, `KeyForm` (Task 10).
- Produces:
  - `webHref(url: string): string | null` (an `http` or `https`
    address, canonicalised, or null), `hostOf(href: string): string`
    (`links.ts`)
  - `interface OAuthFlowProps { target: SignInTarget; api: InteractionApi; store: Store<AppState> & AppStore; titleId: string; onDone(state: SignInState): void; onBack(): void }`
  - `OAuthFlow(props)` (default export), `cancelledText = 'The sign-in was cancelled.'`
  - `SignInView` gains `{ kind: 'oauth'; target: SignInTarget }`;
    `offeredMethods` becomes `['oauth', 'api_key']`; a provider opens on
    its first offered method, and one with both shows a switch.

- [ ] **Step 1: Write the failing tests**

`web/src/interactions/signin/links.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import { hostOf, webHref } from './links'

describe('webHref', () => {
  it('keeps web addresses and refuses every other scheme', () => {
    expect(webHref('https://github.com/login/device')).toBe('https://github.com/login/device')
    expect(webHref('http://127.0.0.1:1455/start')).toBe('http://127.0.0.1:1455/start')
    expect(webHref('javascript:alert(1)')).toBeNull()
    expect(webHref('mailto:a@b.c')).toBeNull()
    expect(webHref('//evil.example')).toBeNull()
    expect(webHref('')).toBeNull()
    expect(hostOf('https://github.com/login/device')).toBe('github.com')
  })
})
```

`web/src/interactions/signin/OAuthFlow.test.tsx`:

```tsx
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import type { SignInState } from '../../api/wire'
import { memoryStorage } from '../../app/storage'
import { createAppStore } from '../../store/app'
import type { InteractionApi, SignInTarget } from '../api'
import OAuthFlow, { cancelledText } from './OAuthFlow'

const copilot: SignInTarget = { id: 'copilot', name: 'GitHub Copilot', configured: false, methods: ['oauth'], oauth_kind: 'device' }
const grok: SignInTarget = { id: 'xai', name: 'xAI', configured: false, methods: ['oauth'], oauth_kind: 'browser' }

const device: SignInState = {
  flow_id: 'f1',
  provider: 'copilot',
  provider_name: 'GitHub Copilot',
  state: 'waiting',
  kind: 'device',
  user_code: 'WDJB-MJHT',
  verification_url: 'https://github.com/login/device',
  expires_at: Date.UTC(2026, 10, 28, 12, 15) / 1000,
}

const browser: SignInState = {
  flow_id: 'f2',
  provider: 'xai',
  provider_name: 'Grok',
  state: 'waiting',
  kind: 'browser',
  verification_url: 'http://127.0.0.1:9/start',
  code_entry: true,
}

function setup(target: SignInTarget, api: Partial<InteractionApi>, seed: SignInState | null = null) {
  const store = createAppStore(memoryStorage())
  store.set({ signIn: seed })
  const onDone = vi.fn()
  const onBack = vi.fn()
  const view = render(
    <OAuthFlow target={target} api={api as InteractionApi} store={store} titleId="t" onDone={onDone} onBack={onBack} />,
  )
  return { store, onDone, onBack, view }
}

describe('OAuthFlow', () => {
  it('shows the device code and a link the person opens', async () => {
    setup(copilot, { signInStart: async () => device })
    expect(await screen.findByText('WDJB-MJHT')).toBeInTheDocument()
    const link = screen.getByRole('link', { name: 'Open github.com' })
    expect(link).toHaveAttribute('href', 'https://github.com/login/device')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByText(/The code expires at/)).toBeInTheDocument()
  })

  it('finishes when the frames say it is done', async () => {
    const { store, onDone } = setup(copilot, { signInStart: async () => device })
    await screen.findByText('WDJB-MJHT')
    act(() => store.applyFrame({ seq: 1, type: 'signin', payload: { ...device, state: 'saving' } }))
    expect(screen.getByText('Saving the sign-in…')).toBeInTheDocument()
    act(() => store.applyFrame({ seq: 2, type: 'signin', payload: { ...device, state: 'done' } }))
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ state: 'done', provider_name: 'GitHub Copilot' }))
  })

  it('picks up a flow that already waits instead of starting another', () => {
    const signInStart = vi.fn()
    setup(copilot, { signInStart }, device)
    expect(screen.getByText('WDJB-MJHT')).toBeInTheDocument()
    expect(signInStart).not.toHaveBeenCalled()
  })

  it('never links an address that is not a web page', async () => {
    setup(copilot, { signInStart: async () => ({ ...device, verification_url: 'javascript:alert(1)' }) })
    await screen.findByText('WDJB-MJHT')
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('takes a pasted code and leaves no trace of it', async () => {
    const signInCode = vi.fn(async () => undefined)
    setup(grok, { signInStart: async () => browser, signInCode })
    const link = await screen.findByRole('link', { name: 'Open the sign-in page' })
    expect(link).toHaveAttribute('href', 'http://127.0.0.1:9/start')
    const field = screen.getByLabelText('Code from the page') as HTMLInputElement
    expect(field).toHaveAttribute('autocomplete', 'off')
    await userEvent.type(field, 'good-code{Enter}')
    expect(signInCode).toHaveBeenCalledWith('f2', 'good-code')
    expect(field.value).toBe('')
    expect(document.body.innerHTML).not.toContain('good-code')
  })

  it('says a refused code was refused and asks again', async () => {
    const { HttpError } = await import('../../api/http')
    setup(grok, {
      signInStart: async () => browser,
      signInCode: async () => {
        throw new HttpError(409, 'code_entry_unavailable', 'This sign-in does not take a code.')
      },
    })
    const field = (await screen.findByLabelText('Code from the page')) as HTMLInputElement
    await userEvent.type(field, 'bad{Enter}')
    expect(field).toHaveAccessibleDescription('This sign-in does not take a code.')
    expect(document.activeElement).toBe(field)
  })

  it('cancels from its button, and when it closes while waiting', async () => {
    const signInCancel = vi.fn(async () => undefined)
    const { onBack, view } = setup(copilot, { signInStart: async () => device, signInCancel })
    await screen.findByText('WDJB-MJHT')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(signInCancel).toHaveBeenCalledWith('f1')
    expect(onBack).toHaveBeenCalled()
    view.unmount()
    const second = setup(copilot, { signInStart: async () => device, signInCancel })
    await screen.findByText('WDJB-MJHT')
    second.view.unmount()
    expect(signInCancel).toHaveBeenCalledTimes(2)
  })

  it('offers another try after a failure or a cancel', async () => {
    // The gateway gives every start a new flow id.
    const signInStart = vi.fn().mockResolvedValueOnce(device).mockResolvedValueOnce({ ...device, flow_id: 'f9' })
    const { store } = setup(copilot, { signInStart })
    await screen.findByText('WDJB-MJHT')
    act(() => store.applyFrame({ seq: 1, type: 'signin', payload: { ...device, state: 'error', error: 'The sign-in did not finish. Try again.' } }))
    expect(screen.getByText('The sign-in did not finish. Try again.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await vi.waitFor(() => expect(signInStart).toHaveBeenCalledTimes(2))
    await screen.findByText('WDJB-MJHT')
    act(() => store.applyFrame({ seq: 2, type: 'signin', payload: { ...device, flow_id: 'f9', state: 'cancelled' } }))
    expect(screen.getByText(cancelledText)).toBeInTheDocument()
  })

  it('finishes at once on an imported login', async () => {
    const { onDone } = setup(copilot, { signInStart: async () => ({ ...device, state: 'done', imported: true }) })
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
  })
})
```

Append to `describe('SignInDialog')` in `SignInDialog.test.tsx` (the
test's `targets` gains the OAuth providers: replace the constant with):

```tsx
const targets: SignInTarget[] = [
  { id: 'anthropic', name: 'Anthropic', configured: true, methods: ['api_key'], oauth_kind: '' },
  { id: 'openrouter', name: 'OpenRouter', configured: false, methods: ['api_key'], oauth_kind: '' },
  { id: 'copilot', name: 'GitHub Copilot', configured: false, methods: ['oauth'], oauth_kind: 'device' },
  { id: 'openai', name: 'OpenAI', configured: false, methods: ['oauth', 'api_key'], oauth_kind: 'browser' },
]
```

and add:

```tsx
  it('runs an OAuth provider on its own flow', async () => {
    const signInStart = vi.fn(async () => ({ flow_id: 'f1', provider: 'copilot', state: 'waiting', kind: 'device', user_code: 'AB-CD' }))
    setup({ signInStart })
    await userEvent.click(await screen.findByRole('button', { name: 'GitHub Copilot' }))
    expect(await screen.findByText('AB-CD')).toBeInTheDocument()
    expect(signInStart).toHaveBeenCalledWith('copilot')
  })

  it('lets a provider with both methods switch to a key', async () => {
    const signInStart = vi.fn(async () => ({ flow_id: 'f3', provider: 'openai', state: 'waiting', kind: 'browser', verification_url: 'https://auth.openai.com/x' }))
    const signInCancel = vi.fn(async () => undefined)
    setup({ signInStart, signInCancel })
    await userEvent.click(await screen.findByRole('button', { name: 'OpenAI' }))
    await screen.findByRole('link', { name: 'Open the sign-in page' })
    await userEvent.click(screen.getByRole('button', { name: 'Use an API key instead' }))
    expect(screen.getByLabelText('API key')).toBeInTheDocument()
    expect(signInCancel).toHaveBeenCalledWith('f3')
  })
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/interactions/signin; cd ..`
Expected: FAIL: `./links` and `./OAuthFlow` do not resolve, and the
OAuth providers are not listed.

- [ ] **Step 3: Write the link rule**

`web/src/interactions/signin/links.ts`:

```ts
import { safeHref } from '../../chat/markdown/links'

// webHref answers a provider address the dialog may link: http or https
// only, canonicalised by the URL parser, or null. A sign-in page is never
// a mailto link, and anything else (javascript:, data:, a relative path)
// stays text.
export function webHref(url: string): string | null {
  const href = safeHref(url)
  return href !== null && /^https?:/i.test(href) ? href : null
}

export function hostOf(href: string): string {
  return new URL(href).host
}
```

- [ ] **Step 4: Write the flow view**

Append to `web/src/interactions/signin/SignInDialog.module.css`:

```css
.code {
  align-self: flex-start;
  padding: 6px 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  color: var(--modal-fg);
  font-family: var(--ds-font-family-code);
  font-size: 18px;
  letter-spacing: 0.08em;
}

.link {
  color: var(--modal-fg);
  font-size: 14px;
}

.row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
```

`web/src/interactions/signin/OAuthFlow.tsx`:

```tsx
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'

import type { SignInState } from '../../api/wire'
import { errorText, useToasts } from '../../app/toasts'
import type { AppState, AppStore } from '../../store/app'
import { useStore, type Store } from '../../store/store'
import type { InteractionApi, SignInTarget } from '../api'
import modal from '../Modal.module.css'
import { hostOf, webHref } from './links'
import styles from './SignInDialog.module.css'

export interface OAuthFlowProps {
  target: SignInTarget
  api: InteractionApi
  store: Store<AppState> & AppStore
  titleId: string
  onDone(state: SignInState): void
  onBack(): void
}

export const cancelledText = 'The sign-in was cancelled.'

// waitingFor reports a flow for target that still waits for the person.
function waitingFor(flow: SignInState | null, target: SignInTarget): boolean {
  return flow !== null && flow.provider === target.id && flow.state === 'waiting'
}

// expiryText names the time a device code stops working, in the reader's
// own clock.
function expiryText(expiresAt: number): string {
  const time = new Date(expiresAt * 1000).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  return `The code expires at ${time}.`
}

// OAuthFlow runs one provider's OAuth sign-in. It starts a flow unless one
// already waits for the provider, follows the gateway's frames, and cancels
// a flow it leaves waiting when it closes, as the terminal's dialog does.
export default function OAuthFlow({ target, api, store, titleId, onDone, onBack }: OAuthFlowProps) {
  const codeErrorId = useId()
  const toasts = useToasts()
  const flow = useStore(store, (state) => state.signIn)
  const [flowId, setFlowId] = useState<string | null>(() => {
    const current = store.get().signIn
    return current !== null && waitingFor(current, target) ? current.flow_id : null
  })
  const [startFailure, setStartFailure] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [codeRefusal, setCodeRefusal] = useState<string | null>(null)
  const code = useRef<HTMLInputElement>(null)
  const finished = useRef(false)
  const ownFlow = flow !== null && flow.flow_id === flowId ? flow : null

  // Start a flow, unless one already waits for this provider. A start the
  // effect's cleanup overtook (StrictMode, a quick close) is dropped.
  useEffect(() => {
    if (flowId !== null) {
      return
    }
    let live = true
    setStartFailure(null)
    api
      .signInStart(target.id)
      .then((state) => {
        if (!live) {
          return
        }
        store.applySignIn(state)
        setFlowId(state.flow_id)
      })
      .catch((cause: unknown) => {
        if (live) {
          setStartFailure(errorText(cause))
        }
      })
    return () => {
      live = false
    }
    // attempt restarts the flow on Try again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt])

  // A flow that reached done finishes the dialog once.
  useEffect(() => {
    if (ownFlow?.state === 'done' && !finished.current) {
      finished.current = true
      onDone(ownFlow)
    }
  }, [onDone, ownFlow])

  // A dialog that closes on a waiting flow cancels it and empties the code.
  const latest = useRef<SignInState | null>(null)
  latest.current = ownFlow
  useEffect(() => {
    const node = code.current
    return () => {
      if (node !== null) {
        node.value = ''
      }
      const current = latest.current
      if (current !== null && current.state === 'waiting') {
        api.signInCancel(current.flow_id).catch(() => undefined)
      }
    }
  }, [api])

  const cancel = () => {
    const current = latest.current
    latest.current = null
    if (current !== null && current.state === 'waiting') {
      api.signInCancel(current.flow_id).catch((cause: unknown) => toasts.push('error', errorText(cause)))
    }
    onBack()
  }

  const tryAgain = () => {
    finished.current = false
    setFlowId(null)
    setAttempt((value) => value + 1)
  }

  const submitCode = async (event: FormEvent) => {
    event.preventDefault()
    const node = code.current
    if (node === null || ownFlow === null) {
      return
    }
    const value = node.value.trim()
    node.value = ''
    if (value === '') {
      node.focus()
      return
    }
    try {
      await api.signInCode(ownFlow.flow_id, value)
      setCodeRefusal(null)
    } catch (cause) {
      setCodeRefusal(errorText(cause))
      node.blur()
      node.focus()
    }
  }

  const href = ownFlow === null ? null : webHref(ownFlow.verification_url ?? '')
  const state = ownFlow?.state

  return (
    <div className={modal.form}>
      <h2 id={titleId} className={modal.title}>
        Sign in to {target.name}
      </h2>
      {startFailure !== null ? <p className={modal.error}>{startFailure}</p> : null}
      {ownFlow === null && startFailure === null ? <p className={modal.message}>Starting the sign-in…</p> : null}
      {state === 'waiting' && ownFlow?.kind === 'device' ? (
        <>
          <p className={modal.message}>Enter this code on the provider&apos;s page:</p>
          <code className={styles.code}>{ownFlow.user_code}</code>
          <div className={styles.row}>
            {href === null ? null : (
              <a className={styles.link} href={href} target="_blank" rel="noopener noreferrer">
                Open {hostOf(href)}
              </a>
            )}
            <button
              type="button"
              className={modal.button}
              onClick={() => {
                void navigator.clipboard
                  ?.writeText(ownFlow.user_code ?? '')
                  .then(() => toasts.push('info', 'Code copied.'))
                  .catch(() => toasts.push('error', 'The code could not be copied.'))
              }}
            >
              Copy the code
            </button>
          </div>
          {ownFlow.expires_at === undefined ? null : <p className={modal.message}>{expiryText(ownFlow.expires_at)}</p>}
        </>
      ) : null}
      {state === 'waiting' && ownFlow?.kind === 'browser' ? (
        <>
          <p className={modal.message}>Finish the sign-in on the provider&apos;s page.</p>
          {href === null ? null : (
            <a className={styles.link} href={href} target="_blank" rel="noopener noreferrer">
              Open the sign-in page
            </a>
          )}
          {ownFlow.code_entry ? (
            <form className={modal.form} onSubmit={(event) => void submitCode(event)}>
              <label className={modal.field}>
                Code from the page
                <input
                  ref={code}
                  className={modal.input}
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby={codeRefusal === null ? undefined : codeErrorId}
                />
              </label>
              {codeRefusal === null ? null : (
                <p id={codeErrorId} className={modal.error}>
                  {codeRefusal}
                </p>
              )}
              <div className={modal.actions}>
                <button type="submit" className={modal.button}>
                  Send the code
                </button>
              </div>
            </form>
          ) : null}
        </>
      ) : null}
      {state === 'saving' ? <p className={modal.message}>Saving the sign-in…</p> : null}
      {state === 'error' ? <p className={modal.error}>{ownFlow?.error}</p> : null}
      {state === 'cancelled' ? <p className={modal.message}>{cancelledText}</p> : null}
      <div className={modal.actions}>
        {state === 'error' || state === 'cancelled' || startFailure !== null ? (
          <button type="button" className={modal.primary} onClick={tryAgain}>
            Try again
          </button>
        ) : null}
        <button type="button" className={modal.button} onClick={cancel}>
          {state === 'waiting' ? 'Cancel' : 'Back'}
        </button>
      </div>
    </div>
  )
}
```

- [ ] **Step 5: Offer OAuth in the dialog**

In `web/src/interactions/signin/SignInDialog.tsx`:

- import `useStore` and `OAuthFlow`, and `SignInState` from the wire;
- `SignInView` gains `| { kind: 'oauth'; target: SignInTarget }`;
- `offeredMethods` becomes `['oauth', 'api_key']`;
- `viewFor` opens the first offered method:

```ts
function viewFor(target: SignInTarget, method?: string): SignInView {
  const chosen = method ?? target.methods.find((entry) => offeredMethods.includes(entry))
  return chosen === 'oauth' ? { kind: 'oauth', target } : { kind: 'key', target }
}
```

- the component destructures `store` now, and resumes a waiting flow
  when the list arrives: in the `.then` of the providers effect, before
  the `asked` lookup,

```ts
        const waiting = store.get().signIn
        const resumed =
          waiting !== null && waiting.state === 'waiting'
            ? offered.find((target) => target.id === waiting.provider)
            : undefined
        if (resumed !== undefined) {
          setView(viewFor(resumed, 'oauth'))
          return
        }
```

- `done` takes the flow's own name when it has one:

```ts
  const done = (target: SignInTarget, state?: SignInState) => {
    toasts.push('info', signedInText(state?.provider_name || target.name))
    launcher.close()
  }
```

- the render gains the OAuth view and the switch:

```tsx
      {view.kind === 'oauth' ? (
        <OAuthFlow
          key={view.target.id}
          target={view.target}
          api={api}
          store={store}
          titleId={titleId}
          onDone={(state) => done(view.target, state)}
          onBack={() => setView({ kind: 'list' })}
        />
      ) : null}
      {view.kind !== 'list' && view.target.methods.includes('oauth') && view.target.methods.includes('api_key') ? (
        <button
          type="button"
          className={modal.button}
          onClick={() => setView(viewFor(view.target, view.kind === 'key' ? 'oauth' : 'api_key'))}
        >
          {view.kind === 'key' ? "Use the provider's sign-in page instead" : 'Use an API key instead'}
        </button>
      ) : null}
```

with the existing key and list branches rendered only for
`view.kind === 'key'` and `view.kind === 'list'`. Switching away from the
OAuth view unmounts `OAuthFlow`, whose cleanup cancels the waiting flow.

- [ ] **Step 6: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/interactions && npm run typecheck; cd ..`
Expected: PASS; typecheck quiet.

- [ ] **Step 7: Rebuild, check the budget, commit**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: the suite passes; first paint under 600 KiB, four markers
lazy.

```bash
git add web/src internal/web/dist
git commit -m "feat(web): sign in with a provider's OAuth flow"
```

---
## Task 12: Toast actions, re-authentication and the starting-agent hint

When a provider refuses the stored credential, the agent publishes
`re_authenticate` with the provider id and the TUI opens that provider's
sign-in dialog. A browser tab cannot pop a modal on its own without
taking the person's focus, so the tab raises an error toast with a "Sign
in" action that opens the dialog on that provider (Task 4 already queues
the notice). Toasts gain an optional action for it. And a composer whose
agent is not ready (no provider set up yet, or a config reload) says so
and offers the same dialog, so a first run in the browser has a way in.

**Files:**
- Create: `web/src/interactions/notices.ts`, `web/src/interactions/notices.test.ts`
- Modify: `web/src/app/toasts.ts` (`ToastAction`, `Toast.action`,
  `Toasts.push`), `web/src/app/toasts.test.ts`
- Modify: `web/src/app/Toaster.tsx`, `web/src/app/Toaster.module.css`,
  `web/src/app/Toaster.test.tsx`
- Modify: `web/src/App.tsx`
- Modify: `web/src/composer/Composer.tsx` (`onSignIn` prop, the hint),
  `web/src/composer/Composer.module.css`, `web/src/composer/Composer.test.tsx`,
  `web/src/composer/ComposerContainer.tsx`
- Modify: `web/src/theme/interactionColors.test.ts`
- Modify: `internal/web/dist` (rebuilt)

**Interfaces:**
- Consumes: `AppStore.takeNotices('reauth')` (Task 4);
  `SignInLauncher.open`, `useSignIn` (Task 10).
- Produces:
  - `interface ToastAction { label: string; run(): void }`;
    `Toast.action?: ToastAction`;
    `Toasts.push(tone: ToastTone, text: string, action?: ToastAction): number`
    (a bumped repeat keeps the newest action)
  - `reauthText(provider: string): string` →
    `` `${provider} asked you to sign in again.` ``
  - `forwardInteractionNotices(store: Store<AppState> & AppStore, toasts: Toasts, signIn: Pick<SignInLauncher, 'open'>): () => void`
    (`notices.ts`; Task 13 adds the AWS SSO result to it)
  - `ComposerProps.onSignIn?(): void`; while `agentReady` is false the
    hint reads "Crush is starting the agent." and a "Sign in to a
    provider" button follows it.

- [ ] **Step 1: Write the failing tests**

Append to `describe('createToasts')` in `web/src/app/toasts.test.ts`:

```ts
  it('keeps the action of the newest repeat', () => {
    const toasts = createToasts()
    const first = { label: 'Sign in', run: () => undefined }
    const second = { label: 'Sign in', run: () => undefined }
    toasts.push('error', 'anthropic asked you to sign in again.', first)
    toasts.push('error', 'anthropic asked you to sign in again.', second)
    expect(toasts.get()).toHaveLength(1)
    expect(toasts.get()[0].action).toBe(second)
  })
```

Append to `describe('Toaster')` in `web/src/app/Toaster.test.tsx`:

```tsx
  it('runs a toast action and lets the toast go', async () => {
    const toasts = createToasts()
    const run = vi.fn()
    render(<Toaster toasts={toasts} />)
    act(() => {
      toasts.push('error', 'anthropic asked you to sign in again.', { label: 'Sign in', run })
    })
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(run).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('anthropic asked you to sign in again.')).toBeNull()
  })
```

`web/src/interactions/notices.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest'

import { memoryStorage } from '../app/storage'
import { createToasts } from '../app/toasts'
import { createAppStore } from '../store/app'
import { forwardInteractionNotices, reauthText } from './notices'

describe('forwardInteractionNotices', () => {
  it('turns a re-authentication into a toast that opens the sign-in', () => {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const open = vi.fn()
    const stop = forwardInteractionNotices(store, toasts, { open })
    store.applyFrame({ seq: 1, type: 'agent_event', payload: { type: 'created', payload: { type: 're_authenticate', provider_id: 'anthropic' } } })
    const [toast] = toasts.get()
    expect(toast).toMatchObject({ tone: 'error', text: reauthText('anthropic'), action: { label: 'Sign in' } })
    toast.action?.run()
    expect(open).toHaveBeenCalledWith('anthropic')
    expect(store.get().notices).toEqual([])
    stop()
  })
})
```

Append to `describe('Composer')` in `web/src/composer/Composer.test.tsx`:

```tsx
  it('offers to sign in while the agent is not ready', async () => {
    const onSignIn = vi.fn()
    const { rerender } = render(
      <Composer sessionId="s1" status="idle" queued={[]} agentReady={false} storage={memoryStorage()} onSubmit={async () => true} onStop={() => undefined} onClearQueue={() => undefined} onSignIn={onSignIn} />,
    )
    expect(screen.getByText('Crush is starting the agent.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Sign in to a provider' }))
    expect(onSignIn).toHaveBeenCalledTimes(1)
    rerender(
      <Composer sessionId="s1" status="idle" queued={[]} agentReady storage={memoryStorage()} onSubmit={async () => true} onStop={() => undefined} onClearQueue={() => undefined} onSignIn={onSignIn} />,
    )
    expect(screen.queryByRole('button', { name: 'Sign in to a provider' })).toBeNull()
  })
```

Append to `web/src/theme/interactionColors.test.ts` (import
`composerCss from '../composer/Composer.module.css?raw'`):

```ts
describe('the sign-in hint colour', () => {
  const { lightLocal, darkLocal } = themes(composerCss)
  const pairs: [string, string][] = [
    ['signin-fg', 'var(--dsw-alias-bg-base)'],
    ['signin-fg', 'var(--dsw-alias-bg-layer-1)'],
  ]
  it('keeps the sign-in button at 4.5:1 in both themes', () => {
    expect(below(light, lightLocal, pairs)).toEqual([])
    expect(below(dark, darkLocal, pairs)).toEqual([])
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/app src/interactions/notices.test.ts src/composer/Composer.test.tsx src/theme; cd ..`
Expected: FAIL: `push` drops its third argument, `./notices` does not
resolve, and the composer has no sign-in button.

- [ ] **Step 3: Give toasts an action**

In `web/src/app/toasts.ts`:

```ts
// ToastAction is the one thing a toast can do besides go away: re-open a
// sign-in, say. Running it dismisses the toast.
export interface ToastAction {
  label: string
  run(): void
}

export interface Toast {
  id: number
  tone: ToastTone
  text: string
  action?: ToastAction
}

export interface Toasts {
  get(): Toast[]
  subscribe(listener: () => void): () => void
  push(tone: ToastTone, text: string, action?: ToastAction): number
  dismiss(id: number): void
}
```

and `push` in `createToasts` carries it:

```ts
    push: (tone, text, action) => {
      // A repeat of the newest toast is the same news: bump it, with the same
      // id and a fresh object so its clock starts over, instead of stacking a
      // twin. An older twin is a different toast. The newest action wins.
      const newest = items[items.length - 1]
      if (newest !== undefined && newest.tone === tone && newest.text === text) {
        items = [...items.slice(0, -1), { id: newest.id, tone, text, action }]
        emit()
        return newest.id
      }
      const id = next
      next += 1
      items = fit([...items, { id, tone, text, action }])
      emit()
      return id
    },
```

In `web/src/app/Toaster.tsx`, `ToastItem` renders the action before the
dismiss button:

```tsx
    <div ref={item} className={toast.tone === 'error' ? styles.error : styles.toast}>
      <span className={styles.text}>{toast.text}</span>
      {toast.action === undefined ? null : (
        <button
          type="button"
          className={styles.action}
          onClick={() => {
            toast.action?.run()
            onDismiss(toast.id)
          }}
        >
          {toast.action.label}
        </button>
      )}
      <button type="button" className={styles.dismiss} aria-label="Dismiss" onClick={() => onDismiss(toast.id)} />
    </div>
```

In `web/src/app/Toaster.module.css`, after `.text`:

```css
/* An action is a text button in the toast's own ink, which the toast
 * colour test already pins on its surface. */
.action {
  flex: none;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-weight: 500;
  text-decoration: underline;
  cursor: pointer;
}
```

- [ ] **Step 4: Forward the re-authentication notices**

`web/src/interactions/notices.ts`:

```ts
import type { Toasts } from '../app/toasts'
import type { AppState, AppStore } from '../store/app'
import type { Store } from '../store/store'
import type { SignInLauncher } from './signin/launcher'

export function reauthText(provider: string): string {
  return `${provider} asked you to sign in again.`
}

// forwardInteractionNotices turns the interaction notices into toasts: a
// provider that refused its credential gets an error toast whose action
// opens the sign-in dialog on it, as the terminal opens its own dialog.
export function forwardInteractionNotices(
  store: Store<AppState> & AppStore,
  toasts: Toasts,
  signIn: Pick<SignInLauncher, 'open'>,
): () => void {
  const check = () => {
    for (const { provider } of store.takeNotices('reauth')) {
      toasts.push('error', reauthText(provider), { label: 'Sign in', run: () => signIn.open(provider) })
    }
  }
  check()
  return store.subscribe(check)
}
```

In `web/src/App.tsx`, in `Shell`, after the launcher:

```tsx
  // The store and the launcher live as long as the tab, so StrictMode's
  // second subscribe replaces the first.
  useEffect(() => forwardInteractionNotices(store, toasts, launcher), [store, toasts, launcher])
```

(import `useEffect` and `forwardInteractionNotices`.)

- [ ] **Step 5: Offer the sign-in from the composer**

In `web/src/composer/Composer.module.css`, add to the `.composer`
custom properties:

```css
  /* The starting-agent sign-in button sits on the column under the card;
   * label-secondary clears AA on both the base and the card layers. */
  --signin-fg: var(--dsw-alias-label-secondary);
```

and after `.hint`:

```css
.signIn {
  align-self: flex-start;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--signin-fg);
  font: inherit;
  font-size: 12px;
  text-decoration: underline;
  cursor: pointer;
}
```

In `web/src/composer/Composer.tsx`, add to `ComposerProps`:

```ts
  // onSignIn opens the sign-in dialog; the hint offers it while the agent
  // is not ready, which is what a workspace with no provider looks like.
  onSignIn?(): void
```

destructure it, and replace the hint paragraph with:

```tsx
        <p id={hintId} className={styles.hint}>
          {agentReady ? 'Enter to send, Shift+Enter for a new line' : 'Crush is starting the agent.'}
        </p>
        {!agentReady && onSignIn !== undefined ? (
          <button type="button" className={styles.signIn} onClick={onSignIn}>
            Sign in to a provider
          </button>
        ) : null}
```

In `web/src/composer/ComposerContainer.tsx`, pass
`onSignIn={() => signIn.open()}` to `<Composer>` as well.

- [ ] **Step 6: Run the tests and verify they pass**

Run: `cd web && npx vitest run src && npm run typecheck; cd ..`
Expected: PASS. A test that read the old hint text while the agent was
not ready reads "Crush is starting the agent." now.

- [ ] **Step 7: Rebuild, check the budget, commit**

Run: `cd web && npm run build && npm run budget; cd ..`
Expected: first paint under 600 KiB, four markers lazy.

```bash
git add web/src internal/web/dist
git commit -m "feat(web): offer a sign-in when a provider asks for one"
```

---
## Task 13: The AWS SSO card

When Bedrock's AWS credentials expire, the coordinator runs the
configured refresh command itself (so the new credentials land where the
model calls are made) and reports it: an `aws_sso_auth` agent event with
the command, a second one with the verification URL once the command
prints it, and an `aws_sso_auth_result` when it ends, with the failure
text on a failure. The TUI shows a progress dialog that only opens the
URL. The tab does the same without a modal: a notice in the conversation
column (every session sees it, the refresh is global) with the command
and a link to the URL, announced once by an info toast, hidden for this
refresh by its Hide button, and gone when the result arrives, which is a
toast too. The bootstrap's `aws_sso` restores the card after a reload.

**Files:**
- Modify: `web/src/interactions/GlobalNotices.tsx`,
  `web/src/interactions/GlobalNotices.module.css`,
  `web/src/interactions/GlobalNotices.test.tsx`
- Modify: `web/src/interactions/notices.ts`, `web/src/interactions/notices.test.ts`
- Modify: `internal/web/dist` (rebuilt)

**Interfaces:**
- Consumes: `AppState.awsSso`, `takeNotices('aws_sso_result')` (Task 4);
  `webHref` (Task 11); `forwardInteractionNotices` (Task 12).
- Produces:
  - `const awsArrivalText = 'AWS needs you to sign in: open the link in the AWS card.'`
  - `const awsDoneText = 'AWS credentials refreshed.'`,
    `awsFailedText(error: string): string` →
    `` `The AWS sign-in failed: ${error}` `` with the error clipped to
    300 characters (`notices.ts`)

- [ ] **Step 1: Write the failing tests**

Append to `describe('GlobalNotices')` in
`web/src/interactions/GlobalNotices.test.tsx` (add `userEvent` and
`awsArrivalText` to the imports):

```tsx
  function renderNotices() {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    render(
      <ToastContext.Provider value={toasts}>
        <GlobalNotices store={store} />
      </ToastContext.Provider>,
    )
    const event = (payload: Record<string, unknown>, seq: number) =>
      store.applyFrame({ seq, type: 'agent_event', payload: { type: 'created', payload: { type: 'aws_sso_auth', ...payload } } })
    return { store, toasts, event }
  }

  it('follows an AWS SSO refresh and links its page', () => {
    const { store, toasts, event } = renderNotices()
    act(() => event({ aws_sso_command: 'aws sso login --profile dev' }, 1))
    const card = screen.getByRole('region', { name: 'Refreshing AWS credentials' })
    expect(card).toHaveTextContent('aws sso login --profile dev')
    expect(card).toHaveTextContent('Waiting for the sign-in address…')
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: awsArrivalText }])
    act(() => event({ aws_sso_url: 'https://device.sso.us-east-1.amazonaws.com/?user_code=ABCD' }, 2))
    const link = screen.getByRole('link', { name: 'Open the AWS sign-in page' })
    expect(link).toHaveAttribute('href', 'https://device.sso.us-east-1.amazonaws.com/?user_code=ABCD')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    act(() => store.applyFrame({ seq: 3, type: 'agent_event', payload: { type: 'created', payload: { type: 'aws_sso_auth_result', error: '' } } }))
    expect(screen.queryByRole('region', { name: 'Refreshing AWS credentials' })).toBeNull()
  })

  it('never links an address that is not a web page', () => {
    const { event } = renderNotices()
    act(() => event({ aws_sso_command: 'aws sso login', aws_sso_url: 'javascript:alert(1)' }, 1))
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('hides the card for this refresh only', async () => {
    const { event } = renderNotices()
    act(() => event({ aws_sso_command: 'aws sso login --profile dev' }, 1))
    await userEvent.click(screen.getByRole('button', { name: 'Hide' }))
    expect(screen.queryByRole('region', { name: 'Refreshing AWS credentials' })).toBeNull()
    act(() => event({ aws_sso_command: 'aws sso login --profile prod' }, 2))
    expect(screen.getByRole('region', { name: 'Refreshing AWS credentials' })).toBeInTheDocument()
  })
```

Append to `describe('forwardInteractionNotices')` in
`web/src/interactions/notices.test.ts` (add `awsDoneText` and
`awsFailedText` to the import):

```ts
  it('reports the end of an AWS SSO refresh', () => {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const stop = forwardInteractionNotices(store, toasts, { open: vi.fn() })
    const result = (error: string, seq: number) =>
      store.applyFrame({ seq, type: 'agent_event', payload: { type: 'created', payload: { type: 'aws_sso_auth_result', error } } })
    result('', 1)
    result('x'.repeat(400), 2)
    expect(toasts.get()).toMatchObject([
      { tone: 'info', text: awsDoneText },
      { tone: 'error', text: awsFailedText('x'.repeat(400)) },
    ])
    expect(awsFailedText('x'.repeat(400)).length).toBeLessThan(340)
    stop()
  })
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/interactions; cd ..`
Expected: FAIL: no AWS card renders and the notices forwarder ignores
the result.

- [ ] **Step 3: Draw the card**

Append to `web/src/interactions/GlobalNotices.module.css`:

```css
.command {
  font-family: var(--ds-font-family-code);
  overflow-wrap: anywhere;
}

.link {
  color: var(--notice-fg);
}

.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 6px;
}

.button {
  min-height: 28px;
  padding: 0 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--notice-fg);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
```

In `web/src/interactions/GlobalNotices.tsx`, add the imports `useState`
and `webHref from './signin/links'`, the constant

```ts
export const awsArrivalText = 'AWS needs you to sign in: open the link in the AWS card.'
```

and in the component, after the touch effect:

```tsx
  const aws = useStore(store, (state) => state.awsSso)
  const awsTitleId = useId()
  // hidden is the refresh the person hid; a refresh with another command
  // is a new one and shows again.
  const [hidden, setHidden] = useState<string | null>(null)
  const awsCommand = aws?.command ?? null
  useEffect(() => {
    if (awsCommand !== null) {
      toasts.push('info', awsArrivalText)
    }
  }, [awsCommand, toasts])
  const showAws = aws !== null && hidden !== aws.command
  const awsHref = aws === null ? null : webHref(aws.url)
```

replace `if (touch === null) { return null }` with
`if (touch === null && !showAws) { return null }`, wrap the touch
section in `{touch === null ? null : (…)}`, and add after it:

```tsx
      {showAws && aws !== null ? (
        <section className={styles.notice} aria-labelledby={awsTitleId} data-notice="aws">
          <h2 id={awsTitleId} className={styles.title}>
            Refreshing AWS credentials
          </h2>
          <p className={styles.message}>
            Crush is running <code className={styles.command}>{aws.command}</code>
          </p>
          <div className={styles.row}>
            {awsHref === null ? (
              <p className={styles.message}>Waiting for the sign-in address…</p>
            ) : (
              <a className={styles.link} href={awsHref} target="_blank" rel="noopener noreferrer">
                Open the AWS sign-in page
              </a>
            )}
            <button type="button" className={styles.button} onClick={() => setHidden(aws.command)}>
              Hide
            </button>
          </div>
        </section>
      ) : null}
```

(Update the component's comment: it now shows the security key touch
and the AWS SSO refresh.)

- [ ] **Step 4: Report the result**

In `web/src/interactions/notices.ts`:

```ts
export const awsDoneText = 'AWS credentials refreshed.'

// awsFailedText reports a refresh that failed. The command's own output
// can be long, so the toast keeps its start.
export function awsFailedText(error: string): string {
  const clipped = error.length > 300 ? `${error.slice(0, 300)}…` : error
  return `The AWS sign-in failed: ${clipped}`
}
```

and in `forwardInteractionNotices`'s `check`, after the re-authentication
loop:

```ts
    for (const { error } of store.takeNotices('aws_sso_result')) {
      if (error === '') {
        toasts.push('info', awsDoneText)
      } else {
        toasts.push('error', awsFailedText(error))
      }
    }
```

- [ ] **Step 5: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/interactions src/theme && npm run typecheck; cd ..`
Expected: PASS; typecheck quiet.

- [ ] **Step 6: Rebuild, check the budget, commit**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: the suite passes; first paint under 600 KiB, four markers
lazy.

```bash
git add web/src internal/web/dist
git commit -m "feat(web): show the AWS SSO refresh as a notice"
```

---
## Task 14: Shell runs: the API, the store and the live shell card

The TUI's `!` prefix runs a shell command in the working directory
without the agent, streams its output into a pending row, and the
workspace persists the result as a user message with a `shell_command`
part when it ends (M2 already draws that part). The gateway has the same
path: `POST /api/sessions/{sid}/shell` answers a run id at once, the
output streams as per-session `shell_output` chunks, one end frame
follows (with `error` only when the command could not start), and
`DELETE /api/shell/{run}` stops it (the persisted row keeps the partial
output with exit code 130). This task keeps the live runs in the store
and draws the newest one of the session on screen as a terminal card
with Stop, between the log and the dock; Task 15 starts them from the
composer. The card goes when the end frame arrives: the workspace wrote
the persisted row before the run returned, so the log already holds it
(the row can land a frame after the card goes; that one-frame gap is
accepted). Output is held to its last 256 KiB.

**Files:**
- Modify: `web/src/composer/api.ts` (`runShell`, `cancelShell`),
  `web/src/composer/api.test.ts`
- Modify: `web/src/store/app.ts` (`ShellRun`, `maxShellOutput`,
  `Notice` gains `shell_failed`, `AppState.shellRuns`,
  `AppStore.startShellRun`, `reduceFrame` `shell_output`, `dropSession`,
  `shellRunFor`), `web/src/store/app.test.ts`
- Create: `web/src/conversation/LiveShell.tsx`,
  `web/src/conversation/LiveShell.module.css`,
  `web/src/conversation/LiveShell.test.tsx`
- Modify: `web/src/conversation/ConversationContainer.tsx`
- Modify: `web/src/interactions/notices.ts`, `web/src/interactions/notices.test.ts`
- Modify: `web/src/theme/interactionColors.test.ts`
- Modify: `internal/web/dist` (rebuilt)

**Interfaces:**
- Consumes: `composerRequestMs` (Task 3); `Notice`, `pushNotice`
  (Task 2); `Terminal` (`web/src/tools/Terminal.tsx`);
  `forwardInteractionNotices` (Task 12).
- Produces:
  - `ComposerApi.runShell(sessionId: string, command: string): Promise<string>`
    (the run id), `ComposerApi.cancelShell(runId: string): Promise<void>`
  - `interface ShellRun { runId: string; sessionId: string; command: string; output: string }`
  - `const maxShellOutput = 256 * 1024`
  - `Notice` gains `{ kind: 'shell_failed'; sessionId: string; error: string }`
  - `AppState.shellRuns: Record<string, ShellRun>` (initial `{}`)
  - `AppStore.startShellRun(runId: string, sessionId: string, command: string): void`
  - `shellRunFor(state: AppState, sessionId: string | null): ShellRun | null`
  - `LiveShell({ sessionId, store, api }: { sessionId: string | null; store: Store<AppState> & AppStore; api: Pick<ComposerApi, 'cancelShell'> })`
    (default export)

- [ ] **Step 1: Write the failing tests**

Append to `web/src/composer/api.test.ts`:

```ts
describe('shell runs', () => {
  it('starts a command and answers its run id, and stops it', async () => {
    const { api, calls } = fake({ 'POST /api/sessions/s1/shell': { run_id: 'r1' } })
    expect(await api.runShell('s1', 'go test ./...')).toBe('r1')
    await api.cancelShell('r 1')
    expect(calls.map((call) => [call.method, call.path, call.body])).toEqual([
      ['POST', '/api/sessions/s1/shell', { command: 'go test ./...' }],
      ['DELETE', '/api/shell/r%201', undefined],
    ])
  })
})
```

Append to `web/src/store/app.test.ts` (add `maxShellOutput` and
`shellRunFor` to the `./app` import):

```ts
describe('shell runs', () => {
  const chunk = (runId: string, text: string, seq = 1) =>
    frame('shell_output', { run_id: runId, session_id: 's1', chunk: text }, seq, 's1')
  const end = (runId: string, extra: Record<string, unknown> = {}, seq = 9) =>
    frame('shell_output', { run_id: runId, session_id: 's1', done: true, exit_code: 0, ...extra }, seq, 's1')

  it('follows a run from its start to its end', () => {
    const store = createAppStore(memoryStorage())
    store.startShellRun('r1', 's1', 'go test ./...')
    store.applyFrame(chunk('r1', 'ok  parser\n'))
    store.applyFrame(chunk('r1', 'ok  lexer\n', 2))
    expect(shellRunFor(store.get(), 's1')).toEqual({ runId: 'r1', sessionId: 's1', command: 'go test ./...', output: 'ok  parser\nok  lexer\n' })
    expect(shellRunFor(store.get(), 's2')).toBeNull()
    store.applyFrame(end('r1'))
    expect(store.get().shellRuns).toEqual({})
    expect(store.get().notices).toEqual([])
  })

  it('keeps output that beat the start, and names the command when it lands', () => {
    const store = createAppStore(memoryStorage())
    store.applyFrame(chunk('r1', 'early\n'))
    store.startShellRun('r1', 's1', 'ls')
    expect(shellRunFor(store.get(), 's1')).toMatchObject({ command: 'ls', output: 'early\n' })
  })

  it('holds the last 256 KiB of a long run', () => {
    const store = createAppStore(memoryStorage())
    store.startShellRun('r1', 's1', 'yes')
    store.applyFrame(chunk('r1', 'a'.repeat(maxShellOutput)))
    store.applyFrame(chunk('r1', 'tail', 2))
    const output = shellRunFor(store.get(), 's1')?.output ?? ''
    expect(output.length).toBe(maxShellOutput)
    expect(output.endsWith('tail')).toBe(true)
  })

  it('reports a command that could not start', () => {
    const store = createAppStore(memoryStorage())
    store.startShellRun('r1', 's1', 'nope')
    store.applyFrame(end('r1', { exit_code: -1, error: 'The command could not run. The terminal log has the details.' }))
    expect(store.takeNotices('shell_failed')).toEqual([
      { kind: 'shell_failed', sessionId: 's1', error: 'The command could not run. The terminal log has the details.' },
    ])
  })
})
```

`web/src/conversation/LiveShell.test.tsx`:

```tsx
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { memoryStorage } from '../app/storage'
import { createAppStore } from '../store/app'
import LiveShell from './LiveShell'

describe('LiveShell', () => {
  it('streams the run of the session on screen and stops it', async () => {
    const store = createAppStore(memoryStorage())
    const cancelShell = vi.fn(async () => undefined)
    render(<LiveShell sessionId="s1" store={store} api={{ cancelShell }} />)
    expect(screen.queryByRole('region', { name: 'Shell command' })).toBeNull()
    act(() => {
      store.startShellRun('r1', 's1', 'go test ./...')
      store.applyFrame({ seq: 1, type: 'shell_output', sessionId: 's1', payload: { run_id: 'r1', session_id: 's1', chunk: 'ok  parser\n' } })
    })
    const card = screen.getByRole('region', { name: 'Shell command' })
    expect(card).toHaveTextContent('go test ./...')
    expect(card).toHaveTextContent('ok  parser')
    await userEvent.click(screen.getByRole('button', { name: 'Stop the command' }))
    expect(cancelShell).toHaveBeenCalledWith('r1')
  })

  it("never shows another session's run", () => {
    const store = createAppStore(memoryStorage())
    store.startShellRun('r2', 's2', 'ls')
    render(<LiveShell sessionId="s1" store={store} api={{ cancelShell: vi.fn() }} />)
    expect(screen.queryByRole('region', { name: 'Shell command' })).toBeNull()
  })
})
```

Append to `describe('forwardInteractionNotices')` in
`web/src/interactions/notices.test.ts`:

```ts
  it('toasts a shell command that could not run', () => {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const stop = forwardInteractionNotices(store, toasts, { open: vi.fn() })
    store.startShellRun('r1', 's1', 'nope')
    store.applyFrame({ seq: 1, type: 'shell_output', sessionId: 's1', payload: { run_id: 'r1', session_id: 's1', done: true, exit_code: -1, error: 'The command could not run. The terminal log has the details.' } })
    expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'The command could not run. The terminal log has the details.' }])
    stop()
  })
```

Append to `web/src/theme/interactionColors.test.ts` (import
`liveShellCss from '../conversation/LiveShell.module.css?raw'`):

```ts
describe('live shell colours', () => {
  const { lightLocal, darkLocal } = themes(liveShellCss)
  const pairs: [string, string][] = [['shell-status-fg', 'shell-surface']]
  it('keeps the status at 4.5:1 in both themes', () => {
    expect(below(light, lightLocal, pairs)).toEqual([])
    expect(below(dark, darkLocal, pairs)).toEqual([])
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/composer/api.test.ts src/store src/conversation/LiveShell.test.tsx src/interactions/notices.test.ts src/theme; cd ..`
Expected: FAIL: `api.runShell` and `store.startShellRun` are not
functions, and `./LiveShell` does not resolve.

- [ ] **Step 3: Add the routes**

In `web/src/composer/api.ts`, add to `ComposerApi`:

```ts
  runShell(sessionId: string, command: string): Promise<string>
  cancelShell(runId: string): Promise<void>
```

and to `createComposerApi`:

```ts
    runShell: async (sessionId, command) =>
      z.object({ run_id: z.string() }).parse(await client.send('POST', session(sessionId, 'shell'), { command }, quick)).run_id,
    cancelShell: async (runId) => {
      await client.send('DELETE', `/api/shell/${encodeURIComponent(runId)}`, undefined, quick)
    },
```

- [ ] **Step 4: Keep the runs in the store**

In `web/src/store/app.ts`:

```ts
// ShellRun is one ! command streaming in a session. command is '' for a run
// another tab started: the frames do not carry it.
export interface ShellRun {
  runId: string
  sessionId: string
  command: string
  output: string
}

// maxShellOutput bounds what a live run holds: the persisted row keeps the
// whole (truncated by the workspace) output once the run ends.
export const maxShellOutput = 256 * 1024
```

`Notice` gains `| { kind: 'shell_failed'; sessionId: string; error: string }`.
`AppState` gains `shellRuns: Record<string, ShellRun>` (initial `{}`),
and the store object gains:

```ts
    // startShellRun names a run the composer started. A chunk that beat
    // the route's answer has opened it already; its output stays.
    startShellRun: (runId: string, sessionId: string, command: string) =>
      store.set((state) => {
        const current = state.shellRuns[runId]
        return {
          shellRuns: { ...state.shellRuns, [runId]: { runId, sessionId, command, output: current?.output ?? '' } },
        }
      }),
```

(with its signature in `AppStore`). `reduceFrame` gains:

```ts
    case 'shell_output': {
      const output = frame.payload as {
        run_id: string
        session_id: string
        chunk?: string
        done?: boolean
        error?: string
      }
      if (output.done === true) {
        const shellRuns = { ...state.shellRuns }
        delete shellRuns[output.run_id]
        const failed = output.error ?? ''
        return {
          ...state,
          shellRuns,
          notices:
            failed === ''
              ? state.notices
              : pushNotice(state.notices, { kind: 'shell_failed', sessionId: output.session_id, error: failed }),
        }
      }
      const current = state.shellRuns[output.run_id] ?? {
        runId: output.run_id,
        sessionId: output.session_id,
        command: '',
        output: '',
      }
      const text = (current.output + (output.chunk ?? '')).slice(-maxShellOutput)
      return { ...state, shellRuns: { ...state.shellRuns, [output.run_id]: { ...current, output: text } } }
    }
```

`dropSession` drops the session's runs too (add to its returned object):

```ts
    shellRuns: Object.fromEntries(Object.entries(state.shellRuns).filter(([, run]) => run.sessionId !== sessionID)),
```

and the selector, after `touchPrompt`:

```ts
// shellRunFor answers the newest live run of a session.
export function shellRunFor(state: AppState, sessionId: string | null): ShellRun | null {
  const runs = Object.values(state.shellRuns).filter((run) => run.sessionId === sessionId)
  return runs[runs.length - 1] ?? null
}
```

- [ ] **Step 5: Draw the live run**

`web/src/conversation/LiveShell.module.css`:

```css
/* The live run sits on its own opaque surface between the log and the
 * dock; the terminal inside carries its own pinned inks. */
.shell {
  --shell-surface: var(--dsw-alias-bg-layer-1);
  --shell-status-fg: var(--dsw-alias-label-secondary);
  margin: 0 16px 8px;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-lg);
  background: var(--shell-surface);
}

[data-ds-theme='dark'] .shell {
  --shell-surface: var(--dsw-alias-bg-layer-2);
}

.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 6px;
}

.status {
  color: var(--shell-status-fg);
  font-size: 12px;
}

.stop {
  min-height: 28px;
  padding: 0 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
```

`web/src/conversation/LiveShell.tsx`:

```tsx
import { errorText, useToasts } from '../app/toasts'
import type { ComposerApi } from '../composer/api'
import { shellRunFor, type AppState, type AppStore } from '../store/app'
import { useStore, type Store } from '../store/store'
import Terminal from '../tools/Terminal'
import styles from './LiveShell.module.css'

export interface LiveShellProps {
  sessionId: string | null
  store: Store<AppState> & AppStore
  api: Pick<ComposerApi, 'cancelShell'>
}

// LiveShell draws the ! command running in the session on screen. The log
// keeps the finished run as its persisted row; this card is only the run
// while it streams.
export default function LiveShell({ sessionId, store, api }: LiveShellProps) {
  const run = useStore(store, (state) => shellRunFor(state, sessionId))
  const toasts = useToasts()
  if (run === null) {
    return null
  }
  return (
    <section className={styles.shell} aria-label="Shell command" aria-busy="true">
      <Terminal command={run.command} output={run.output} />
      <div className={styles.row}>
        <span className={styles.status}>Running in the working directory…</span>
        <button
          type="button"
          className={styles.stop}
          onClick={() => {
            api.cancelShell(run.runId).catch((cause: unknown) => toasts.push('error', errorText(cause)))
          }}
        >
          Stop the command
        </button>
      </div>
    </section>
  )
}
```

In `web/src/conversation/ConversationContainer.tsx`, import `LiveShell`,
create `const composerApi = useMemo(() => createComposerApi(client), [client])`
in `ConversationContainer` (beside the resolver), and render
`<LiveShell sessionId={sessionId} store={store} api={composerApi} />`
right after `<SessionConversation … />`.

In `web/src/interactions/notices.ts`, `check` gains:

```ts
    for (const { error } of store.takeNotices('shell_failed')) {
      toasts.push('error', error)
    }
```

- [ ] **Step 6: Run the tests and verify they pass**

Run: `cd web && npx vitest run src && npm run typecheck; cd ..`
Expected: PASS; typecheck quiet.

- [ ] **Step 7: Rebuild, check the budget, commit**

Run: `cd web && npm run build && npm run budget; cd ..`
Expected: first paint under 600 KiB, four markers lazy.

```bash
git add web/src internal/web/dist
git commit -m "feat(web): stream shell commands in a live card"
```

---
## Task 15: The `!` shell prefix in the composer

The M3 spec deferred the TUI's bang mode to M4: a prompt that starts
with `!` (after optional blanks) is a shell command, run in the working
directory without the agent. The TUI strips the `!` and changes the
prompt's look; the browser keeps the `!` as the draft's first character,
so deleting it leaves shell mode the way it entered, and shows the mode
instead: the card's border, a "Shell" badge, a "Run" button and its own
hint. A mention in the command contributes its path, never its `@label`;
a file or a skill chip has no meaning to a shell, so the composer refuses
the send with an info toast and keeps the draft. One command runs per
session at a time from this tab. A first `!` from the new-session view
creates the session, as a first prompt does.

**Files:**
- Modify: `web/src/composer/draft.ts` (`shellCommandOf`),
  `web/src/composer/draft.test.ts`
- Modify: `web/src/composer/Composer.tsx` (`canSend`, the card class,
  the badge, the button label, the hint), `web/src/composer/Composer.module.css`,
  `web/src/composer/Composer.test.tsx`
- Modify: `web/src/composer/ComposerContainer.tsx` (`runShell`,
  `onSubmit`), `web/src/composer/ComposerContainer.test.tsx`
- Modify: `web/src/theme/interactionColors.test.ts`
- Modify: `internal/web/dist` (rebuilt)

**Interfaces:**
- Consumes: `ComposerApi.runShell` (Task 14); `AppStore.startShellRun`,
  `shellRunFor` (Task 14); `draftSkills`; the container's
  `ensureOpenSession`, `openedAfterSuccess` and `pending`.
- Produces:
  - `shellCommandOf(draft: Draft): string | null` (`draft.ts`): the
    command a `!` draft runs, trimmed, mentions as their paths, skills
    left out; `''` for a lone `!`; null for any other draft.
  - `const shellExtrasText = 'A shell command does not take files or skills.'`,
    `const shellBusyText = 'A shell command is already running in this session.'`
    (`ComposerContainer.tsx`)

- [ ] **Step 1: Write the failing tests**

Append to `describe('the draft model')` in `web/src/composer/draft.test.ts`
(add `shellCommandOf` to the `./draft` import):

```ts
  it('reads a ! draft as its shell command', () => {
    expect(shellCommandOf({ parts: [{ kind: 'text', text: '  !go test ./... ' }] })).toBe('go test ./...')
    expect(
      shellCommandOf({ parts: [{ kind: 'text', text: '!cat ' }, { kind: 'mention', path: 'internal/a b.go' }] }),
    ).toBe('cat internal/a b.go')
    expect(shellCommandOf({ parts: [{ kind: 'text', text: '!ls ' }, { kind: 'skill', name: 'go-tests' }] })).toBe('ls')
    expect(shellCommandOf({ parts: [{ kind: 'text', text: '!' }] })).toBe('')
    expect(shellCommandOf({ parts: [{ kind: 'text', text: 'run !ls' }] })).toBeNull()
    expect(shellCommandOf({ parts: [{ kind: 'mention', path: 'a.go' }, { kind: 'text', text: ' !ls' }] })).toBeNull()
    expect(shellCommandOf({ parts: [] })).toBeNull()
  })
```

Append to `describe('Composer')` in `web/src/composer/Composer.test.tsx`:

```tsx
  it('shows shell mode for a ! draft and runs it with Enter', async () => {
    const onSubmit = vi.fn(async () => true)
    render(
      <Composer sessionId="s1" status="idle" queued={[]} agentReady storage={memoryStorage()} onSubmit={onSubmit} onStop={() => undefined} onClearQueue={() => undefined} />,
    )
    const box = screen.getByRole('textbox', { name: 'Message' })
    typeText(box, '!')
    expect(screen.getByText('Shell')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Run' })).toBeDisabled()
    expect(screen.getByText('Enter runs the command in the working directory')).toBeInTheDocument()
    typeText(box, 'go test ./...')
    expect(screen.getByRole('button', { name: 'Run' })).toBeEnabled()
    pressKey(box, 'Enter')
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
  })
```

Append to `describe('ComposerContainer')` in
`web/src/composer/ComposerContainer.test.tsx` (add `shellExtrasText`
and `shellBusyText` to the `./ComposerContainer` import, and
`saveDraft` is imported already):

```tsx
  it('runs a ! command in the open session and follows it', async () => {
    const { client, store, calls } = setup({
      'POST /api/sessions/s1/shell': new Response(JSON.stringify({ run_id: 'r1' }), { status: 202 }),
    })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    typeText(box(), '!go test ./...')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(store.get().shellRuns.r1).toMatchObject({ sessionId: 's1', command: 'go test ./...' }))
    expect(calls.map((call) => [call.method, call.path])).toEqual([['POST', '/api/sessions/s1/shell']])
    expect(JSON.parse(String(calls[0].body))).toEqual({ command: 'go test ./...' })
    await waitFor(() => expect(box().textContent).toBe(''))
  })

  it('refuses a ! command with a skill or a file, and keeps the draft', async () => {
    const { client, store, toasts, calls } = setup()
    const storage = memoryStorage()
    saveDraft(storage, 's1', { parts: [{ kind: 'text', text: '!ls ' }, { kind: 'skill', name: 'go-tests' }] })
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    pressKey(box(), 'Enter')
    await waitFor(() => expect(toasts.get()).toMatchObject([{ tone: 'info', text: shellExtrasText }]))
    expect(calls).toEqual([])
    expect(box()).toHaveTextContent('!ls')
  })

  it('runs one command per session at a time', async () => {
    const { client, store, toasts, calls } = setup()
    store.startShellRun('r0', 's1', 'sleep 60')
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />
      </ToastContext.Provider>,
    )
    typeText(box(), '!ls')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(toasts.get()).toMatchObject([{ tone: 'info', text: shellBusyText }]))
    expect(calls).toEqual([])
  })
```

Append to `web/src/theme/interactionColors.test.ts` (the composer sheet
is imported since Task 12):

```ts
describe('the shell badge colour', () => {
  const { lightLocal, darkLocal } = themes(composerCss)
  const pairs: [string, string][] = [['shell-badge-fg', 'shell-badge-bg']]
  it('keeps the badge at 4.5:1 in both themes', () => {
    expect(below(light, lightLocal, pairs)).toEqual([])
    expect(below(dark, darkLocal, pairs)).toEqual([])
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/composer src/theme; cd ..`
Expected: FAIL: `shellCommandOf` is not exported, no "Shell" badge
shows, and the `!` draft goes to the prompt route.

- [ ] **Step 3: Read a shell draft**

In `web/src/composer/draft.ts`, after `leadingCommand`:

```ts
// shellCommandOf answers the command a draft that starts with ! runs, the
// TUI's bang mode: blanks before the ! are ignored, a mention gives its
// path (a shell has no use for the @ label), and a skill chip is left out
// (the composer refuses to send one). A lone ! answers ''; any other draft
// answers null.
export function shellCommandOf(draft: Draft): string | null {
  let command = ''
  let started = false
  for (const part of draft.parts) {
    if (!started) {
      if (part.kind !== 'text') {
        return null
      }
      const text = part.text.replace(/^\s+/, '')
      if (text === '') {
        continue
      }
      if (!text.startsWith('!')) {
        return null
      }
      started = true
      command += text.slice(1)
      continue
    }
    if (part.kind === 'text') {
      command += part.text
    } else if (part.kind === 'mention') {
      command += part.path
    }
  }
  return started ? command.trim() : null
}
```

- [ ] **Step 4: Show shell mode in the composer**

In `web/src/composer/Composer.module.css`, add to the `.composer`
custom properties:

```css
  /* The shell badge reuses the warning ramp the TUI's bang prompt evokes;
   * amber-500 is 1.99:1 on its tint, so the ink mixes halfway toward
   * amber-900, as the approval strip's does. */
  --shell-badge-bg: var(--dsw-alias-state-warn-tertiary);
  --shell-badge-fg: color-mix(in srgb, var(--dsw-static-amber-500) 50%, var(--dsw-static-amber-900));
```

and to its dark block:

```css
  --shell-badge-fg: var(--dsw-static-amber-500);
```

and after `.card.dropping`:

```css
/* A ! draft is a shell command: the card says so with its border. */
.card.shell {
  border-color: var(--dsw-alias-state-warn-secondary);
}

.shellBadge {
  align-self: center;
  padding: 1px 6px;
  border-radius: var(--dsw-radius-sm);
  background: var(--shell-badge-bg);
  color: var(--shell-badge-fg);
  font-size: 11px;
  font-weight: 500;
}
```

In `web/src/composer/Composer.tsx`, import `shellCommandOf` from
`./draft`, and change `canSend`:

```ts
// canSend says whether a draft has something to send: text, a leading
// command chip (a lone /goal asks for the status or resumes the goal), or
// a ! command with something after the !. The gateway refuses a prompt
// with no text, so a draft of blanks or a lone skill waits.
function canSend(draft: Draft): boolean {
  const shell = shellCommandOf(draft)
  if (shell !== null) {
    return shell !== ''
  }
  return leadingCommand(draft) !== null || (!isDraftEmpty(draft) && draftText(draft) !== '')
}
```

In the component, after `const ready = …`:

```ts
  const shell = shellCommandOf(draft) !== null
```

and in the render: the card gets the class

```tsx
        <div className={clsx(styles.card, dropping && styles.dropping, shell && styles.shell)}>
```

the badge goes first in `styles.tools`:

```tsx
              {shell ? <span className={styles.shellBadge}>Shell</span> : null}
```

the Send button's label becomes

```tsx
              {shell ? 'Run' : running ? 'Queue' : 'Send'}
```

and the hint (Task 12's) reads:

```tsx
          {!agentReady
            ? 'Crush is starting the agent.'
            : shell
              ? 'Enter runs the command in the working directory'
              : 'Enter to send, Shift+Enter for a new line'}
```

- [ ] **Step 5: Run it from the container**

In `web/src/composer/ComposerContainer.tsx`, import `shellCommandOf`
from `./draft` and `shellRunFor` from `../store/app`, and add after
`dispatch`:

```ts
export const shellExtrasText = 'A shell command does not take files or skills.'
export const shellBusyText = 'A shell command is already running in this session.'
```

(at module level, beside `noQueue`), and in the component:

```ts
  // runShell starts a ! command the way the TUI's bang mode does. It holds
  // the session's guard like a prompt, so a retry or a run cannot start
  // beside it, and lets the store follow the run it answered.
  const runShell = useCallback(
    async (command: string, extras: number) => {
      if (extras > 0) {
        toasts.push('info', shellExtrasText)
        return false
      }
      if (command === '') {
        return false
      }
      if (sessionId !== null && shellRunFor(store.get(), sessionId) !== null) {
        toasts.push('info', shellBusyText)
        return false
      }
      if (!pending.hold(sessionId)) {
        return false
      }
      try {
        const id = await ensureOpenSession()
        const runId = await api.runShell(id, command)
        store.startShellRun(runId, id, command)
        openedAfterSuccess(id)
        return true
      } catch (cause) {
        toasts.push('error', errorText(cause))
        return false
      } finally {
        pending.release(sessionId)
      }
    },
    [api, ensureOpenSession, openedAfterSuccess, pending, sessionId, store, toasts],
  )
```

and `onSubmit` checks it first, after the `pending.busy` guard:

```ts
      const shell = shellCommandOf(draft)
      if (shell !== null) {
        return runShell(shell, files.length + draftSkills(draft).length)
      }
```

(add `runShell` to `onSubmit`'s dependency list.)

- [ ] **Step 6: Run the tests and verify they pass**

Run: `cd web && npx vitest run src && npm run typecheck; cd ..`
Expected: PASS; typecheck quiet.

- [ ] **Step 7: Rebuild, check the budget, commit**

Run: `cd web && npm run build && npm run budget; cd ..`
Expected: first paint under 600 KiB, four markers lazy.

```bash
git add web/src internal/web/dist
git commit -m "feat(web): run ! shell commands from the composer"
```

---
## Task 16: The webfake `m4` interactions scenario

The browser spec (Task 17) needs a gateway with the composer seeds and
every interaction waiting at once. The old `m4` scenario served the
deleted web UI (it lacks the composer seeds and the queue-faithful run);
no current spec uses it, so `WEBFAKE_SCENARIO=m4` is redefined as the
`m3` composer scenario plus: the scripted sign-in seams (factored out of
`SeedM4`, which `m4b` still uses), sessions that each wait for one kind
of request (published once the gateway runs), a subagent whose request
belongs to its parent, a session whose request arrives when the spec
writes a file, a shell that streams and persists like the workspace's,
and an optional re-authentication event. The fake's question answers
and cancels publish the notification the real question service does, so
an answered batch leaves the pending store.

**Files:**
- Create: `internal/web/webtest/seed_interactions.go`,
  `internal/web/webtest/seed_interactions_test.go`
- Modify: `internal/web/webtest/seed_m4.go` (`SignInSeams`, `SeedM4`)
- Modify: `internal/web/webtest/fake.go` (`batchMu`, `batchSessions`,
  `Emit`, `QuestionAnswer`, `QuestionCancel`, `notifyQuestion`)
- Modify: `internal/web/cmd/webfake/main.go`

**Interfaces:**
- Consumes: `SeedM3`, `SeedComposer`, `ComposerRun`, `Scripted`,
  `m4Providers`, `m4Flow`, `Fake.OnShell`, `Fake.Emit`, `Fake.nextID`.
- Produces (`webtest`):
  - `const InteractionApproveSession = "s-approve"`,
    `InteractionEditSession = "s-edit"`, `InteractionDangerSession = "s-danger"`,
    `InteractionAskSession = "s-ask"`, `InteractionDelegateSession = "s-delegate"`,
    `InteractionSubagentSession = "a-delegate$$tc-delegate"`,
    `InteractionLaterSession = "s-later"`
  - `SeedInteractions(f *Fake, clock time.Time)`
  - `PlayInteractions(f *Fake)`, `PlayLaterPermission(f *Fake)`,
    `PlayReauth(f *Fake)`
  - `SignInSeams(f *Fake, done <-chan struct{}) M4Seams`
- Produces (webfake env): `WEBFAKE_SCENARIO=m4`; with it,
  `WEBFAKE_M4_PERMISSION_ON_FILE=<path>` (the "Approve later" request
  waits for that file), `WEBFAKE_REAUTH=1`, and the existing
  `WEBFAKE_SECURE_PROMPT`, `WEBFAKE_PROMPT_ON_FILE`, `WEBFAKE_AWS_SSO`
  and `WEBFAKE_SIGNIN_MS`.
- Session titles the spec reads: "Approve a command", "Review an edit",
  "Run a risky command", "Answer questions", "Delegate the lexer",
  "Approve later"; the shell answers `ran <command>` then `ok`, holds a
  command containing `slow` until it is stopped, and persists a
  `shell_command` message.

- [ ] **Step 1: Write the failing Go tests**

`internal/web/webtest/seed_interactions_test.go`:

```go
package webtest

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/permission"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/charmbracelet/crush/internal/question"
	"github.com/stretchr/testify/require"
)

var interactionClock = time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC)

func TestSeedInteractionsWaitsInEverySession(t *testing.T) {
	t.Parallel()
	f := NewFake()
	SeedInteractions(f, interactionClock)
	child, err := f.GetSession(t.Context(), InteractionSubagentSession)
	require.NoError(t, err)
	require.Equal(t, InteractionDelegateSession, child.ParentSessionID)

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	events := f.SubscribeEvents(ctx)
	PlayInteractions(f)
	perms := map[string]permission.PermissionRequest{}
	var batch question.Request
	for len(perms) < 5 || batch.ID == "" {
		switch e := (<-events).(type) {
		case pubsub.Event[permission.PermissionRequest]:
			perms[e.Payload.SessionID+"/"+e.Payload.ID] = e.Payload
		case pubsub.Event[question.Request]:
			batch = e.Payload
		}
	}
	require.Contains(t, perms, InteractionApproveSession+"/p-approve")
	require.Contains(t, perms, InteractionEditSession+"/p-edit")
	require.Contains(t, perms, InteractionEditSession+"/p-write", "the edit session waits on two requests")
	require.NotEmpty(t, perms[InteractionDangerSession+"/p-danger"].Danger)
	require.Contains(t, perms, InteractionSubagentSession+"/p-sub")
	require.Equal(t, InteractionAskSession, batch.SessionID)
	require.Len(t, batch.Questions, 3)
	require.NoError(t, batch.Validate())
}

func TestFakeQuestionAnswerNotifies(t *testing.T) {
	t.Parallel()
	f := NewFake()
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	events := f.SubscribeEvents(ctx)
	f.Emit(pubsub.Event[question.Request]{Type: pubsub.CreatedEvent, Payload: question.Request{ID: "b1", SessionID: "s1"}})
	<-events
	require.True(t, f.QuestionAnswer("b1", nil))
	n, ok := (<-events).(pubsub.Event[question.Notification])
	require.True(t, ok)
	require.Equal(t, question.Notification{BatchID: "b1", SessionID: "s1"}, n.Payload)

	f.Emit(pubsub.Event[question.Request]{Type: pubsub.CreatedEvent, Payload: question.Request{ID: "b2", SessionID: "s1"}})
	<-events
	require.True(t, f.QuestionCancel("b2"))
	n, ok = (<-events).(pubsub.Event[question.Notification])
	require.True(t, ok)
	require.Equal(t, "b2", n.Payload.BatchID)
}

func TestInteractionShellStreamsAndPersists(t *testing.T) {
	t.Parallel()
	f := NewFake()
	SeedInteractions(f, interactionClock)
	var streamed strings.Builder
	rsp, err := f.AgentRunShellCommand(t.Context(), InteractionApproveSession, "echo hi", 80, func(chunk string) {
		streamed.WriteString(chunk)
	}, false)
	require.NoError(t, err)
	require.Equal(t, 0, rsp.ExitCode)
	require.Equal(t, "ran echo hi\nok\n", streamed.String())
	msgs, err := f.ListMessages(t.Context(), InteractionApproveSession)
	require.NoError(t, err)
	require.Equal(t, message.ShellCommand{Command: "echo hi", Output: "ran echo hi\nok\n", ExitCode: 0}, msgs[len(msgs)-1].Parts[0])

	ctx, cancel := context.WithCancel(t.Context())
	time.AfterFunc(150*time.Millisecond, cancel)
	_, err = f.AgentRunShellCommand(ctx, InteractionApproveSession, "slow loop", 80, func(string) {}, false)
	require.ErrorIs(t, err, context.Canceled)
	msgs, err = f.ListMessages(t.Context(), InteractionApproveSession)
	require.NoError(t, err)
	require.Equal(t, 130, msgs[len(msgs)-1].Parts[0].(message.ShellCommand).ExitCode)
}
```

- [ ] **Step 2: Run them to verify they fail**

Run: `go test ./internal/web/webtest -run 'TestSeedInteractions|TestFakeQuestionAnswerNotifies|TestInteractionShell' -count=1`
Expected: FAIL to compile with `undefined: SeedInteractions`.

- [ ] **Step 3: Notify answered questions in the fake**

In `internal/web/webtest/fake.go`, add to the `Fake` struct beside
`decisions`:

```go
	// batchMu guards batchSessions, the session each published question
	// batch belongs to, so an answer can publish the notification the
	// real question service does. It is its own lock: Emit runs from
	// callers that may hold mu.
	batchMu       sync.Mutex
	batchSessions map[string]string
```

initialise `batchSessions: make(map[string]string),` in `NewFake`, and
open `Emit` with:

```go
	if q, ok := ev.(pubsub.Event[question.Request]); ok {
		f.batchMu.Lock()
		f.batchSessions[q.Payload.ID] = q.Payload.SessionID
		f.batchMu.Unlock()
	}
```

Add:

```go
// notifyQuestion publishes the resolution of a batch the fake published,
// as question.Service does on an answer or a cancel.
func (f *Fake) notifyQuestion(batchID string) {
	f.batchMu.Lock()
	sessionID, ok := f.batchSessions[batchID]
	delete(f.batchSessions, batchID)
	f.batchMu.Unlock()
	if !ok {
		return
	}
	f.Emit(pubsub.Event[question.Notification]{Type: pubsub.UpdatedEvent, Payload: question.Notification{
		BatchID: batchID, SessionID: sessionID,
	}})
}
```

In `QuestionAnswer`, after the `select` that hands the answers over:

```go
	f.notifyQuestion(batchID)
	return true
```

and `QuestionCancel` becomes:

```go
func (f *Fake) QuestionCancel(batchID string) bool {
	f.record("QuestionCancel:" + batchID)
	if !f.Resolve {
		return false
	}
	f.notifyQuestion(batchID)
	return true
}
```

(`Scripted` still publishes its own notification after an answer; the
second one finds nothing pending and changes nothing.)

- [ ] **Step 4: Factor the sign-in seams out of `SeedM4`**

In `internal/web/webtest/seed_m4.go`:

```go
// SignInSeams answers the scripted sign-in seams and puts their catalog in
// the fake. done releases a flow still waiting when webfake shuts down.
func SignInSeams(f *Fake, done <-chan struct{}) M4Seams {
	known := m4Providers()
	f.SetCatalog(known)
	return M4Seams{
		KnownProviders: func(*config.Config) ([]catwalk.Provider, error) { return known, nil },
		TestAPIKey: func(_ context.Context, _ catwalk.Provider, key string, _ config.VariableResolver) error {
			if key == "sk-valid" {
				return nil
			}
			return errors.New("the provider did not accept this key")
		},
		SignInFlow: func(providerID string) (signin.Flow, error) {
			return m4Flow(providerID, done), nil
		},
	}
}

// SeedM4 adds what the M4b browser surfaces show: the M3 seeds and the
// sign-in seams. clock dates the seeded sessions.
func SeedM4(f *Fake, done <-chan struct{}, clock time.Time) (M4Seams, error) {
	if err := SeedM3(f, clock); err != nil {
		return M4Seams{}, err
	}
	return SignInSeams(f, done), nil
}
```

- [ ] **Step 5: Write the interactions seed**

`internal/web/webtest/seed_interactions.go`:

```go
package webtest

import (
	"context"
	"strings"
	"time"

	"github.com/charmbracelet/crush/internal/agent/notify"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/permission"
	"github.com/charmbracelet/crush/internal/proto"
	"github.com/charmbracelet/crush/internal/pubsub"
	"github.com/charmbracelet/crush/internal/question"
	"github.com/charmbracelet/crush/internal/session"
)

// The sessions the M4 interactions scenario opens, each waiting for one
// kind of request.
const (
	InteractionApproveSession  = "s-approve"
	InteractionEditSession     = "s-edit"
	InteractionDangerSession   = "s-danger"
	InteractionAskSession      = "s-ask"
	InteractionDelegateSession = "s-delegate"
	InteractionSubagentSession = "a-delegate$$tc-delegate"
	InteractionLaterSession    = "s-later"
)

// shellStep paces the scripted shell's output, so a spec sees it stream.
const shellStep = 50 * time.Millisecond

// SeedInteractions adds the M4 sessions and the scripted shell. The
// requests are published by PlayInteractions once the gateway runs: the
// gateway's pending store is built from events, not from the fake.
func SeedInteractions(f *Fake, clock time.Time) {
	at := clock.Unix()
	for i, s := range []session.Session{
		{ID: InteractionApproveSession, Title: "Approve a command"},
		{ID: InteractionEditSession, Title: "Review an edit"},
		{ID: InteractionDangerSession, Title: "Run a risky command"},
		{ID: InteractionAskSession, Title: "Answer questions"},
		{ID: InteractionDelegateSession, Title: "Delegate the lexer"},
		{ID: InteractionLaterSession, Title: "Approve later"},
	} {
		s.CreatedAt = at
		s.UpdatedAt = at + int64(10+i)
		f.AddSession(s)
	}
	f.AddSession(session.Session{
		ID: InteractionSubagentSession, ParentSessionID: InteractionDelegateSession,
		Title: "Map the lexer", CreatedAt: at, UpdatedAt: at,
	})
	f.OnShell = interactionShell(f)
}

func (f *Fake) askPermission(req permission.PermissionRequest) {
	f.Emit(pubsub.Event[permission.PermissionRequest]{Type: pubsub.CreatedEvent, Payload: req})
}

// PlayInteractions publishes every seeded request: a command, two file
// writes in one session, a flagged command, a subagent's command and a
// three-question batch.
func PlayInteractions(f *Fake) {
	wd := f.WorkingDir()
	f.askPermission(permission.PermissionRequest{
		ID: "p-approve", SessionID: InteractionApproveSession, ToolCallID: "tc-approve",
		ToolName: "bash", Description: "Run the test suite", Action: "execute", Path: wd,
		Params: map[string]any{"command": "go test ./...", "working_dir": wd},
	})
	f.askPermission(permission.PermissionRequest{
		ID: "p-edit", SessionID: InteractionEditSession, ToolCallID: "tc-edit",
		ToolName: "edit", Description: "Return an error from Parse", Action: "write",
		Path: "internal/parser/parser.go",
		Params: map[string]any{
			"file_path":   "internal/parser/parser.go",
			"old_content": "package parser\n\nfunc Parse() {}\n",
			"new_content": "package parser\n\nfunc Parse() error {\n\treturn nil\n}\n",
		},
	})
	f.askPermission(permission.PermissionRequest{
		ID: "p-write", SessionID: InteractionEditSession, ToolCallID: "tc-write",
		ToolName: "write", Description: "Add the parser test", Action: "write",
		Path:   "internal/parser/parser_test.go",
		Params: map[string]any{"file_path": "internal/parser/parser_test.go", "new_content": "package parser\n"},
	})
	f.askPermission(permission.PermissionRequest{
		ID: "p-danger", SessionID: InteractionDangerSession, ToolCallID: "tc-danger",
		ToolName: "bash", Description: "Clean the build", Action: "execute", Path: wd,
		Params: map[string]any{"command": "rm -rf ../build"},
		Danger: "Deletes files outside the working directory",
	})
	f.askPermission(permission.PermissionRequest{
		ID: "p-sub", SessionID: InteractionSubagentSession, ToolCallID: "tc-sub",
		ToolName: "bash", Description: "Vet the lexer", Action: "execute", Path: wd,
		Params: map[string]any{"command": "go vet ./internal/lexer"},
	})
	f.Emit(pubsub.Event[question.Request]{Type: pubsub.CreatedEvent, Payload: question.Request{
		ID: "q-ask", SessionID: InteractionAskSession, ToolCallID: "tc-ask",
		ConfirmTitle:       "Send the answers?",
		ConfirmDescription: "The agent plans the port with them.",
		Questions: []question.Question{
			{
				ID: "scope", Type: question.TypeMultiChoice, Label: "Scope",
				Text: "Which packages should the port cover?", Description: "Pick every package that moves.",
				Choices: []question.Choice{{ID: "lexer", Label: "lexer"}, {ID: "parser", Label: "parser"}, {ID: "printer", Label: "printer"}},
			},
			{
				ID: "tests", Type: question.TypeYesNo,
				Text: "Port the tests too?", Description: "The tests move with their package.",
			},
			{
				ID: "why", Type: question.TypeFreeText,
				Text: "What should the agent keep in mind?", Description: "Anything the plan should respect.",
			},
		},
	}})
}

// PlayLaterPermission publishes the request the "Approve later" session
// waits for; the spec decides when, after it has typed a draft there.
func PlayLaterPermission(f *Fake) {
	f.askPermission(permission.PermissionRequest{
		ID: "p-later", SessionID: InteractionLaterSession, ToolCallID: "tc-later",
		ToolName: "bash", Description: "List the build", Action: "execute", Path: f.WorkingDir(),
		Params: map[string]any{"command": "ls build"},
	})
}

// PlayReauth publishes the event a provider that refused its credential
// raises.
func PlayReauth(f *Fake) {
	f.Emit(pubsub.Event[notify.Notification]{Type: pubsub.CreatedEvent, Payload: notify.Notification{
		Type: notify.TypeReAuthenticate, ProviderID: "anthropic",
	}})
}

// interactionShell plays the workspace's shell: it streams two lines, or
// ticks until stopped for a command containing "slow", and persists the
// run as the user message AgentRunShellCommand writes, with the SIGINT
// code for a stopped run.
func interactionShell(f *Fake) func(context.Context, string, string, func(string), bool) (proto.ShellCommandResponse, error) {
	return func(ctx context.Context, sessionID, command string, onProgress func(string), _ bool) (proto.ShellCommandResponse, error) {
		var out strings.Builder
		emit := func(line string) {
			out.WriteString(line)
			if onProgress != nil {
				onProgress(line)
			}
		}
		var err error
		lines := []string{"ran " + command + "\n", "ok\n"}
		for i := 0; err == nil && (strings.Contains(command, "slow") || i < len(lines)); i++ {
			select {
			case <-ctx.Done():
				err = ctx.Err()
				continue
			case <-time.After(shellStep):
			}
			if strings.Contains(command, "slow") {
				emit("tick\n")
				continue
			}
			emit(lines[i])
		}
		code := 0
		if strings.HasPrefix(command, "false") {
			code = 1
		}
		persisted := code
		if err != nil {
			persisted = 130
		}
		now := time.Now().Unix()
		msg := message.Message{
			ID: f.nextID("sh"), SessionID: sessionID, Role: message.User, CreatedAt: now, UpdatedAt: now,
			Parts: []message.ContentPart{message.ShellCommand{Command: command, Output: out.String(), ExitCode: persisted}},
		}
		f.AddMessage(msg)
		f.Emit(pubsub.Event[message.Message]{Type: pubsub.CreatedEvent, Payload: msg})
		return proto.ShellCommandResponse{Output: out.String(), ExitCode: code}, err
	}
}
```

- [ ] **Step 6: Run the seed tests and the package**

Run: `gofumpt -w internal/web && go test ./internal/web/... -count=1 -race`
Expected: `ok` for `internal/web` and `internal/web/webtest`. A gateway
test that counted the events a question answer raises now sees one more
notification; it pins the old fake, not the gateway: update its count.

- [ ] **Step 7: Wire the scenario into webfake**

In `internal/web/cmd/webfake/main.go`, the scenario flags become:

```go
	scenario := os.Getenv("WEBFAKE_SCENARIO")
	// m4 is the interactions scenario: the m3 composer seeds plus every
	// request waiting at once. m4b keeps the old web mode's seeds.
	interactions := scenario == "m4"
	m3 := scenario == "m3" || interactions
	legacyM4 := scenario == "m4b"
	signIn := interactions || legacyM4
```

and the seed block between `defer close(signinDone)` and `if
os.Getenv("WEBFAKE_AGENT_STARTING") == "1"` becomes:

```go
	var seams webtest.M4Seams
	if legacyM4 {
		seams, err = webtest.SeedM4b(fake, signinDone, clock)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "webfake:", err)
		cleanup()
		os.Exit(1)
	}
	if legacyM4 {
		// WEBFAKE_DOCKER_MCP=0 exercises the unavailable Docker MCP state.
		opts.DockerMCPAvailable = func() bool {
			return os.Getenv("WEBFAKE_DOCKER_MCP") != "0" && seams.DockerMCPAvailable()
		}
		opts.OnAutomation = seams.Automation
	}
	if m3 {
		if err := webtest.SeedM3(fake, clock); err != nil {
			fmt.Fprintln(os.Stderr, "webfake:", err)
			cleanup()
			os.Exit(1)
		}
		if err := webtest.SeedComposer(fake, clock); err != nil {
			fmt.Fprintln(os.Stderr, "webfake:", err)
			cleanup()
			os.Exit(1)
		}
		fake.OnRun = webtest.ComposerRun(fake, webtest.Scripted(fake))
		opts.OnAutomation = fake.ComposerAutomation
	}
	if interactions {
		seams = webtest.SignInSeams(fake, signinDone)
		webtest.SeedInteractions(fake, clock)
	}
	if signIn {
		opts.KnownProviders = seams.KnownProviders
		opts.TestAPIKey = seams.TestAPIKey
		ms, ok := signinMS()
		if !ok {
			cleanup()
			os.Exit(1)
		}
		opts.SignInFlow = signInFlow(seams.SignInFlow, ms)
	}
	if m3 || legacyM4 {
		opts.LoadCommands = func(*config.Config) ([]commands.CustomCommand, error) {
			return webtest.M3Commands(), nil
		}
		opts.OnPlanHandoff = func(string, bool) { planRequests <- struct{}{} }
	}
```

After `web.Start`, the plan request loop runs under `if m3 || legacyM4`
(its body is unchanged), the secure prompt and AWS SSO players move from
`if m4` to `if signIn`, and the requests are published right after
them:

```go
	if interactions {
		webtest.PlayInteractions(fake)
		// The "Approve later" request waits for the spec's file, so it
		// lands on a page that already holds a draft there.
		if file := os.Getenv("WEBFAKE_M4_PERMISSION_ON_FILE"); file != "" {
			go func() {
				if waitForFile(runCtx, file) {
					webtest.PlayLaterPermission(fake)
				}
			}()
		}
		if os.Getenv("WEBFAKE_REAUTH") == "1" {
			time.AfterFunc(500*time.Millisecond, func() { webtest.PlayReauth(fake) })
		}
	}
```

Update the comment above `planRequests` to say the m3 and m4 scenarios
share the composer seeds and the plan handoff, and m4b keeps the old
web mode's seeds.

Run: `go build ./internal/web/cmd/webfake && go vet ./internal/web/...`
Expected: no output.

Run a smoke check of the scenario (it prints the launch URL and stays
up; stop it with Ctrl+C after the URL appears):

```bash
WEBFAKE_SCENARIO=m4 go run ./internal/web/cmd/webfake
```

Expected: one `http://127.0.0.1:…/#t=…` line on stdout and the dev hint
on stderr.

- [ ] **Step 8: Commit**

```bash
git add internal/web
git commit -m "test(web): add the webfake interactions scenario"
```

---
## Task 17: The Playwright interactions spec, the CSP listener, the axe scans and the spec's M4 notes

One browser spec drives every interaction against the webfake `m4`
scenario, each test on a fresh gateway (an answer changes what waits),
with the CSP listener as an automatic fixture so any refused inline
style, eval or image fails the test that caused it. The accessibility
spec scans each new surface in the light and the dark theme with no
rule exclusions. The spec document then records what M4 shipped and
what it leaves.

**Files:**
- Modify: `web/e2e/support/webfake.ts` (`StartOptions.scenario` gains
  `'m4'`, `StartOptions.env`, `StartOptions.laterOnFile`,
  `InteractionsWebfake`, the `launchInteractions` fixture)
- Create: `web/e2e/interactions.spec.ts`
- Modify: `web/e2e/accessibility.spec.ts`
- Modify: `docs/superpowers/specs/2026-11-27-web-ui-dsh-design.md`

**Interfaces:**
- Consumes: the webfake `m4` scenario and its env (Task 16); every
  surface of Tasks 6 to 15, by role and name.
- Produces (`web/e2e/support/webfake.ts`):
  - `interface InteractionsWebfake extends Webfake { pendingFile: string | null }`
  - fixture `launchInteractions: (options?: { env?: Record<string, string>; laterOnFile?: boolean }) => Promise<InteractionsWebfake>`
    (test-scoped; every gateway it started stops when the test ends)

- [ ] **Step 1: Teach the fixture the scenario**

In `web/e2e/support/webfake.ts`:

```ts
// InteractionsWebfake is an m4 fake; pendingFile is the file that releases
// the "Approve later" request, when the test asked for one.
export interface InteractionsWebfake extends Webfake {
  pendingFile: string | null
}

export interface LaunchOptions {
  env?: Record<string, string>
  laterOnFile?: boolean
}
```

`StartOptions` gains:

```ts
  // scenario picks the seed; m1 is the default the shell specs use, m4 the
  // interactions scenario.
  scenario?: 'm1' | 'm2' | 'm3' | 'm4'
  // env adds webfake variables, such as WEBFAKE_SECURE_PROMPT.
  env?: Record<string, string>
  // laterOnFile holds the m4 "Approve later" request until the spec
  // writes the file.
  laterOnFile?: boolean
```

In `startWebfake`, `waits` includes `options.laterOnFile === true`, the
environment spreads `...(options.env ?? {})` after `WEBFAKE_PROJECT_DIR`,
and the file goes to its own variable:

```ts
  if (pendingFile !== null) {
    if (options.laterOnFile) {
      env.WEBFAKE_M4_PERMISSION_ON_FILE = pendingFile
    } else if (options.streamOnFile) {
      env.WEBFAKE_M2_STREAM_ON_FILE = pendingFile
    } else {
      env.WEBFAKE_M1_PENDING_ON_FILE = pendingFile
    }
  }
```

and the test fixtures gain (add
`launchInteractions: (options?: LaunchOptions) => Promise<InteractionsWebfake>`
to the first type argument of `base.extend`):

```ts
  // launchInteractions starts m4 gateways for one test: a secure prompt, a
  // sign-in or an answer changes what waits, so no two tests share one.
  launchInteractions: async ({}, use) => {
    const running: RunningWebfake[] = []
    await use(async (options: LaunchOptions = {}) => {
      const fake = await startWebfake({ scenario: 'm4', env: options.env, laterOnFile: options.laterOnFile })
      running.push(fake)
      return { ...fake.app, pendingFile: fake.pendingFile }
    })
    for (const fake of running) {
      await fake.stop()
    }
  },
```

- [ ] **Step 2: Write the spec**

`web/e2e/interactions.spec.ts`:

```ts
import { writeFileSync } from 'node:fs'

import type { Locator, Page } from '@playwright/test'

import { expect, test as base } from './support/webfake'

// The CSP listener runs before the page's own scripts; a refused inline
// style, eval or image in any interaction surface fails the test.
const test = base.extend<{ csp: string[] }>({
  csp: [
    async ({ page }, use) => {
      const violations: string[] = []
      page.on('console', (message) => {
        if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) {
          violations.push(message.text())
        }
      })
      await page.addInitScript(() => {
        window.addEventListener('securitypolicyviolation', (event) => {
          const blocked = event.blockedURI === '' ? 'inline' : event.blockedURI
          console.error(`Content Security Policy: ${event.violatedDirective} blocked ${blocked}`)
        })
      })
      await use(violations)
      expect(violations, 'an interaction broke the content security policy').toEqual([])
    },
    { auto: true },
  ],
})

async function openSession(page: Page, title: string): Promise<void> {
  await page.getByRole('navigation', { name: 'Sessions' }).getByText(title, { exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
}

function editor(page: Page): Locator {
  return page.getByRole('textbox', { name: 'Message' })
}

function toasts(page: Page): Locator {
  return page.getByRole('region', { name: 'Notifications' })
}

// pageHolds reports whether a secret survived anywhere the page keeps
// text: the DOM and both storages.
async function pageHolds(page: Page, secret: string): Promise<boolean> {
  const content = await page.content()
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))
  return content.includes(secret) || stored.includes(secret)
}

test.describe('approval card', () => {
  test('approves a command with Enter and gives the composer back', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Approve a command')
    const card = page.getByRole('region', { name: 'Allow Bash to execute?' })
    await expect(card).toContainText('$ go test ./...')
    await expect(card).toContainText('Run the test suite')
    await expect(editor(page)).toBeHidden()
    await card.focus()
    await page.keyboard.press('Enter')
    await expect(card).toBeHidden()
    await expect(editor(page)).toBeVisible()
  })

  test('a card keeps the draft and the file, and the undo history', async ({ page, launchInteractions }) => {
    const app = await launchInteractions({ laterOnFile: true })
    await page.goto(app.launchUrl)
    await openSession(page, 'Approve later')
    await editor(page).click()
    await page.keyboard.type('keep this thought')
    await page.getByLabel('Attach files').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('notes') })
    await expect(page.getByRole('button', { name: 'Remove notes.txt' })).toBeVisible()
    writeFileSync(app.pendingFile ?? '', 'open')
    const card = page.getByRole('region', { name: 'Allow Bash to execute?' })
    await expect(card).toBeFocused()
    await expect(editor(page)).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(card).toBeHidden()
    await expect(editor(page)).toBeFocused()
    await expect(editor(page)).toHaveText('keep this thought')
    await expect(page.getByRole('button', { name: 'Remove notes.txt' })).toBeVisible()
    await page.keyboard.press('Control+z')
    await expect(editor(page)).not.toHaveText('keep this thought')
  })

  test('denies a flagged command on Enter', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Run a risky command')
    const card = page.getByRole('region', { name: 'Allow Bash to execute?' })
    await expect(card).toContainText('Potentially dangerous: Deletes files outside the working directory')
    await expect(card).toContainText('Enter or Escape denies')
    await card.focus()
    await page.keyboard.press('Enter')
    await expect(card).toBeHidden()
  })

  test('shows an edit as a diff and walks the requests behind it', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Review an edit')
    const edit = page.getByRole('region', { name: 'Allow Edit to write?' })
    await expect(edit).toContainText('Waiting for approval · 1 of 2')
    await expect(edit.locator('[data-kind="add"]').first()).toBeVisible()
    await edit.getByRole('button', { name: 'Allow for session' }).click()
    await expect(page.getByRole('region', { name: 'Allow Write to write?' })).toBeVisible()
  })

  test("shows a subagent's request on its parent", async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Delegate the lexer')
    await expect(page.getByText('A subagent is waiting for approval')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Allow Bash to execute?' })).toContainText('go vet ./internal/lexer')
  })

  test('approves a request the agent raises mid-run', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    await editor(page).click()
    await page.keyboard.type('run the permission check')
    await page.keyboard.press('Enter')
    const card = page.getByRole('region', { name: 'Allow Bash to execute?' })
    await card.getByRole('button', { name: 'Allow', exact: true }).click()
    await expect(page.getByTestId('conversation-log')).toContainText('Permission granted, continuing.')
  })
})

test.describe('question card', () => {
  test('answers a batch and confirms it', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Answer questions')
    const card = page.getByRole('region', { name: 'Which packages should the port cover?' })
    await card.getByRole('checkbox', { name: 'lexer' }).check()
    await card.getByRole('checkbox', { name: 'parser' }).check()
    await card.getByRole('button', { name: 'Next' }).click()
    await page.getByRole('radio', { name: 'Yes' }).check()
    await page.getByRole('button', { name: 'Next' }).click()
    await page.getByRole('textbox', { name: 'Your answer' }).fill('Keep the public API')
    await page.keyboard.press('Enter')
    const confirm = page.getByRole('region', { name: 'Send the answers?' })
    await expect(confirm).toContainText('lexer, parser')
    await confirm.getByRole('button', { name: 'Submit' }).click()
    await expect(confirm).toBeHidden()
    await expect(editor(page)).toBeVisible()
  })

  test('answers a question the agent asks mid-run', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    await editor(page).click()
    await page.keyboard.type('ask me a question')
    await page.keyboard.press('Enter')
    const card = page.getByRole('region', { name: 'Which theme should the hologram use?' })
    await card.getByRole('radio', { name: 'Magenta' }).check()
    await card.getByRole('button', { name: 'Submit' }).click()
    await expect(page.getByTestId('conversation-log')).toContainText('You chose magenta.')
  })
})

test.describe('secure prompts', () => {
  test('unlocks a GPG key and leaves no trace of the passphrase', async ({ page, launchInteractions }) => {
    const app = await launchInteractions({ env: { WEBFAKE_SECURE_PROMPT: 'pinentry' } })
    await page.goto(app.launchUrl)
    const dialog = page.getByRole('dialog', { name: 'GPG passphrase' })
    await expect(dialog).toBeVisible()
    await expect(page.getByLabel('Passphrase')).toBeFocused()
    await page.keyboard.type('hunter2-secret')
    await page.keyboard.press('Enter')
    await expect(dialog).toBeHidden()
    expect(await pageHolds(page, 'hunter2-secret')).toBe(false)
  })

  test('answers an SSH host confirmation', async ({ page, launchInteractions }) => {
    const app = await launchInteractions({ env: { WEBFAKE_SECURE_PROMPT: 'confirm' } })
    await page.goto(app.launchUrl)
    // sshaskpass.Describe rewrites OpenSSH's raw text into its own copy, so
    // the dialog is found by its role and its answer, not by the wording.
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('textbox')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Yes' }).click()
    await expect(dialog).toBeHidden()
  })

  test('shows a security key touch as a notice', async ({ page, launchInteractions }) => {
    const app = await launchInteractions({ env: { WEBFAKE_SECURE_PROMPT: 'touch' } })
    await page.goto(app.launchUrl)
    await expect(toasts(page)).toContainText('Touch your security key to continue.')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    // The notice has no control: only the key answers it.
    const notice = page.locator('[data-notice="touch"]')
    await expect(notice).toBeVisible()
    await expect(notice.getByRole('button')).toHaveCount(0)
  })
})

test.describe('sign-in', () => {
  async function openSignIn(page: Page) {
    await page.getByRole('button', { name: /^Model:/ }).click()
    await page.getByRole('button', { name: 'Sign in to a provider…' }).click()
    await expect(page.getByRole('dialog', { name: 'Sign in to a provider' })).toBeVisible()
  }

  test('signs in with an API key and keeps no copy of it', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    await openSignIn(page)
    await page.getByRole('button', { name: /^Anthropic/ }).click()
    await page.getByLabel('API key').fill('sk-bad-key')
    await page.keyboard.press('Enter')
    await expect(page.getByLabel('API key')).toHaveAccessibleDescription('The provider did not accept this key.')
    await page.getByLabel('API key').fill('sk-valid')
    await page.keyboard.press('Enter')
    await expect(toasts(page)).toContainText('Signed in to Anthropic.')
    expect(await pageHolds(page, 'sk-bad-key')).toBe(false)
    expect(await pageHolds(page, 'sk-valid')).toBe(false)
  })

  test('runs a device code flow to the end', async ({ page, launchInteractions }) => {
    const app = await launchInteractions({ env: { WEBFAKE_SIGNIN_MS: '1500' } })
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    await openSignIn(page)
    await page.getByRole('button', { name: /^GitHub Copilot/ }).click()
    await expect(page.getByText('WDJB-MJHT')).toBeVisible()
    const link = page.getByRole('link', { name: 'Open github.com' })
    await expect(link).toHaveAttribute('href', 'https://github.com/login/device')
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    await expect(toasts(page)).toContainText('Signed in to GitHub Copilot.')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('takes a code pasted back from the provider page', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    await openSignIn(page)
    await page.getByRole('button', { name: /^xAI/ }).click()
    await expect(page.getByRole('link', { name: 'Open the sign-in page' })).toBeVisible()
    await page.getByLabel('Code from the page').fill('good-code')
    await page.keyboard.press('Enter')
    await expect(toasts(page)).toContainText('Signed in to Grok.')
    expect(await pageHolds(page, 'good-code')).toBe(false)
  })

  test('offers to sign in again when a provider asks', async ({ page, launchInteractions }) => {
    const app = await launchInteractions({ env: { WEBFAKE_REAUTH: '1' } })
    await page.goto(app.launchUrl)
    await expect(toasts(page)).toContainText('anthropic asked you to sign in again.')
    await toasts(page).getByRole('button', { name: 'Sign in' }).click()
    await expect(page.getByRole('heading', { name: 'Sign in to Anthropic' })).toBeVisible()
  })

  test('follows an AWS SSO refresh', async ({ page, launchInteractions }) => {
    const app = await launchInteractions({ env: { WEBFAKE_AWS_SSO: '1' } })
    await page.goto(app.launchUrl)
    const card = page.getByRole('region', { name: 'Refreshing AWS credentials' })
    await expect(card).toContainText('aws sso login --profile dev')
    await expect(card.getByRole('link', { name: 'Open the AWS sign-in page' })).toHaveAttribute(
      'href',
      'https://device.sso.us-east-1.amazonaws.com/?user_code=ABCD',
    )
  })
})

test.describe('shell prefix', () => {
  test('runs a ! command and keeps its output in the log', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    await editor(page).click()
    await page.keyboard.type('!echo hi')
    await expect(page.getByText('Shell', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Run' })).toBeEnabled()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('conversation-log')).toContainText('ran echo hi')
    await expect(editor(page)).toHaveText('')
  })

  test('stops a long command from its live card', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    await editor(page).click()
    await page.keyboard.type('!slow loop')
    await page.keyboard.press('Enter')
    const live = page.getByRole('region', { name: 'Shell command' })
    await expect(live).toContainText('tick')
    await live.getByRole('button', { name: 'Stop the command' }).click()
    await expect(live).toBeHidden()
    await expect(page.getByTestId('conversation-log')).toContainText('tick')
  })
})
```

- [ ] **Step 3: Scan the new surfaces with axe**

Append to `web/e2e/accessibility.spec.ts` (it already defines
`seriousViolations`, `watchCsp` and `darkTheme`):

```ts
// Each new surface is scanned in both themes, with no rule exclusions.
// The theme switches first: a modal makes the banner's select inert.
for (const theme of ['light', 'dark'] as const) {
  test(`the approval card has no serious violations (${theme})`, async ({ page, launchInteractions }) => {
    const violations = await watchCsp(page)
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    if (theme === 'dark') {
      await darkTheme(page)
    }
    await page.getByRole('navigation', { name: 'Sessions' }).getByText('Review an edit', { exact: true }).click()
    await expect(page.locator('[data-kind="add"]').first()).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])
    expect(violations).toEqual([])
  })

  test(`the question card has no serious violations (${theme})`, async ({ page, launchInteractions }) => {
    const violations = await watchCsp(page)
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    if (theme === 'dark') {
      await darkTheme(page)
    }
    await page.getByRole('navigation', { name: 'Sessions' }).getByText('Answer questions', { exact: true }).click()
    await page.getByRole('checkbox', { name: 'lexer' }).check()
    expect(await seriousViolations(page)).toEqual([])
    expect(violations).toEqual([])
  })

  test(`the secure prompt has no serious violations (${theme})`, async ({ page, launchInteractions }) => {
    const violations = await watchCsp(page)
    const app = await launchInteractions({ env: { WEBFAKE_SECURE_PROMPT: 'pin', WEBFAKE_PROMPT_AFTER_MS: '1500' } })
    await page.goto(app.launchUrl)
    if (theme === 'dark') {
      await darkTheme(page)
    }
    await expect(page.getByRole('dialog', { name: 'Security key PIN' })).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])
    expect(violations).toEqual([])
  })

  test(`the sign-in dialog has no serious violations (${theme})`, async ({ page, launchInteractions }) => {
    const violations = await watchCsp(page)
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    if (theme === 'dark') {
      await darkTheme(page)
    }
    await page.getByRole('navigation', { name: 'Sessions' }).getByText('Compose a prompt', { exact: true }).click()
    await page.getByRole('button', { name: /^Model:/ }).click()
    await page.getByRole('button', { name: 'Sign in to a provider…' }).click()
    await page.getByRole('button', { name: /^GitHub Copilot/ }).click()
    await expect(page.getByText('WDJB-MJHT')).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])
    expect(violations).toEqual([])
  })
}
```

(The secure prompt waits 1.5 s, `WEBFAKE_PROMPT_AFTER_MS`, so the theme
switch happens before the modal makes the banner inert.)

- [ ] **Step 4: Run the browser suite**

Run: `cd web && npm run build && LD_LIBRARY_PATH=/tmp/alsa-stub npx playwright test e2e/interactions.spec.ts e2e/accessibility.spec.ts; cd ..`
Expected: every test passes. A serious axe violation names its rule and
target: fix the component (a name, a role, an ink), never the scan. Run
the same command a second time to catch an order-dependent pass.

Run: `cd web && LD_LIBRARY_PATH=/tmp/alsa-stub npm run e2e; cd ..`
Expected: the shell, chat, composer, interactions and accessibility
specs all pass.

- [ ] **Step 5: Commit the specs**

```bash
git add web/e2e
git commit -m "test(web): cover the interactions in the browser"
```

- [ ] **Step 6: Record M4 in the spec**

In `docs/superpowers/specs/2026-11-27-web-ui-dsh-design.md`:

In "Stream model", the permission and question bullet gains, after "…not
in a frame header.":

```markdown
  A request a subagent raised names the subagent's session in
  `session_id` and its top-level session in `root_session_id`; the
  top-level session's status counts it, and the tab shows the card there.
```

In "Composer", replace the first bullet's last sentence ("The `!` shell
prefix is deferred to M4 with the interaction cards.") with:

```markdown
  A draft that starts with `!` is a shell command, the TUI's bang mode:
  the composer shows a Shell badge and a Run button, a mention gives its
  path, a file or a skill is refused, and the run streams in a live card
  above the composer until its persisted row lands in the log.
```

and replace "M4's interaction cards hide the composer, not unmount it, so
a draft and its attachments stay while a card is open." with:

```markdown
- An approval or question card hides the composer with a class, never an
  unmount, so its draft, chips, attachments and undo history stay. A card
  that arrives while the focus is in the composer takes it; one that
  arrives while the person is elsewhere raises an info toast.
```

After "Known limitations (M3)", add:

```markdown
### Known limitations (M4)

- A question card offers no per-choice notes (the TUI's Alt+N); the
  answer model carries them, the card sends none.
- The approval card answers Enter, Escape and its buttons; the TUI's
  letter keys (A, S, D) and its diff layout toggle are not offered.
- Question answers in progress live in the tab's memory: a reload starts
  the batch over.
- A security key touch is answered by the key only; the tab shows a
  notice it cannot dismiss.
- Sign-in never switches the model, and one OAuth flow runs per Crush:
  starting one in a tab cancels the flow another tab was showing.
- A shell command another tab started streams without its command line
  until its persisted row lands.
- A re-authentication request is a toast with a Sign in action, not a
  dialog that opens by itself as in the TUI.
```

```bash
git add docs/superpowers/specs/2026-11-27-web-ui-dsh-design.md
git commit -m "docs: record the web UI M4 behaviour in the spec"
```

---
## Task 18: Whole-branch verification

No commit: this task either passes or sends the work back to the task
that broke it. Run it on `crush/web-ui-m4` after Task 17, from a clean
tree (`git status --porcelain` prints nothing).

**Files:** none.

**Interfaces:**
- Consumes: every task above.
- Produces: a verified M4, the baseline M5 builds on.

- [ ] **Step 1: Run the Go side**

```bash
export PATH="$HOME/.local/bin:$PATH"
go build ./...
go test ./internal/web/... ./internal/wire/... -count=1 -race
go test ./internal/web -run 'TestEveryRouteRequiresTheToken|TestStateChangingRequestsNeedAnOrigin|TestStaticServedWithoutAuthAndHeaders|TestGoldenCoversEveryFrameType|TestFrameGolden|TestSubagentPermissionNamesItsTopLevelSession|TestSubagentQuestionNamesItsTopLevelSession|TestSummarizeFailureNamesTheCompaction' -count=1 -v
go test ./internal/web/... -count=5
go vet ./...
gofumpt -l . | tee /tmp/gofumpt-m4.txt
test ! -s /tmp/gofumpt-m4.txt
task lint
./scripts/check_log_capitalization.sh
```

Expected: the build prints nothing; every package reports `ok`, five
times over for the repeated run (the M3 ledger saw one unreproduced
`internal/web` failure; a repeat here is a real flake to chase, not to
rerun away); the named tests each print `--- PASS` (no route was added,
so the registry walk covers exactly the M3 set and the CSP is
unchanged); `go vet` and `gofumpt -l` are quiet; `task lint` and the log
check exit 0.

- [ ] **Step 2: Run the frontend side**

```bash
cd web
npm ci
npm run typecheck
npm test
npm run build
npm run budget
cd ..
git diff --exit-code -- internal/web/dist
test -z "$(git status --porcelain --untracked-files=all -- internal/web/dist)"
```

Expected: typecheck quiet; every test passing; the budget printing
`Shiki: lazy`, `KaTeX: lazy`, `Composer extras: lazy` and
`Trigger menu: lazy` with first paint under 600 KiB (record the figure
against M3's 228.7 KiB in the PR description); the committed build
matching a fresh one byte for byte.

- [ ] **Step 3: Run the browser suite twice**

```bash
cd web && LD_LIBRARY_PATH=/tmp/alsa-stub npm run e2e && LD_LIBRARY_PATH=/tmp/alsa-stub npm run e2e && cd ..
```

Expected: the shell, chat, composer, interactions and accessibility
specs pass both times.

- [ ] **Step 4: Check the global rules hold in the source**

```bash
grep -rnE 'dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML' web/src --include=*.ts --include=*.tsx | grep -v '\.test\.' || echo "no HTML injection"
grep -rnE "new Function|\beval\(" web/src || echo "no eval"
grep -rnE "style=\{\{" web/src --include=*.tsx | grep -v 'conversation/Conversation.tsx' || echo "inline style only for virtualizer geometry"
grep -rnE "localStorage|sessionStorage" web/src/interactions || echo "the interactions store nothing"
grep -rn 'type="password"' web/src/interactions
grep -rnE "useState<string>|useState\(''\)" web/src/interactions/SecurePromptDialog.tsx web/src/interactions/signin/KeyForm.tsx web/src/interactions/signin/OAuthFlow.tsx || echo "no secret in React state"
grep -rnE 'role="(alert|status)"|aria-live' web/src --include=*.tsx | grep -v '\.test\.'
grep -rln "4b399c39a6d1479cd84ca591b4d7c88e24d38a96" web/src | sort
grep -n "interactions/" web/THIRD_PARTY_NOTICES.md
grep -rn "from '../composer/editor/extras'\|from './triggers/TriggerMenu'" web/src/interactions || echo "no lazy module pulled into the interactions"
```

Expected: the six echoes; `type="password"` in
`SecurePromptDialog.tsx` and `signin/KeyForm.tsx` only; the live-region
list names the files it named at the M3 merge (`app/Toaster.tsx`,
`conversation/ReplyStatus.tsx`, `chat/CopyButton.tsx`,
`conversation/EndOfTurn.tsx`, plus the pre-M3 alerts in
`sidebar/Sidebar.tsx` and `conversation/Conversation.tsx`) and nothing
under `web/src/interactions`; the DSH-pinned list now also names
`interactions/ApprovalCard.module.css` and
`interactions/QuestionCard.module.css`, both listed in
`web/THIRD_PARTY_NOTICES.md`.

- [ ] **Step 5: Check the milestone by hand**

Run `go run . --web` in a real session and confirm, in the tab:

1. A prompt that makes the agent run `bash` (ask, not yolo) shows the
   approval card in the browser while the TUI shows its dialog; Allow in
   the browser closes both; a second request answered in the TUI closes
   the browser's card.
2. A flagged command (the TUI marks it "Potentially dangerous") is
   denied by Enter in the browser.
3. An edit request shows its diff; Allow for session lets the next edit
   of the session through without a card.
4. A subagent that needs a permission marks its parent's sidebar row
   waiting, and the card shows on the parent.
5. An `ask` tool batch shows the question card; answering in the
   browser lets the agent continue with the answers; Escape dismisses a
   batch and the agent reports it cancelled.
6. With a draft and an attached file in the composer, a card arriving
   hides the composer, and its going brings both back with the caret
   in place; Ctrl+Z still undoes the last typing.
7. A `git commit -S` the agent runs (integrated pinentry) opens the GPG
   dialog; the right passphrase signs, a wrong one shows the retry line;
   the passphrase is nowhere in the page source afterwards.
8. An `ssh` to a new host shows the confirmation; a security key touch
   shows the notice and leaves with the touch.
9. Sign-in: an API key for a provider you do not use is refused with the
   provider's sentence; a Copilot or Hyper device code completes in the
   provider's page and the toast says signed in; the TUI's model list
   shows the provider afterwards.
10. `!ls` runs in the working directory, streams, and stays in the log;
    `!sleep 30` stops from the live card with exit 130 in the log.
11. Light and dark themes keep the cards, the dialogs and the notices
    legible; the console shows no CSP report; a screen reader hears the
    card arrive (focus or toast) and the dialog's title on open.

---

### M3 carries: disposition

The M3 ledger's deferred minors that name M4, and the ones this plan
touches:

- **A run that never settles locks the session** (Task 11 of M3):
  planned, Task 3 (deadlines on every composer request).
- **A compaction's `agent_starting` reads as a prompt failure** (Task 17
  of M3): planned, Task 2 (`summarize_starting`).
- **The session error model** (Task 6 of M3): planned in part, Task 2 —
  global and background errors no longer take the slot of the session on
  screen. Still deferred: a watched subagent's error shares that slot
  (a child's refusal can replace the parent's inline row), because the
  agent rows read it from there; M6's session panel is where child
  errors get their own home.
- **With the trigger menu open, Tab and Shift+Tab pick a row** (Task 19
  of M3): still deferred. Escape is the documented way out of the menu,
  the TUI's completions behave the same, and nothing in M4 changes the
  composer's keys; M6's shortcuts reference documents it.
- **A session stuck at running keeps the plan card hidden** (Task 16 of
  M3): still deferred; the gateway's bounded settle chain already
  corrects a missed busy flag, and Task 3's deadlines free the tab's own
  guard, not the session's status.
- The `!` shell prefix and the hide-not-unmount rule (M3 rulings):
  planned, Tasks 8, 14 and 15.

Every other deferred M3 minor (chip kind announcement, cross-tab draft
sync, the `remainderAfter` prefix match, the `wordMove` flag, the
webfake temp-root test, the 2xx non-JSON prompt body) is untouched by M4
and stays deferred.

### Decisions this plan made that the brief did not

- **The gateway resolves a subagent's request to its top-level session**
  (`root_session_id`, counted in the parent's status), instead of the tab
  mapping children through `agent_runs`. Cost if wrong: one `GetSession`
  walk per asking session and a field only web frames carry; a client
  that ignores it shows nothing new.
- **A request whose session no row lists shows on every view**, so it is
  always answerable. Cost if wrong: a title-session or hidden request can
  appear over an unrelated session's composer.
- **No new live region.** A card takes the focus when the composer held
  it and otherwise raises an info toast; dialog refusals re-focus their
  field. Cost if wrong: a screen-reader user away from the composer hears
  a toast and must find the card.
- **Enter denies a flagged request** (the TUI starts on Deny for one),
  narrowing the spec's "Enter approves". Cost if wrong: a person who
  meant to approve presses Allow explicitly.
- **Buttons use `aria-disabled` while an answer is in flight**, per the
  M3 picker ruling, so the focus never drops to the body. Cost if wrong:
  none visible; a click is ignored rather than refused.
- **No letter shortcuts, no per-choice notes, no diff layout toggle**
  (TUI features), recorded as M4 limitations. Cost if wrong: TUI users
  miss A/S/D and Alt+N in the browser.
- **Question progress lives in memory, per batch**, never in storage.
  Cost if wrong: a reload starts a half-answered batch over.
- **Skip sends the question id alone**, and a batch may be submitted with
  skipped questions. Cost if wrong: the agent gets an empty answer where
  it expected one and asks again.
- **The secure prompt and the sign-in dialog are modal over an inert
  shell; the toasts stay outside it, and the modal sits under them.**
  Cost if wrong: a toast can cover a corner of a dialog on a small
  screen.
- **A security key touch is a notice, not a dialog**, because no tab can
  answer or dismiss it. Cost if wrong: it is easier to overlook (the
  toast announces it).
- **Closing the sign-in dialog cancels a waiting OAuth flow** (TUI
  parity), and opening it resumes a waiting one. Cost if wrong: an
  accidental Escape restarts the flow.
- **Sign-in never switches the model**; the route's `model` argument is
  not used. Cost if wrong: after signing in the person picks the model
  in the picker.
- **Re-authentication is an error toast with a Sign in action**, not a
  dialog that opens by itself. Cost if wrong: it is easier to miss than
  the TUI's dialog.
- **The `!` stays in the draft** (the TUI strips it); a mention gives its
  path; files and skills are refused; one command per session per tab.
  Cost if wrong: a person who wants `@label` text in a command types it
  without the chip.
- **The live shell card goes on the end frame**, one frame before the
  persisted row can land. Cost if wrong: a one-frame flicker.
- **Deadlines: 60 s for composer requests, 120 s for a prompt, 30 s for
  an interaction answer, 45 s for sign-in, none for the side question
  and the lists.** Cost if wrong: a 31 MiB upload slower than 120 s on
  loopback fails with "Crush did not answer in time".
- **A subscribe refusal for a session the tab is not showing is dropped**
  instead of parked in the error slot. Cost if wrong: none visible; it
  was only ever shown if the person then opened that session.
- **The webfake `m4` scenario is redefined** as the composer scenario
  plus the interactions; the old seeds survive only under `m4b`, which no
  spec uses. Cost if wrong: a script that ran the old `m4` sees new
  sessions.
- **The fake's question answer and cancel publish the notification** the
  real service does. Cost if wrong: a Go test that counted those events
  needs its count updated.
- **Only the DSH sheets are lifted**; the approval and question
  components are rewritten, since DSH's are Cordis slot factories. Cost
  if wrong: none; the look follows the sheets.

### Notes for whoever executes this

- The Go tests must keep working at every intermediate commit; only
  Tasks 1, 2 and 16 touch Go.
- `web/node_modules` is absent in a fresh worktree: Task 1's Step 6 runs
  `npm ci` once; later tasks assume it.
- Tasks 5, 6 and 7 add modules nothing mounts yet, so their builds do
  not change `internal/web/dist`; Task 8 is the first to move the
  budget.
- `docs/web-mode.md` keeps its "being rebuilt" note and the preview
  banner stays until M6.
- Tests drive the editor through Lexical's API
  (`web/src/composer/testing.ts`) because jsdom cannot type into a
  contenteditable; real typing, IME and focus order are the Playwright
  spec's job.
