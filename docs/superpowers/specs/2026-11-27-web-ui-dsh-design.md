# Web UI rebuild modeled on the DeepSeek Harness web UI

Date: 2026-11-27
Status: approved design, pending spec review

## Intent

The current web UI (Preact, three.js "holodeck" stage, transmission log, HUD)
is being scrapped. It is replaced by a web UI that copies the look, layout and
feature set of the DeepSeek Harness (DSH) web client, mapped onto what Crush
actually does, with several sessions live at once in one browser.

What the user said:

- Scrap the current web UI completely and copy the DSH web UI and features.
- Parity level: core parity plus selected extras. The extras are Office, PDF
  and spreadsheet previews, an embedded browser panel, and multi-session.
- "Multisession" means several sessions running and driven at once in one
  browser, independent of the session shown in the TUI.
- Frontend stack: React 18 + Vite + CSS Modules, same as DSH.
- Backend: scrap the frontend, rework the Go gateway, keep its security core.
- Cutover: delete the old UI first, build the new one on `main` in milestones.

Assumptions made in the design (approved section by section):

- Multi-session is part of this spec because it shapes the gateway API. The
  Office/PDF/spreadsheet previews and the embedded browser panel each get a
  separate follow-up spec built on the right-sidebar tab system defined here.
- DSH features with no Crush backend are out of scope (see Non-goals).

Success criteria:

- Every feature of the current web UI that still makes sense has a home in
  the new UI (the old cinematic, holodeck, chronoline and pin/browse features
  are intentionally dropped).
- The new UI is recognizably DSH: three-column frame, DSH design tokens,
  light/dark/system theme, DSH chat, composer, approval and right-sidebar
  patterns.
- Two or more sessions can run at the same time, each driven from the
  browser, with live status in the sidebar.
- `go build` still needs no Node; the security model is unchanged.

## Reference

- Source: https://github.com/deepseek-ai/deepseek-harness, MIT license,
  pinned at commit `4b399c39a6d1479cd84ca591b4d7c88e24d38a96`
  (2026-11-22). DSH is a developer preview with announced breaking changes;
  we port from the pin and do not track upstream.
- The DSH UI lives in `packages/client/*` (about 230k lines of source) and is
  composed at runtime from Cordis plugins talking to a Node host over
  `POST /api/<namespace>/<method>` plus a multiplexed WebSocket. It cannot be
  dropped in; it is re-implemented against Crush's Go gateway.
- Relevant DSH packages: `ui-theme`, `ui-layout`, `ui-sidebar`,
  `ui-workspace`, `ui-conversation`, `ui-chat`, `ui-tool`, `ui-primitives`,
  `ui-approval`, `ui-user-questions`, `ui-sidebar-right`, `ui-dockkit`,
  `ui-sidebar-files`, `ui-sidebar-documentpreview`, `ui-session-panel`,
  `ui-subagent`, `ui-agent-team`, `ui-jobs`, `ui-settings*`,
  `ui-model-selection`, `ui-permission-presets`, `ui-plan`, `ui-shortcuts`.

## Non-goals

- DSH plugin system, plugin manager and marketplace.
- Schedules / automation tasks page, built-in terminals (xterm.js),
  trajectory view, i18n, DeepSeek account and quota, QR pairing and remote
  devices, agent presets, message feedback, action and recommendation cards.
- Office/PDF/spreadsheet previews and the embedded browser panel (separate
  follow-up specs).
- Any change to the agent, coordinator or database schema.
- Any change to the gateway security model (loopback only).

## Milestones

Each milestone ships as a series of PRs of roughly 400 changed lines or
less, merged to `main`.

| # | Milestone | Contents |
|---|---|---|
| M0 | Removal | Delete `web/` (source, e2e specs, baselines), the old frontend build in `internal/web/dist`, and endpoints the new design does not need. `--web` and `/web` serve a placeholder page. The gateway security core and its tests stay. |
| M1 | Shell | React/Vite scaffold, DSH theme tokens (light/dark/system) with the MIT notice, three-column frame, auth and reconnect, left sidebar with workspace and sessions (running, pending, unread markers), read-only chat. `--web` now serves the new UI, with a "preview, incomplete" banner, instead of the placeholder. |
| M2 | Chat | Markdown (micromark + Shiki + KaTeX), streamed assistant replies, reasoning, nested tool-call trees with a view per tool type (bash, view, edit/diff, grep/glob, fetch, todos, agent/subagent, MCP), usage footer, and the virtualized message list (`@tanstack/react-virtual`) that M1 defers. |
| M3 | Composer | Lexical editor with a draft per session; `/` menu (commands, skills, MCP prompts, and Crush actions: compact, export, goal/loop, note, side question); `@` mentions; attachments; queue and stop; model and reasoning picker; permission picker; plan mode and plan handoff. |
| M4 | Interactions | Approval card, question card, GPG/SSH secure prompts, provider sign-in (API key, OAuth device code and loopback, AWS SSO). |
| M5 | Right sidebar | Dockable tabs (lightweight dock system), file tree with search, review and diff tabs, previews for Markdown, code and images. |
| M6 | Panels and settings | Session panel (subagents, Agent Team task board, background jobs), settings (appearance, models and providers, LSP/MCP servers, config reload), shortcuts reference. The preview banner goes away; `docs/web-mode.md` is rewritten. |

### Mapping DSH onto Crush

| DSH surface | Crush mapping |
|---|---|
| Workspaces grouping in sidebar | One workspace (the Crush working directory); header shows its name. |
| Permission presets (Read Only / Workspace Write / Full access) | Crush modes: ask and auto-approve (yolo). |
| `/plan`, `/goal`, `/compact`, `/export`, `/team` | Crush plan mode, goal and loop automation, summarize, Markdown export, Agent Teams toggle. |
| Plugin pages in Settings | Systems page: LSP and MCP server states, start/stop, enable/disable, auth, Docker MCP catalog. |
| No DSH equivalent | Notes, side question, `!` shell, skills enable/disable/attach, config reload, project init: `/` menu and Settings. |
| Session fork | New `POST /api/sessions/{sid}/fork` endpoint. |

## Gateway API and stream

### Kept unchanged

Auth (per-run launch token, `POST /api/auth`, bearer header, token in the
WebSocket subprotocol), Host allow-list and Origin checks, CSP and security
headers, the launch file, the embedded assets handler, the controller and
its TUI callbacks, the `--web` flag, `/web` and the palette items, the WEB
status badge. Their tests stay.

### Transport

REST/JSON for actions. One WebSocket at `GET /api/stream`, new subprotocol
`crush.v2` (the `crush.auth.<token>` entry is unchanged).

### Stream model

Global frames, sent to every connection:

- `session`: created, renamed and deleted, one entity per frame.
- `session_status`: `{"session_id","status"}`, published only when a
  session's status changes. The statuses are `idle`, `running`, `queued` and
  `pending_interaction`; a session waiting for the person outranks one that
  is running, which outranks one with a queued prompt.
- Permission and question requests and notifications:
  `permission_request`, `permission_notification`,
  `permission_mode_changed`, `question_batch_request` and
  `question_batch_notification`. These are global frames, and the session
  they belong to travels in the payload's `session_id` field, not in a frame
  header. A request a subagent raised names the subagent's session in
  `session_id` and its top-level session in `root_session_id`; the
  top-level session's status counts it, and the tab shows the card there.
- `model_changed`, `config_changed`, `lsp_event`, `mcp_event`, `team_state`,
  `agent_runs`, `skills_event`, `update_available`, `gateway_closing`,
  `web_error`, `secure_prompt`, `signin`.

Per-session frames, sent only to connections subscribed to that session:

- Client sends `{"type":"subscribe","session_id":"…"}` and
  `{"type":"unsubscribe","session_id":"…"}`.
- On subscribe the server sends `session_snapshot`: the latest page of
  messages, edited files, queue, busy state.
- Then live updates `message`, `file`, `shell_output`, `run_complete` and
  (from M3) `session_queue`. These five, and only these five, carry
  `session_id` at the top level of the frame beside the global sequence
  number; every other frame is global. `session_queue` is per-session so it
  is held back until after the session's snapshot and never applies a stale
  queue.
- A connection may hold several subscriptions at once: the open session plus
  any session that is not idle, at most 32. A background session that
  returns to `idle` and is not the open one is dropped.
- The subscription is reserved before the session's snapshot is read, and
  the frames published while it is read are buffered and flushed after the
  snapshot, so the snapshot is always the first thing a tab reads for a
  session.

Replay: the global ring stays, with `?since=<seq>` replay and resync on
overflow (close code 4001). Only global frames are replayed: a connecting
tab holds no subscriptions yet, so per-session frames in the ring are never
sent, and the client re-sends its subscriptions and receives fresh snapshots
after a reconnect or a resync.

The browser does not follow the TUI. It has its own selected session.
"Open in terminal" calls `POST /api/follow` explicitly.

The agent already supports concurrent sessions (`activeRequests` is keyed
by session ID; `IsSessionBusy(sessionID)` in
`internal/agent/coordinator.go`), so no agent changes are needed.

### Endpoints

Kept or adapted:

- Sessions: list, create, get, rename, delete; messages with new
  `?before=<id>&limit=<n>` paging; files and file diff; prompt (multipart,
  32 MiB cap); cancel; queue get and clear; summarize; ask; shell and shell
  cancel; notes; automation; export.
- Interaction: permissions grant and mode, input mode, questions answer and
  cancel, pinentry and SSH answer and cancel, plan handoff, `@` completion,
  team message and interrupt.
- Commands, MCP prompts, skills (list, reload, enable, disable, global,
  attach).
- Models: providers, select, reasoning. Config: get, reload. Agent Teams
  toggle, Docker MCP enable/disable, project init.
- Systems: MCP list and actions, LSP list, start, stop, diagnostics.
- Sign-in: all current `/api/auth/provider/*` routes.
- `GET /api/health`, `POST /api/detach`, `POST /api/follow`.

New:

- `GET /api/bootstrap`: global state (session list with status, model,
  permission mode, input mode, LSP, MCP, team, version, branch, pending
  interactions, `plan_ready_session_id`). The model info carries
  `can_reason`, `effort_levels`, `reasoning_effort` and `think` for the
  picker.
- `POST /api/sessions/{sid}/fork`.
- `GET /api/sessions/search?q=`: title and content search with snippets,
  20 results.
- `GET /api/workspace/files?path=`: one directory level of the working
  directory tree.
- `GET /api/workspace/search?q=`: file name search.
- `GET /api/workspace/file?path=`: raw bytes for previews. The path is
  cleaned and must resolve (after symlinks) inside the working directory;
  otherwise 403.

### Prompt endpoint

`POST /api/sessions/{sid}/prompt` stays a multipart form with `prompt` and
the repeatable `attachments` files, and gains the repeatable `mentions`
field. A mention is a slash-separated path relative to the working
directory, opened through the working-directory root after its symlinks are
resolved; an absolute path, a `..` escape or a symlink that resolves
outside is a 400 `bad_mention` for the whole prompt. At most 20 mentions go
in one prompt (400 `too_many_mentions`), and a mentioned file over 5 MiB is
skipped instead of refused, because the prompt still names it and the agent
can read it in parts. Attachments and mentioned files together stay under
the 32 MiB form cap (400 `mentions_too_large`). The 202 body is
`{"accepted":true,"skipped":[{"path","reason"}]}`, with the path as the
browser sent it.

Removed:

- `GET /api/snapshot` (replaced by bootstrap plus per-session snapshots).
- `POST /api/config/set` and `POST /api/config/remove` for
  `options.web_display.*`, and `options.web_display` itself.
- Cinematic, pin and browse plumbing and the `display_changed` frame.

### Browser-side state

Unread markers, theme, font sizes, right-sidebar layout per session, and
composer drafts live in `localStorage`. No database migration.

An unread marker compares the session row's `updated_at` (from
`GET /api/sessions`, the bootstrap and the global `session` frames) with a
per-session last-seen `updated_at` kept under `crush.seen`. The comparison
survives a Crush restart because the workspace owns the timestamps, and it
needs no subscription: a session is marked seen when it is selected or
receives an update while selected. A title-only update can fire a marker;
that is accepted.

## Frontend structure

Source in `web/` (new tree), React 18, Vite 6, TypeScript strict, CSS
Modules and `clsx`, no component library. Vite builds into
`internal/web/dist`, which stays committed and embedded; CI checks it is
fresh.

`web/src`:

- `api/`: HTTP client; WebSocket client with reconnect (jittered backoff
  capped at 500 ms, 1 s, 2 s, 4 s, 8 s, 10 s), subscribe and unsubscribe,
  resync. Wire types validated with `zod` at the boundary.
- `store/`: small observable stores read through `useSyncExternalStore`:
  global, session list, one store per subscribed session, UI preferences
  (persisted).
- `theme/`: DSH `--dsw-*` tokens, base CSS, radius scale, fonts. Light, dark
  and system. Text, code and terminal font sizes (DSH defaults 14, 11, 13).
- `layout/`: three-column frame with DSH sizing: left sidebar 264 to 420 px,
  default 280, 56 px rail when collapsed, modal drawer below 768 px; right
  panel opens at 45% of the viewport, capped at 70%, center keeps at least
  400 px.
- `sidebar/`: workspace header, New Session, search, session rows with
  running, pending and unread markers, and rename, fork, delete, copy ID and
  "Open in terminal" actions.
- `conversation/`: header with title (inline rename) and More menu (Copy as
  Markdown, Export); chat view virtualized with `@tanstack/react-virtual`;
  turn rail; back-to-bottom. M2 ships the virtualized view and
  back-to-bottom; the turn rail lands with M3. The reply status
  (`ReplyStatus`) and end-of-turn rows (`EndOfTurn`) live here.
- `chat/`: message bubbles with copy, markdown (micromark/mdast, Shiki,
  KaTeX), reasoning previews, usage footer, context ring, retry row and
  error rows. M2 ships everything up to the context ring; the retry row
  lands with M3, because it needs the composer. Toasts live in `app/`
  (`Toaster`), not here, and the M1 Alert is removed.
- `tools/`: tool-call trees with nested subcalls and one view per tool type;
  ANSI-aware terminal card; exit-code capsule; diff rendering.
- `composer/`: Lexical editor; `/` and `@` menus with atomic chips;
  attachments with drag and drop; prompt history recall; queue display;
  Send/Stop; model and reasoning picker; permission picker; plan-mode chip;
  goal strip.
- `interactions/`: approval card and question card shown over the composer
  while active (Enter approves, Escape rejects); the composer is hidden
  with CSS, not unmounted, so its draft and attachments stay. Secure prompt
  and sign-in dialogs.
- `right/`: dock with at most two panes, layout saved per session. Tab kinds
  in this spec: guide (home), files, review/diff, document preview
  (Markdown, code via Shiki, images). The tab registry is open so the
  follow-up specs add Office/PDF/spreadsheet and browser tabs.
- `panel/`: session panel with Subagents, Shared tasks (Agent Team board,
  teammate message and interrupt) and Background jobs sections.
- `settings/`: General (appearance, fonts), Models and Providers (sign-in
  entry), Systems (LSP/MCP), Config (reload, project init), shortcuts
  reference (`Mod+/`).

### Composer

- `/` opens the menu only at the start of the draft; an `@` mention opens
  anywhere at the caret. A draft that starts with `!` is a shell command, the
  TUI's bang mode: the composer shows a Shell badge and a Run button, a
  mention gives its path, a file or a skill is refused, and the run streams
  in a live card above the composer until its persisted row lands in the log.
- The permission picker never offers sysadmin. It shows the mode when the
  terminal set it and can leave it.
- Plan mode is the terminal's one global mode. "Keep planning" only hides
  the plan card in this tab; the terminal's mode does not change.
- An approval or question card hides the composer with a class, never an
  unmount, so its draft, chips, attachments and undo history stay. A card
  that arrives while the focus is in the composer takes it; one that arrives
  while the person is elsewhere raises an info toast.
- Lexical core, the plain-text binding and the trigger detection load at
  first paint; the undo history, the trigger key listener and menu keys,
  and the trigger menu component are lazy chunks, and
  `web/scripts/budget.mjs` fails if their marker strings leave the lazy
  chunks.
- The client caps an attachment at 5 MiB per file, 31 MiB in total and 20
  files per prompt, leaving room for the text under the gateway's 32 MiB
  cap.

### Porting rule

Lift DSH code only for leaf pieces: styles, tokens, markdown and tool
renderers, the Lexical composer setup. Each lifted file starts with a
comment naming its DSH source path and the pinned commit. The DSH MIT notice
goes in `web/THIRD_PARTY_NOTICES.md`. Anything tied to Cordis (`ctx`, slots,
`renderSlot`, plugin registries, remotes) is rewritten as plain React props
and context.

### Bundle budget

First-paint JavaScript stays under 600 KiB gzipped, enforced in CI. Shiki
languages, KaTeX and Lexical plugins load lazily.

### Known limitations (M3)

- A prompt queued by the terminal reaches the tab only through the next
  created message or the run end; no event announces the queue itself. The
  queue clears as a whole, so a tab cannot drop one queued prompt.
- Retry resends text only, not the attachments or the mentions of the
  failed prompt. The turn rail covers the loaded messages only: a turn
  whose messages are still on an unloaded page has no mark.
- Drafts have no cross-tab sync; the last writer wins. Settings > General
  clears every saved draft (M6); the draft on screen stays until it is
  sent or cleared.
- Chip kind names are not announced: a chip reads by its label only.

### Known limitations (M4)

- A question card offers no per-choice notes (the TUI's Alt+N); the answer
  model carries them, the card sends none.
- The approval card answers Enter, Escape and its buttons; the TUI's letter
  keys (A, S, D) and its diff layout toggle are not offered.
- Question answers in progress live in the tab's memory: a reload starts the
  batch over.
- A security key touch is answered by the key only; the tab shows a notice it
  cannot dismiss.
- Sign-in never switches the model, and one OAuth flow runs per Crush:
  starting one in a tab cancels the flow another tab was showing.
- A shell command another tab started streams without its command line until
  its persisted row lands. A reload or reconnect mid-run brings the live card
  back on its next chunk without its command: the bootstrap lists no live
  runs.
- One `!` command runs per session at a time from a tab: a second one while a
  run is live is refused with a note and the draft stays, so a person waits
  for the command or stops it first.
- The live card's "N earlier lines" counts within the 256 KiB of output the
  tab holds, so a run past that cap reports the lines it trimmed, not every
  line the command wrote.
- A background top-level session's failure exists only in its toast: opening
  that session later shows no error row, and a person who missed the toast
  has to read the log to learn why the turn failed.
- A re-authentication request is a toast with a Sign in action, not a dialog
  that opens by itself as in the TUI. While a dialog stands the toast's
  action is mouse-only: the dialog on top owns the keyboard, and the tab
  never pulls it out for a toast.
- A `!` command needs a ready agent: on a first run with no provider the
  composer offers no shell command until one is set up.
- A mention path that starts with `-` is passed as one quoted word, but the
  agent's own parser may read it as an option.
- Two Bedrock providers refreshing at once share one AWS SSO slot (the
  gateway, the store and the TUI alike), so the first result clears the
  second's card.
- Manual checks still owed: headed Chrome must not offer to save a GPG
  passphrase after the dialog closes, and the IME and screen reader passes
  M3 deferred are still owed for the cards, the dialogs and the notices.

### Known limitations (M5)

- The file tree has no file watch: it reads its levels again on Refresh,
  on the open session's file events and at its runs' ends, so a file
  changed outside Crush shows after a refresh.
- The review tab shows each file from its first version to its latest
  in the session and its subagents, unified only (no split view, no
  version range); a diff over 5,000 lines shows its head, a diff over
  the 1 MiB answer cap shows the cut unified text (the JSON names
  `unified_cut`), and a side over 8 MiB has no diff.
- A preview draws the first 512 KiB or 5,000 lines of a text, highlights
  only under the chat's 16 KiB cap, and does not follow its file until
  Reload. Text must be UTF-8: a UTF-16 file reads as binary, and a
  Markdown document formats only near its first 32 KiB.
- Tabs do not drag and panes do not float; a tab moves with "Move the
  tab to the other pane". A tab's close mark is pointer-only; the
  keyboard closes a tab with Delete. Tabs beyond the 20-tab cap close the
  leftmost inactive tab silently.
- The side panel belongs to a session: with none open there is no
  panel. Its width is not saved; its layout is, per session, in the
  browser.
- The search matches names, or paths when the query holds a slash, by
  substring: at most 200 matches, within 3 s and 200,000 entries.
  Ignored folders are not searched, while the tree lists them greyed.
- A name the gateway refuses — a `\` or a leading letter and `:` on
  Linux — is listed but never opens (R13, R18).
- Tool and history paths are matched against the working directory with
  `/` separators, so on Windows the chat's file rows offer no side panel
  actions; a working directory that differs from the resolved path the
  tools report (`/var` against `/private/var`) misses the same way.
- History is keyed by `SmartJoin(working_dir, path)`, so a tool path that
  reaches the file another way — through a second symlink, with `./`,
  `..` or a trailing slash, or through `~` — makes "Review the changes"
  say the file has no changes yet, and the preview and the review miss
  it.
- The workspace routes serve hidden and ignored files (`.env`,
  `.git/config`) behind the token, as the agent and the TUI read them;
  the tree greys an ignored entry, it does not refuse it.
- Neither the sidebar nor the side panel can be resized while the wide
  overlay stands; the sidebar still collapses. No width or split drag has
  a single-pointer alternative (WCAG 2.2 2.5.7), as for M1's sidebar
  resizer (Ruling R14).

### Known limitations (M6)

- Background jobs are listed only when Crush runs in one process: in
  client/server mode they run in the server and the section is not shown
  (Ruling R12). The open panel reads the list once for all its sections,
  every 2 s; it pauses while the tab is hidden (a job can take up to 2 s
  to show once the tab comes back) and stops for good once the gateway
  says the list is not available. An open job's output is read every 1 s,
  the last 64 KiB of it. A stopped job leaves the list at once, as the
  manager forgets it, so its last output is not shown.
- The session panel docks by default, as DSH's does, and its docking is
  one preference for every session; it docks when the conversation body
  is at least 748 px wide. A section with nothing to show is hidden, a
  docked panel with every section empty draws nothing (the conversation
  keeps its full width), and an overlay with every section empty says
  "Nothing is running in this session."; the toggle always stays. The
  sections cannot be reordered (DSH drags them, with no single-pointer
  alternative).
- A subagent row jumps to its call only for a subagent the open session
  started itself and whose message is loaded; a nested one, or one on an
  older page, has no jump. Finished runs leave the list two minutes after
  they end (the run registry's grace).
- A subagent's refusal is a frame the gateway publishes when its prompt
  fails, so a tab that was not connected at that moment (a load after
  the failure) shows the run as Failed with no detail until it fails
  again.
- Teammate messages are sent, not shown: the panel keeps no message
  history, and a refusal is a toast in the gateway's words.
- The keyboard shortcuts are fixed and cannot be rebound; `Mod+/` is the
  tab's only global key.
- Settings lists only the models the composer's picker lists (configured
  and enabled providers). An MCP sign-in opens the provider's page in a
  new window; the page learns the result from the server's next state
  frame.
- The chat screen's visual baselines did not land in M6: they wait for a
  run inside the pinned Playwright container image (see "Testing").
- Forking a session (the sidebar's fork action and
  `POST /api/sessions/{sid}/fork`) and session search
  (`GET /api/sessions/search?q=`) are in this design but in no milestone
  row, and were not built: they are a follow-up gap (Ruling R1).
- The frame golden test covers no `skills_event` or `host_theme` frame:
  no page reads either, so the M1 plan's note that M6 would add them is
  withdrawn (Ruling R4).

## Error handling

- Stream: reconnect with backoff; a connection banner shows reconnecting and
  ended states; resync re-subscribes and replaces session stores with fresh
  snapshots.
- API errors use the existing JSON error envelope (`errors.go`); the UI shows
  them as toasts or inline rows next to the failing action.
- Deleting a running session, or one shown in the terminal, is refused
  server-side as today; the UI shows the reason.
- The workspace routes refuse with explicit codes: 400 `bad_path` (a NUL
  byte), 403 `outside_workspace` (an absolute path, a `..` escape, a
  symlink that resolves outside, or a Windows spelling: a backslash or a
  drive letter with its colon), 404 `not_found`, 400 `not_a_file` or
  `not_a_directory`, 413 `file_too_large` (over 32 MiB, refused from the
  file's stat before any read), 415 `unsupported_type` (anything but
  UTF-8 text, an SVG that is text, or a PNG, JPEG, GIF, WebP, BMP or ICO
  whose bytes match its name) and, on the search route, 400 `bad_query`
  (a NUL byte or a query over 256 characters). A file answer carries its
  own `default-src 'none'; sandbox` policy and `Content-Disposition:
  attachment`.

## Testing

Go (`internal/web`):

- Security-core tests stay unchanged.
- testify tests for every new or adapted endpoint against the `webtest` fake
  workspace, which gains support for concurrent sessions.
- Stream tests: subscribe and unsubscribe, snapshot then updates, tagging
  with `session_id`, replay filtered by subscription, resync with active
  subscriptions, two sessions streaming at once.
- The route registry auth test keeps covering every `/api/*` route.
- Path-escape tests for `GET /api/workspace/file` (`..`, absolute paths,
  symlinks pointing outside).

Frontend:

- Vitest + Testing Library for stores, the stream client (reconnect,
  resync), and components.
- Playwright e2e against `internal/web/cmd/webfake`, rebuilt: one spec per
  milestone plus a multi-session spec (two sessions running, switching,
  markers updating).
- Visual baselines for light and dark at 1440 and 1280 wide wait for a
  run inside the pinned Playwright container image, so the fonts and the
  renderer that draw them are the ones CI compares against. Until then
  colour is pinned by the contrast unit tests (P4) and the axe scans, and
  no screen has a pixel baseline.
- axe scans on every main screen.

CI: `.github/workflows/web.yml` keeps its jobs (typecheck and unit tests,
committed-build freshness, Go tests, sharded e2e) and adds the bundle budget
check.

## Cleanup in M0

- TUI: keep `--web`, `/web`, Open/Stop Web Mode and the WEB badge. Update
  only tests that depend on old behavior (for example
  `plan_handoff_web_test.go`).
- Config: remove `WebDisplayOptions` and `Options.WebDisplay` from
  `internal/config/config.go`, regenerate `schema.json`. Keep `options.web`.
- Taskfile `web:*` tasks stay, pointed at the new tree.
- Docs: `docs/web-mode.md` gets a short "being rebuilt" note until M6; the
  README web mode section is trimmed to match. Old design and plan docs under
  `docs/superpowers/` stay as history.
- `github.com/coder/websocket` stays (still used by the stream).

## Risks

- DSH is a developer preview: port from the pinned commit only.
- Lexical, Shiki and KaTeX are large: lazy loading plus the CI budget.
- Web mode is a placeholder from M0 until M1 lands a usable shell, and lacks
  features (shown by the preview banner) until M6 (accepted).
- Replay filtering per subscription makes the hub more complex: covered by
  dedicated stream tests.
