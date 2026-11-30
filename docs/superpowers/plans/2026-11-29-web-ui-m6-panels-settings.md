# Web UI M6 (Panels and settings) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish the DSH web UI: a session panel beside the conversation
(Subagents, Shared tasks with the Agent Team board, Background jobs), a
settings dialog (General with theme, font sizes and saved drafts; Models
and providers; Systems with LSP and MCP servers; Config with reload,
Agent Teams, project init, skills and Stop web mode), a keyboard shortcuts
reference on `Mod+/`, the preview banner gone, and a rewritten
`docs/web-mode.md`. The preflight's rulings R1 to R11 are applied
throughout (see "Preflight rulings applied" at the end).

**Architecture:** The gateway gains three token-guarded routes for the
background jobs of a session (`GET /api/sessions/{sid}/jobs`, `GET
…/jobs/{id}/output`, `POST …/jobs/{id}/kill`), read through an optional
workspace capability (`jobSource`) that only the in-process workspace
implements, the way `messagePager` already works; the shell's background
manager learns to snapshot its jobs. `GET /api/config` also answers
whether the project still needs initializing. Everything else the panel
and the settings show already reaches the tab: `team_state`, `agent_runs`,
`lsp_event`, `mcp_event`, `config_changed` and `config_stale` frames, and
the systems, models, sign-in, config, skills, project and detach routes.
The frontend gains `web/src/panel/` (a first-paint toggle and host in the
conversation, and one lazy chunk, marker `crush-lazy:session-panel`, with
the three sections and the panel's one job poll; the panel docks by
default and an empty section draws nothing, as in DSH), `web/src/settings/` (a sidebar-foot trigger, a
launcher, and one lazy chunk, marker `crush-lazy:settings`, with the
dialog and its five sections) and `web/src/shortcuts/` (a global `Mod+/`
key, a launcher, and one lazy chunk, marker `crush-lazy:shortcuts`, with
the reference). The store keeps the team, the runs, each subagent's own
error and two revision counters the settings re-read on. The theme
preference becomes a small shared store so the banner's select can leave
for Settings, and the banner itself goes: below the drawer breakpoint a
bare top bar keeps the sidebar opener.

**Tech Stack:** React 18.3, Vite 6, TypeScript strict, CSS Modules,
`clsx`, `zod` 4 (jitless), Vitest 4 with Testing Library and jsdom,
Playwright with `@axe-core/playwright`. No new npm dependency and no new
Go module. Go 1.27.4 and testify for the Go tasks.

**Spec:** `docs/superpowers/specs/2026-11-27-web-ui-dsh-design.md`. Read
"Milestones" (the M6 row), "Mapping DSH onto Crush" (the Plugin pages and
"No DSH equivalent" rows), "Gateway API and stream" (the global frames and
the kept Models, Config, Systems and team endpoints), "Browser-side state"
(theme and font sizes in `localStorage`), "Frontend structure" (`panel/`,
`settings/`, `theme/`), "Porting rule", "Bundle budget", every "Known
limitations" section (M3's "no clear-drafts control until M6" is closed
here), "Testing" (the chat screen's baselines, which Ruling R5 moves out
of M6) and "Cleanup in M0" (`docs/web-mode.md` keeps its note until M6) before
Task 1. The M5 plan (`docs/superpowers/plans/2026-11-29-web-ui-m5-right-sidebar.md`)
shows the conventions this plan follows; the M4 and M5 ledgers
(`/tmp/m4-archive/progress.md`, `/tmp/m5-archive/progress.md`) and their
global constraints (`/tmp/m4-archive/global-constraints.md`,
`/tmp/m5-archive/global-constraints.md`) hold the rulings it carries.

Every file, symbol and test name below was checked against `origin/main`
at `ac9989707` (2026-11-29, the M5 merge). The plan names code by symbol,
never by line number.

Worktree: `/home/pbtrudel/git/.crush-worktrees/web-ui-m6`, branch
`crush/web-ui-m6` from `origin/main` at `ac9989707`. Every path in a
command below is relative to that worktree.

Date: 2026-11-29.

### What already exists, feature by feature

| M6 feature | Gateway route or frame | State |
|---|---|---|
| Subagents | `agent_runs` frame and `bootstrap.agent_runs` (`agentrun.Run`: `id`, `kind` `subagent`/`teammate`, `name`, `session_id`, `parent_session_id`, `status` `running`/`done`/`failed`, `started_at`, `finished_at`; a finished run stays two minutes); the store reads only `session_id` to learn children | exists; the store keeps no list: **Task 4** |
| A subagent's error | `web_error` with the child's `session_id`; the store puts it in the open session's `error` slot (Ruling M13), which `AgentView` reads | moves to its own map: **Task 4** (M4 carry) |
| Agent Team board | `team_state` frame and `bootstrap.team` (`TeamState`: `team_id`, `members[]`, `tasks[]` with `status` `pending`/`in_progress`/`in_review`/`completed`, `owner_name`, `blocked_by`, `ready`, `session_id` = the Lead session) | exists; wire schema reads `team_id` only and the store drops it: **Task 4** |
| Teammate message and interrupt | `POST /api/team/members/{member}/message` (`{session_id, text}`, 64 KiB cap, 409 `teams_disabled`/`team_refused`), `…/interrupt` (`{session_id}`) | exists, no client: **Task 8** |
| Background jobs | none; `shell.BackgroundShellManager` keeps jobs in process (`List()` gives ids only, `Get`, `Kill`) | new: **Tasks 1, 2, 5, 9** |
| Appearance | theme select in the banner (`AppFrame`, `theme/theme.ts`, key `crush.theme`); `--crush-font-size-text`, `-code`, `-terminal` in `theme/app.css` with no control | moves to Settings: **Tasks 12, 17** |
| Saved drafts | `crush.drafts` (`composer/drafts.ts`), no clear control (M3 limitation) | **Task 12** |
| Models and providers | `GET /api/providers`, `POST /api/models/select` (`type` `main`/`small`), `GET /api/auth/providers`, the sign-in launcher | exists: **Task 13** |
| LSP and MCP servers | `GET /api/lsp`, `POST /api/lsp/start`, `/stop`, `GET /api/mcp` (with `docker`), `POST /api/mcp/{name}/{action}`, `/api/docker-mcp/enable`, `/disable`; `lsp_event`, `mcp_event` frames | exists, no client: **Task 14** |
| Config | `GET /api/config` (`agent_teams` only), `POST /api/config/reload`, `POST /api/agent-teams`, `POST /api/project/init`, `POST /api/detach`, `GET /api/skills`, `POST /api/skills/reload`, `/api/skills/{name}/enable`, `/disable`; `config_changed`, `config_stale` frames | exists; `GET /api/config` gains one field: **Tasks 3, 15** |
| Shortcuts reference | no global key exists | **Task 16** |
| Preview banner | `AppFrame`'s `.banner` row ("Preview: the new web UI is incomplete", the theme select, the narrow opener) | **Task 17** |
| `docs/web-mode.md` | the old UI's guide under an M0 "being rebuilt" note | **Task 18** |
| webfake | `SeedHolodeck` already writes `team.json` and `agents.json` for `s1` in every scenario; `m5` is the newest scenario | the `m6` scenario: **Task 19** |
| Chat baselines | none (spec "Testing": they were to land with M6's polish pass) | not in M6 (Ruling R5): the spec's note moves them to a run in the pinned Playwright container image, **Task 20** |

Three routes are added; `TestEveryRouteRequiresTheToken` walks
`g.apiRoutes` and its `want` list gains the three patterns (Task 2). No
frame type is added, so `TestFrameGolden` and `frames.golden.json` stay as
they are.

### What we copy from DSH, and what we do not

The session panel is `packages/client/ui-session-panel` at the pin (a
floating panel in the Chat View's aside that docks in the end gutter when
there is room and lays over the transcript when there is not), with its
sections contributed by `ui-subagent` (`SubagentsSection`), `ui-agent-team`
(`TeamBoard`) and `ui-jobs` (`JobsSection`). Settings is
`ui-settings-general/src/client/SettingsRoot.tsx` (a sidebar-foot trigger
and a centred modal with a navigation rail) with sections from
`ui-settings-*`. The reference is `ui-shortcuts/src/client/Reference.tsx`
(a searchable, editable list). All of them are Cordis slot factories
(`renderSlot`, `renderFactorySlot`, `useProjection`, `InjectFace`), so by
the porting rule the React code is rewritten and only leaf pieces are
lifted:

| Lifted into | From (`packages/client/…`) | Task |
|---|---|---|
| `web/src/panel/SessionPanel.module.css` | `ui-session-panel/src/client/SessionPanel.module.css` (the panel box, sections, title row, the shared row parts, the fold row) | 6 |
| `web/src/panel/SessionPanelToggle.module.css` | `ui-session-panel/src/client/SessionPanelToggle.module.css` | 6 |
| `web/src/panel/TeamBoard.module.css` | `ui-agent-team/src/client/TeamBoard.module.css` | 8 |
| `web/src/panel/JobsSection.module.css` | `ui-jobs/src/client/JobsSection.module.css` (row line, glyph, label, duration, two-press stop, output panel) | 9 |
| `web/src/settings/Settings.module.css` | `ui-settings-general/src/client/SettingsRoot.module.css` (trigger row, panel grid, nav rail and cells, header, close, options, the narrow layout) and the `.setting` row rules of `ui-shortcuts/src/client/Reference.module.css` | 11 |
| `web/src/shortcuts/Reference.module.css` | `ui-shortcuts/src/client/Reference.module.css` (header, search field, list, group heading, rows, key badges) | 16 |

Not copied: section drag reordering (a drag with no single-pointer
alternative, WCAG 2.2 2.5.7, and nothing to reorder three fixed sections
for), the dock probe's `@property` arithmetic (the host measures the
conversation body with a `ResizeObserver` instead), hover cards and
marquee text (`HoverCard`, `MarqueeText`: the row's own text and a
disclosure carry the same facts), the Environment section (DSH's project
and Git rows; Crush's sidebar header already shows the workspace and
branch), shortcut editing and its persistence (Crush has no rebindable
commands), DSH's settings sections for accounts, agent presets, plugins,
web search and the session log (spec Non-goals), and DSH's icon set (the
controls use text glyphs with `aria-label`s, as M5 did).

### Execution order

The tasks run in order on `crush/web-ui-m6`, one reviewer gate each, and
the branch merges as one PR after Task 21, as M3 to M5 did. Each task
stays near 400 changed lines, excluding `web/package-lock.json` and the
committed `internal/web/dist` build output, so the lead can still cut any
task into its own PR; Ruling R9 split the two largest, the panel frame
(Tasks 5 and 6) and the settings frame (Tasks 10 and 11), into a model
task and a view task each. Tasks 2 and 3 edit
`internal/web/webtest/fake.go`; Tasks 5 to 9 edit
`web/src/panel/sections.ts`; Tasks 10 to 16 edit
`web/src/settings/sections.ts`; Tasks 6, 11, 12 and 16 edit
`web/src/App.tsx`; Tasks 11, 12 and 17 edit `web/src/layout/AppFrame.tsx`
and Tasks 6, 11 and 16 edit `web/scripts/budget.mjs`: out-of-order or
parallel work guarantees a conflict.

Every task that touches `web/` ends by rebuilding the committed bundle
(`npm run build` in `web/`) and committing `internal/web/dist` with it,
because CI fails on a stale build. Tasks 5 and 10 write modules nothing
reaches yet, so their rebuild leaves `internal/web/dist` unchanged and
they check that it does.

| Task | Scope |
|---|---|
| 1 | Go: background job snapshots in the shell and the in-process workspace |
| 2 | Go: the session jobs routes |
| 3 | Go: the config answer says whether the project needs initializing |
| 4 | Web: the store keeps the team, the runs, each subagent's error and the systems and config revisions |
| 5 | Web: the session panel's client, docking state, jobs poll and roster |
| 6 | Web: the session panel's toggle, host and lazy chunk, wired into the conversation |
| 7 | Web: the Subagents section and showing a subagent's call |
| 8 | Web: the Shared tasks section, with teammate message and interrupt |
| 9 | Web: the Background jobs section |
| 10 | Web: the settings API client, launcher, services and roster |
| 11 | Web: the settings dialog, its sidebar trigger and the lazy chunk |
| 12 | Web: General settings (theme, font sizes, saved drafts) |
| 13 | Web: Models and providers settings |
| 14 | Web: Systems settings (LSP, MCP, Docker MCP) |
| 15 | Web: Config settings (reload, Agent Teams, project init, skills, Stop web mode) |
| 16 | Web: the shortcuts reference on `Mod+/` and its settings section |
| 17 | Web: the preview banner goes |
| 18 | Docs: `docs/web-mode.md` rewritten, the README's web mode section updated |
| 19 | The webfake `m6` panels-and-settings scenario |
| 20 | The Playwright panels-and-settings spec, the axe scans and the spec's M6 notes |
| 21 | Whole-branch verification |

## Global Constraints

- Frontend stack is unchanged from M5: React 18, Vite 6, TypeScript
  strict with `noUnusedLocals` and `noUnusedParameters`, CSS Modules plus
  `clsx`, no component library, `zod` at the wire boundary, no `zustand`
  or `redux`. Node from `web/.nvmrc` (`26`). No new npm dependency.
- CSP stays `default-src 'self'; img-src 'self' data: blob:; style-src
  'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'`
  for the page. No inline `<script>`, no `style="…"` attribute in any
  HTML string, no `innerHTML`/`dangerouslySetInnerHTML`/`outerHTML`/
  `insertAdjacentHTML` anywhere in `web/src`, no `eval`/`new Function`
  (zod runs `jitless`, set once in `web/src/api/wire.ts`), no
  WebAssembly. Colours come from classes; a React `style` prop is allowed
  only for the virtualizer's geometry in
  `web/src/conversation/Conversation.tsx`. A size rides a custom property
  set through `element.style.setProperty` from an effect, the way
  `AppFrame` sets `--crush-sidebar-width`: the font sizes of Task 12 go on
  `document.documentElement` that way. Command lines, job output, task
  text, teammate names, server errors and MCP auth URLs render as React
  text, never as markup; an MCP sign-in URL opens only through
  `window.open(url, '_blank', 'noopener,noreferrer')` and only when it is
  `http:` or `https:` (the gateway already refuses any other scheme).
- First-paint JavaScript stays under 600 KiB gzipped
  (`web/scripts/budget.mjs`; 252.5 KiB at the M5 merge). The five lazy
  markers (`ShikiError`, `KaTeX parse error`, `crush-lazy:composer-extras`,
  `crush-lazy:trigger-menu`, `crush-lazy:right-panel`) stay out of first
  paint and in some chunk; Task 6 adds `crush-lazy:session-panel`, Task
  11 `crush-lazy:settings` and Task 16 `crush-lazy:shortcuts`. Every web task
  runs `npm run budget`. Only `panel/api.ts`, `panel/control.ts`,
  `panel/visibility.ts`, `panel/SessionPanelHost.tsx` and
  `panel/SessionPanelToggle.tsx`, `settings/api.ts`,
  `settings/launcher.ts`, `settings/services.ts` (types only),
  `settings/SettingsTrigger.tsx` and `settings/SettingsHost.tsx`,
  `shortcuts/launcher.ts`, `shortcuts/keys.ts` and
  `shortcuts/ShortcutsHost.tsx`, and `theme/preference.ts` and
  `theme/fonts.ts` may be reached from first paint; everything else under
  `panel/`, `settings/` and `shortcuts/` is reached only through the
  hosts' `import()`.
- Jobs routes: behind the token like every `/api` route; a job is listed,
  read or stopped only under the top-level session it runs under
  (`resolveRoot`), so another session's id answers 404 `unknown_job`;
  output is the last 64 KiB of stdout and stderr, cut on a UTF-8
  boundary; a stop waits at most the manager's own 5 s; the answers carry
  command text the agent wrote, never a path the gateway chose or an
  operating-system message.
- DSH porting rule: every lifted file starts with a comment naming its
  DSH source path and the pinned commit
  `4b399c39a6d1479cd84ca591b4d7c88e24d38a96` and lists what changed;
  `web/THIRD_PARTY_NOTICES.md` names every lifted file. The pinned clone
  is `/tmp/dsh-research/repo` (read only, never build or run from it).
  The lifted set is the table above.
- Text colours meet 4.5:1 in both themes (P4), pinned by unit tests
  through `web/src/theme/contrast.ts` and the `below`/`themes`/
  `lightSheet`/`darkSheet` helpers of `web/src/theme/sheetContrast.ts`,
  in the new `web/src/theme/panelColors.test.ts` (Tasks 6 to 9) and
  `web/src/theme/settingsColors.test.ts` (Tasks 11 to 16). The M3 sheet
  rule holds: the dark map is the light block with the dark block on top;
  every surface an ink is measured on is opaque (the panel paints
  `--dsw-alias-bg-base`, the settings dialog the Modal's
  `--modal-surface`; hover fills use the opaque `--dsw-alias-markdown-tag`,
  never the translucent `--dsw-alias-interactive-bg-hover`); an ink under
  4.5:1 is colour-mixed toward the higher-contrast end of its own ramp and
  the mix is pinned. Measured at the pin: light `--dsw-alias-state-error-primary`
  is 4.50:1 on white and dark is 4.24:1 on layer 2, so error text reuses
  the Modal's `--modal-error-fg` mixes; light business blue is 4.23:1,
  green 2.28:1 and amber 2.15:1 on white, so status reads in tertiary ink
  beside a coloured dot, never as coloured text. jsdom applies no media
  CSS, so a colour test reads the sheet with `?raw`, never
  `getComputedStyle`.
- Live regions: the log stays `aria-live="off"`, and the only live
  regions stay the toast region, the reply status, the copy result and
  the error row (M3 ruling on Task 10, held through M4 and M5). M6 adds
  none: a progress count, a poll's refusal, an empty list and a search
  count are plain text; a refused action is an error toast; a person who
  opens a section or a dialog gets the focus on it.
- Keys (Ruling R8, M7): every new keyboard handler returns early on
  `isComposingKey(event.nativeEvent)` (or `isComposingKey(event)` for a
  window listener) from `web/src/composer/editor/keymap.ts`, ignores
  `event.repeat` and returns while a modal stands over it (the shell's
  `[inert]` ancestor, or `topDialog()` from `interactions/focus.ts` not
  being its own dialog). `Mod+/` is `Ctrl+/`, or `Cmd+/` on macOS, with no
  Alt and no Shift.
- Focus: every control that removes itself hands the focus on through
  `land()` from `web/src/interactions/focus.ts` (Ruling M27), from a
  `useFocusLeave` cleanup (Ruling M6). The session panel hands it to its
  toggle; a stopped job's row hands it to the Background jobs heading; a
  control whose section went with it (an empty section draws nothing)
  hands it to `land(panelToggle())` through `landInPanel` (Ruling R6b); a
  Stop that goes because its job ended hands it to its row (Ruling R11);
  a closed dialog hands it back to its opener through `Modal`. Effects are
  StrictMode-safe: a focus request is a counter or a ref the effect
  consumes once, and every timer belongs to an effect that clears it.
- Storage: the docked preference under `crush.panel` (`"docked"` or
  `"hidden"`), read as `!== 'hidden'` so the panel docks by default, as
  DSH's does (Ruling R6), the font sizes under `crush.fonts` (JSON, zod-validated on
  read), the theme under `crush.theme` as before; a corrupt value reads as
  the default. `Clear saved drafts` removes `crush.drafts` only. Nothing
  M6 stores holds a secret, a job's output or a teammate message.
- Every `/api` route stays behind the token: `TestEveryRouteRequiresTheToken`
  walks `g.apiRoutes`.
- Tests: Vitest 4 with jsdom; any test that needs storage injects
  `memoryStorage()` from `web/src/app/storage.ts`, never `localStorage`.
  jsdom has no `ResizeObserver`; a test that needs one installs the
  `stubResizeObserver` helper Task 6 adds to `web/src/test/layout.ts` and
  restores it. A test that drives time uses `vi.useFakeTimers()` and
  restores real timers in `afterEach`.
- E2E: every browser spec runs against `internal/web/cmd/webfake`; the M6
  surfaces use the `m6` scenario of Task 19 through the `panelApp`
  fixture; a spec that does not test the panel saves it hidden through
  `hideSessionPanel` in a `beforeEach` (Ruling R6c); axe scans run in
  light and dark with no rule exclusions and a CSP listener that fails a
  scan which broke the policy; no spec writes or compares a screenshot
  (Ruling R5).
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
  not installed in a fresh worktree, so the first web task (Task 4) runs
  `npm ci` in `web/`.

## Review Focus

1. A job must never be listed, read or stopped under a session it does
   not belong to, and stopping a job the agent already reaped must not
   fail loudly: a job of `s2`, or of a subagent of `s2`, answers 404
   `unknown_job` on every route under `s1`; a job that ended between the
   list and the press answers 404 and the row simply leaves; a stop that
   outlives the 5 s wait answers 202. Pinned by
   `TestJobsListOnlyTheSessionsOwn`, `TestJobsRefuseAnotherSessionsJob`
   and `TestJobKillAnswersEachOutcome` (Task 2), the "a stop that finds
   the job gone" case of `web/src/panel/JobsSection.test.tsx` (Task 9)
   and the e2e "stops a job with two presses" case (Task 20).
2. A burst of output or a command that never ends must not flood the tab
   or the gateway: output answers the last 64 KiB cut on a rune boundary;
   the open panel reads the list once for every section (Ruling R6a),
   every 2 s, never while the tab is hidden and never again after the
   gateway says it is not available (Ruling R6d); the open output reads
   every 1 s; a poll that fails keeps the last rows and says so in plain
   text; an unmounted panel leaves no timer and no request behind; one
   list request walks each job session's parents at most once (Ruling
   R6d). Pinned by `TestJobOutputKeepsTheTailOnARuneBoundary` and
   `TestJobsResolveEachSessionOncePerRequest` (Task 2), every case of
   `web/src/panel/useJobs.test.tsx` (Task 5) and the "keeps the rows a
   failed poll left" case of `JobsSection.test.tsx` (Task 9).
3. Opening, closing and moving between the panel, the settings, the
   reference and the sign-in dialog must never drop the keyboard to the
   body: Escape on the overlay panel hands it to the toggle, a panel that
   unmounts while focused hands it to the toggle, a section that empties
   while focused hands it to the toggle, a stopped job's row hands it to
   the section heading (or the toggle when it was the last), a Stop whose
   job ended hands it to its row, Settings closes to its trigger, a
   sign-in opened from Settings closes back into Settings, the reference
   opened from Settings closes back into Settings. Pinned by
   `web/src/panel/control.test.ts` (Task 5), the "hands the focus to the
   toggle" cases of `SessionPanelHost.test.tsx` and `SessionPanel.test.tsx`
   (Task 6), the focus cases of `JobsSection.test.tsx` (Task 9),
   `SettingsDialog.test.tsx` (Task 11), `ModelsSection.test.tsx`
   (Task 13), `ShortcutsReference.test.tsx` (Task 16) and the e2e focus
   cases (Task 20).
4. A key typed in a text field, in an IME composition or held down must
   not fire a global action: `Mod+/` inside the composer opens the
   reference only when it is the plain chord (the composer has no other
   use for it), never while composing, never on a repeat and never while
   another dialog stands; Escape in the teammate message field cancels the
   field, not the panel, and so does an Escape the composer acted on
   (Ruling R11); Enter in the reference's search does nothing.
   Pinned by `web/src/shortcuts/keys.test.ts` and the
   `useShortcutKeys` cases of `ShortcutsHost.test.tsx` (Task 16) and the
   "Escape in the message field" case of `TeamSection.test.tsx` (Task 8)
   and the "takes an Escape that closes a card" case of
   `ComposerContainer.test.tsx` (Task 6).
5. A corrupt or hand-edited `crush.fonts`, `crush.panel` or `crush.theme`
   value, a font size out of range, or a team or run row the tab cannot
   read must not break the page: the value reads as the default (docked,
   for `crush.panel`), a size
   clamps to its range, and a bad row is dropped while its neighbours
   draw. Pinned by `web/src/theme/fonts.test.ts` (Task 12),
   `web/src/panel/visibility.test.ts` (Task 5) and the "drops a row it
   cannot read" cases of `web/src/api/wire.test.ts` (Task 4).

---

## File map

Go:

- `internal/shell/background.go`, `internal/shell/background_jobs_test.go`
  (Task 1): `BackgroundShellInfo` grows to a snapshot,
  `BackgroundShell.Info`, `BackgroundShellManager.Jobs`.
- `internal/workspace/app_workspace.go`,
  `internal/workspace/app_workspace_jobs_test.go` (Task 1):
  `BackgroundJobs`, `BackgroundJobOutput`, `KillBackgroundJob`.
- `internal/web/jobs.go`, `internal/web/jobs_test.go` (Task 2):
  `jobSource`, the three routes, `registerJobRoutes`.
- `internal/web/api.go` (Task 2: one call to `registerJobRoutes`),
  `internal/web/auth_test.go` (Task 2: the `want` list).
- `internal/web/api_config.go`, `internal/web/api_config_test.go`
  (Task 3).
- `internal/web/webtest/fake_jobs.go`, `internal/web/webtest/fake_jobs_test.go`
  (Task 2); `internal/web/webtest/fake.go` (Task 2: the jobs fields;
  Task 3: `ProjectNeedsInitialization`).
- `internal/web/webtest/seed_m6.go`, `internal/web/webtest/seed_m6_test.go`,
  `internal/web/cmd/webfake/main.go` (Task 19).

`web/src/panel/` (new):

- `api.ts`, `api.test.ts`, `control.ts`, `control.test.ts`,
  `visibility.ts`, `visibility.test.ts`, `useJobs.ts`, `useJobs.test.tsx`,
  `sections.ts`, `Fold.tsx`, `testing.ts` (Task 5; Tasks 7 to 9 add to
  `sections.ts`, Tasks 8 and 9 use the client).
- `SessionPanelToggle.tsx`, `SessionPanelToggle.module.css`,
  `SessionPanelToggle.test.tsx`, `SessionPanelHost.tsx`,
  `SessionPanelHost.test.tsx`, `SessionPanel.tsx`, `SessionPanel.module.css`,
  `SessionPanel.test.tsx` (Task 6).
- `runs.ts`, `runs.test.ts`, `SubagentsSection.tsx`,
  `SubagentsSection.test.tsx` (Task 7).
- `team.ts`, `team.test.ts`, `twoPress.ts`, `TeamSection.tsx`,
  `TeamBoard.module.css`, `TeamSection.test.tsx` (Task 8).
- `jobs.ts`, `jobs.test.ts`, `JobsSection.tsx`, `JobsSection.module.css`,
  `JobsSection.test.tsx` (Task 9).

`web/src/settings/` (new):

- `api.ts`, `api.test.ts`, `launcher.ts`, `launcher.test.ts`,
  `services.ts`, `sections.ts`, `testing.ts` (Task 10; Tasks 12 to 16 add
  to `sections.ts`, and Tasks 12 and 16 to `services.ts` and
  `testing.ts`).
- `SettingsTrigger.tsx`, `SettingsHost.tsx`, `SettingsDialog.tsx`,
  `Settings.module.css`, `Section.tsx`, `SettingsDialog.test.tsx`
  (Task 11).
- `GeneralSection.tsx`, `GeneralSection.test.tsx` (Task 12).
- `ModelsSection.tsx`, `ModelsSection.test.tsx` (Task 13).
- `SystemsSection.tsx`, `SystemsSection.test.tsx` (Task 14).
- `ConfigSection.tsx`, `ConfigSection.test.tsx` (Task 15).
- `ShortcutsSection.tsx` (Task 16).

`web/src/shortcuts/` (new, Task 16): `catalog.ts`, `catalog.test.ts`,
`keys.ts`, `keys.test.ts`, `launcher.ts`, `ShortcutsHost.tsx`,
`ShortcutsHost.test.tsx`, `ShortcutsReference.tsx`, `ShortcutList.tsx`,
`Reference.module.css`, `ShortcutsReference.test.tsx`.

Elsewhere in `web/`:

- `src/api/wire.ts`, `src/api/wire.test.ts` (new), `src/store/app.ts`,
  `src/store/app.test.ts`, `src/tools/views/AgentView.tsx`,
  `src/tools/views/AgentView.test.tsx` (Task 4; `package-lock.json` is
  untouched, `npm ci` only).
- `src/App.tsx` (Tasks 6, 11, 12, 16), `src/main.tsx` (Task 12: the
  font sizes before render), `src/conversation/Conversation.tsx`,
  `src/conversation/Conversation.module.css` (Tasks 6, 7),
  `src/conversation/reveal.ts` (Task 7),
  `src/tools/ToolCall.tsx` (Task 7: `data-call-id`),
  `src/composer/Composer.tsx`, `src/composer/ComposerContainer.tsx`,
  `src/composer/ComposerContainer.test.tsx` (Task 6: the composer takes
  an Escape it acted on),
  `src/test/layout.ts` (Task 6: `stubResizeObserver`),
  `scripts/budget.mjs` (Tasks 6, 11, 16).
- `src/layout/AppFrame.tsx`, `src/layout/AppFrame.module.css`,
  `src/layout/AppFrame.test.tsx` (Task 11: the sidebar foot; Task 12: the
  theme store; Task 17: the banner), `src/theme/app.css` (Task 17).
- `src/interactions/Modal.tsx`, `src/interactions/Modal.module.css`,
  `src/interactions/Modal.test.tsx` (Task 11: the `wide` size).
- `src/theme/preference.ts`, `src/theme/preference.test.ts`,
  `src/theme/fonts.ts`, `src/theme/fonts.test.ts`,
  `src/composer/drafts.ts`, `src/composer/drafts.test.ts`,
  `src/tools/Terminal.module.css` (Task 12).
- `src/theme/panelColors.test.ts` (Tasks 6, 8, 9),
  `src/theme/settingsColors.test.ts` (Tasks 11, 16).
- `THIRD_PARTY_NOTICES.md` (Tasks 6, 8, 9, 11, 16).
- `e2e/support/webfake.ts` (Task 6: `hideSessionPanel`; Task 20: the
  `panelApp` fixture), every M1 to M5 spec (Task 6: one `beforeEach`
  each), `e2e/shell.spec.ts`, `e2e/accessibility.spec.ts` (Tasks 17, 20),
  `e2e/panels.spec.ts` (Task 20).

Docs: `docs/web-mode.md`, `README.md` (Task 18);
`docs/superpowers/specs/2026-11-27-web-ui-dsh-design.md` (Task 20).

---
## Task 1: Background job snapshots in the shell and the in-process workspace

The session panel lists a session's background jobs, and the gateway has
no way to read them: `BackgroundShellManager.List` answers ids only, and a
job keeps no start time. This task makes the manager answer a snapshot of
every job it still keeps (`Jobs`), built from a per-job `Info`, and gives
the in-process workspace three methods the gateway's optional `jobSource`
capability (Task 2) needs. The unused `BackgroundShellInfo` struct is the
snapshot's home. No agent, coordinator or schema code changes (spec
Non-goals): a stop from the browser is the manager's own `Kill`, and its
completion still reaches the session through the job broker, exactly as
when the job ends on its own.

**Files:**
- Modify: `internal/shell/background.go` (`BackgroundShellInfo`,
  `BackgroundShell`, `BackgroundShellManager.start`, new `Info`, `Jobs`)
- Create: `internal/shell/background_jobs_test.go`
- Modify: `internal/workspace/app_workspace.go` (new "Background jobs"
  block)
- Create: `internal/workspace/app_workspace_jobs_test.go`

**Interfaces:**
- Consumes: `ExitCode(err error) int` (`internal/shell/shell.go`),
  `BackgroundShellManager.prune`, `BackgroundShell.session`,
  `GetBackgroundShellManager`, `ErrBackgroundShellNotFound`,
  `testMaxJobs` (shell tests).
- Produces (Go):
  - `type BackgroundShellInfo struct { ID, Command, Description, SessionID string; StartedAt, CompletedAt time.Time; Done bool; ExitCode int }`
  - `func (bs *BackgroundShell) Info() BackgroundShellInfo`
  - `func (m *BackgroundShellManager) Jobs() []BackgroundShellInfo` (oldest first)
  - `func (w *AppWorkspace) BackgroundJobs() []shell.BackgroundShellInfo`
  - `func (w *AppWorkspace) BackgroundJobOutput(id string) (stdout, stderr string, ok bool)`
  - `func (w *AppWorkspace) KillBackgroundJob(ctx context.Context, id string) error`

- [ ] **Step 1: Write the failing shell test**

`internal/shell/background_jobs_test.go`:

```go
package shell

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// TestBackgroundShellManager_JobsReportsRunningAndFinished pins the
// snapshot the web session panel lists: every job the manager keeps,
// oldest first, with its session, its start, and how it ended.
func TestBackgroundShellManager_JobsReportsRunningAndFinished(t *testing.T) {
	t.Parallel()
	manager := newBackgroundShellManager()
	t.Cleanup(func() { manager.KillAll(context.Background()) })

	before := time.Now()
	finished, err := manager.StartWithSession(t.Context(), nil, t.TempDir(), nil, "echo out; exit 3", "fails on purpose", "s1", testMaxJobs)
	require.NoError(t, err)
	finished.Wait()
	running, err := manager.StartWithSession(t.Context(), nil, t.TempDir(), nil, "sleep 30", "", "s2", testMaxJobs)
	require.NoError(t, err)

	jobs := manager.Jobs()
	require.Len(t, jobs, 2)
	require.Equal(t, finished.ID, jobs[0].ID, "oldest first")
	require.Equal(t, "echo out; exit 3", jobs[0].Command)
	require.Equal(t, "fails on purpose", jobs[0].Description)
	require.Equal(t, "s1", jobs[0].SessionID)
	require.True(t, jobs[0].Done)
	require.Equal(t, 3, jobs[0].ExitCode)
	require.False(t, jobs[0].StartedAt.Before(before.Truncate(time.Second)))
	require.False(t, jobs[0].CompletedAt.IsZero())

	require.Equal(t, running.ID, jobs[1].ID)
	require.Equal(t, "s2", jobs[1].SessionID)
	require.False(t, jobs[1].Done)
	require.Zero(t, jobs[1].ExitCode)
	require.True(t, jobs[1].CompletedAt.IsZero(), "a running job has no completion")
}

// TestBackgroundShell_InfoFollowsALateSession pins that a job whose
// session is attached after it started reports that session.
func TestBackgroundShell_InfoFollowsALateSession(t *testing.T) {
	t.Parallel()
	manager := newBackgroundShellManager()
	t.Cleanup(func() { manager.KillAll(context.Background()) })
	job, err := manager.Start(t.Context(), nil, t.TempDir(), nil, "sleep 30", "", testMaxJobs)
	require.NoError(t, err)
	require.Equal(t, "", job.Info().SessionID)
	job.SetSessionID("s9")
	require.Equal(t, "s9", job.Info().SessionID)
}
```

- [ ] **Step 2: Run it to verify it fails**

Run: `go test ./internal/shell -run 'TestBackgroundShellManager_JobsReportsRunningAndFinished|TestBackgroundShell_InfoFollowsALateSession' -count=1`
Expected: FAIL to compile with `manager.Jobs undefined` and
`job.Info undefined`.

- [ ] **Step 3: Write the snapshot**

In `internal/shell/background.go`, add a field to `BackgroundShell` after
`WorkingDir  string`:

```go
	// startedAt is when the job was created; it never changes.
	startedAt time.Time
```

In `BackgroundShellManager.start`, add to the `bgShell` literal after
`WorkingDir:  workingDir,`:

```go
		startedAt:   time.Now(),
```

Replace the `BackgroundShellInfo` declaration (and its comment) with:

```go
// BackgroundShellInfo is a point-in-time view of one background job: what
// it runs, for which session, since when, and how it ended. The web
// session panel lists it.
type BackgroundShellInfo struct {
	ID          string
	Command     string
	Description string
	SessionID   string
	StartedAt   time.Time
	// CompletedAt is zero while the job runs.
	CompletedAt time.Time
	Done        bool
	// ExitCode is the finished command's code, and 0 while it runs.
	ExitCode int
}

// Info answers the job's snapshot. The exit error and the completion time
// are written before done closes, so a read after done is safe.
func (bs *BackgroundShell) Info() BackgroundShellInfo {
	info := BackgroundShellInfo{
		ID:          bs.ID,
		Command:     bs.Command,
		Description: bs.Description,
		SessionID:   bs.session(),
		StartedAt:   bs.startedAt,
	}
	select {
	case <-bs.done:
		info.Done = true
		info.ExitCode = ExitCode(bs.exitErr)
		if at := bs.completedAt.Load(); at != 0 {
			info.CompletedAt = time.Unix(at, 0)
		}
	default:
	}
	return info
}

// Jobs answers every job the manager still keeps, running or finished,
// oldest first. Finished jobs past their retention are pruned first, the
// way a start prunes them, so the list never shows a job whose output is
// already gone.
func (m *BackgroundShellManager) Jobs() []BackgroundShellInfo {
	m.mu.Lock()
	m.prune()
	shells := slices.Collect(maps.Values(m.shells))
	m.mu.Unlock()
	jobs := make([]BackgroundShellInfo, 0, len(shells))
	for _, shell := range shells {
		jobs = append(jobs, shell.Info())
	}
	slices.SortFunc(jobs, func(a, b BackgroundShellInfo) int {
		return cmp.Or(a.StartedAt.Compare(b.StartedAt), cmp.Compare(a.ID, b.ID))
	})
	return jobs
}
```

`cmp`, `maps`, `slices` and `time` are already imported by the file.

- [ ] **Step 4: Run the shell tests**

Run: `go test ./internal/shell -count=1 -race`
Expected: `ok`, the two new tests included.

- [ ] **Step 5: Write the failing workspace test**

`internal/workspace/app_workspace_jobs_test.go`:

```go
package workspace

import (
	"context"
	"testing"

	"github.com/charmbracelet/crush/internal/shell"
	"github.com/stretchr/testify/require"
)

// TestAppWorkspaceReadsTheProcessJobs pins the jobs capability the web
// gateway reads: the process's own background manager, through the
// in-process workspace only.
func TestAppWorkspaceReadsTheProcessJobs(t *testing.T) {
	t.Parallel()
	w := &AppWorkspace{}
	manager := shell.GetBackgroundShellManager()
	job, err := manager.StartWithSession(t.Context(), nil, t.TempDir(), nil, "echo hello; echo oops >&2", "", "ws-jobs-test", 50)
	require.NoError(t, err)
	t.Cleanup(func() { _ = manager.Remove(job.ID) })
	job.Wait()

	var found *shell.BackgroundShellInfo
	for _, info := range w.BackgroundJobs() {
		if info.ID == job.ID {
			found = &info
		}
	}
	require.NotNil(t, found, "the job is listed")
	require.Equal(t, "ws-jobs-test", found.SessionID)
	require.True(t, found.Done)

	stdout, stderr, ok := w.BackgroundJobOutput(job.ID)
	require.True(t, ok)
	require.Contains(t, stdout, "hello")
	require.Contains(t, stderr, "oops")

	_, _, ok = w.BackgroundJobOutput("no-such-job")
	require.False(t, ok)
	require.ErrorIs(t, w.KillBackgroundJob(context.Background(), "no-such-job"), shell.ErrBackgroundShellNotFound)
}
```

- [ ] **Step 6: Run it to verify it fails**

Run: `go test ./internal/workspace -run TestAppWorkspaceReadsTheProcessJobs -count=1`
Expected: FAIL to compile with `w.BackgroundJobs undefined`.

- [ ] **Step 7: Write the workspace methods**

In `internal/workspace/app_workspace.go`, add after the team methods
(`TeamInterrupt` and `teamController`):

```go
// -- Background jobs --

// BackgroundJobs answers every background job this process keeps. The
// manager belongs to the process, so only the in-process workspace can
// answer: a client/server workspace runs its jobs in the server.
func (w *AppWorkspace) BackgroundJobs() []shell.BackgroundShellInfo {
	return shell.GetBackgroundShellManager().Jobs()
}

// BackgroundJobOutput answers what a job has written so far, and whether
// the manager still keeps it.
func (w *AppWorkspace) BackgroundJobOutput(id string) (stdout, stderr string, ok bool) {
	job, ok := shell.GetBackgroundShellManager().Get(id)
	if !ok {
		return "", "", false
	}
	stdout, stderr, _, _ = job.GetOutput()
	return stdout, stderr, true
}

// KillBackgroundJob stops a job on the person's behalf, the way job_kill
// stops one for the model. The job leaves the list at once; its
// completion still reaches the session that started it, so the agent
// learns the job ended.
func (w *AppWorkspace) KillBackgroundJob(ctx context.Context, id string) error {
	return shell.GetBackgroundShellManager().Kill(ctx, id)
}
```

`shell` and `context` are already imported by the file.

- [ ] **Step 8: Run the tests and the linters**

Run: `gofumpt -w internal/shell internal/workspace && go vet ./internal/shell ./internal/workspace && go test ./internal/shell ./internal/workspace -count=1 -race`
Expected: `ok` for both packages.

- [ ] **Step 9: Commit**

```bash
git add internal/shell/background.go internal/shell/background_jobs_test.go internal/workspace/app_workspace.go internal/workspace/app_workspace_jobs_test.go
git commit -m "feat(shell): snapshot background jobs for the web panel"
```

---
## Task 2: The session jobs routes

The Background jobs section (Task 9) lists the jobs that run under the
open session (its own and its subagents'), reads one job's output while
it is expanded, and stops one. Three routes do that, under the session's
path so the session decides what a tab may touch: a job of another
session answers 404, which keeps an id the tab guessed from reaching
another conversation's work. The gateway reads jobs through `jobSource`,
an optional capability like `messagePager`: the in-process workspace has
it (Task 1); a client/server workspace does not, and the list then says
`"available": false` so the tab can tell "none" from "not listed here"
(Ruling R2; the tab then stops asking, Ruling R6d). Each request resolves
a job's session to its top-level session once: a session that failed to
resolve (each failure can cost the 2 s walk timeout) is not walked again
for the next job of the same request (Ruling R6d).

**Files:**
- Create: `internal/web/jobs.go`
- Create: `internal/web/jobs_test.go`
- Create: `internal/web/webtest/fake_jobs.go`
- Create: `internal/web/webtest/fake_jobs_test.go`
- Modify: `internal/web/api.go` (`registerAPI`)
- Modify: `internal/web/auth_test.go` (`TestEveryRouteRequiresTheToken`)

**Interfaces:**
- Consumes: `shell.BackgroundShellInfo`, `shell.ErrBackgroundShellNotFound`
  (Task 1); `(*Gateway).resolveRoot(ctx, sessionID string) string`
  (`roots.go`), `(*Gateway).sessionExists(w, r, sid) bool` (`files.go`),
  `writeError`, `writeJSON`, `g.route`; test helpers `startTest`,
  `authedClient`, `doJSON`; `Fake.AddSession`, `Fake.record`,
  `Fake.CallLog`, `Fake.GetSessionCalls`.
- Produces (Go):
  - `const maxJobOutput = 64 << 10`
  - `type jobSource interface { BackgroundJobs() []shell.BackgroundShellInfo; BackgroundJobOutput(id string) (string, string, bool); KillBackgroundJob(ctx context.Context, id string) error }`
  - `type jobInfo struct` (JSON `id`, `command`, `description`,
    `session_id`, `started_at`, `finished_at`, `done`, `exit_code`)
  - `func jobOutputText(stdout, stderr string) (string, bool)`
  - `func (g *Gateway) registerJobRoutes(api *http.ServeMux)`
  - `func (f *Fake) SetJob(job shell.BackgroundShellInfo, stdout, stderr string)`,
    `func (f *Fake) SetKillErr(err error)`, and the three `jobSource`
    methods on `*Fake`.
- Produces (wire), Task 5's `panel/api.ts` reads them:
  - `GET /api/sessions/{sid}/jobs` → 200
    `{"available":true,"jobs":[{"id":"01A","command":"npm run dev","description":"","session_id":"s1","started_at":1800000000,"finished_at":0,"done":false,"exit_code":0}]}`,
    newest start first (`finished_at` omitted while running); 404
    `unknown_session`.
  - `GET /api/sessions/{sid}/jobs/{id}/output` → 200
    `{"output":"…","truncated":false,"done":false}`; 404 `unknown_job`.
  - `POST /api/sessions/{sid}/jobs/{id}/kill` → 204 stopped, 202
    `{"stopping":true}` signalled but still exiting, 404 `unknown_job`.

- [ ] **Step 1: Write the failing fake test**

`internal/web/webtest/fake_jobs_test.go`:

```go
package webtest

import (
	"context"
	"testing"
	"time"

	"github.com/charmbracelet/crush/internal/shell"
	"github.com/stretchr/testify/require"
)

func TestFakeJobsListReadAndKill(t *testing.T) {
	t.Parallel()
	f := NewFake()
	at := time.Unix(1_800_000_000, 0)
	f.SetJob(shell.BackgroundShellInfo{ID: "002", SessionID: "s1", StartedAt: at.Add(time.Second)}, "later", "")
	f.SetJob(shell.BackgroundShellInfo{ID: "001", SessionID: "s1", StartedAt: at}, "out", "err")

	jobs := f.BackgroundJobs()
	require.Equal(t, []string{"001", "002"}, []string{jobs[0].ID, jobs[1].ID}, "oldest first, like the manager")
	stdout, stderr, ok := f.BackgroundJobOutput("001")
	require.True(t, ok)
	require.Equal(t, "out", stdout)
	require.Equal(t, "err", stderr)

	require.NoError(t, f.KillBackgroundJob(context.Background(), "001"))
	require.ErrorIs(t, f.KillBackgroundJob(context.Background(), "001"), shell.ErrBackgroundShellNotFound)
	require.Len(t, f.BackgroundJobs(), 1)
	require.Contains(t, f.CallLog(), "KillBackgroundJob:001")
}
```

- [ ] **Step 2: Write the failing gateway tests**

`internal/web/jobs_test.go`:

```go
package web

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/charmbracelet/crush/internal/session"
	"github.com/charmbracelet/crush/internal/shell"
	"github.com/charmbracelet/crush/internal/web/webtest"
	"github.com/charmbracelet/crush/internal/workspace"
	"github.com/stretchr/testify/require"
)

// jobsFixture starts a gateway whose fake holds four jobs: one of s1, one
// of a subagent of s1, one of s2 and one with no session.
func jobsFixture(t *testing.T) (*Gateway, *webtest.Fake) {
	t.Helper()
	g, fake := startTest(t)
	at := time.Unix(1_800_000_000, 0)
	fake.AddSession(session.Session{ID: "s2", Title: "Other"})
	fake.AddSession(session.Session{ID: "s1-child", ParentSessionID: "s1", Title: "Sub"})
	fake.SetJob(shell.BackgroundShellInfo{ID: "A", Command: "npm run dev", SessionID: "s1", StartedAt: at}, "listening on 5173\n", "")
	fake.SetJob(shell.BackgroundShellInfo{
		ID: "B", Command: "go test ./...", Description: "tests", SessionID: "s1-child",
		StartedAt: at.Add(time.Second), CompletedAt: at.Add(5 * time.Second), Done: true, ExitCode: 2,
	}, "FAIL\n", "exit status 2\n")
	fake.SetJob(shell.BackgroundShellInfo{ID: "C", Command: "sleep 99", SessionID: "s2", StartedAt: at}, "", "")
	fake.SetJob(shell.BackgroundShellInfo{ID: "D", Command: "orphan", StartedAt: at}, "", "")
	return g, fake
}

func listJobs(t *testing.T, g *Gateway, c *http.Client, sid string) (int, jobList) {
	t.Helper()
	rsp, body := doJSON(t, c, http.MethodGet, g.URL()+"/api/sessions/"+sid+"/jobs", "")
	rsp.Body.Close()
	var list jobList
	if rsp.StatusCode == http.StatusOK {
		require.NoError(t, json.Unmarshal(body, &list))
	}
	return rsp.StatusCode, list
}

func TestJobsListOnlyTheSessionsOwn(t *testing.T) {
	t.Parallel()
	g, _ := jobsFixture(t)
	c := authedClient(t, g)

	status, list := listJobs(t, g, c, "s1")
	require.Equal(t, http.StatusOK, status)
	require.True(t, list.Available)
	require.Equal(t, []jobInfo{
		{
			ID: "B", Command: "go test ./...", Description: "tests", SessionID: "s1-child",
			StartedAt: 1_800_000_001, FinishedAt: 1_800_000_005, Done: true, ExitCode: 2,
		},
		{ID: "A", Command: "npm run dev", SessionID: "s1", StartedAt: 1_800_000_000},
	}, list.Jobs, "the session's own and its subagents', newest first")

	status, list = listJobs(t, g, c, "s2")
	require.Equal(t, http.StatusOK, status)
	require.Len(t, list.Jobs, 1)
	require.Equal(t, "C", list.Jobs[0].ID)

	status, _ = listJobs(t, g, c, "missing")
	require.Equal(t, http.StatusNotFound, status)
}

func TestJobsRefuseAnotherSessionsJob(t *testing.T) {
	t.Parallel()
	g, fake := jobsFixture(t)
	c := authedClient(t, g)
	for _, target := range []string{
		"/api/sessions/s1/jobs/C/output",
		"/api/sessions/s1/jobs/D/output",
		"/api/sessions/s1/jobs/nope/output",
	} {
		rsp, body := doJSON(t, c, http.MethodGet, g.URL()+target, "")
		rsp.Body.Close()
		require.Equal(t, http.StatusNotFound, rsp.StatusCode, target)
		require.Contains(t, string(body), "unknown_job", target)
	}
	rsp, body := doJSON(t, c, http.MethodPost, g.URL()+"/api/sessions/s1/jobs/C/kill", "")
	rsp.Body.Close()
	require.Equal(t, http.StatusNotFound, rsp.StatusCode)
	require.Contains(t, string(body), "unknown_job")
	require.NotContains(t, fake.CallLog(), "KillBackgroundJob:C", "another session's job is never touched")
}

func TestJobOutputAnswersTheJobsText(t *testing.T) {
	t.Parallel()
	g, _ := jobsFixture(t)
	c := authedClient(t, g)
	rsp, body := doJSON(t, c, http.MethodGet, g.URL()+"/api/sessions/s1/jobs/B/output", "")
	rsp.Body.Close()
	require.Equal(t, http.StatusOK, rsp.StatusCode)
	require.JSONEq(t, `{"output":"FAIL\n\n[stderr]\nexit status 2\n","truncated":false,"done":true}`, string(body))
}

func TestJobOutputKeepsTheTailOnARuneBoundary(t *testing.T) {
	t.Parallel()
	text, truncated := jobOutputText("out", "")
	require.Equal(t, "out", text)
	require.False(t, truncated)
	text, _ = jobOutputText("", "boom")
	require.Equal(t, "[stderr]\nboom", text)
	text, _ = jobOutputText("out\n", "err")
	require.Equal(t, "out\n\n[stderr]\nerr", text)

	// "a" then two-byte runes: the plain cut would land on the second byte
	// of the first rune, which must move forward to the next rune start.
	long := "a" + strings.Repeat("é", maxJobOutput/2) + "b"
	text, truncated = jobOutputText(long, "")
	require.True(t, truncated)
	require.True(t, utf8.ValidString(text))
	require.True(t, strings.HasSuffix(text, "éb"))
	require.LessOrEqual(t, len(text), maxJobOutput)
}

func TestJobKillAnswersEachOutcome(t *testing.T) {
	t.Parallel()
	g, fake := jobsFixture(t)
	c := authedClient(t, g)
	kill := func(id string) (int, string) {
		rsp, body := doJSON(t, c, http.MethodPost, g.URL()+"/api/sessions/s1/jobs/"+id+"/kill", "")
		rsp.Body.Close()
		return rsp.StatusCode, string(body)
	}

	status, _ := kill("A")
	require.Equal(t, http.StatusNoContent, status)
	require.Contains(t, fake.CallLog(), "KillBackgroundJob:A")
	_, list := listJobs(t, g, c, "s1")
	require.Len(t, list.Jobs, 1, "a stopped job leaves the list")

	status, body := kill("A")
	require.Equal(t, http.StatusNotFound, status, "a job already gone answers 404")
	require.Contains(t, body, "unknown_job")

	fake.SetKillErr(errors.New("kill signal sent, process may still be exiting"))
	status, body = kill("B")
	require.Equal(t, http.StatusAccepted, status)
	require.JSONEq(t, `{"stopping":true}`, body)
}

// noJobs hides the fake's jobs capability: only the Workspace methods are
// promoted through the embedded interface, as for a client/server
// workspace.
type noJobs struct{ workspace.Workspace }

func TestJobsAnswerUnavailableWithoutTheCapability(t *testing.T) {
	t.Parallel()
	fake := webtest.NewFake()
	fake.SetJob(shell.BackgroundShellInfo{ID: "A", SessionID: "s1"}, "", "")
	g, err := Start(t.Context(), Options{Workspace: noJobs{fake}, DockerMCPAvailable: func() bool { return false }})
	require.NoError(t, err)
	t.Cleanup(func() { _ = g.Shutdown(context.Background()) })
	c := authedClient(t, g)

	rsp, body := doJSON(t, c, http.MethodGet, g.URL()+"/api/sessions/s1/jobs", "")
	rsp.Body.Close()
	require.Equal(t, http.StatusOK, rsp.StatusCode)
	require.JSONEq(t, `{"available":false,"jobs":[]}`, string(body))
	rsp, _ = doJSON(t, c, http.MethodGet, g.URL()+"/api/sessions/s1/jobs/A/output", "")
	rsp.Body.Close()
	require.Equal(t, http.StatusNotFound, rsp.StatusCode)
	rsp, _ = doJSON(t, c, http.MethodPost, g.URL()+"/api/sessions/s1/jobs/A/kill", "")
	rsp.Body.Close()
	require.Equal(t, http.StatusNotFound, rsp.StatusCode)
}

// TestJobsResolveEachSessionOncePerRequest pins Ruling R6d: three jobs of
// a session the store cannot find cost one failed walk, not three.
func TestJobsResolveEachSessionOncePerRequest(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	c := authedClient(t, g)
	at := time.Unix(1_800_000_000, 0)
	for _, id := range []string{"G1", "G2", "G3"} {
		fake.SetJob(shell.BackgroundShellInfo{ID: id, Command: "sleep 9", SessionID: "ghost", StartedAt: at}, "", "")
	}
	before := fake.GetSessionCalls()
	status, list := listJobs(t, g, c, "s1")
	require.Equal(t, http.StatusOK, status)
	require.Empty(t, list.Jobs, "a job whose session cannot be read belongs to nobody")
	require.Equal(t, before+2, fake.GetSessionCalls(), "one read for s1 itself, one failed walk for ghost")
}
```

In `internal/web/auth_test.go`, `TestEveryRouteRequiresTheToken`, add to
the `want` list after `"GET /api/workspace/search",`:

```go
		"GET /api/sessions/{sid}/jobs",
		"GET /api/sessions/{sid}/jobs/{id}/output",
		"POST /api/sessions/{sid}/jobs/{id}/kill",
```

- [ ] **Step 3: Run them to verify they fail**

Run: `go test ./internal/web/... -run 'TestFakeJobs|TestJob|TestEveryRouteRequiresTheToken' -count=1`
Expected: FAIL to compile with `f.SetJob undefined`, `undefined:
jobList` and `undefined: jobOutputText`.

- [ ] **Step 4: Write the fake's jobs**

`internal/web/webtest/fake_jobs.go`:

```go
package webtest

import (
	"cmp"
	"context"
	"fmt"
	"maps"
	"slices"

	"github.com/charmbracelet/crush/internal/shell"
)

// fakeJob is one background job the fake keeps, with its output.
type fakeJob struct {
	info           shell.BackgroundShellInfo
	stdout, stderr string
}

// SetJob adds or replaces a background job and its output. A test or
// webfake calls it before or while the gateway runs.
func (f *Fake) SetJob(job shell.BackgroundShellInfo, stdout, stderr string) {
	f.jobsMu.Lock()
	defer f.jobsMu.Unlock()
	if f.jobs == nil {
		f.jobs = map[string]fakeJob{}
	}
	f.jobs[job.ID] = fakeJob{info: job, stdout: stdout, stderr: stderr}
}

// SetKillErr makes every KillBackgroundJob that finds its job answer err,
// after it took the job out, the way the manager answers a job that has
// not exited when its wait ends.
func (f *Fake) SetKillErr(err error) {
	f.jobsMu.Lock()
	defer f.jobsMu.Unlock()
	f.killErr = err
}

// BackgroundJobs answers the jobs oldest first, as the manager does.
func (f *Fake) BackgroundJobs() []shell.BackgroundShellInfo {
	f.jobsMu.Lock()
	defer f.jobsMu.Unlock()
	jobs := make([]shell.BackgroundShellInfo, 0, len(f.jobs))
	for _, job := range slices.Collect(maps.Values(f.jobs)) {
		jobs = append(jobs, job.info)
	}
	slices.SortFunc(jobs, func(a, b shell.BackgroundShellInfo) int {
		return cmp.Or(a.StartedAt.Compare(b.StartedAt), cmp.Compare(a.ID, b.ID))
	})
	return jobs
}

func (f *Fake) BackgroundJobOutput(id string) (string, string, bool) {
	f.jobsMu.Lock()
	defer f.jobsMu.Unlock()
	job, ok := f.jobs[id]
	return job.stdout, job.stderr, ok
}

func (f *Fake) KillBackgroundJob(_ context.Context, id string) error {
	f.record("KillBackgroundJob:" + id)
	f.jobsMu.Lock()
	defer f.jobsMu.Unlock()
	if _, ok := f.jobs[id]; !ok {
		return fmt.Errorf("%w: %s", shell.ErrBackgroundShellNotFound, id)
	}
	delete(f.jobs, id)
	return f.killErr
}
```

In `internal/web/webtest/fake.go`, add to the `Fake` struct after the
`batchSessions map[string]string` field:

```go
	// jobsMu guards jobs and killErr, the background jobs fake_jobs.go
	// serves. It is its own lock, like batchMu.
	jobsMu  sync.Mutex
	jobs    map[string]fakeJob
	killErr error
```

- [ ] **Step 5: Write the routes**

`internal/web/jobs.go`:

```go
package web

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"unicode/utf8"

	"github.com/charmbracelet/crush/internal/shell"
	"github.com/charmbracelet/crush/internal/workspace"
)

// maxJobOutput bounds one output answer: the tail a person reads in the
// panel, not the whole buffer a job keeps.
const maxJobOutput = 64 << 10

// jobSource is the optional workspace capability the jobs routes read:
// the background shells of the process that runs the agent. The
// in-process workspace implements it; a client/server workspace runs its
// jobs in the server and does not, so the list says it is not available
// instead of claiming there are none.
type jobSource interface {
	BackgroundJobs() []shell.BackgroundShellInfo
	BackgroundJobOutput(id string) (stdout, stderr string, ok bool)
	KillBackgroundJob(ctx context.Context, id string) error
}

var _ jobSource = (*workspace.AppWorkspace)(nil)

// jobInfo is one background job as the panel lists it. Times are Unix
// seconds; finished_at is omitted while the job runs.
type jobInfo struct {
	ID          string `json:"id"`
	Command     string `json:"command"`
	Description string `json:"description,omitempty"`
	SessionID   string `json:"session_id"`
	StartedAt   int64  `json:"started_at"`
	FinishedAt  int64  `json:"finished_at,omitempty"`
	Done        bool   `json:"done"`
	ExitCode    int    `json:"exit_code"`
}

type jobList struct {
	Available bool      `json:"available"`
	Jobs      []jobInfo `json:"jobs"`
}

type jobOutputResponse struct {
	Output    string `json:"output"`
	Truncated bool   `json:"truncated"`
	Done      bool   `json:"done"`
}

// registerJobRoutes installs the session's background jobs routes. Like
// every API route they register through g.route so the auth test walks
// them.
func (g *Gateway) registerJobRoutes(api *http.ServeMux) {
	g.route(api, "GET /api/sessions/{sid}/jobs", g.handleListJobs)
	g.route(api, "GET /api/sessions/{sid}/jobs/{id}/output", g.handleJobOutput)
	g.route(api, "POST /api/sessions/{sid}/jobs/{id}/kill", g.handleKillJob)
}

func jobInfoFrom(job shell.BackgroundShellInfo) jobInfo {
	info := jobInfo{
		ID:          job.ID,
		Command:     job.Command,
		Description: job.Description,
		SessionID:   job.SessionID,
		StartedAt:   job.StartedAt.Unix(),
		Done:        job.Done,
		ExitCode:    job.ExitCode,
	}
	if !job.CompletedAt.IsZero() {
		info.FinishedAt = job.CompletedAt.Unix()
	}
	return info
}

// sessionJobs answers the jobs that run under the top-level session sid:
// its own and its subagents', newest start first. A job with no session
// belongs to nobody the panel shows. Each job session is resolved once
// per request: resolveRoot remembers a walk that worked but not one that
// failed, and a failed walk can take its whole timeout, so the request
// keeps its own answers and skips a session that already failed
// (Ruling R6d).
func (g *Gateway) sessionJobs(ctx context.Context, src jobSource, sid string) []shell.BackgroundShellInfo {
	var out []shell.BackgroundShellInfo
	roots := map[string]string{}
	for _, job := range src.BackgroundJobs() {
		if job.SessionID == "" {
			continue
		}
		root, seen := roots[job.SessionID]
		if !seen {
			root = g.resolveRoot(ctx, job.SessionID)
			roots[job.SessionID] = root
		}
		if root != sid {
			continue
		}
		out = append(out, job)
	}
	slices.Reverse(out)
	return out
}

func (g *Gateway) handleListJobs(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("sid")
	if !g.sessionExists(w, r, sid) {
		return
	}
	src, ok := g.ws.(jobSource)
	if !ok {
		writeJSON(w, http.StatusOK, jobList{Available: false, Jobs: []jobInfo{}})
		return
	}
	jobs := g.sessionJobs(r.Context(), src, sid)
	out := make([]jobInfo, 0, len(jobs))
	for _, job := range jobs {
		out = append(out, jobInfoFrom(job))
	}
	writeJSON(w, http.StatusOK, jobList{Available: true, Jobs: out})
}

// sessionJob finds the job the path names under its session, and answers
// 404 itself when there is none: another session's job, a job already
// reaped, and a workspace without jobs all read the same.
func (g *Gateway) sessionJob(w http.ResponseWriter, r *http.Request) (jobSource, shell.BackgroundShellInfo, bool) {
	if src, ok := g.ws.(jobSource); ok {
		id := r.PathValue("id")
		for _, job := range g.sessionJobs(r.Context(), src, r.PathValue("sid")) {
			if job.ID == id {
				return src, job, true
			}
		}
	}
	writeError(w, http.StatusNotFound, "unknown_job", "no such background job in this session")
	return nil, shell.BackgroundShellInfo{}, false
}

// jobOutputText joins stdout and stderr the way the agent's completion
// notice does, and keeps the last maxJobOutput bytes, moved forward to a
// rune start so the answer stays valid UTF-8.
func jobOutputText(stdout, stderr string) (string, bool) {
	text := stdout
	if stderr != "" {
		if text != "" {
			text += "\n"
		}
		text += "[stderr]\n" + stderr
	}
	if len(text) <= maxJobOutput {
		return text, false
	}
	cut := len(text) - maxJobOutput
	for cut < len(text) && !utf8.RuneStart(text[cut]) {
		cut++
	}
	return text[cut:], true
}

func (g *Gateway) handleJobOutput(w http.ResponseWriter, r *http.Request) {
	src, job, ok := g.sessionJob(w, r)
	if !ok {
		return
	}
	stdout, stderr, found := src.BackgroundJobOutput(job.ID)
	if !found {
		writeError(w, http.StatusNotFound, "unknown_job", "no such background job in this session")
		return
	}
	text, truncated := jobOutputText(stdout, stderr)
	writeJSON(w, http.StatusOK, jobOutputResponse{Output: text, Truncated: truncated, Done: job.Done})
}

// handleKillJob stops a job. The stop outlives the request, like the MCP
// start action: a tab that gives up must not leave a job half stopped.
// The manager takes the job out of its list before it waits, so a wait
// that runs out still means the job is going: that answers 202.
func (g *Gateway) handleKillJob(w http.ResponseWriter, r *http.Request) {
	src, job, ok := g.sessionJob(w, r)
	if !ok {
		return
	}
	err := src.KillBackgroundJob(context.WithoutCancel(r.Context()), job.ID)
	switch {
	case err == nil:
		w.WriteHeader(http.StatusNoContent)
	case errors.Is(err, shell.ErrBackgroundShellNotFound):
		writeError(w, http.StatusNotFound, "unknown_job", "no such background job in this session")
	default:
		slog.Debug("Background job still stopping", "job", job.ID, "error", err)
		writeJSON(w, http.StatusAccepted, map[string]bool{"stopping": true})
	}
}
```

In `internal/web/api.go`, `registerAPI`, add after
`g.registerWorkspaceRoutes(api)`:

```go
	g.registerJobRoutes(api)
```

- [ ] **Step 6: Run the tests and verify they pass**

Run: `gofumpt -w internal/web && go vet ./internal/web/... && go test -race ./internal/web/... -count=1`
Expected: `ok` for `internal/web` and `internal/web/webtest`;
`TestEveryRouteRequiresTheToken` walks the three new routes.

- [ ] **Step 7: Commit**

```bash
git add internal/web/jobs.go internal/web/jobs_test.go internal/web/api.go internal/web/auth_test.go internal/web/webtest/fake.go internal/web/webtest/fake_jobs.go internal/web/webtest/fake_jobs_test.go
git commit -m "feat(web): list, read and stop a session's background jobs"
```

---
## Task 3: The config answer says whether the project needs initializing

Settings > Config offers **Initialize project** (`POST /api/project/init`)
the way the terminal's onboarding does. The terminal only offers it while
the project is not initialized; the tab should say which state it is in
rather than offer a re-run silently. `GET /api/config` gains
`project_needs_init`, read from `ProjectNeedsInitialization`, which every
workspace already implements. A read that fails answers `false` and logs,
so the button still works and only its hint is lost; so does a read that
takes longer than 2 s (Ruling R11): the call takes no context, so the
gateway waits for it under its own deadline and leaves a slow one to
finish on its own.

**Files:**
- Modify: `internal/web/api_config.go` (`handleConfigGet`)
- Modify: `internal/web/api_config_test.go`
  (`TestConfigGetAnswersAgentTeams`, new
  `TestConfigGetAnswersProjectInit`)
- Modify: `internal/web/webtest/fake.go` (`ProjectNeedsInitialization`,
  `SetProjectNeedsInit`, `HoldProjectNeedsInit`)

**Interfaces:**
- Consumes: `workspace.Workspace.ProjectNeedsInitialization() (bool, error)`.
- Produces (Go): `func (f *Fake) SetProjectNeedsInit(needs bool, err error)`,
  `func (f *Fake) HoldProjectNeedsInit() (release func())`,
  `const projectInitTimeout = 2 * time.Second`,
  `func (g *Gateway) projectNeedsInit() bool`.
- Produces (wire): `GET /api/config` → `{"agent_teams":false,"project_needs_init":true}`.
  Task 10's `settings/api.ts` reads it.

- [ ] **Step 1: Write the failing test**

In `internal/web/api_config_test.go`, change the expected body of
`TestConfigGetAnswersAgentTeams` to:

```go
	require.JSONEq(t, `{"agent_teams":false,"project_needs_init":false}`, string(body))
```

and add (with `"errors"` and `"time"` in the imports):

```go
func TestConfigGetAnswersProjectInit(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	c := authedClient(t, g)
	read := func() string {
		rsp, body := doJSON(t, c, http.MethodGet, g.URL()+"/api/config", "")
		rsp.Body.Close()
		require.Equal(t, http.StatusOK, rsp.StatusCode)
		return string(body)
	}
	fake.SetProjectNeedsInit(true, nil)
	require.JSONEq(t, `{"agent_teams":false,"project_needs_init":true}`, read())
	// A failed read hides the hint, never the page: the button still
	// works and the terminal decides.
	fake.SetProjectNeedsInit(true, errors.New("stat failed"))
	require.JSONEq(t, `{"agent_teams":false,"project_needs_init":false}`, read())
}

// TestConfigGetDoesNotWaitOnASlowProjectRead pins Ruling R11: a project
// read that hangs (a stat on a dead network mount) costs the page its
// hint after 2 s, never the page.
func TestConfigGetDoesNotWaitOnASlowProjectRead(t *testing.T) {
	t.Parallel()
	g, fake := startTest(t)
	c := authedClient(t, g)
	fake.SetProjectNeedsInit(true, nil)
	release := fake.HoldProjectNeedsInit()
	t.Cleanup(release)
	started := time.Now()
	rsp, body := doJSON(t, c, http.MethodGet, g.URL()+"/api/config", "")
	rsp.Body.Close()
	require.Equal(t, http.StatusOK, rsp.StatusCode)
	require.JSONEq(t, `{"agent_teams":false,"project_needs_init":false}`, string(body))
	require.Less(t, time.Since(started), projectInitTimeout+time.Second)
}
```

- [ ] **Step 2: Run it to verify it fails**

Run: `go test ./internal/web -run 'TestConfigGet' -count=1`
Expected: FAIL to compile with `fake.SetProjectNeedsInit undefined`.

- [ ] **Step 3: Write the fake and the field**

In `internal/web/webtest/fake.go`, add two fields to the `Fake` struct
after `teamErr    error`:

```go
	projectNeedsInit     bool
	projectNeedsInitErr  error
	projectNeedsInitHold chan struct{}
```

and after `MarkProjectInitialized`:

```go
// ProjectNeedsInitialization answers what SetProjectNeedsInit set: false
// with no error by default. While HoldProjectNeedsInit holds it, it waits
// for the release first, as a stat on a dead mount would.
func (f *Fake) ProjectNeedsInitialization() (bool, error) {
	f.mu.Lock()
	hold := f.projectNeedsInitHold
	f.mu.Unlock()
	if hold != nil {
		<-hold
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.projectNeedsInit, f.projectNeedsInitErr
}

// HoldProjectNeedsInit makes ProjectNeedsInitialization wait until the
// returned release is called; release may be called more than once.
func (f *Fake) HoldProjectNeedsInit() (release func()) {
	hold := make(chan struct{})
	f.mu.Lock()
	f.projectNeedsInitHold = hold
	f.mu.Unlock()
	var once sync.Once
	return func() {
		once.Do(func() {
			close(hold)
			f.mu.Lock()
			f.projectNeedsInitHold = nil
			f.mu.Unlock()
		})
	}
}

// SetProjectNeedsInit sets what ProjectNeedsInitialization answers.
func (f *Fake) SetProjectNeedsInit(needs bool, err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.projectNeedsInit, f.projectNeedsInitErr = needs, err
}
```

Replace `internal/web/api_config.go` with:

```go
package web

import (
	"log/slog"
	"net/http"
	"time"
)

// projectInitTimeout bounds the project-state read: a stat that hangs (a
// dead network mount) must not hold the settings page (Ruling R11).
const projectInitTimeout = 2 * time.Second

// handleConfigGet answers the settings a tab renders: the Agent Teams
// toggle and whether the project still needs the onboarding's
// initialization.
func (g *Gateway) handleConfigGet(w http.ResponseWriter, _ *http.Request) {
	teams := false
	if cfg := g.ws.Config(); cfg != nil {
		teams = cfg.Options.GetAgentTeams()
	}
	writeJSON(w, http.StatusOK, map[string]any{"agent_teams": teams, "project_needs_init": g.projectNeedsInit()})
}

// projectNeedsInit reads whether the project still needs initializing,
// under projectInitTimeout. A read that fails or runs out of time answers
// false: the button still works, and only its hint is lost. The read takes
// no context, so a slow one finishes on its own and its answer is dropped.
func (g *Gateway) projectNeedsInit() bool {
	type answer struct {
		needs bool
		err   error
	}
	done := make(chan answer, 1)
	go func() {
		needs, err := g.ws.ProjectNeedsInitialization()
		done <- answer{needs: needs, err: err}
	}()
	timer := time.NewTimer(projectInitTimeout)
	defer timer.Stop()
	select {
	case got := <-done:
		if got.err != nil {
			slog.Warn("Web config could not read the project state", "error", got.err)
			return false
		}
		return got.needs
	case <-timer.C:
		slog.Warn("Web config timed out reading the project state", "timeout", projectInitTimeout)
		return false
	}
}
```

- [ ] **Step 4: Run the tests and verify they pass**

Run: `gofumpt -w internal/web && go test -race ./internal/web/... -count=1 && ./scripts/check_log_capitalization.sh`
Expected: `ok` for both packages; the log check exits 0.

- [ ] **Step 5: Commit**

```bash
git add internal/web/api_config.go internal/web/api_config_test.go internal/web/webtest/fake.go
git commit -m "feat(web): say whether the project needs initializing"
```

---
## Task 4: The store keeps the team, the runs, each subagent's error and the systems and config revisions

The panel and the settings read state the gateway already sends and the
tab throws away: the `agent_runs` list (the store only learns child ids
from it), the `team_state` board (the wire schema pins `team_id` and
nothing reduces it), the `lsp_event`, `mcp_event`, `config_changed` and
`config_stale` frames (parsed as unknowns, never reduced). This task keeps
them. It also closes the M4 carry on subagent errors: a watched child's
`web_error` no longer takes the `error` slot the open session's end-of-log
row reads (Ruling M13 left it there "until M6's session panel"); it goes
to `childErrors` by the child's id, where the child's tool row
(`AgentView`) and its panel row (Task 7) read it.

**Files:**
- Modify: `web/src/api/wire.ts` (`agentRunSchema`, new `teamMemberSchema`,
  `teamTaskSchema`, `teamStateSchema`, `bootstrapSchema.team`,
  `payloadSchemas.team_state`)
- Create: `web/src/api/wire.test.ts`
- Modify: `web/src/store/app.ts` (`AppState`, `createAppStore`,
  `reduceBootstrap`, `reduceFrame`, `dropSession`, new `emptyTeam`,
  `maxChildErrors`, `withChildError`, `withoutEntry`)
- Modify: `web/src/store/app.test.ts`
- Modify: `web/src/tools/views/AgentView.tsx` (`useChildError`)
- Modify: `web/src/tools/views/AgentView.test.tsx`

**Interfaces:**
- Consumes: `rowsOf` (`api/wire.ts`), the golden frames
  (`internal/web/testdata/frames.golden.json`).
- Produces (TS):
  - `AgentRun` gains `id`, `name`, `status`, `started_at`, `finished_at`
    (all strings, `''` when absent).
  - `type TeamMember = { id; name; role; description; role_name; model; session_id; parent_session_id; status; failed: boolean }`
  - `type TeamTask = { id; revision: number; subject; description; status; owner_id; owner_name; blocked_by: string[]; ready: boolean; session_id }`
  - `type TeamState = { team_id: string; members: TeamMember[]; tasks: TeamTask[] }`
  - `AppState.agentRuns: AgentRun[]`, `AppState.team: TeamState`,
    `AppState.childErrors: Record<string, WebError>`,
    `AppState.systemsRevision: number`, `AppState.configRevision: number`,
    `AppState.configStale: boolean`
  - `export const emptyTeam: TeamState`, `export const maxChildErrors = 32`

- [ ] **Step 1: Install the web dependencies**

Run: `cd web && npm ci; cd ..`
Expected: `added … packages`, no change to `package-lock.json`.

- [ ] **Step 2: Write the failing wire tests**

`web/src/api/wire.test.ts`:

```ts
import { afterEach, describe, expect, it, vi } from 'vitest'

import golden from '../../../internal/web/testdata/frames.golden.json'
import { agentRunSchema, bootstrapSchema, parseFrame, teamStateSchema } from './wire'

afterEach(() => vi.restoreAllMocks())

describe('teamStateSchema', () => {
  it('reads the golden board with every field the panel shows', () => {
    const team = teamStateSchema.parse(golden.team_state.payload)
    expect(team.team_id).toBe('team-1')
    expect(team.members[0]).toMatchObject({ name: 'alice', role: 'teammate', parent_session_id: 's1', status: 'running' })
    expect(team.tasks[0]).toMatchObject({
      id: 'task-1',
      subject: 'Port the parser',
      status: 'in_progress',
      owner_name: 'alice',
      blocked_by: [],
      ready: false,
      session_id: 's1',
    })
  })

  it('drops a row it cannot read and keeps its neighbours', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const team = teamStateSchema.parse({
      team_id: 't',
      members: [{ id: 'm1', name: 'alice' }, { name: 42 }],
      tasks: [{ id: 'x' }, { id: 't1', revision: 1, subject: 'Ship', status: 'pending' }],
    })
    expect(team.members.map((member) => member.name)).toEqual(['alice'])
    expect(team.tasks.map((task) => task.id)).toEqual(['t1'])
    expect(team.tasks[0]).toMatchObject({ description: '', owner_name: '', blocked_by: [], ready: false })
  })

  it('reads an empty board from a gateway that sent none', () => {
    expect(teamStateSchema.parse({})).toMatchObject({ team_id: '', members: [], tasks: [] })
  })
})

describe('agentRunSchema', () => {
  it('keeps the fields the Subagents section shows', () => {
    const run = agentRunSchema.parse(golden.agent_runs.payload[0])
    expect(run).toMatchObject({
      id: 'sub-1',
      kind: 'subagent',
      name: 'Map the parser',
      session_id: 'sub-1',
      parent_session_id: 's1',
      status: 'running',
      started_at: '2026-11-22T12:00:00Z',
      finished_at: '',
    })
  })
})

describe('the bootstrap and the team frame', () => {
  it('parse a team and a bootstrap without one', () => {
    const frame = parseFrame(JSON.stringify(golden.team_state))
    expect((frame.payload as { tasks: unknown[] }).tasks).toHaveLength(1)
    const bootstrap = bootstrapSchema.parse({ ...golden.bootstrap.payload, team: undefined })
    expect(bootstrap.team).toBeUndefined()
  })
})
```

- [ ] **Step 3: Write the failing store tests**

In `web/src/store/app.test.ts`, change the last line of `it('drops a
watch the gateway refuses and keeps the child unknown', …)` from
`expect(store.get().error?.code).toBe('unknown_session')` to:

```ts
    expect(store.get().childErrors[child.id]?.code).toBe('unknown_session')
    expect(store.get().error, "a child's refusal never takes the open session's slot").toBeNull()
```

replace the body of `it("is cleared when the child's snapshot lands", …)`
in `describe('a refusal about a subagent session', …)` with:

```ts
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.watchChild(child.id)
    store.applyFrame(
      frame('web_error', { session_id: child.id, code: 'snapshot_failed', error: 'the session could not be read' }, 6),
    )
    expect(store.get().childErrors[child.id]?.code).toBe('snapshot_failed')
    store.applyFrame(snapshot(child.id, [msg('c1', 'child says', child.id)], 's1'))
    expect(store.get().childErrors).toEqual({})
```

and add at the end of the file:

```ts
describe('the panel state', () => {
  it('keeps the run list from the bootstrap and from every run frame', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top], [agentRunOf(child.id)]))
    expect(store.get().agentRuns.map((run) => run.session_id)).toEqual([child.id])
    store.applyFrame(runFrame([]))
    expect(store.get().agentRuns).toEqual([])
    store.applyFrame(runFrame([agentRunOf('a2$$tc-2'), agentRunOf('team-m-1', 'teammate')]))
    expect(store.get().agentRuns.map((run) => run.kind)).toEqual(['subagent', 'teammate'])
  })

  it('keeps the team from the bootstrap and from every team frame', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    expect(store.get().team).toEqual(emptyTeam)
    const team = { team_id: 't', members: [], tasks: [{ id: 'k', revision: 1, subject: 'Ship', status: 'pending' }] }
    store.applyFrame(frame('team_state', teamStateSchema.parse(team), 8))
    expect(store.get().team.tasks.map((task) => task.subject)).toEqual(['Ship'])
    store.applyBootstrap(bootstrapSchema.parse({ ...bootstrapPayload([top]), team }))
    expect(store.get().team.team_id).toBe('t')
  })

  it("gives a watched child's error its own home", () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.watchChild(child.id)
    store.applyFrame(frame('web_error', { session_id: 's1', code: 'prompt_failed', error: 'the open one' }, 6))
    store.applyFrame(frame('web_error', { session_id: child.id, code: 'prompt_failed', error: 'the child' }, 7))
    expect(store.get().error?.error).toBe('the open one')
    expect(store.get().childErrors[child.id]?.error).toBe('the child')
    expect(store.get().failures[child.id]).toBe(1)
  })

  it('keeps the newest child errors only', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    for (let index = 0; index <= maxChildErrors; index += 1) {
      store.applyFrame(frame('web_error', { session_id: `m${index}$$tc`, code: 'prompt_failed', error: 'x' }, 6))
    }
    const kept = Object.keys(store.get().childErrors)
    expect(kept).toHaveLength(maxChildErrors)
    expect(kept).not.toContain('m0$$tc')
    expect(kept).toContain(`m${maxChildErrors}$$tc`)
  })

  it('forgets a deleted child’s error', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.applyFrame(frame('web_error', { session_id: child.id, code: 'prompt_failed', error: 'x' }, 6))
    store.forgetSession(child.id)
    expect(store.get().childErrors).toEqual({})
  })

  it('moves the systems and config revisions on their frames', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    const before = store.get()
    store.applyFrame(frame('lsp_event', { type: 'updated', payload: {} }, 9))
    store.applyFrame(frame('mcp_event', { type: 'updated', payload: {} }, 10))
    expect(store.get().systemsRevision).toBe(before.systemsRevision + 2)
    store.applyFrame(frame('config_stale', { type: 'updated', payload: { changed: ['/repo/crushrc'] } }, 11))
    expect(store.get().configStale).toBe(true)
    store.applyFrame(frame('config_changed', { type: 'updated', payload: {} }, 12))
    expect(store.get().configStale).toBe(false)
    expect(store.get().configRevision).toBe(before.configRevision + 1)
  })
})
```

Add `emptyTeam` and `maxChildErrors` to the `../store/app` import and
`teamStateSchema` to the `../api/wire` import at the top of the file.

In `web/src/tools/views/AgentView.test.tsx`, `it("stops naming a
child's refusal once its snapshot lands", …)`, replace
`expect(chat.get().error).toBeNull()` with:

```ts
    expect(chat.get().childErrors).toEqual({})
```

- [ ] **Step 4: Run them to verify they fail**

Run: `cd web && npx vitest run src/api/wire.test.ts src/store/app.test.ts src/tools/views/AgentView.test.tsx; cd ..`
Expected: FAIL: `teamStateSchema` is not exported, `agentRuns` and
`childErrors` are undefined, and the AgentView refusal case still reads
the `error` slot.

- [ ] **Step 5: Write the wire schemas**

In `web/src/api/wire.ts`, replace `agentRunSchema` with:

```ts
// agentRunSchema types one live agent run, which is how the gateway reports
// the subagents and teammates that run outside the session list
// (internal/agentrun). A finished run stays listed for two minutes. Times
// are the registry's RFC 3339 strings, '' when absent.
export const agentRunSchema = z
  .object({
    id: z.string().optional().default(''),
    session_id: z.string().optional().default(''),
    parent_session_id: z.string().optional().default(''),
    kind: z.string().optional().default(''),
    name: z.string().optional().default(''),
    status: z.string().optional().default(''),
    started_at: z.string().optional().default(''),
    finished_at: z.string().optional().default(''),
  })
  .passthrough()
```

and add after `rowsOf`:

```ts
// teamMemberSchema is one Agent Team member (internal/agentteam.Member).
// A teammate's parent_session_id is the Lead session it works for.
export const teamMemberSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    role: z.string().optional().default(''),
    description: z.string().optional().default(''),
    role_name: z.string().optional().default(''),
    model: z.string().optional().default(''),
    session_id: z.string().optional().default(''),
    parent_session_id: z.string().optional().default(''),
    status: z.string().optional().default(''),
    failed: z.boolean().optional().default(false),
  })
  .passthrough()
export type TeamMember = z.infer<typeof teamMemberSchema>

// teamTaskSchema is one shared task (internal/web.TeamTask). session_id is
// the Lead session whose team owns it.
export const teamTaskSchema = z
  .object({
    id: z.string(),
    revision: z.number(),
    subject: z.string(),
    description: z.string().optional().default(''),
    status: z.string(),
    owner_id: z.string().optional().default(''),
    owner_name: z.string().optional().default(''),
    blocked_by: z.array(z.string()).optional().default([]),
    ready: z.boolean().optional().default(false),
    session_id: z.string().optional().default(''),
  })
  .passthrough()
export type TeamTask = z.infer<typeof teamTaskSchema>

// teamStateSchema is the team_state payload and the bootstrap's team. A row
// the tab cannot read is dropped, never the whole board.
export const teamStateSchema = z
  .object({
    team_id: z.string().optional().default(''),
    members: rowsOf(teamMemberSchema).optional().default([]),
    tasks: rowsOf(teamTaskSchema).optional().default([]),
  })
  .passthrough()
export type TeamState = z.infer<typeof teamStateSchema>
```

In `bootstrapSchema`, add after `agent_runs: agentRunsSchema,`:

```ts
    team: teamStateSchema.optional(),
```

In `payloadSchemas`, replace the `team_state` line with:

```ts
  team_state: teamStateSchema,
```

- [ ] **Step 6: Write the store changes**

In `web/src/store/app.ts`, add `TeamState` to the type import from
`../api/wire`, and add to `AppState` after `endedShellRuns: string[]`:

```ts
  // agentRuns is the gateway's run list: every subagent and teammate run
  // that started, and a finished one for two minutes after it ended.
  agentRuns: AgentRun[]
  // team is the Agent Team roster and board, as the gateway last sent it.
  team: TeamState
  // childErrors holds each subagent session's last failure, by its id. A
  // child's error never takes the slot the session on screen owns (the M4
  // carry on Ruling M13); its tool row and its panel row read it here.
  childErrors: Record<string, WebError>
  // systemsRevision moves on every lsp_event and mcp_event frame: Settings
  // reads its server lists again when it does.
  systemsRevision: number
  // configRevision moves on every config_changed frame; configStale says a
  // config file changed on disk since the last reload (config_stale).
  configRevision: number
  configStale: boolean
```

Add after `maxEndedShellRuns`:

```ts
// emptyTeam is the board of a workspace with no team, one value so an
// empty board keeps its identity.
export const emptyTeam: TeamState = { team_id: '', members: [], tasks: [] }

// maxChildErrors bounds the subagent errors the tab keeps: a run of
// failing subagents keeps its newest.
export const maxChildErrors = 32
```

In `createAppStore`'s initial state, add after `endedShellRuns: [],`:

```ts
    agentRuns: [],
    team: emptyTeam,
    childErrors: {},
    systemsRevision: 0,
    configRevision: 0,
    configStale: false,
```

In `reduceBootstrap`'s returned object, add after `planReadySessionId:
payload.plan_ready_session_id,`:

```ts
    agentRuns: payload.agent_runs,
    team: payload.team ?? emptyTeam,
```

In `reduceFrame`, `case 'session_snapshot'`, replace the line
`error: childEntity && state.error?.session_id === id ? null : state.error,`
(and the comment above it) with:

```ts
        // A child's snapshot is its own answer, so a refusal about that
        // session is stale now.
        childErrors: childEntity ? withoutEntry(state.childErrors, id) : state.childErrors,
```

Replace `case 'agent_runs'` with:

```ts
    case 'agent_runs': {
      // The run registry names the session of every subagent that started,
      // and the panel lists the runs themselves.
      const runs = frame.payload as AgentRun[]
      const patch = knownPatch(state, childRuns(runs))
      return { ...state, ...(patch ?? {}), agentRuns: runs }
    }
    case 'team_state': {
      return { ...state, team: frame.payload as TeamState }
    }
    case 'lsp_event':
    case 'mcp_event': {
      return { ...state, systemsRevision: state.systemsRevision + 1 }
    }
    case 'config_changed': {
      return { ...state, configRevision: state.configRevision + 1, configStale: false }
    }
    case 'config_stale': {
      return { ...state, configStale: true }
    }
```

Replace the body of `case 'web_error'` from the line `const child = …`
to the end of the case with:

```ts
      const child = state.watchedChildren.includes(error.session_id) || error.session_id.includes('$')
      if (!child) {
        if (error.session_id !== state.selectedSessionId) {
          // A top-level session the tab is not showing: its failure is a
          // toast or nothing, never the slot the session on screen owns.
          return backgroundErrorCodes.has(error.code)
            ? { ...state, failures, notices: pushNotice(state.notices, { kind: 'error', error }) }
            : state
        }
        return { ...state, error, failures }
      }
      // A subagent's failure lives under its own id: its tool row and its
      // panel row show it, and the open session's row keeps its own.
      const childErrors = withChildError(state.childErrors, error)
      if (error.code !== unknownSessionCode || !state.watchedChildren.includes(error.session_id)) {
        return { ...state, childErrors, failures }
      }
      // The gateway does not have the child's session (yet). The watch has to
      // go, or the later frame that announces the child could never take it
      // again: watchChild ignores an id it already holds. The child is not
      // known either — the watch that marked it was a guess — and the refusal
      // stops its row from trying until a frame really announces it.
      const sessionData = { ...state.sessionData }
      delete sessionData[error.session_id]
      return {
        ...state,
        childErrors,
        failures,
        sessionData,
        watchedChildren: state.watchedChildren.filter((id) => id !== error.session_id),
        knownChildren: withoutId(state.knownChildren, error.session_id),
        refusedChildren: rememberId(state.refusedChildren, error.session_id),
        childStatuses: withoutStatus(state.childStatuses, error.session_id),
      }
```

In `dropSession`'s returned object, add after `failures: withoutKey(state.failures, sessionID),`:

```ts
    childErrors: withoutEntry(state.childErrors, sessionID),
```

Add after `withoutKey`:

```ts
// withoutEntry drops one key from any record, keeping the input when the
// key was absent.
function withoutEntry<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) {
    return record
  }
  const next = { ...record }
  delete next[key]
  return next
}

// withChildError records a child's newest failure, moved to the end so the
// cap drops the oldest first.
function withChildError(errors: Record<string, WebError>, error: WebError): Record<string, WebError> {
  const next = { ...withoutEntry(errors, error.session_id), [error.session_id]: error }
  const keys = Object.keys(next)
  for (const key of keys.slice(0, Math.max(0, keys.length - maxChildErrors))) {
    delete next[key]
  }
  return next
}
```

- [ ] **Step 7: Read the child's error from its own home**

In `web/src/tools/views/AgentView.tsx`, replace `useChildError` with:

```ts
// useChildError answers the gateway's last web_error about this child. A
// child's failure lives under its own id (childErrors), so the open
// session's error row never carries it.
function useChildError(store: ChatStore | null, sessionID: string): WebError | null {
  return useSyncExternalStore(
    store === null ? noSubscribe : store.subscribe,
    () => store?.get().childErrors[sessionID] ?? null,
    noError,
  )
}
```

- [ ] **Step 8: Run the tests and the type check**

Run: `cd web && npm run typecheck && npx vitest run src/api src/store src/tools src/conversation; cd ..`
Expected: PASS. A test fixture that builds an `AppState` by hand and now
misses the six new fields fails the type check: add them with the
initial values from `createAppStore`.

- [ ] **Step 9: Rebuild, check the budget and commit**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: every test passes; first paint stays near 252.5 KiB; five
markers lazy.

```bash
git add web/src/api/wire.ts web/src/api/wire.test.ts web/src/store/app.ts web/src/store/app.test.ts web/src/tools/views/AgentView.tsx web/src/tools/views/AgentView.test.tsx internal/web/dist
git commit -m "feat(web): keep the team, the runs and each subagent's error"
```

---
## Task 5: The session panel's client, docking state, jobs poll and roster

DSH floats the session panel in the conversation's end gutter: docked
when the gutter holds it, laid over the transcript when it does not, and
shown or hidden by a header toggle. This task writes the panel's model,
with no view yet: the API client (written whole, because the services
object the shell builds carries it), the docking state, the one jobs poll
the open panel runs (Ruling R6a), the section roster Tasks 7 to 9 fill,
the fold row, the focus hand-back a section control uses (Ruling R6b)
and the test helpers. Docking follows DSH (Ruling R6): one preference for
every session, saved under `crush.panel`, docked unless the saved value
is `"hidden"`; an overlay belongs to one session. Nothing reaches these
modules from the shell until Task 6, so the build output does not move.

**Files:**
- Create: `web/src/panel/api.ts`, `web/src/panel/api.test.ts`
- Create: `web/src/panel/control.ts`, `web/src/panel/control.test.ts`
- Create: `web/src/panel/visibility.ts`, `web/src/panel/visibility.test.ts`
- Create: `web/src/panel/useJobs.ts`, `web/src/panel/useJobs.test.tsx`
- Create: `web/src/panel/sections.ts`, `web/src/panel/Fold.tsx`
- Create: `web/src/panel/testing.ts`

**Interfaces:**
- Consumes: `ApiClient.get`, `ApiClient.send`, `HttpError` (`api/http.ts`);
  `rowsOf` (`api/wire.ts`); `AppState`, `AppStore`, `createAppStore`
  (`store/app.ts`, with Task 4's fields); `createStore` (`store/store.ts`);
  `land` (`interactions/focus.ts`); `memoryStorage`; `createToasts`.
- Produces (TS):
  - `panel/api.ts`: `type Job = { id; command; description; session_id; started_at: number; finished_at: number; done: boolean; exit_code: number }`,
    `type JobList = { available: boolean; jobs: Job[] }`,
    `type JobOutput = { output: string; truncated: boolean; done: boolean }`,
    `interface PanelApi { listJobs(sessionId, signal?): Promise<JobList>; jobOutput(sessionId, jobId, signal?): Promise<JobOutput>; killJob(sessionId, jobId): Promise<'stopped' | 'stopping'>; messageTeammate(sessionId, member, text): Promise<void>; interruptTeammate(sessionId, member): Promise<void> }`,
    `createPanelApi(client: ApiClient): PanelApi`, `panelRequestMs = 30_000`,
    `isUnknownJob(cause: unknown): boolean`.
  - `panel/control.ts`: `interface SessionPanelServices { sessionId: string; store: Store<AppState> & AppStore; api: PanelApi; visibility: PanelVisibility; toasts: Toasts }`,
    `SessionPanelContext`, `useSessionPanel()`, `panelId = 'crush-session-panel'`,
    `panelToggle(): HTMLElement | null`, `landInPanel(headingId: string): void`.
  - `panel/visibility.ts`: `panelKey = 'crush.panel'`, `dockWidth = 748`,
    `interface PanelView { docked: boolean; overlay: string | null; fits: boolean }`,
    `type Presentation = 'docked' | 'overlay' | 'hidden'`,
    `interface PanelVisibility extends Store<PanelView> { toggle(sessionId: string): void; closeOverlay(sessionId: string): void; reportFit(fits: boolean): void }`,
    `createPanelVisibility(storage: Storage): PanelVisibility`,
    `presentationOf(view: PanelView, sessionId: string): Presentation`.
  - `panel/useJobs.ts`: `jobsPollMs = 2000`,
    `interface JobsView { list: JobList | null; failed: boolean; refresh(): void }`,
    `noJobs: JobsView`, `isAbort(cause: unknown): boolean`,
    `useJobs(api: PanelApi, sessionId: string, enabled: boolean): JobsView`.
  - `panel/sections.ts`: `interface PanelSectionProps { panel: SessionPanelServices; headingId: string; dismiss(): void; jobs: JobsView }`,
    `interface PanelSectionDef { id: string; title: string; Body: ComponentType<PanelSectionProps>; Progress?: ComponentType<PanelSectionProps>; isEmpty(state: AppState, sessionId: string, jobs: JobsView): boolean; readsJobs?: boolean }`,
    `panelSections: readonly PanelSectionDef[]` (empty here; Tasks 7 to 9
    add one each).
  - `panel/Fold.tsx`: `foldLimit = 5`, `foldable(count: number): boolean`,
    `default function Fold({ expanded, hidden, onToggle })`.
  - `panel/testing.ts`: `fakePanelApi(): PanelApi` (every method a `vi.fn`),
    `panelServices(options?): SessionPanelServices`.

- [ ] **Step 1: Write the failing API, visibility, control and poll tests**

`web/src/panel/api.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest'

import { ApiClient, HttpError } from '../api/http'
import { memoryStorage } from '../app/storage'
import { createPanelApi, isUnknownJob } from './api'

function client(answer: (path: string, init?: RequestInit) => Response) {
  const fetchImpl = vi.fn(async (path: string, init?: RequestInit) => answer(path, init))
  const api = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl: fetchImpl as unknown as typeof fetch })
  return { api: createPanelApi(api), fetchImpl }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('createPanelApi', () => {
  it('lists a session’s jobs and reads a missing finish as zero', async () => {
    const { api, fetchImpl } = client(() =>
      json({ available: true, jobs: [{ id: '01A', command: 'npm run dev', session_id: 's 1', started_at: 5, done: false, exit_code: 0 }] }),
    )
    const list = await api.listJobs('s 1')
    expect(fetchImpl.mock.calls[0][0]).toBe('/api/sessions/s%201/jobs')
    expect(list.jobs[0]).toMatchObject({ id: '01A', description: '', finished_at: 0, done: false })
  })

  it('reads an output answer and tells a stop that finished from one still going', async () => {
    const { api } = client((path) => {
      if (path.endsWith('/output')) {
        return json({ output: 'tail', truncated: true, done: false })
      }
      if (path.includes('/jobs/A/')) {
        return new Response(null, { status: 204 })
      }
      return json({ stopping: true }, 202)
    })
    expect(await api.jobOutput('s1', 'A')).toEqual({ output: 'tail', truncated: true, done: false })
    expect(await api.killJob('s1', 'A')).toBe('stopped')
    expect(await api.killJob('s1', 'B')).toBe('stopping')
  })

  it('sends a teammate message and an interrupt with the Lead session', async () => {
    const { api, fetchImpl } = client(() => new Response(null, { status: 204 }))
    await api.messageTeammate('s1', 'alice', 'rebase first')
    await api.interruptTeammate('s1', 'alice')
    expect(fetchImpl.mock.calls[0][0]).toBe('/api/team/members/alice/message')
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))).toEqual({ session_id: 's1', text: 'rebase first' })
    expect(fetchImpl.mock.calls[1][0]).toBe('/api/team/members/alice/interrupt')
    expect(JSON.parse(String(fetchImpl.mock.calls[1][1]?.body))).toEqual({ session_id: 's1' })
  })

  it('knows a job the gateway no longer has', () => {
    expect(isUnknownJob(new HttpError(404, 'unknown_job', 'gone'))).toBe(true)
    expect(isUnknownJob(new HttpError(404, 'unknown_session', 'gone'))).toBe(false)
    expect(isUnknownJob(new Error('x'))).toBe(false)
  })
})
```

`web/src/panel/visibility.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import { memoryStorage } from '../app/storage'
import { createPanelVisibility, panelKey, presentationOf } from './visibility'

describe('createPanelVisibility', () => {
  it('starts docked, and reads only "hidden" as hidden', () => {
    expect(createPanelVisibility(memoryStorage()).get().docked).toBe(true)
    expect(createPanelVisibility(memoryStorage({ [panelKey]: 'hidden' })).get().docked).toBe(false)
    expect(createPanelVisibility(memoryStorage({ [panelKey]: 'docked' })).get().docked).toBe(true)
    expect(createPanelVisibility(memoryStorage({ [panelKey]: '{"docked":false}' })).get().docked, 'a corrupt value reads as the default').toBe(true)
  })

  it('reads a storage that throws as docked', () => {
    const broken = { ...memoryStorage(), getItem: () => { throw new Error('blocked') } } as Storage
    expect(createPanelVisibility(broken).get().docked).toBe(true)
  })

  it('flips the saved preference when the body has room', () => {
    const storage = memoryStorage()
    const panel = createPanelVisibility(storage)
    panel.reportFit(true)
    expect(presentationOf(panel.get(), 's1')).toBe('docked')
    expect(presentationOf(panel.get(), 's2'), 'docking is one preference for every session').toBe('docked')
    panel.toggle('s1')
    expect(presentationOf(panel.get(), 's1')).toBe('hidden')
    expect(storage.getItem(panelKey)).toBe('hidden')
    panel.toggle('s1')
    expect(storage.getItem(panelKey)).toBe('docked')
  })

  it('opens one session’s overlay when the body has no room', () => {
    const panel = createPanelVisibility(memoryStorage())
    panel.reportFit(false)
    expect(presentationOf(panel.get(), 's1'), 'a docked preference without room shows nothing').toBe('hidden')
    panel.toggle('s1')
    expect(presentationOf(panel.get(), 's1')).toBe('overlay')
    expect(presentationOf(panel.get(), 's2')).toBe('hidden')
    panel.closeOverlay('s2')
    expect(presentationOf(panel.get(), 's1'), 'another session cannot close it').toBe('overlay')
    panel.toggle('s1')
    expect(presentationOf(panel.get(), 's1')).toBe('hidden')
  })

  it('closes the overlay once the body has room to dock', () => {
    const panel = createPanelVisibility(memoryStorage({ [panelKey]: 'hidden' }))
    panel.reportFit(false)
    panel.toggle('s1')
    panel.reportFit(true)
    expect(panel.get().overlay).toBeNull()
  })
})
```

`web/src/panel/control.test.ts`:

```ts
import { afterEach, describe, expect, it } from 'vitest'

import { landInPanel } from './control'

afterEach(() => document.body.replaceChildren())

function button(attribute: string): HTMLButtonElement {
  const node = document.createElement('button')
  node.setAttribute(attribute, '')
  document.body.append(node)
  return node
}

describe('landInPanel', () => {
  it('hands the focus to the section heading', () => {
    button('data-session-panel-toggle')
    const heading = document.createElement('h2')
    heading.id = 'h'
    heading.tabIndex = -1
    document.body.append(heading)
    landInPanel('h')
    expect(heading).toHaveFocus()
  })

  it('hands it to the toggle when the section went too', () => {
    const toggle = button('data-session-panel-toggle')
    landInPanel('gone')
    expect(toggle).toHaveFocus()
  })

  it('hands it to the toggle when the heading cannot take it', () => {
    const toggle = button('data-session-panel-toggle')
    const hidden = document.createElement('div')
    hidden.hidden = true
    const heading = document.createElement('h2')
    heading.id = 'h'
    hidden.append(heading)
    document.body.append(hidden)
    landInPanel('h')
    expect(toggle).toHaveFocus()
  })
})
```

`web/src/panel/useJobs.test.tsx`:

```tsx
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import type { Job } from './api'
import { fakePanelApi } from './testing'
import { isAbort, jobsPollMs, useJobs } from './useJobs'

const job: Job = { id: 'a', command: 'npm run dev', description: '', session_id: 's1', started_at: 1, finished_at: 0, done: false, exit_code: 0 }

let hidden = false
beforeEach(() => {
  vi.useFakeTimers()
  hidden = false
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
})
afterEach(() => {
  vi.useRealTimers()
  Reflect.deleteProperty(document, 'hidden')
})

async function settle() {
  await act(async () => undefined)
}

describe('useJobs', () => {
  it('reads at once, every two seconds, and stops when it unmounts', async () => {
    const api = fakePanelApi()
    vi.mocked(api.listJobs).mockResolvedValue({ available: true, jobs: [job] })
    const { result, unmount } = renderHook(() => useJobs(api, 's1', true))
    await settle()
    expect(result.current.list?.jobs).toEqual([job])
    await act(async () => vi.advanceTimersByTime(jobsPollMs))
    expect(api.listJobs).toHaveBeenCalledTimes(2)
    unmount()
    await act(async () => vi.advanceTimersByTime(jobsPollMs * 3))
    expect(api.listJobs).toHaveBeenCalledTimes(2)
  })

  it('reads nothing while no section asks for the jobs', async () => {
    const api = fakePanelApi()
    renderHook(() => useJobs(api, 's1', false))
    await act(async () => vi.advanceTimersByTime(jobsPollMs * 3))
    expect(api.listJobs).not.toHaveBeenCalled()
  })

  it('stops for good once the list is not available', async () => {
    const api = fakePanelApi()
    vi.mocked(api.listJobs).mockResolvedValue({ available: false, jobs: [] })
    const { result } = renderHook(() => useJobs(api, 's1', true))
    await settle()
    expect(result.current.list?.available).toBe(false)
    await act(async () => vi.advanceTimersByTime(jobsPollMs * 5))
    expect(api.listJobs).toHaveBeenCalledTimes(1)
  })

  it('pauses while the tab is hidden and reads again when it comes back', async () => {
    const api = fakePanelApi()
    renderHook(() => useJobs(api, 's1', true))
    await settle()
    hidden = true
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await act(async () => vi.advanceTimersByTime(jobsPollMs * 5))
    expect(api.listJobs).toHaveBeenCalledTimes(1)
    hidden = false
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await settle()
    expect(api.listJobs).toHaveBeenCalledTimes(2)
  })

  it('keeps the list a failed read left, and says the read failed', async () => {
    const api = fakePanelApi()
    vi.mocked(api.listJobs).mockResolvedValue({ available: true, jobs: [job] })
    const { result } = renderHook(() => useJobs(api, 's1', true))
    await settle()
    vi.mocked(api.listJobs).mockRejectedValue(new HttpError(500, 'list_jobs', 'the workspace could not complete the request'))
    await act(async () => vi.advanceTimersByTime(jobsPollMs))
    expect(result.current.failed).toBe(true)
    expect(result.current.list?.jobs).toEqual([job])
  })

  it('reads again at once on refresh', async () => {
    const api = fakePanelApi()
    const { result } = renderHook(() => useJobs(api, 's1', true))
    await settle()
    act(() => result.current.refresh())
    await settle()
    expect(api.listJobs).toHaveBeenCalledTimes(2)
  })

  it('tells an aborted request from a failed one', () => {
    expect(isAbort(new DOMException('stop', 'AbortError'))).toBe(true)
    expect(isAbort(new Error('boom'))).toBe(false)
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/panel; cd ..`
Expected: FAIL with `Failed to resolve import "./api"`, `"./visibility"`,
`"./control"`, `"./testing"` and `"./useJobs"`.

- [ ] **Step 3: Write the API client, the visibility and the control**

`web/src/panel/api.ts`:

```ts
import { z } from 'zod'

import { HttpError, type ApiClient } from '../api/http'
import { rowsOf } from '../api/wire'

// jobSchema is one background job as GET /api/sessions/{sid}/jobs lists
// it (internal/web/jobs.go). Times are Unix seconds; finished_at is 0
// while the job runs.
const jobSchema = z
  .object({
    id: z.string(),
    command: z.string(),
    description: z.string().optional().default(''),
    session_id: z.string(),
    started_at: z.number(),
    finished_at: z.number().optional().default(0),
    done: z.boolean(),
    exit_code: z.number().optional().default(0),
  })
  .passthrough()
export type Job = z.infer<typeof jobSchema>

const jobListSchema = z.object({ available: z.boolean(), jobs: rowsOf(jobSchema) }).passthrough()
export type JobList = z.infer<typeof jobListSchema>

const jobOutputSchema = z.object({ output: z.string(), truncated: z.boolean(), done: z.boolean() }).passthrough()
export type JobOutput = z.infer<typeof jobOutputSchema>

export interface PanelApi {
  listJobs(sessionId: string, signal?: AbortSignal): Promise<JobList>
  jobOutput(sessionId: string, jobId: string, signal?: AbortSignal): Promise<JobOutput>
  // killJob answers 'stopping' when the job was signalled but had not
  // exited when the gateway stopped waiting; it has left the list either
  // way.
  killJob(sessionId: string, jobId: string): Promise<'stopped' | 'stopping'>
  messageTeammate(sessionId: string, member: string, text: string): Promise<void>
  interruptTeammate(sessionId: string, member: string): Promise<void>
}

// panelRequestMs bounds every panel request: a poll that hangs must not
// hold the next one back for long.
export const panelRequestMs = 30_000

export function isUnknownJob(cause: unknown): boolean {
  return cause instanceof HttpError && cause.code === 'unknown_job'
}

export function createPanelApi(client: ApiClient): PanelApi {
  const session = (sessionId: string) => `/api/sessions/${encodeURIComponent(sessionId)}`
  const job = (sessionId: string, jobId: string) => `${session(sessionId)}/jobs/${encodeURIComponent(jobId)}`
  const member = (name: string) => `/api/team/members/${encodeURIComponent(name)}`
  return {
    listJobs: async (sessionId, signal) =>
      jobListSchema.parse(await client.get(`${session(sessionId)}/jobs`, { signal, timeoutMs: panelRequestMs })),
    jobOutput: async (sessionId, jobId, signal) =>
      jobOutputSchema.parse(await client.get(`${job(sessionId, jobId)}/output`, { signal, timeoutMs: panelRequestMs })),
    killJob: async (sessionId, jobId) => {
      const answer = await client.send<{ stopping?: boolean } | undefined>(
        'POST',
        `${job(sessionId, jobId)}/kill`,
        undefined,
        { timeoutMs: panelRequestMs },
      )
      return answer?.stopping === true ? 'stopping' : 'stopped'
    },
    messageTeammate: async (sessionId, name, text) => {
      await client.send('POST', `${member(name)}/message`, { session_id: sessionId, text }, { timeoutMs: panelRequestMs })
    },
    interruptTeammate: async (sessionId, name) => {
      await client.send('POST', `${member(name)}/interrupt`, { session_id: sessionId }, { timeoutMs: panelRequestMs })
    },
  }
}
```

`web/src/panel/visibility.ts`:

```ts
import { createStore, type Store } from '../store/store'

// panelKey holds the docking preference: "docked" or "hidden". The panel
// docks unless the saved value is "hidden", as DSH's does (Ruling R6).
export const panelKey = 'crush.panel'

// dockWidth is the conversation body width that holds the docked panel:
// the conversation's 400 px minimum beside the panel's 320 px, its 20 px
// clearance and its 8 px edge.
export const dockWidth = 748

export interface PanelView {
  // docked is the saved preference, one for every session.
  docked: boolean
  // overlay is the one session whose panel lays over the transcript.
  overlay: string | null
  // fits is whether the body on screen has room to dock.
  fits: boolean
}

export type Presentation = 'docked' | 'overlay' | 'hidden'

export interface PanelVisibility extends Store<PanelView> {
  // toggle flips the preference when the body has room, and opens or
  // closes the session's overlay when it does not.
  toggle(sessionId: string): void
  closeOverlay(sessionId: string): void
  reportFit(fits: boolean): void
}

// readDocked reads a missing, corrupt or unreadable value as the default,
// docked.
function readDocked(storage: Storage): boolean {
  try {
    return storage.getItem(panelKey) !== 'hidden'
  } catch {
    return true
  }
}

function writeDocked(storage: Storage, docked: boolean): void {
  try {
    storage.setItem(panelKey, docked ? 'docked' : 'hidden')
  } catch {
    // A blocked storage keeps the preference for the page only.
  }
}

export function presentationOf(view: PanelView, sessionId: string): Presentation {
  if (view.fits) {
    return view.docked ? 'docked' : 'hidden'
  }
  return view.overlay === sessionId ? 'overlay' : 'hidden'
}

export function createPanelVisibility(storage: Storage): PanelVisibility {
  const store = createStore<PanelView>({ docked: readDocked(storage), overlay: null, fits: false })
  return Object.assign(store, {
    toggle: (sessionId: string) => {
      const view = store.get()
      if (view.fits) {
        writeDocked(storage, !view.docked)
        store.set({ docked: !view.docked, overlay: null })
        return
      }
      store.set({ overlay: view.overlay === sessionId ? null : sessionId })
    },
    closeOverlay: (sessionId: string) => {
      if (store.get().overlay === sessionId) {
        store.set({ overlay: null })
      }
    },
    // A body that gains room closes the overlay: the docked preference
    // decides from there, as in DSH.
    reportFit: (fits: boolean) => store.set(fits ? { fits, overlay: null } : { fits }),
  })
}
```

`web/src/panel/control.ts`:

```ts
import { createContext, useContext } from 'react'

import type { Toasts } from '../app/toasts'
import { land } from '../interactions/focus'
import type { AppState, AppStore } from '../store/app'
import type { Store } from '../store/store'
import type { PanelApi } from './api'
import type { PanelVisibility } from './visibility'

// SessionPanelServices is what the toggle, the host and every section
// read: the session on screen, the app store, the panel's client, the
// shared visibility and the tab's toasts. The shell builds it once per
// session; without one (a unit test, no session open) nothing renders.
export interface SessionPanelServices {
  sessionId: string
  store: Store<AppState> & AppStore
  api: PanelApi
  visibility: PanelVisibility
  toasts: Toasts
}

export const SessionPanelContext = createContext<SessionPanelServices | null>(null)

export function useSessionPanel(): SessionPanelServices | null {
  return useContext(SessionPanelContext)
}

export const panelId = 'crush-session-panel'

// panelToggle is the header button the focus goes back to when the panel
// goes while holding it.
export function panelToggle(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-session-panel-toggle]')
}

// landInPanel hands the focus to a section's heading after a control in
// it went. An empty section draws nothing (Ruling R6), so when the
// control was the section's last row the heading went with it, and the
// toggle takes the focus instead (Ruling R6b); so it does when the
// heading is in a panel that no longer shows.
export function landInPanel(headingId: string): void {
  const heading = document.getElementById(headingId)
  heading?.focus()
  if (heading === null || document.activeElement !== heading) {
    land(panelToggle())
  }
}
```

- [ ] **Step 4: Write the jobs poll, the roster, the fold row and the test helpers**

`web/src/panel/useJobs.ts`:

```ts
import { useCallback, useEffect, useMemo, useState } from 'react'

import type { JobList, PanelApi } from './api'

// jobsPollMs is how often an open panel reads the job list again.
export const jobsPollMs = 2000

// JobsView is the panel's one read of the session's background jobs
// (Ruling R6a): the Background jobs section draws it, the roster asks it
// whether that section is empty, and no section polls on its own.
export interface JobsView {
  // list is the last answer, null before the first one arrives.
  list: JobList | null
  // failed is whether the last read failed; the list of the one before
  // stays.
  failed: boolean
  // refresh reads the list again now, as a stop does.
  refresh(): void
}

// noJobs is the view of a panel no section asked to read jobs for.
export const noJobs: JobsView = { list: null, failed: false, refresh: () => undefined }

export function isAbort(cause: unknown): boolean {
  return cause instanceof DOMException && cause.name === 'AbortError'
}

// useJobs reads a session's background jobs while the panel shows and a
// section asks for them: at once, every jobsPollMs and on refresh. It
// stops for good once the gateway says the list is not available (the
// jobs run in a server process), and pauses while the document is hidden,
// reading again as the tab comes back (Ruling R6d). An unmount aborts the
// read in flight and stops the clock.
export function useJobs(api: PanelApi, sessionId: string, enabled: boolean): JobsView {
  const [list, setList] = useState<JobList | null>(null)
  const [failed, setFailed] = useState(false)
  const [refreshes, setRefreshes] = useState(0)
  const refresh = useCallback(() => setRefreshes((count) => count + 1), [])
  const unavailable = list !== null && !list.available
  useEffect(() => {
    if (!enabled || unavailable) {
      return
    }
    let alive = true
    let controller: AbortController | null = null
    let timer: number | undefined
    const read = () => {
      controller?.abort()
      const own = new AbortController()
      controller = own
      api
        .listJobs(sessionId, own.signal)
        .then((answer) => {
          if (alive && !own.signal.aborted) {
            setList(answer)
            setFailed(false)
          }
        })
        .catch((cause: unknown) => {
          if (alive && !isAbort(cause)) {
            setFailed(true)
          }
        })
    }
    const start = () => {
      if (timer === undefined) {
        read()
        timer = window.setInterval(read, jobsPollMs)
      }
    }
    const pause = () => {
      window.clearInterval(timer)
      timer = undefined
      controller?.abort()
    }
    const onVisibility = () => (document.hidden ? pause() : start())
    if (!document.hidden) {
      start()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      alive = false
      pause()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [api, enabled, refreshes, sessionId, unavailable])
  return useMemo(() => ({ list, failed, refresh }), [failed, list, refresh])
}
```

`web/src/panel/sections.ts`:

```ts
import type { ComponentType } from 'react'

import type { AppState } from '../store/app'
import type { SessionPanelServices } from './control'
import type { JobsView } from './useJobs'

export interface PanelSectionProps {
  panel: SessionPanelServices
  // headingId is the section's h2: a control that removes itself hands
  // the focus to it through landInPanel.
  headingId: string
  // dismiss closes the panel's overlay, as a section that sends the
  // reader to the transcript does.
  dismiss(): void
  // jobs is the panel's one read of the background jobs.
  jobs: JobsView
}

export interface PanelSectionDef {
  id: string
  title: string
  Body: ComponentType<PanelSectionProps>
  // Progress is the short count beside the title.
  Progress?: ComponentType<PanelSectionProps>
  // isEmpty reports a section with nothing to show for the session: the
  // panel draws no <section> for it, docked or laid over (Ruling R6a).
  isEmpty(state: AppState, sessionId: string, jobs: JobsView): boolean
  // readsJobs asks the panel to read the job list while it shows.
  readsJobs?: boolean
}

// panelSections is the panel's roster, in display order. Tasks 7 to 9 of
// the M6 plan add Subagents, Shared tasks and Background jobs.
export const panelSections: readonly PanelSectionDef[] = []
```

`web/src/panel/Fold.tsx`:

```tsx
// foldLimit is how many rows a list shows before its fold row.
export const foldLimit = 5

// foldable reports a list long enough to fold: the fold row takes a row
// itself, so folding holds back two rows or more (DSH).
export function foldable(count: number): boolean {
  return count > foldLimit + 1
}

export interface FoldProps {
  expanded: boolean
  hidden: number
  onToggle(): void
}

// Fold is a list's last row: it shows the rows held back or folds them
// again, in the quieter type of the counts.
export default function Fold({ expanded, hidden, onToggle }: FoldProps) {
  return (
    <div data-session-panel-row="fold">
      <button type="button" data-row-part="body" aria-expanded={expanded} onClick={onToggle}>
        <span data-row-part="icon" aria-hidden="true">
          {expanded ? '▴' : '▾'}
        </span>
        <span data-row-part="content">{expanded ? 'Show less' : `Show ${hidden} more`}</span>
      </button>
    </div>
  )
}
```

`web/src/panel/testing.ts`:

```ts
import { vi } from 'vitest'

import { memoryStorage } from '../app/storage'
import { createToasts, type Toasts } from '../app/toasts'
import { createAppStore } from '../store/app'
import type { PanelApi } from './api'
import type { SessionPanelServices } from './control'
import { createPanelVisibility } from './visibility'

// fakePanelApi answers no jobs and accepts every action; a test replaces
// the method it drives.
export function fakePanelApi(): PanelApi {
  return {
    listJobs: vi.fn(async () => ({ available: true, jobs: [] })),
    jobOutput: vi.fn(async () => ({ output: '', truncated: false, done: false })),
    killJob: vi.fn(async () => 'stopped' as const),
    messageTeammate: vi.fn(async () => undefined),
    interruptTeammate: vi.fn(async () => undefined),
  }
}

// panelServices builds the services a section reads, over a fresh store
// and storage.
export function panelServices(
  options: { sessionId?: string; api?: PanelApi; toasts?: Toasts; storage?: Storage } = {},
): SessionPanelServices {
  const storage = options.storage ?? memoryStorage()
  return {
    sessionId: options.sessionId ?? 's1',
    store: createAppStore(storage),
    api: options.api ?? fakePanelApi(),
    visibility: createPanelVisibility(storage),
    toasts: options.toasts ?? createToasts(),
  }
}
```

- [ ] **Step 5: Run the tests and the type check**

Run: `cd web && npm run typecheck && npx vitest run src/panel; cd ..`
Expected: PASS.

- [ ] **Step 6: Check the build and commit**

Run: `cd web && npm test && npm run build && npm run budget; cd .. && git status --porcelain internal/web/dist`
Expected: every test passes; five lazy markers as at M5; the status
prints nothing, because nothing in the shell reaches `web/src/panel` yet.

```bash
git add web/src/panel
git commit -m "feat(web): add the session panel's client, docking and jobs poll"
```

---
## Task 6: The session panel's toggle, host and lazy chunk, wired into the conversation

This task draws Task 5's model: a first-paint toggle beside the
side-panel toggle, a first-paint host in the conversation body that
measures the body with a `ResizeObserver` and decides the presentation,
and the lazy `SessionPanel` chunk (marker `crush-lazy:session-panel`)
that runs the one jobs poll and draws the sections Tasks 7 to 9 register.
Following DSH (Ruling R6), the panel docks by default and an empty
section draws nothing, docked or laid over (Ruling R6a). When every
section is empty the docked panel draws nothing at all and the
conversation keeps its full width (the 348 px gutter is kept only for a
docked panel with something in it); the overlay then shows the one line
"Nothing is running in this session.", so the press that opened it is
answered; the toggle always stays. A section that empties with the focus
inside it hands the focus to the toggle (Ruling R6b). An overlay belongs
to one session and closes on Escape, on a press outside, on a switch of
session and once the body has room to dock; an Escape the composer acts
on is taken, so it does not also close the overlay (Ruling R11). Because
the panel now docks on every wide session, the M1 to M5 browser specs
seed `crush.panel=hidden` through an init script, and this task ends by
running the whole e2e suite (Ruling R6c).

**Files:**
- Create: `web/src/panel/SessionPanelToggle.tsx`,
  `web/src/panel/SessionPanelToggle.module.css` (lifted),
  `web/src/panel/SessionPanelToggle.test.tsx`
- Create: `web/src/panel/SessionPanelHost.tsx`,
  `web/src/panel/SessionPanelHost.test.tsx`
- Create: `web/src/panel/SessionPanel.tsx`,
  `web/src/panel/SessionPanel.module.css` (lifted),
  `web/src/panel/SessionPanel.test.tsx`
- Create: `web/src/theme/panelColors.test.ts`
- Modify: `web/src/test/layout.ts` (`stubResizeObserver`)
- Modify: `web/src/conversation/Conversation.tsx` (`Log`),
  `web/src/conversation/Conversation.module.css`
- Modify: `web/src/composer/Composer.tsx` (`ComposerProps.onEscape`,
  `onComposerKeyDown`), `web/src/composer/ComposerContainer.tsx`,
  `web/src/composer/ComposerContainer.test.tsx`
- Modify: `web/src/App.tsx` (`Shell`)
- Modify: `web/scripts/budget.mjs` (`lazyMarkers`)
- Modify: `web/THIRD_PARTY_NOTICES.md`
- Modify: `web/e2e/support/webfake.ts` (`hideSessionPanel`), and
  `web/e2e/shell.spec.ts`, `chat.spec.ts`, `composer.spec.ts`,
  `interactions.spec.ts`, `right.spec.ts`, `right-overlay.spec.ts`,
  `image-zoom.spec.ts` and `accessibility.spec.ts` (one `beforeEach` each)

**Interfaces:**
- Consumes: everything Task 5 produces; `AppState.agentRuns` (Task 4);
  `useStore` (`store/store.ts`); `land`, `useFocusLeave`
  (`interactions/focus.ts`); `isComposingKey`
  (`composer/editor/keymap.ts`); `memoryStorage`; the four
  `sheetContrast.ts` helpers.
- Produces (TS):
  - `panel/SessionPanelHost.tsx`: `default function SessionPanelHost({ sections }: { sections?: readonly PanelSectionDef[] })`.
  - `panel/SessionPanel.tsx`: `sessionPanelMarker`, `interface SessionPanelProps { panel; dismiss(); presentation: 'docked' | 'overlay'; onContent?(has: boolean): void; sections? }`.
  - `test/layout.ts`: `stubResizeObserver(): { resize(width: number): void; restore(): void }`.
  - `Composer`'s `onEscape?(): boolean` (true when it acted).
  - `e2e/support/webfake.ts`: `hideSessionPanel(page: Page): Promise<void>`.
- Produces (DOM): the toggle `button[data-session-panel-toggle]` named
  "Session panel"; the host `aside#crush-session-panel` named "Session
  panel" with `data-session-panel="docked" | "overlay"`, `hidden` while
  docked with nothing to show; each section with something to show a
  `section[aria-labelledby]` whose `h2` takes `tabIndex={-1}`.

- [ ] **Step 1: Write the failing toggle, panel and host tests**

Add to `web/src/test/layout.ts`:

```ts
// stubResizeObserver installs a ResizeObserver jsdom lacks. resize(width)
// reports that width for every observed element; restore puts back what
// was there before.
export function stubResizeObserver(): { resize(width: number): void; restore(): void } {
  const original = globalThis.ResizeObserver
  const live = new Set<{ callback: ResizeObserverCallback; targets: Element[] }>()
  class StubObserver {
    private readonly entry: { callback: ResizeObserverCallback; targets: Element[] }
    constructor(callback: ResizeObserverCallback) {
      this.entry = { callback, targets: [] }
      live.add(this.entry)
    }
    observe(target: Element) {
      this.entry.targets.push(target)
    }
    unobserve() {}
    disconnect() {
      live.delete(this.entry)
    }
  }
  globalThis.ResizeObserver = StubObserver as unknown as typeof ResizeObserver
  return {
    resize: (width) => {
      for (const entry of [...live]) {
        const entries = entry.targets.map(
          (target) => ({ target, contentRect: { width, height: 600 } }) as unknown as ResizeObserverEntry,
        )
        entry.callback(entries, {} as ResizeObserver)
      }
    },
    restore: () => {
      globalThis.ResizeObserver = original
    },
  }
}
```

`web/src/panel/SessionPanelToggle.test.tsx`:

```tsx
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { SessionPanelContext } from './control'
import SessionPanelToggle from './SessionPanelToggle'
import { panelServices } from './testing'

const run = (status: string, parent = 's1') => ({
  id: 'r',
  kind: 'subagent',
  name: 'Map',
  session_id: 'm$$c',
  parent_session_id: parent,
  status,
  started_at: '',
  finished_at: '',
})

describe('SessionPanelToggle', () => {
  it('shows nothing without a session', () => {
    const { container } = render(<SessionPanelToggle />)
    expect(container).toBeEmptyDOMElement()
  })

  it('says whether the panel shows and toggles it', async () => {
    const panel = panelServices()
    render(
      <SessionPanelContext.Provider value={panel}>
        <SessionPanelToggle />
      </SessionPanelContext.Provider>,
    )
    const button = screen.getByRole('button', { name: 'Session panel' })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(button.hasAttribute('aria-controls')).toBe(false)
    await userEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(button).toHaveAttribute('aria-controls', 'crush-session-panel')
    expect(panel.visibility.get().overlay, 'without room the panel lays over the transcript').toBe('s1')
  })

  it('names the running subagents while the panel is hidden', () => {
    const panel = panelServices()
    render(
      <SessionPanelContext.Provider value={panel}>
        <SessionPanelToggle />
      </SessionPanelContext.Provider>,
    )
    act(() => panel.store.set({ agentRuns: [run('running'), run('running'), run('done'), run('running', 's2')] }))
    expect(screen.getByRole('button', { name: 'Session panel, 2 subagents running' })).toBeInTheDocument()
    act(() => panel.visibility.toggle('s1'))
    expect(screen.getByRole('button', { name: 'Session panel' })).toBeInTheDocument()
  })
})
```

`web/src/panel/SessionPanel.test.tsx`:

```tsx
import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import SessionPanel from './SessionPanel'
import type { PanelSectionDef } from './sections'
import { panelServices } from './testing'

const filled: PanelSectionDef = {
  id: 'demo',
  title: 'Demo',
  Body: ({ headingId }) => <p data-heading={headingId}>Demo body</p>,
  Progress: () => <span>2 running</span>,
  isEmpty: () => false,
}

const empty: PanelSectionDef = { id: 'none', title: 'None', Body: () => <p>None body</p>, isEmpty: () => true }

// runs shows while the session has a run, as the Subagents section does.
const runs: PanelSectionDef = {
  id: 'runs',
  title: 'Runs',
  Body: () => <button type="button">Run row</button>,
  isEmpty: (state) => state.agentRuns.length === 0,
}

const run = { id: 'r', kind: 'subagent', name: 'Map', session_id: 'm$$c', parent_session_id: 's1', status: 'running', started_at: '', finished_at: '' }

describe('SessionPanel', () => {
  it('renders nothing docked when every section is empty', () => {
    const onContent = vi.fn()
    const { container } = render(
      <SessionPanel panel={panelServices()} dismiss={() => undefined} presentation="docked" onContent={onContent} sections={[empty]} />,
    )
    expect(container).toBeEmptyDOMElement()
    expect(onContent).toHaveBeenLastCalledWith(false)
  })

  it('says nothing runs when every section is empty and the panel lays over', () => {
    render(<SessionPanel panel={panelServices()} dismiss={() => undefined} presentation="overlay" sections={[empty]} />)
    expect(screen.getByText('Nothing is running in this session.')).toBeInTheDocument()
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('draws only the sections with something to show, each under a heading that labels it', () => {
    const onContent = vi.fn()
    render(
      <SessionPanel panel={panelServices()} dismiss={() => undefined} presentation="docked" onContent={onContent} sections={[empty, filled]} />,
    )
    expect(screen.queryByRole('region', { name: 'None' })).toBeNull()
    const region = screen.getByRole('region', { name: 'Demo' })
    expect(region).toHaveTextContent('Demo body')
    expect(region).toHaveTextContent('2 running')
    const heading = screen.getByRole('heading', { level: 2, name: 'Demo' })
    expect(heading).toHaveAttribute('tabindex', '-1')
    expect(screen.getByText('Demo body')).toHaveAttribute('data-heading', heading.id)
    expect(onContent).toHaveBeenLastCalledWith(true)
  })

  it('reads the jobs only when a section asks for them', async () => {
    const quiet = panelServices()
    render(<SessionPanel panel={quiet} dismiss={() => undefined} presentation="docked" sections={[filled]} />)
    await act(async () => undefined)
    expect(quiet.api.listJobs).not.toHaveBeenCalled()
    const asking = panelServices()
    render(<SessionPanel panel={asking} dismiss={() => undefined} presentation="docked" sections={[{ ...empty, readsJobs: true }]} />)
    await act(async () => undefined)
    expect(asking.api.listJobs).toHaveBeenCalledWith('s1', expect.any(AbortSignal))
  })

  it('shows a section once the store gives it something, and hands the focus to the toggle when it empties', async () => {
    const panel = panelServices()
    render(
      <>
        <button type="button" data-session-panel-toggle="">
          Session panel
        </button>
        <SessionPanel panel={panel} dismiss={() => undefined} presentation="docked" sections={[runs]} />
      </>,
    )
    expect(screen.queryByRole('region', { name: 'Runs' })).toBeNull()
    act(() => panel.store.set({ agentRuns: [run] }))
    screen.getByRole('button', { name: 'Run row' }).focus()
    act(() => panel.store.set({ agentRuns: [] }))
    await act(async () => undefined)
    expect(screen.queryByRole('region', { name: 'Runs' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Session panel' })).toHaveFocus()
  })
})
```

`web/src/panel/SessionPanelHost.test.tsx`:

```tsx
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { memoryStorage } from '../app/storage'
import { stubResizeObserver } from '../test/layout'
import { SessionPanelContext, type SessionPanelServices } from './control'
import type { PanelSectionDef } from './sections'
import SessionPanelHost from './SessionPanelHost'
import SessionPanelToggle from './SessionPanelToggle'
import { panelServices } from './testing'
import { panelKey } from './visibility'

let observer: ReturnType<typeof stubResizeObserver>
beforeEach(() => {
  observer = stubResizeObserver()
})
afterEach(() => observer.restore())

const filled: PanelSectionDef = { id: 'demo', title: 'Demo', Body: () => <p>Demo body</p>, isEmpty: () => false }
const empty: PanelSectionDef = { id: 'none', title: 'None', Body: () => <p>None body</p>, isEmpty: () => true }

function mount(panel: SessionPanelServices, sections: readonly PanelSectionDef[] = [filled]) {
  return render(
    <SessionPanelContext.Provider value={panel}>
      <SessionPanelToggle />
      <p>Transcript</p>
      <SessionPanelHost sections={sections} />
    </SessionPanelContext.Provider>,
  )
}

describe('SessionPanelHost', () => {
  it('docks the panel by default when the body has room', async () => {
    mount(panelServices())
    expect(screen.queryByRole('complementary', { name: 'Session panel' })).toBeNull()
    act(() => observer.resize(900))
    const aside = await screen.findByRole('complementary', { name: 'Session panel' })
    expect(aside).toHaveAttribute('data-session-panel', 'docked')
    expect(await screen.findByText('Demo body')).toBeInTheDocument()
    act(() => observer.resize(600))
    expect(screen.queryByRole('complementary', { name: 'Session panel' }), 'a docked panel with no room hides').toBeNull()
  })

  it('renders nothing docked when every section is empty, and keeps the toggle', async () => {
    mount(panelServices(), [empty])
    act(() => observer.resize(900))
    await act(async () => undefined)
    expect(screen.queryByRole('complementary', { name: 'Session panel' })).toBeNull()
    expect(document.getElementById('crush-session-panel')).toHaveAttribute('hidden')
    expect(screen.queryByText('None body')).toBeNull()
    expect(screen.getByRole('button', { name: 'Session panel' })).toBeInTheDocument()
  })

  it('stays hidden when the saved preference says so', async () => {
    mount(panelServices({ storage: memoryStorage({ [panelKey]: 'hidden' }) }))
    act(() => observer.resize(900))
    await act(async () => undefined)
    expect(screen.queryByRole('complementary', { name: 'Session panel' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Session panel' })).toHaveAttribute('aria-expanded', 'false')
  })

  it('says nothing runs in an overlay whose sections are all empty', async () => {
    mount(panelServices(), [empty])
    act(() => observer.resize(600))
    await userEvent.click(screen.getByRole('button', { name: 'Session panel' }))
    const aside = await screen.findByRole('complementary', { name: 'Session panel' })
    expect(aside).toHaveAttribute('data-session-panel', 'overlay')
    expect(await screen.findByText('Nothing is running in this session.')).toBeInTheDocument()
  })

  it('lays the panel over the transcript, and Escape hands the focus to the toggle', async () => {
    mount(panelServices())
    act(() => observer.resize(600))
    await userEvent.click(screen.getByRole('button', { name: 'Session panel' }))
    const aside = await screen.findByRole('complementary', { name: 'Session panel' })
    expect(aside).toHaveAttribute('data-session-panel', 'overlay')
    aside.focus()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('complementary', { name: 'Session panel' })).toBeNull()
    await act(async () => undefined)
    expect(screen.getByRole('button', { name: 'Session panel' })).toHaveFocus()
  })

  it('keeps the overlay for an Escape it does not own', async () => {
    const panel = panelServices()
    mount(panel)
    act(() => observer.resize(600))
    act(() => panel.visibility.toggle('s1'))
    await screen.findByRole('complementary', { name: 'Session panel' })
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', repeat: true, bubbles: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true }))
    })
    // A control that took the key first (a menu, a field, the composer
    // closing a card) owns it.
    const take = (event: KeyboardEvent) => event.preventDefault()
    window.addEventListener('keydown', take, { capture: true })
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    window.removeEventListener('keydown', take, { capture: true })
    expect(screen.getByRole('complementary', { name: 'Session panel' })).toBeInTheDocument()
  })

  it('closes the overlay on a press outside, not inside', async () => {
    const panel = panelServices()
    mount(panel)
    act(() => observer.resize(600))
    act(() => panel.visibility.toggle('s1'))
    const aside = await screen.findByRole('complementary', { name: 'Session panel' })
    await userEvent.pointer({ keys: '[MouseLeft]', target: aside })
    expect(screen.getByRole('complementary', { name: 'Session panel' })).toBeInTheDocument()
    await userEvent.pointer({ keys: '[MouseLeft]', target: screen.getByText('Transcript') })
    expect(screen.queryByRole('complementary', { name: 'Session panel' })).toBeNull()
  })

  it('hands the focus to the toggle when a docked panel it holds goes', async () => {
    const panel = panelServices()
    mount(panel)
    act(() => observer.resize(900))
    const aside = await screen.findByRole('complementary', { name: 'Session panel' })
    aside.focus()
    act(() => panel.visibility.toggle('s1'))
    await act(async () => undefined)
    expect(screen.getByRole('button', { name: 'Session panel' })).toHaveFocus()
  })
})
```

In `web/src/composer/ComposerContainer.test.tsx`, add after `it('closes the side answer on Escape and gives the focus back to the editor', …)`:

```tsx
  // An Escape the composer acts on is taken, so the session panel's
  // overlay does not close on the same press; one it does not act on is
  // left for the overlay (Ruling R11).
  it('takes an Escape that closes a card and leaves one that closes nothing', async () => {
    const { client, store } = setup({
      'POST /api/sessions/s1/ask': new Response(JSON.stringify({ answer: 'Recursive descent.' }), { status: 200 }),
    })
    const storage = chipDraft('ask', '/ask', ' How?', 's1')
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />)
    pressKey(box(), 'Enter')
    expect(await screen.findByRole('region', { name: 'Side question' })).toBeInTheDocument()
    let kept = true
    act(() => {
      kept = fireEvent.keyDown(box(), { key: 'Escape', cancelable: true })
    })
    expect(kept, 'the Escape that closed the card is taken').toBe(false)
    act(() => {
      kept = fireEvent.keyDown(box(), { key: 'Escape', cancelable: true })
    })
    expect(kept, 'an Escape with no card to close is left alone').toBe(true)
  })
```

`web/src/theme/panelColors.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import panelCss from '../panel/SessionPanel.module.css?raw'
import toggleCss from '../panel/SessionPanelToggle.module.css?raw'
import { rgbOf } from './contrast'
import { below, darkSheet, lightSheet, themes } from './sheetContrast'

// pinned measures one sheet's ink and surface pairs in both themes, and
// checks every surface it names is opaque. Tasks 8 and 9 add their sheets
// to this file.
function pinned(name: string, css: string, pairs: [string, string][]) {
  describe(name, () => {
    const { lightLocal, darkLocal } = themes(css)
    it('keeps every ink at 4.5:1 in the light theme', () => {
      expect(below(lightSheet, lightLocal, pairs)).toEqual([])
    })
    it('keeps every ink at 4.5:1 in the dark theme', () => {
      expect(below(darkSheet, darkLocal, pairs)).toEqual([])
    })
    it('paints opaque surfaces only', () => {
      for (const [, surface] of pairs) {
        expect(() => rgbOf(lightLocal.get(surface) ?? surface, lightSheet)).not.toThrow()
        expect(() => rgbOf(darkLocal.get(surface) ?? surface, darkSheet)).not.toThrow()
      }
    })
  })
}

pinned('the session panel', panelCss, [
  ['panel-fg', 'panel-surface'],
  ['panel-title-fg', 'panel-surface'],
  ['panel-muted-fg', 'panel-surface'],
  ['panel-fg', 'panel-hover-bg'],
  ['panel-muted-fg', 'panel-hover-bg'],
  ['panel-error-fg', 'panel-surface'],
  ['panel-error-fg', 'panel-hover-bg'],
])

pinned('the session panel toggle', toggleCss, [
  ['toggle-fg', 'toggle-surface'],
  ['toggle-fg', 'toggle-active-bg'],
  ['toggle-active-fg', 'toggle-active-bg'],
])
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/panel src/theme/panelColors.test.ts src/composer/ComposerContainer.test.tsx; cd ..`
Expected: FAIL with `Failed to resolve import "./SessionPanelToggle"`,
`"./SessionPanelHost"`, `"./SessionPanel"` and the two `?raw` sheets;
the composer case fails on `kept` being `true` for the first Escape.

- [ ] **Step 3: Write the lifted sheets**

`web/src/panel/SessionPanel.module.css`:

```css
/* Adapted from DeepSeek Harness
 * packages/client/ui-session-panel/src/client/SessionPanel.module.css at
 * 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT; see
 * web/THIRD_PARTY_NOTICES.md). Kept: the panel box 12px from the top and
 * 8px from the end edge, the docked and overlay widths, the section
 * spacing and hairline, the title row and its clipped progress, and the
 * shared row parts (body, icon, content, lines, detail, trailing) with
 * the fold row. Changed: no dock probe, reserve arithmetic or @property
 * (the host measures the body and docks at 748px); no drag reorder,
 * grip, drop line or motion; every ink is a local property on an opaque
 * surface pinned by theme/panelColors.test.ts; the hover fill is the
 * opaque tag fill; error text uses the Modal's mixes; the layer is a
 * pointer-transparent box over the conversation body. */
.layer {
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
}

.panel {
  --panel-surface: var(--dsw-alias-bg-base);
  --panel-fg: var(--dsw-alias-label-primary);
  --panel-title-fg: var(--dsw-alias-label-secondary);
  --panel-muted-fg: var(--dsw-alias-label-tertiary);
  --panel-hover-bg: var(--dsw-alias-markdown-tag);
  --panel-rule: var(--dsw-alias-border-l2);
  --panel-error-fg: color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-900));
  position: absolute;
  top: 12px;
  right: 8px;
  box-sizing: border-box;
  width: 320px;
  max-height: calc(100% - 24px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 6px 8px;
  border: 1px solid var(--panel-rule);
  border-radius: var(--dsw-radius-lg);
  color: var(--panel-fg);
  background: var(--panel-surface);
  box-shadow: var(--dsw-elevation-panel);
  pointer-events: auto;
}

[data-ds-theme='dark'] .panel {
  --panel-surface: var(--dsw-alias-bg-layer-1);
  --panel-error-fg: color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-100));
}

/* Over the transcript the panel is narrower than docked, so it covers less
 * of it, and takes the prominent elevation. */
.panel[data-session-panel='overlay'] {
  width: min(280px, calc(100% - 16px));
  box-shadow: var(--dsw-elevation-prominent);
}

/* A docked panel with nothing to show is hidden (Ruling R6a); the rule
 * keeps the attribute winning over any display a later rule sets. */
.panel[hidden] {
  display: none;
}

.panel:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: -2px;
}

.note {
  margin: 6px;
  color: var(--panel-muted-fg);
  font-size: 12px;
  line-height: 18px;
}

.error {
  margin: 0 6px 6px;
  color: var(--panel-error-fg);
  font-size: 12px;
  line-height: 18px;
  overflow-wrap: anywhere;
}

.section {
  position: relative;
  padding: 4px 0 6px;
}

.section + .section {
  margin-top: 2px;
  padding-top: 8px;
  border-top: 0.5px solid var(--panel-rule);
}

.head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 24px;
  padding: 0 6px;
}

.title {
  flex: 0 1 auto;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  color: var(--panel-title-fg);
  font: var(--dsw-font-xxs-12);
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.title:focus {
  outline: none;
}

.title:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
}

.actions {
  display: inline-flex;
  flex: 1 1000 0;
  align-items: center;
  justify-content: flex-end;
  min-width: 0;
  overflow: hidden;
  color: var(--panel-muted-fg);
  font: var(--dsw-font-xxs-12);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.body {
  min-width: 0;
}

.panel :where([data-session-panel-row]) {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  box-sizing: border-box;
  min-width: 0;
  min-height: 28px;
  padding: 0 6px;
  border-radius: var(--dsw-radius-sm);
  color: var(--panel-fg);
  font: var(--dsw-font-xs-13);
}

.panel :where([data-session-panel-row] > [data-row-part='body']) {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 8px;
  min-width: 0;
  min-height: 28px;
}

.panel :where([data-session-panel-row] > button[data-row-part='body']) {
  margin: 0;
  padding: 0;
  border: 0;
  color: inherit;
  background: transparent;
  font: inherit;
  text-align: start;
  cursor: pointer;
}

.panel :where([data-session-panel-row] > button[data-row-part='body'])::after {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  content: '';
}

.panel :where([data-session-panel-row] > button[data-row-part='body']:focus-visible) {
  outline: none;
}

.panel :where([data-session-panel-row]:has(> button[data-row-part='body']:focus-visible)) {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: -2px;
}

.panel :where([data-session-panel-row] [data-row-part='icon']) {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 20px;
}

.panel :where([data-session-panel-row] [data-row-part='content']) {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.panel :where([data-session-panel-row] > [data-row-part='body']:has([data-row-part='detail'])) {
  align-items: flex-start;
  padding: 4px 0;
}

.panel :where([data-session-panel-row] [data-row-part='lines']) {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
}

.panel :where([data-session-panel-row] [data-row-part='detail']) {
  min-width: 0;
  overflow: hidden;
  color: var(--panel-muted-fg);
  font-size: 12px;
  line-height: 17px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.panel :where([data-session-panel-row] [data-row-part='detail'][data-tone='error']) {
  color: var(--panel-error-fg);
  white-space: normal;
}

.panel :where([data-session-panel-row] > [data-row-part='trailing']) {
  position: relative;
  z-index: 1;
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  color: var(--panel-muted-fg);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.panel :where([data-session-panel-row] > [data-row-part='trailing']) button {
  padding: 0 6px;
  border: 0;
  border-radius: var(--dsw-radius-xs);
  background: transparent;
  color: var(--panel-muted-fg);
  font: inherit;
  cursor: pointer;
}

@media (hover: hover) {
  .panel :where([data-session-panel-row]:has(> button[data-row-part='body']):hover) {
    background: var(--panel-hover-bg);
  }

  .panel :where([data-session-panel-row] > [data-row-part='trailing']) button:hover {
    color: var(--panel-fg);
    background: var(--panel-hover-bg);
  }
}

.panel :where([data-session-panel-row='fold']) {
  color: var(--panel-muted-fg);
  font: var(--dsw-font-xxs-12);
  font-variant-numeric: tabular-nums;
}

/* The status dot: the row's text says the state, the dot only marks it. */
.dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--panel-muted-fg);
}

.dot[data-state='running'] {
  background: var(--dsw-alias-state-business-primary);
}

.dot[data-state='done'] {
  background: var(--dsw-alias-state-success-primary);
}

.dot[data-state='warning'] {
  background: var(--dsw-alias-state-warn-primary);
}

.dot[data-state='error'] {
  background: var(--dsw-alias-state-error-primary);
}

.visuallyHidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
```

`web/src/panel/SessionPanelToggle.module.css`:

```css
/* Adapted from DeepSeek Harness
 * packages/client/ui-session-panel/src/client/SessionPanelToggle.module.css
 * at 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT; see
 * web/THIRD_PARTY_NOTICES.md). Kept: the 28px icon-only trigger, the
 * expanded fill and ink, and the 6px running dot at the glyph's corner
 * with its ring. Changed: no Button primitive, tooltip or unavailable
 * state (the toggle renders only with a session); the expanded fill is
 * the opaque tag fill, pinned by theme/panelColors.test.ts; the
 * indicator is one span, not a slot. */
.toggle {
  --toggle-surface: var(--dsw-alias-bg-base);
  --toggle-fg: var(--dsw-alias-label-secondary);
  --toggle-active-fg: var(--dsw-alias-label-primary);
  --toggle-active-bg: var(--dsw-alias-markdown-tag);
  position: relative;
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--toggle-fg);
  font: inherit;
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}

.toggle[aria-expanded='true'] {
  color: var(--toggle-active-fg);
  background: var(--toggle-active-bg);
}

.toggle:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 1px;
}

@media (hover: hover) {
  .toggle:hover {
    background: var(--toggle-active-bg);
  }
}

.running {
  position: absolute;
  top: 5px;
  right: 5px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-state-business-primary);
  box-shadow: 0 0 0 1.5px var(--toggle-surface);
}
```

- [ ] **Step 4: Write the toggle, the host and the panel**

`web/src/panel/SessionPanelToggle.tsx`:

```tsx
import { useStore } from '../store/store'
import { panelId, useSessionPanel, type SessionPanelServices } from './control'
import styles from './SessionPanelToggle.module.css'
import { presentationOf } from './visibility'

// SessionPanelToggle shows or hides the session panel from the
// conversation header. While the panel is hidden its name carries the
// count of the session's running subagents, the way DSH's dot does.
export default function SessionPanelToggle() {
  const panel = useSessionPanel()
  return panel === null ? null : <Toggle panel={panel} />
}

function Toggle({ panel }: { panel: SessionPanelServices }) {
  const shown = useStore(panel.visibility, (view) => presentationOf(view, panel.sessionId) !== 'hidden')
  const running = useStore(
    panel.store,
    (state) =>
      state.agentRuns.filter((run) => run.status === 'running' && run.parent_session_id === panel.sessionId).length,
  )
  const counted = !shown && running > 0
  const label = counted
    ? `Session panel, ${running} ${running === 1 ? 'subagent' : 'subagents'} running`
    : 'Session panel'
  return (
    <button
      type="button"
      className={styles.toggle}
      data-session-panel-toggle=""
      aria-label={label}
      aria-expanded={shown}
      aria-controls={shown ? panelId : undefined}
      title={shown ? 'Hide the session panel' : 'Show the session panel'}
      onClick={() => panel.visibility.toggle(panel.sessionId)}
    >
      <span aria-hidden="true">☰</span>
      {counted ? <span className={styles.running} aria-hidden="true" /> : null}
    </button>
  )
}
```

`web/src/panel/SessionPanelHost.tsx`:

```tsx
import { Component, Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'

import { isComposingKey } from '../composer/editor/keymap'
import { land, useFocusLeave } from '../interactions/focus'
import { useStore } from '../store/store'
import { panelId, panelToggle, useSessionPanel, type SessionPanelServices } from './control'
import type { PanelSectionDef } from './sections'
import styles from './SessionPanel.module.css'
import { dockWidth, presentationOf, type Presentation } from './visibility'

// The sections are one chunk of their own: a tab that never shows the
// panel never loads them.
const SessionPanel = lazy(() => import('./SessionPanel'))

interface BoundaryProps {
  onFailed(): void
  children: ReactNode
}

interface BoundaryState {
  failed: boolean
}

class PanelBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { failed: false }

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true }
  }

  // A chunk that failed to load has something to say, docked too.
  componentDidCatch() {
    this.props.onFailed()
  }

  render() {
    if (this.state.failed) {
      return <p className={styles.note}>The session panel could not load. Reload the page to try again.</p>
    }
    return this.props.children
  }
}

export interface SessionPanelHostProps {
  // sections replaces the roster in a test.
  sections?: readonly PanelSectionDef[]
}

// SessionPanelHost is the first-paint half of the session panel. It sits
// over the conversation body, measures it, and shows the panel docked in
// its end gutter or laid over the transcript.
export default function SessionPanelHost({ sections }: SessionPanelHostProps) {
  const panel = useSessionPanel()
  return panel === null ? null : <Host key={panel.sessionId} panel={panel} sections={sections} />
}

function Host({ panel, sections }: { panel: SessionPanelServices; sections?: readonly PanelSectionDef[] }) {
  const layer = useRef<HTMLDivElement>(null)
  const presentation = useStore(panel.visibility, (view) => presentationOf(view, panel.sessionId))
  const { visibility, sessionId } = panel

  // The body's width decides whether the panel docks. Without a
  // ResizeObserver the panel only ever lays over the transcript.
  useEffect(() => {
    const node = layer.current
    if (node === null || typeof ResizeObserver === 'undefined') {
      visibility.reportFit(false)
      return
    }
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        visibility.reportFit(entry.contentRect.width >= dockWidth)
      }
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [visibility])

  const dismiss = useCallback(() => visibility.closeOverlay(sessionId), [sessionId, visibility])

  // The overlay closes on Escape and on a press outside it; the toggle and
  // an open menu count as inside. An Escape that is held, composing or
  // already taken (the composer takes one it acted on), or one under a
  // modal, is not the panel's (Rulings R8, R11).
  useEffect(() => {
    if (presentation !== 'overlay') {
      return
    }
    const inside = (target: EventTarget | null) =>
      target instanceof Element &&
      (document.getElementById(panelId)?.contains(target) === true ||
        panelToggle()?.contains(target) === true ||
        target.closest('[role="menu"]') !== null)
    const onPointerDown = (event: PointerEvent) => {
      if (!inside(event.target)) {
        dismiss()
      }
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || isComposingKey(event)) {
        return
      }
      if (layer.current?.closest('[inert]') !== null) {
        return
      }
      event.preventDefault()
      dismiss()
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [dismiss, presentation])

  return (
    <div ref={layer} className={styles.layer} data-session-panel-layer="">
      {presentation === 'hidden' ? null : (
        <PanelAside panel={panel} presentation={presentation} dismiss={dismiss} sections={sections} />
      )}
    </div>
  )
}

interface PanelAsideProps {
  panel: SessionPanelServices
  presentation: Exclude<Presentation, 'hidden'>
  dismiss(): void
  sections?: readonly PanelSectionDef[]
}

// PanelAside mounts only while the panel shows, so its layout-effect
// cleanup is where a panel that goes with the focus inside hands it to
// the toggle (Rulings M6, M27). A docked panel stays hidden until the
// chunk says a section has something to show, so an empty session never
// flashes an empty box and the conversation keeps its width (Ruling R6a).
function PanelAside({ panel, presentation, dismiss, sections }: PanelAsideProps) {
  const aside = useRef<HTMLElement>(null)
  const [content, setContent] = useState(false)
  const failed = useCallback(() => setContent(true), [])
  useFocusLeave(aside, (held) => {
    if (held) {
      queueMicrotask(() => land(panelToggle()))
    }
  })
  const shows = presentation === 'overlay' || content
  return (
    <aside
      ref={aside}
      id={panelId}
      className={styles.panel}
      aria-label="Session panel"
      data-session-panel={presentation}
      hidden={!shows}
      tabIndex={-1}
    >
      <PanelBoundary onFailed={failed}>
        <Suspense fallback={presentation === 'overlay' ? <p className={styles.note}>Loading the session panel…</p> : null}>
          <SessionPanel panel={panel} dismiss={dismiss} presentation={presentation} onContent={setContent} sections={sections} />
        </Suspense>
      </PanelBoundary>
    </aside>
  )
}
```

`web/src/panel/SessionPanel.tsx`:

```tsx
import { useId, useLayoutEffect, useRef } from 'react'

import { land, useFocusLeave } from '../interactions/focus'
import { useStore } from '../store/store'
import { panelToggle, type SessionPanelServices } from './control'
import { panelSections, type PanelSectionDef } from './sections'
import styles from './SessionPanel.module.css'
import { useJobs, type JobsView } from './useJobs'

// sessionPanelMarker is the budget check's marker for this lazy chunk.
export const sessionPanelMarker = 'crush-lazy:session-panel'

export interface SessionPanelProps {
  panel: SessionPanelServices
  dismiss(): void
  presentation: 'docked' | 'overlay'
  // onContent tells the host whether any section has something to show.
  onContent?(has: boolean): void
  // sections replaces the roster in a test.
  sections?: readonly PanelSectionDef[]
}

// SessionPanel draws the roster's sections that have something to show,
// in order, each under its own heading; an empty section draws nothing,
// as in DSH (Rulings R6, R6a). With every section empty a docked panel
// draws nothing and an overlay one line. The panel reads the job list
// once for every section, while it shows and a section asks for it.
export default function SessionPanel({ panel, dismiss, presentation, onContent, sections = panelSections }: SessionPanelProps) {
  const jobs = useJobs(panel.api, panel.sessionId, sections.some((section) => section.readsJobs === true))
  // The selector answers a string, so the panel renders again only when
  // the set of sections on screen changes.
  const shownIds = useStore(panel.store, (state) =>
    sections
      .filter((section) => !section.isEmpty(state, panel.sessionId, jobs))
      .map((section) => section.id)
      .join('\n'),
  )
  const ids = shownIds.split('\n')
  const shown = sections.filter((section) => ids.includes(section.id))
  const has = shown.length > 0
  useLayoutEffect(() => onContent?.(has), [has, onContent])
  if (!has) {
    return presentation === 'overlay' ? (
      <p className={styles.note} data-marker={sessionPanelMarker}>
        Nothing is running in this session.
      </p>
    ) : null
  }
  return (
    <div data-marker={sessionPanelMarker}>
      {shown.map((section) => (
        <PanelSection key={section.id} section={section} panel={panel} dismiss={dismiss} jobs={jobs} />
      ))}
    </div>
  )
}

interface PanelSectionProps {
  section: PanelSectionDef
  panel: SessionPanelServices
  dismiss(): void
  jobs: JobsView
}

function PanelSection({ section, panel, dismiss, jobs }: PanelSectionProps) {
  const headingId = useId()
  const node = useRef<HTMLElement>(null)
  // A section that empties goes with the focus inside it: the toggle
  // takes it (Ruling R6b).
  useFocusLeave(node, (held) => {
    if (held) {
      queueMicrotask(() => land(panelToggle()))
    }
  })
  const { Body, Progress } = section
  const props = { panel, headingId, dismiss, jobs }
  return (
    <section ref={node} className={styles.section} aria-labelledby={headingId} data-session-panel-section={section.id}>
      <div className={styles.head}>
        <h2 id={headingId} className={styles.title} tabIndex={-1}>
          {section.title}
        </h2>
        <div className={styles.actions}>{Progress === undefined ? null : <Progress {...props} />}</div>
      </div>
      <div className={styles.body}>
        <Body {...props} />
      </div>
    </section>
  )
}
```

The `data-marker` attribute keeps `sessionPanelMarker` in the built chunk
(an unused constant would be dropped).

- [ ] **Step 5: Let the composer take an Escape it acts on**

In `web/src/composer/Composer.tsx`, change the `onEscape` member of
`ComposerProps` and its comment to:

```ts
  // onEscape closes a card above the editor, and answers whether it did.
  // It is called only for a key that arrives from inside the composer
  // (the editor or the card) and that no inner handler (the menu, the
  // argument form) already took. A key it acted on is taken, so the
  // session panel's overlay does not close on the same press (Ruling R11).
  onEscape?(): boolean
```

and in `onComposerKeyDown` replace `onEscape?.()` with:

```ts
    if (onEscape?.() === true) {
      event.preventDefault()
    }
```

In `web/src/composer/ComposerContainer.tsx`, replace the `onEscape`
callback passed to `Composer` with:

```tsx
      onEscape={() => {
        if (showPlan) {
          // The card's own guard decides: a handoff in flight keeps both
          // the card and the answer underneath. Either way the key was
          // the card's.
          keepHandoff.current?.()
          return true
        }
        const open = answer !== null && answer.session === sessionId
        setAnswer((current) => (current !== null && current.session === sessionId ? null : current))
        return open
      }}
```

- [ ] **Step 6: Mount the toggle and the host, and wire the shell**

In `web/src/conversation/Conversation.tsx`, add the imports:

```ts
import SessionPanelHost from '../panel/SessionPanelHost'
import SessionPanelToggle from '../panel/SessionPanelToggle'
```

in `Log`'s header replace `<RightToggle />` with:

```tsx
          <SessionPanelToggle />
          <RightToggle />
```

and inside `<div className={styles.body}>`, after the `{away ? (…) : null}`
block, add:

```tsx
        <SessionPanelHost />
```

In `web/src/conversation/Conversation.module.css`, add after `.rowPadded`:

```css
/* A docked session panel with something to show takes the body's end
   gutter: the rows keep clear of its 320px, 20px clearance and 8px edge.
   A docked panel with nothing to show is hidden and keeps no gutter
   (Ruling R6a). */
.body:has([data-session-panel='docked']:not([hidden])) .row {
  padding-right: 348px;
}
```

In `web/src/App.tsx`, add the imports:

```ts
import { createPanelApi } from './panel/api'
import { SessionPanelContext, type SessionPanelServices } from './panel/control'
import { createPanelVisibility } from './panel/visibility'
```

in `Shell`, after `const services = useMemo<RightServices>(…)`:

```ts
  // The session panel: its client, the docking preference every session
  // shares, and the services its toggle, host and sections read.
  const panelApi = useMemo(() => createPanelApi(client), [client])
  const [panelVisibility] = useState(() => createPanelVisibility(storage))
```

after `const sessionId = useStore(…)`:

```ts
  const panelServices = useMemo<SessionPanelServices | null>(
    () =>
      sessionId === null ? null : { sessionId, store, api: panelApi, visibility: panelVisibility, toasts },
    [panelApi, panelVisibility, sessionId, store, toasts],
  )
```

and wrap the `<div data-shell="" {...inert}>` element with:

```tsx
        <SessionPanelContext.Provider value={panelServices}>
          {/* the existing <div data-shell …> … </div> */}
        </SessionPanelContext.Provider>
```

In `web/scripts/budget.mjs`, add to `lazyMarkers` after the right panel:

```js
  { name: 'Session panel', text: 'crush-lazy:session-panel' },
```

In `web/THIRD_PARTY_NOTICES.md`, add after the `ReviewTab.module.css`
entry:

```markdown
- `web/src/panel/SessionPanel.module.css`
  (`packages/client/ui-session-panel/src/client/SessionPanel.module.css`).
- `web/src/panel/SessionPanelToggle.module.css`
  (`packages/client/ui-session-panel/src/client/SessionPanelToggle.module.css`).
```

- [ ] **Step 7: Run the tests and the type check**

Run: `cd web && npm run typecheck && npx vitest run src/panel src/theme src/conversation src/composer src/App.test.tsx; cd ..`
Expected: PASS. An ink the colour test reports under 4.5:1 is mixed
toward the higher-contrast end of its ramp in the sheet and the pair
stays pinned.

- [ ] **Step 8: Keep the panel out of the M1 to M5 browser specs**

The panel docks by default now, so a wide window in any older spec would
draw it beside a session with a team or a run (`SeedHolodeck` gives `s1`
both) and move rows the specs measure. In `web/e2e/support/webfake.ts`,
change the first import to
`import { test as base, expect, type Page } from '@playwright/test'` and
add before `export { expect }`:

```ts
// hideSessionPanel saves the hidden session panel before every page load,
// as a person who closed it once would have. The M1 to M5 specs predate
// the panel, which docks by default (Ruling R6c); a spec that tests the
// panel does not call it.
export async function hideSessionPanel(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem('crush.panel', 'hidden')
  })
}
```

In each of `web/e2e/shell.spec.ts`, `chat.spec.ts`, `composer.spec.ts`,
`interactions.spec.ts`, `right.spec.ts`, `right-overlay.spec.ts`,
`image-zoom.spec.ts` and `accessibility.spec.ts`, add `hideSessionPanel`
to the `./support/webfake` import and, after the imports (after the
spec's own `const test = base.extend…` where it has one), the line:

```ts
test.beforeEach(({ page }) => hideSessionPanel(page))
```

- [ ] **Step 9: Rebuild, check the budget, run the whole browser suite and commit**

Run: `cd web && npm test && npm run build && npm run budget && LD_LIBRARY_PATH=/tmp/alsa-stub npm run e2e; cd ..`
Expected: every unit test passes; `Session panel: lazy (…)` among six lazy
markers; first paint within a few KiB of 252.5; every M1 to M5 browser
spec passes as it did at the M5 merge (Ruling R6c). A spec that fails
only with the panel showing is missing its `beforeEach`.

```bash
git add web/src/panel web/src/theme/panelColors.test.ts web/src/test/layout.ts web/src/conversation/Conversation.tsx web/src/conversation/Conversation.module.css web/src/composer/Composer.tsx web/src/composer/ComposerContainer.tsx web/src/composer/ComposerContainer.test.tsx web/src/App.tsx web/scripts/budget.mjs web/THIRD_PARTY_NOTICES.md web/e2e internal/web/dist
git commit -m "feat(web): add the session panel and its toggle"
```

---
## Task 7: The Subagents section and showing a subagent's call

The first section lists the open session's subagents from the run list
Task 4 keeps: one row per run, its children indented under it (two levels
below the top, as the chat's agent tree stops at three), running ones
first, then the most recent. A row names the run, says Running, Done or
Failed beside a coloured dot, counts its elapsed time, and shows the
child's own error (Task 4's `childErrors`) as its detail line. A
subagent the open session started directly has a call in the transcript
(its session id is `<message id>$$<call id>`, `childSessionId` in
`tools/views/AgentView.tsx`): its row is a button that scrolls the
conversation to that call, opens it and puts the focus on its header,
and closes the overlay, the way DSH's "open child" does. A teammate's run
belongs to the Shared tasks section (Task 8), not here. A session with no
subagent shows no Subagents section at all (Ruling R6a).

**Files:**
- Create: `web/src/panel/runs.ts`, `web/src/panel/runs.test.ts`
- Create: `web/src/panel/SubagentsSection.tsx`,
  `web/src/panel/SubagentsSection.test.tsx`
- Create: `web/src/conversation/reveal.ts`
- Modify: `web/src/conversation/Conversation.tsx` (`Log`)
- Modify: `web/src/tools/ToolCall.tsx` (`data-call-id`)
- Modify: `web/src/panel/sections.ts` (`panelSections`)
- Modify: `web/src/panel/SessionPanel.module.css` (`.list`, depth indent)

**Interfaces:**
- Consumes: `AppState.agentRuns`, `AppState.childErrors` (Task 4);
  `PanelSectionProps`, `PanelSectionDef.isEmpty`, `Fold`, `foldLimit`,
  `foldable` (Task 5); `SessionPanel.module.css`, `SessionPanelHost`
  (Task 6); `ToolEnvironmentContext`
  (`tools/environment.tsx`); `maxAgentDepth` (`tools/views/AgentView.tsx`).
- Produces (TS):
  - `panel/runs.ts`: `type RunState = 'running' | 'done' | 'error'`,
    `interface RunRow { run: AgentRun; depth: number }`,
    `subagentRows(runs: readonly AgentRun[], sessionId: string): RunRow[]`,
    `runState(run: AgentRun): RunState`,
    `elapsedText(ms: number): string`,
    `runElapsed(run: AgentRun, now: number): string | null`,
    `callOf(sessionId: string): { messageId: string; callId: string } | null`,
    `runProgress(rows: readonly RunRow[]): string`,
    `useNow(ticking: boolean): number`.
  - `conversation/reveal.ts`: `interface ConversationReveal { reveal(messageId: string, callId: string): boolean }`,
    `ConversationRevealContext`, `useConversationReveal()`.
  - `panel/SubagentsSection.tsx`: `subagentsSection: PanelSectionDef`.
  - DOM: every tool call `li` carries `data-call-id`.

- [ ] **Step 1: Write the failing run tests**

`web/src/panel/runs.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import type { AgentRun } from '../api/wire'
import { callOf, elapsedText, runElapsed, runProgress, runState, subagentRows } from './runs'

function run(id: string, parent: string, status: string, started: string, finished = '', kind = 'subagent'): AgentRun {
  return { id, kind, name: id, session_id: id, parent_session_id: parent, status, started_at: started, finished_at: finished }
}

describe('subagentRows', () => {
  it('lists the session’s subagents, running first, newest first, children under their parent', () => {
    const rows = subagentRows(
      [
        run('a', 's1', 'done', '2026-11-29T10:00:00Z', '2026-11-29T10:05:00Z'),
        run('b', 's1', 'running', '2026-11-29T10:01:00Z'),
        run('c', 's1', 'running', '2026-11-29T10:02:00Z'),
        run('b1', 'b', 'running', '2026-11-29T10:03:00Z'),
        run('x', 's2', 'running', '2026-11-29T10:00:00Z'),
        run('t', 's1', 'running', '2026-11-29T10:00:00Z', '', 'teammate'),
      ],
      's1',
    )
    expect(rows.map((row) => [row.run.id, row.depth])).toEqual([
      ['c', 0],
      ['b', 0],
      ['b1', 1],
      ['a', 0],
    ])
  })

  it('stops two levels below the top, as the chat does', () => {
    const rows = subagentRows(
      [
        run('a', 's1', 'running', '2026-11-29T10:00:00Z'),
        run('b', 'a', 'running', '2026-11-29T10:00:00Z'),
        run('c', 'b', 'running', '2026-11-29T10:00:00Z'),
        run('d', 'c', 'running', '2026-11-29T10:00:00Z'),
      ],
      's1',
    )
    expect(rows.map((row) => row.run.id)).toEqual(['a', 'b', 'c'])
  })

  it('never loops on a run that names itself as its parent', () => {
    expect(subagentRows([run('a', 's1', 'running', ''), run('s1', 's1', 'running', '')], 's1').map((row) => row.run.id)).toEqual(['a'])
  })
})

describe('the run facts', () => {
  it('reads the state, the elapsed time and the progress', () => {
    expect(runState(run('a', 's1', 'running', ''))).toBe('running')
    expect(runState(run('a', 's1', 'done', ''))).toBe('done')
    expect(runState(run('a', 's1', 'failed', ''))).toBe('error')
    expect(elapsedText(9_400)).toBe('9s')
    expect(elapsedText(184_000)).toBe('3m 04s')
    expect(elapsedText(3_900_000)).toBe('1h 05m')
    const now = Date.parse('2026-11-29T10:00:30Z')
    expect(runElapsed(run('a', 's1', 'running', '2026-11-29T10:00:00Z'), now)).toBe('30s')
    expect(runElapsed(run('a', 's1', 'done', '2026-11-29T10:00:00Z', '2026-11-29T10:00:05Z'), now)).toBe('5s')
    expect(runElapsed(run('a', 's1', 'running', 'garbage'), now)).toBeNull()
    expect(
      runProgress([
        { run: run('a', 's1', 'running', ''), depth: 0 },
        { run: run('b', 's1', 'done', ''), depth: 0 },
        { run: run('c', 's1', 'done', ''), depth: 1 },
      ]),
    ).toBe('1 running · 2 done')
  })

  it('finds the call a direct subagent came from', () => {
    expect(callOf('m2$$tc-1')).toEqual({ messageId: 'm2', callId: 'tc-1' })
    expect(callOf('team-m-1')).toBeNull()
    expect(callOf('$$tc')).toBeNull()
  })
})
```

- [ ] **Step 2: Write the failing section test**

`web/src/panel/SubagentsSection.test.tsx`:

```tsx
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AgentRun } from '../api/wire'
import Conversation from '../conversation/Conversation'
import type { WireMessage } from '../store/app'
import { stubLayout, stubResizeObserver } from '../test/layout'
import { ToolEnvironmentProvider } from '../tools/environment'
import { SessionPanelContext } from './control'
import { panelServices } from './testing'

let restoreLayout: () => void
let observer: ReturnType<typeof stubResizeObserver>
beforeEach(() => {
  restoreLayout = stubLayout({ viewport: 600, row: 60 })
  observer = stubResizeObserver()
})
afterEach(() => {
  observer.restore()
  restoreLayout()
  vi.useRealTimers()
})

const started = new Date(Date.now() - 12_000).toISOString()

function run(sessionId: string, status: string, name: string, parent = 's1'): AgentRun {
  return { id: sessionId, kind: 'subagent', name, session_id: sessionId, parent_session_id: parent, status, started_at: started, finished_at: '' }
}

const messages: WireMessage[] = [
  { id: 'm1', role: 'user', session_id: 's1', parts: [{ type: 'text', data: { text: 'map it' } }], created_at: 1, updated_at: 1 },
  {
    id: 'm2',
    role: 'assistant',
    session_id: 's1',
    parts: [{ type: 'tool_call', data: { id: 'tc-1', name: 'agent', input: '{"prompt":"Map the parser"}', finished: true } }],
    created_at: 2,
    updated_at: 2,
  },
]

function mount(runs: AgentRun[]) {
  // The panel docks by default (Ruling R6).
  const panel = panelServices()
  act(() => panel.store.set({ agentRuns: runs }))
  render(
    <SessionPanelContext.Provider value={panel}>
      <ToolEnvironmentProvider store={panel.store}>
        <Conversation sessionId="s1" title="Lead" messages={messages} hasMore={false} loadingOlder={false} onLoadOlder={vi.fn()} />
      </ToolEnvironmentProvider>
    </SessionPanelContext.Provider>,
  )
  act(() => observer.resize(900))
  return panel
}

describe('the Subagents section', () => {
  it('renders nothing when the session has none', async () => {
    mount([run('m2$$tc-1', 'running', 'Map the parser', 's2')])
    await act(async () => undefined)
    expect(screen.queryByRole('region', { name: 'Subagents' })).toBeNull()
    expect(screen.queryByRole('complementary', { name: 'Session panel' }), 'a docked panel with nothing in it is hidden').toBeNull()
  })

  it('lists each run with its state and elapsed time, and counts them', async () => {
    mount([run('m2$$tc-1', 'running', 'Map the parser'), run('other', 'done', 'Old research')])
    const region = await screen.findByRole('region', { name: 'Subagents' })
    expect(region).toHaveTextContent('1 running · 1 done')
    expect(region).toHaveTextContent('Map the parser')
    expect(region).toHaveTextContent('Running')
    expect(region).toHaveTextContent(/\d+s/)
    expect(region).toHaveTextContent('Done')
  })

  it('shows a subagent’s own failure on its row', async () => {
    const panel = mount([run('m2$$tc-1', 'failed', 'Map the parser')])
    act(() =>
      panel.store.set({
        childErrors: { 'm2$$tc-1': { session_id: 'm2$$tc-1', code: 'prompt_failed', error: 'the model refused' } },
      }),
    )
    const region = await screen.findByRole('region', { name: 'Subagents' })
    expect(region).toHaveTextContent('Failed: the model refused')
  })

  it('opens the call a subagent came from and puts the focus on it', async () => {
    mount([run('m2$$tc-1', 'running', 'Map the parser')])
    await userEvent.click(await screen.findByRole('button', { name: 'Show Map the parser in the conversation' }))
    const header = await screen.findByRole('button', { name: /Agent/, expanded: true })
    await vi.waitFor(() => expect(header).toHaveFocus())
  })

  it('offers no jump for a run with no call on screen', async () => {
    mount([run('other', 'running', 'Elsewhere')])
    await screen.findByText('Elsewhere')
    expect(screen.queryByRole('button', { name: 'Show Elsewhere in the conversation' })).toBeNull()
  })

  it('folds a long list after five rows', async () => {
    mount(Array.from({ length: 8 }, (_, index) => run(`r${index}`, 'done', `Run ${index}`)))
    const region = await screen.findByRole('region', { name: 'Subagents' })
    expect(region.querySelectorAll('li')).toHaveLength(5)
    await userEvent.click(screen.getByRole('button', { name: 'Show 3 more' }))
    expect(region.querySelectorAll('li')).toHaveLength(8)
  })
})
```

- [ ] **Step 3: Run them to verify they fail**

Run: `cd web && npx vitest run src/panel/runs.test.ts src/panel/SubagentsSection.test.tsx; cd ..`
Expected: FAIL with `Failed to resolve import "./runs"`, and the section
cases find no "Subagents" region.

- [ ] **Step 4: Write the run model**

`web/src/panel/runs.ts`:

```ts
import { useEffect, useState } from 'react'

import type { AgentRun } from '../api/wire'
import { maxAgentDepth } from '../tools/views/AgentView'

export type RunState = 'running' | 'done' | 'error'

export interface RunRow {
  run: AgentRun
  depth: number
}

export function runState(run: AgentRun): RunState {
  if (run.status === 'running') {
    return 'running'
  }
  return run.status === 'failed' ? 'error' : 'done'
}

export const runStatusText: Record<RunState, string> = { running: 'Running', done: 'Done', error: 'Failed' }

function timeOf(text: string): number | null {
  const value = Date.parse(text)
  return Number.isNaN(value) ? null : value
}

// order puts running runs first, the most recently started first, then
// the rest, the most recently finished first.
function order(runs: AgentRun[]): AgentRun[] {
  const key = (run: AgentRun) => timeOf(run.finished_at) ?? timeOf(run.started_at) ?? 0
  return [...runs].sort((left, right) => {
    const live = Number(runState(right) === 'running') - Number(runState(left) === 'running')
    return live !== 0 ? live : key(right) - key(left)
  })
}

// subagentRows answers the session's subagent tree, flattened in display
// order: each run followed by its own children, down to the depth the
// chat's agent tree draws. Teammates are the Shared tasks section's.
export function subagentRows(runs: readonly AgentRun[], sessionId: string): RunRow[] {
  const subagents = runs.filter((run) => run.kind !== 'teammate' && run.session_id !== '' && run.session_id !== sessionId)
  const rows: RunRow[] = []
  const seen = new Set<string>()
  const walk = (parent: string, depth: number) => {
    if (depth >= maxAgentDepth) {
      return
    }
    for (const run of order(subagents.filter((entry) => entry.parent_session_id === parent))) {
      if (seen.has(run.session_id)) {
        continue
      }
      seen.add(run.session_id)
      rows.push({ run, depth })
      walk(run.session_id, depth + 1)
    }
  }
  walk(sessionId, 0)
  return rows
}

// elapsedText is a duration in at most two adjacent units.
export function elapsedText(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const seconds = total % 60
  const minutes = Math.floor(total / 60) % 60
  const hours = Math.floor(total / 3600)
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, '0')}m`
  }
  if (minutes > 0) {
    return `${minutes}m ${String(seconds).padStart(2, '0')}s`
  }
  return `${seconds}s`
}

export function runElapsed(run: AgentRun, now: number): string | null {
  const start = timeOf(run.started_at)
  if (start === null) {
    return null
  }
  const end = runState(run) === 'running' ? now : (timeOf(run.finished_at) ?? now)
  return elapsedText(end - start)
}

// callOf splits a subagent's session id into the message and the call
// that started it (childSessionId in tools/views/AgentView.tsx). A
// teammate's or a dispatched session's id has no call.
export function callOf(sessionId: string): { messageId: string; callId: string } | null {
  const at = sessionId.indexOf('$$')
  if (at <= 0 || at + 2 >= sessionId.length) {
    return null
  }
  return { messageId: sessionId.slice(0, at), callId: sessionId.slice(at + 2) }
}

export function runProgress(rows: readonly RunRow[]): string {
  const counts = { running: 0, done: 0, error: 0 }
  for (const row of rows) {
    counts[runState(row.run)] += 1
  }
  return [
    ...(counts.running > 0 ? [`${counts.running} running`] : []),
    ...(counts.done > 0 ? [`${counts.done} done`] : []),
    ...(counts.error > 0 ? [`${counts.error} failed`] : []),
  ].join(' · ')
}

// useNow is the clock a live row reads its elapsed time from. It only
// ticks while something runs; the interval belongs to the effect, so a
// StrictMode remount starts a fresh one.
export function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!ticking) {
      return
    }
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [ticking])
  return now
}
```

- [ ] **Step 5: Let the conversation reveal a call**

`web/src/conversation/reveal.ts`:

```ts
import { createContext, useContext } from 'react'

// ConversationReveal brings one tool call into view: it scrolls the log to
// the call's message, opens the call and puts the focus on its header. It
// answers false when that message is not among the rows drawn (an older
// page, or another session's).
export interface ConversationReveal {
  reveal(messageId: string, callId: string): boolean
}

export const ConversationRevealContext = createContext<ConversationReveal | null>(null)

export function useConversationReveal(): ConversationReveal | null {
  return useContext(ConversationRevealContext)
}
```

In `web/src/tools/ToolCall.tsx`, change the `<li …>` opening tag to:

```tsx
    <li className={styles.call} data-testid="tool-call" data-tool={call.name} data-call-id={call.id} data-status={status}>
```

In `web/src/conversation/Conversation.tsx`, add `useContext` to the
React import, and the imports:

```ts
import { ToolEnvironmentContext } from '../tools/environment'
import { ConversationRevealContext, type ConversationReveal } from './reveal'
```

In `Log`, after `const jumpToTurn = useCallback(…)`, add:

```ts
  // reveal brings a call into view for the session panel. The row is
  // virtualized, so the focus waits for the frame that mounts its header.
  const environment = useContext(ToolEnvironmentContext)
  const drawnRef = useRef(drawn)
  drawnRef.current = drawn
  const [revealing, setRevealing] = useState<{ callId: string; count: number } | null>(null)
  const reveal = useMemo<ConversationReveal>(
    () => ({
      reveal: (messageId, callId) => {
        const index = drawnRef.current.findIndex((entry) => entry.id === messageId)
        if (index < 0) {
          return false
        }
        if (!environment.expanded.has(callId)) {
          environment.toggle(callId)
        }
        pinned.current = false
        setAway(true)
        virtualizer.scrollToIndex(index + 1, { align: 'start' })
        setRevealing((previous) => ({ callId, count: (previous?.count ?? 0) + 1 }))
        return true
      },
    }),
    [environment, virtualizer],
  )
  useEffect(() => {
    if (revealing === null) {
      return
    }
    let frames = 0
    let frame = 0
    const focusHeader = () => {
      const call = [...(log.current?.querySelectorAll<HTMLElement>('[data-call-id]') ?? [])].find(
        (node) => node.dataset.callId === revealing.callId,
      )
      const header = call?.querySelector<HTMLElement>(':scope > button')
      if (header !== undefined && header !== null) {
        header.focus()
        return
      }
      frames += 1
      if (frames < 10) {
        frame = requestAnimationFrame(focusHeader)
      }
    }
    frame = requestAnimationFrame(focusHeader)
    return () => cancelAnimationFrame(frame)
  }, [revealing])
```

and wrap the returned `<section className={styles.conversation} …>…</section>`
in:

```tsx
    <ConversationRevealContext.Provider value={reveal}>
      {/* the existing <section …> … </section> */}
    </ConversationRevealContext.Provider>
```

- [ ] **Step 6: Write the section**

Add to `web/src/panel/SessionPanel.module.css`, after `.body`:

```css
.list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

/* A child run sits under its parent, one 16px step per level. */
.panel :where([data-session-panel-row][data-depth='1']) {
  padding-left: 22px;
}

.panel :where([data-session-panel-row][data-depth='2']) {
  padding-left: 38px;
}
```

`web/src/panel/SubagentsSection.tsx`:

```tsx
import { useMemo, useState } from 'react'

import type { WebError } from '../api/wire'
import { useConversationReveal } from '../conversation/reveal'
import { useStore } from '../store/store'
import Fold, { foldLimit, foldable } from './Fold'
import { callOf, runElapsed, runProgress, runState, runStatusText, subagentRows, useNow, type RunRow } from './runs'
import type { PanelSectionDef, PanelSectionProps } from './sections'
import styles from './SessionPanel.module.css'

function useRows({ panel }: PanelSectionProps): RunRow[] {
  const runs = useStore(panel.store, (state) => state.agentRuns)
  return useMemo(() => subagentRows(runs, panel.sessionId), [panel.sessionId, runs])
}

function SubagentsProgress(props: PanelSectionProps) {
  const progress = runProgress(useRows(props))
  return progress === '' ? null : <span>{progress}</span>
}

function SubagentsBody(props: PanelSectionProps) {
  const { panel, dismiss } = props
  const rows = useRows(props)
  const childErrors = useStore(panel.store, (state) => state.childErrors)
  const now = useNow(rows.some((row) => runState(row.run) === 'running'))
  const reveal = useConversationReveal()
  const [unfolded, setUnfolded] = useState(false)
  // The roster draws no section without rows (isEmpty below), so the body
  // always has one.
  const folds = foldable(rows.length)
  const shown = folds && !unfolded ? rows.slice(0, foldLimit) : rows
  const show = (row: RunRow) => {
    const call = callOf(row.run.session_id)
    if (call === null || reveal === null || !reveal.reveal(call.messageId, call.callId)) {
      panel.toasts.push('info', 'That call is not on screen. Load the earlier messages first.')
      return
    }
    dismiss()
  }
  return (
    <>
      <ul className={styles.list}>
        {shown.map((row) => (
          <li key={row.run.session_id}>
            <RunLine
              row={row}
              now={now}
              error={childErrors[row.run.session_id] ?? null}
              onShow={row.depth === 0 && callOf(row.run.session_id) !== null && reveal !== null ? () => show(row) : null}
            />
          </li>
        ))}
      </ul>
      {folds ? <Fold expanded={unfolded} hidden={rows.length - foldLimit} onToggle={() => setUnfolded((value) => !value)} /> : null}
    </>
  )
}

interface RunLineProps {
  row: RunRow
  now: number
  error: WebError | null
  onShow: (() => void) | null
}

function RunLine({ row, now, error, onShow }: RunLineProps) {
  const state = runState(row.run)
  const name = row.run.name === '' ? 'Subagent' : row.run.name
  const elapsed = runElapsed(row.run, now)
  const body = (
    <>
      <span data-row-part="icon" aria-hidden="true">
        <span className={styles.dot} data-state={state} />
      </span>
      <span data-row-part="lines">
        <span data-row-part="content">{name}</span>
        <span data-row-part="detail" data-tone={error === null ? undefined : 'error'}>
          {error === null ? runStatusText[state] : `Failed: ${error.error}`}
        </span>
      </span>
    </>
  )
  return (
    <div data-session-panel-row="" data-depth={row.depth}>
      {onShow === null ? (
        <div data-row-part="body">{body}</div>
      ) : (
        <button type="button" data-row-part="body" aria-label={`Show ${name} in the conversation`} onClick={onShow}>
          {body}
        </button>
      )}
      {elapsed === null ? null : <span data-row-part="trailing">{elapsed}</span>}
    </div>
  )
}

export const subagentsSection: PanelSectionDef = {
  id: 'subagents',
  title: 'Subagents',
  Body: SubagentsBody,
  Progress: SubagentsProgress,
  isEmpty: (state, sessionId) => subagentRows(state.agentRuns, sessionId).length === 0,
}
```

In `web/src/panel/sections.ts`, add the import and the roster entry:

```ts
import { subagentsSection } from './SubagentsSection'
```

```ts
export const panelSections: readonly PanelSectionDef[] = [subagentsSection]
```

`sections.ts` is reached only from `SessionPanel.tsx`, so the section
stays in the lazy chunk.

- [ ] **Step 7: Run the tests and the type check**

Run: `cd web && npm run typecheck && npx vitest run src/panel src/conversation src/tools src/theme/panelColors.test.ts; cd ..`
Expected: PASS. `SessionPanel.test.tsx` and `SessionPanelHost.test.tsx`
keep passing: they inject their own rosters.

- [ ] **Step 8: Rebuild, check the budget and commit**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: every test passes; six lazy markers; `runs.ts` and the section
are in the session panel chunk, not first paint (the reveal context adds
under 0.5 KiB to first paint).

```bash
git add web/src/panel web/src/conversation/reveal.ts web/src/conversation/Conversation.tsx web/src/tools/ToolCall.tsx internal/web/dist
git commit -m "feat(web): list a session's subagents in the session panel"
```

---
## Task 8: The Shared tasks section, with teammate message and interrupt

The second section is DSH's `TeamBoard` mapped onto Crush's Agent Team:
the board of tasks the open session leads (`team.tasks` whose
`session_id` is the Lead session), in progress first, then in review, then
pending, then completed (latest first), each a row that discloses its
description, owner and blockers. Below it, the session's teammates (the
members whose `parent_session_id` is the Lead session), each with
**Message** (an inline field; the gateway's 64 KiB cap is checked before
sending) and **Interrupt** (two presses, the way DSH's job stop works),
which drive the two team routes the gateway has had since the old UI. A
refusal is an error toast in the gateway's own words (`teams_disabled`,
`team_refused`); a sent message and an interrupt are info toasts. The
two-press control is shared with Task 9. A session that leads no team
shows no Shared tasks section (Ruling R6a).

**Files:**
- Create: `web/src/panel/team.ts`, `web/src/panel/team.test.ts`
- Create: `web/src/panel/twoPress.ts`
- Create: `web/src/panel/TeamSection.tsx`,
  `web/src/panel/TeamBoard.module.css` (lifted),
  `web/src/panel/TeamSection.test.tsx`
- Modify: `web/src/panel/sections.ts` (`panelSections`)
- Modify: `web/src/theme/panelColors.test.ts`
- Modify: `web/THIRD_PARTY_NOTICES.md`

**Interfaces:**
- Consumes: `AppState.team`, `TeamTask`, `TeamMember`, `teamStateSchema`
  (Task 4); `PanelApi.messageTeammate`, `PanelApi.interruptTeammate`,
  `PanelSectionProps`, `PanelSectionDef.isEmpty`, `Fold`, `foldable`,
  `foldLimit`, `panelServices` (Task 5); `SessionPanel`,
  `SessionPanelHost`, `stubResizeObserver` (Task 6); `errorText` (`app/toasts.ts`);
  `isComposingKey`.
- Produces (TS):
  - `panel/team.ts`: `type TaskState = 'in_progress' | 'in_review' | 'pending' | 'blocked' | 'completed'`,
    `tasksFor(team: TeamState, sessionId: string): TeamTask[]` (display
    order), `teammatesFor(team: TeamState, sessionId: string): TeamMember[]`,
    `taskState(task: TeamTask): TaskState`, `taskStatusText: Record<TaskState, string>`,
    `teamProgress(tasks: readonly TeamTask[]): string`,
    `maxTeamMessageBytes = 64 * 1024`, `messageBytes(text: string): number`.
  - `panel/twoPress.ts`: `twoPressMs = 3000`,
    `type TwoPressState = 'idle' | 'armed' | 'pending'`,
    `useTwoPress(): { state: TwoPressState; press(action: () => Promise<void>): void }`.
  - `panel/TeamSection.tsx`: `teamSection: PanelSectionDef`.

- [ ] **Step 1: Write the failing model tests**

`web/src/panel/team.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import { teamStateSchema } from '../api/wire'
import { maxTeamMessageBytes, messageBytes, taskState, tasksFor, teammatesFor, teamProgress } from './team'

const team = teamStateSchema.parse({
  team_id: 't',
  members: [
    { id: 'lead', name: 'lead', role: 'lead', session_id: 's1' },
    { id: 'm1', name: 'alice', role: 'teammate', parent_session_id: 's1', status: 'running' },
    { id: 'm2', name: 'bob', role: 'teammate', parent_session_id: 's2', status: 'running' },
  ],
  tasks: [
    { id: 'k1', revision: 1, subject: 'Map', status: 'completed', session_id: 's1' },
    { id: 'k2', revision: 1, subject: 'Port', status: 'in_progress', owner_name: 'alice', session_id: 's1' },
    { id: 'k3', revision: 1, subject: 'Test', status: 'pending', blocked_by: ['k2'], session_id: 's1' },
    { id: 'k4', revision: 1, subject: 'Review', status: 'in_review', session_id: 's1' },
    { id: 'k5', revision: 1, subject: 'Docs', status: 'pending', ready: true, session_id: 's1' },
    { id: 'k6', revision: 1, subject: 'Ship', status: 'completed', session_id: 's1' },
    { id: 'k7', revision: 1, subject: 'Other', status: 'pending', session_id: 's2' },
    { id: 'k8', revision: 1, subject: 'Gone', status: 'deleted', session_id: 's1' },
  ],
})

describe('the team model', () => {
  it('orders the session’s tasks: in progress, in review, pending, then the latest completed', () => {
    expect(tasksFor(team, 's1').map((task) => task.id)).toEqual(['k2', 'k4', 'k3', 'k5', 'k6', 'k1'])
  })

  it('marks a pending task that is not ready as blocked', () => {
    const [, , blocked, ready] = tasksFor(team, 's1')
    expect(taskState(blocked)).toBe('blocked')
    expect(taskState(ready)).toBe('pending')
  })

  it('lists the session’s teammates only, never the Lead', () => {
    expect(teammatesFor(team, 's1').map((member) => member.name)).toEqual(['alice'])
  })

  it('counts the board', () => {
    expect(teamProgress(tasksFor(team, 's1'))).toBe('2 done · 2 active · 2 pending')
    expect(teamProgress([])).toBe('')
  })

  it('measures a message the way the gateway caps it', () => {
    expect(messageBytes('é')).toBe(2)
    expect(messageBytes('x'.repeat(maxTeamMessageBytes))).toBe(maxTeamMessageBytes)
  })
})
```

- [ ] **Step 2: Write the failing section tests**

`web/src/panel/TeamSection.test.tsx`:

```tsx
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import { teamStateSchema } from '../api/wire'
import { stubResizeObserver } from '../test/layout'
import { SessionPanelContext, type SessionPanelServices } from './control'
import SessionPanel from './SessionPanel'
import SessionPanelHost from './SessionPanelHost'
import { teamSection } from './TeamSection'
import { panelServices } from './testing'
import { maxTeamMessageBytes } from './team'

const board = teamStateSchema.parse({
  team_id: 't',
  members: [{ id: 'm1', name: 'alice', role: 'teammate', description: 'Ports the parser', parent_session_id: 's1', status: 'running' }],
  tasks: [
    { id: 'k1', revision: 1, subject: 'Port the parser', description: 'Move Parse.', status: 'in_progress', owner_name: 'alice', session_id: 's1' },
    { id: 'k2', revision: 1, subject: 'Write tests', status: 'pending', blocked_by: ['k1'], session_id: 's1' },
    { id: 'k3', revision: 1, subject: 'Map the parser', status: 'completed', session_id: 's1' },
  ],
})

function mount(panel: SessionPanelServices = panelServices()) {
  act(() => panel.store.set({ team: board }))
  render(<SessionPanel panel={panel} dismiss={() => undefined} presentation="docked" sections={[teamSection]} />)
  return panel
}

afterEach(() => vi.useRealTimers())

describe('the Shared tasks section', () => {
  it('renders nothing when the session leads no team', () => {
    const panel = panelServices({ sessionId: 's2' })
    act(() => panel.store.set({ team: board }))
    const { container } = render(<SessionPanel panel={panel} dismiss={() => undefined} presentation="docked" sections={[teamSection]} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('draws the board in order with its progress and blocked tasks', () => {
    mount()
    const region = screen.getByRole('region', { name: 'Shared tasks' })
    expect(region).toHaveTextContent('1 done · 1 active · 1 pending')
    const rows = screen.getAllByRole('button', { name: /Port the parser|Write tests|Map the parser/ })
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('Port the parser'),
      expect.stringContaining('Write tests'),
      expect.stringContaining('Map the parser'),
    ])
    expect(rows[1]).toHaveAccessibleName(/Write tests, Blocked/)
  })

  it('discloses a task’s description, owner and blockers', async () => {
    mount()
    const row = screen.getByRole('button', { name: /^Port the parser/ })
    expect(row).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(row)
    expect(row).toHaveAttribute('aria-expanded', 'true')
    const details = document.getElementById(row.getAttribute('aria-controls') ?? '')
    expect(details).toHaveTextContent('Move Parse.')
    expect(details).toHaveTextContent('Owner: alice')
    await userEvent.click(screen.getByRole('button', { name: /^Write tests/ }))
    expect(screen.getByText('Blocked by k1')).toBeInTheDocument()
  })

  it('sends a teammate a message and hands the focus back', async () => {
    const panel = mount()
    await userEvent.click(screen.getByRole('button', { name: 'Message alice' }))
    const field = screen.getByRole('textbox', { name: 'Message to alice' })
    expect(field).toHaveFocus()
    await userEvent.type(field, 'rebase first')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(panel.api.messageTeammate).toHaveBeenCalledWith('s1', 'alice', 'rebase first')
    expect(panel.toasts.get().map((toast) => toast.text)).toEqual(['Sent to alice.'])
    expect(screen.queryByRole('textbox', { name: 'Message to alice' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Message alice' })).toHaveFocus()
  })

  it('refuses a message over the cap and keeps a refused one', async () => {
    const panel = mount()
    vi.mocked(panel.api.messageTeammate).mockRejectedValueOnce(new HttpError(409, 'team_refused', 'alice is not running'))
    await userEvent.click(screen.getByRole('button', { name: 'Message alice' }))
    const field = screen.getByRole('textbox', { name: 'Message to alice' })
    // Typing 64 KiB key by key is slow; a paste lands it in one input.
    await userEvent.paste('x'.repeat(maxTeamMessageBytes + 1))
    expect(screen.getByText('The message is over 64 KiB.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send' })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.clear(field)
    await userEvent.type(field, 'hi')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(panel.toasts.get().map((toast) => toast.text)).toEqual(['alice is not running'])
    expect(screen.getByRole('textbox', { name: 'Message to alice' })).toHaveValue('hi')
  })

  it('interrupts a teammate on the second press only', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const panel = mount()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.click(screen.getByRole('button', { name: 'Interrupt alice' }))
    expect(panel.api.interruptTeammate).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Confirm interrupting alice' })).toHaveFocus()
    act(() => vi.advanceTimersByTime(3100))
    expect(screen.getByRole('button', { name: 'Interrupt alice' }), 'the arm runs out').toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Interrupt alice' }))
    await user.click(screen.getByRole('button', { name: 'Confirm interrupting alice' }))
    expect(panel.api.interruptTeammate).toHaveBeenCalledWith('s1', 'alice')
    expect(panel.toasts.get().map((toast) => toast.text)).toContain('Interrupted alice.')
  })
})

describe('the message field', () => {
  let observer: ReturnType<typeof stubResizeObserver>
  beforeEach(() => {
    observer = stubResizeObserver()
  })
  afterEach(() => observer.restore())

  it('takes Escape for itself and leaves the overlay open', async () => {
    const panel = panelServices()
    act(() => panel.store.set({ team: board }))
    render(
      <SessionPanelContext.Provider value={panel}>
        <SessionPanelHost />
      </SessionPanelContext.Provider>,
    )
    act(() => observer.resize(600))
    act(() => panel.visibility.toggle('s1'))
    await userEvent.click(await screen.findByRole('button', { name: 'Message alice' }))
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('textbox', { name: 'Message to alice' })).toBeNull()
    expect(screen.getByRole('complementary', { name: 'Session panel' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Message alice' })).toHaveFocus()
  })
})
```

- [ ] **Step 3: Run them to verify they fail**

Run: `cd web && npx vitest run src/panel/team.test.ts src/panel/TeamSection.test.tsx; cd ..`
Expected: FAIL with `Failed to resolve import "./team"` and
`"./TeamSection"`.

- [ ] **Step 4: Write the model and the two-press control**

`web/src/panel/team.ts`:

```ts
import type { TeamMember, TeamState, TeamTask } from '../api/wire'

export type TaskState = 'in_progress' | 'in_review' | 'pending' | 'blocked' | 'completed'

export const taskStatusText: Record<TaskState, string> = {
  in_progress: 'In progress',
  in_review: 'In review',
  pending: 'Pending',
  blocked: 'Blocked',
  completed: 'Completed',
}

// maxTeamMessageBytes is the gateway's cap (agentteam.DefaultMaxMessageBytes).
export const maxTeamMessageBytes = 64 * 1024

export function messageBytes(text: string): number {
  return new TextEncoder().encode(text).length
}

export function taskState(task: TeamTask): TaskState {
  switch (task.status) {
    case 'in_progress':
    case 'in_review':
    case 'completed':
      return task.status
    default:
      return task.ready ? 'pending' : 'blocked'
  }
}

// tasksFor answers the board the session leads, in DSH's order: in
// progress, in review and pending in source order, then the completed ones
// latest first (a task carries no completion time, so source order stands
// in for it). A deleted task is gone.
export function tasksFor(team: TeamState, sessionId: string): TeamTask[] {
  const own = team.tasks.filter((task) => task.session_id === sessionId && task.status !== 'deleted')
  const open = (status: string) => own.filter((task) => task.status === status)
  const pending = own.filter((task) => !['in_progress', 'in_review', 'completed'].includes(task.status))
  return [...open('in_progress'), ...open('in_review'), ...pending, ...open('completed').reverse()]
}

// teammatesFor answers the members working for the session. The Lead is
// the session itself.
export function teammatesFor(team: TeamState, sessionId: string): TeamMember[] {
  return team.members.filter((member) => member.role !== 'lead' && member.parent_session_id === sessionId)
}

export function teamProgress(tasks: readonly TeamTask[]): string {
  const done = tasks.filter((task) => task.status === 'completed').length
  const active = tasks.filter((task) => task.status === 'in_progress' || task.status === 'in_review').length
  const pending = tasks.length - done - active
  return [
    ...(done > 0 ? [`${done} done`] : []),
    ...(active > 0 ? [`${active} active`] : []),
    ...(pending > 0 ? [`${pending} pending`] : []),
  ].join(' · ')
}
```

`web/src/panel/twoPress.ts`:

```ts
import { useCallback, useEffect, useRef, useState } from 'react'

// twoPressMs is how long an armed control waits for its confirming press.
export const twoPressMs = 3000

export type TwoPressState = 'idle' | 'armed' | 'pending'

// useTwoPress is DSH's two-press stop: the first press arms, a second one
// within twoPressMs runs the action, and the arm runs out on its own. The
// timer belongs to the effect of the armed state, so a StrictMode remount
// or an unmount clears it.
export function useTwoPress(): { state: TwoPressState; press(action: () => Promise<void>): void } {
  const [state, setState] = useState<TwoPressState>('idle')
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  useEffect(() => {
    if (state !== 'armed') {
      return
    }
    const timer = window.setTimeout(() => setState('idle'), twoPressMs)
    return () => window.clearTimeout(timer)
  }, [state])
  const press = useCallback(
    (action: () => Promise<void>) => {
      if (state === 'idle') {
        setState('armed')
        return
      }
      if (state !== 'armed') {
        return
      }
      setState('pending')
      void action().finally(() => {
        if (live.current) {
          setState('idle')
        }
      })
    },
    [state],
  )
  return { state, press }
}
```

- [ ] **Step 5: Write the lifted sheet and the section**

`web/src/panel/TeamBoard.module.css`:

```css
/* Adapted from DeepSeek Harness
 * packages/client/ui-agent-team/src/client/TeamBoard.module.css at
 * 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT; see
 * web/THIRD_PARTY_NOTICES.md). Kept: the task list, the 28px task row
 * with its glyph and chevron columns, the clipped subject that wraps once
 * expanded, the details inset to the text column, the owner line.
 * Changed: no hover card or tooltip; a blockers line; the teammate rows
 * and the inline message form are new; every ink is a local property on
 * an opaque surface pinned by theme/panelColors.test.ts, and the hover
 * fill is the opaque tag fill. */
.board {
  --team-surface: var(--dsw-alias-bg-base);
  --team-fg: var(--dsw-alias-label-primary);
  --team-secondary-fg: var(--dsw-alias-label-secondary);
  --team-muted-fg: var(--dsw-alias-label-tertiary);
  --team-hover-bg: var(--dsw-alias-markdown-tag);
  --team-field-bg: var(--dsw-alias-bg-base);
  --team-button-bg: var(--dsw-alias-markdown-tag);
  min-width: 0;
}

[data-ds-theme='dark'] .board {
  --team-surface: var(--dsw-alias-bg-layer-1);
  --team-field-bg: var(--dsw-alias-bg-base);
}

.tasks,
.members {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.taskRow {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
  min-height: 28px;
  padding: 4px 6px;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--team-fg);
  font: var(--dsw-font-xs-13);
  text-align: left;
  cursor: pointer;
}

.taskRow:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: -2px;
}

@media (hover: hover) {
  .taskRow:hover {
    background: var(--team-hover-bg);
  }
}

.glyph,
.chevron {
  display: grid;
  flex: none;
  place-items: center;
  width: 16px;
  height: 20px;
  color: var(--team-muted-fg);
}

.subject {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.task[data-expanded='true'] .taskRow {
  align-items: flex-start;
}

.task[data-expanded='true'] .subject {
  overflow: visible;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.task[data-expanded='true'] .chevron {
  transform: rotate(180deg);
}

.details {
  margin: 0;
  padding: 0 6px 8px 30px;
  color: var(--team-secondary-fg);
  font-size: 12px;
  line-height: 18px;
  overflow-wrap: anywhere;
}

.details p {
  margin: 0;
  white-space: pre-wrap;
}

.details p + p {
  margin-top: 6px;
}

.subhead {
  margin: 8px 6px 2px;
  color: var(--team-muted-fg);
  font: var(--dsw-font-xxs-12);
  font-weight: 500;
}

.member {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 28px;
  padding: 2px 6px;
}

.memberText {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.memberName {
  overflow: hidden;
  color: var(--team-fg);
  font: var(--dsw-font-xs-13);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.memberDetail {
  overflow: hidden;
  color: var(--team-muted-fg);
  font-size: 12px;
  line-height: 17px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.action {
  flex: none;
  padding: 2px 8px;
  border: 0;
  border-radius: var(--dsw-radius-xs);
  background: var(--team-button-bg);
  color: var(--team-fg);
  font: inherit;
  font-size: 12px;
  line-height: 18px;
  cursor: pointer;
}

.action[aria-disabled='true'] {
  cursor: default;
  opacity: 0.6;
}

.action:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 1px;
}

.form {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 2px 6px 8px 30px;
}

.field {
  box-sizing: border-box;
  width: 100%;
  min-height: 56px;
  padding: 6px 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-sm);
  background: var(--team-field-bg);
  color: var(--team-fg);
  font: inherit;
  font-size: 13px;
  resize: vertical;
}

.formRow {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.hint {
  flex: 1;
  margin: 0;
  color: var(--team-muted-fg);
  font-size: 12px;
}
```

`web/src/panel/TeamSection.tsx`:

```tsx
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'

import type { TeamMember, TeamTask } from '../api/wire'
import { errorText } from '../app/toasts'
import { isComposingKey } from '../composer/editor/keymap'
import { useStore } from '../store/store'
import Fold, { foldLimit, foldable } from './Fold'
import type { PanelSectionDef, PanelSectionProps } from './sections'
import panelStyles from './SessionPanel.module.css'
import styles from './TeamBoard.module.css'
import {
  maxTeamMessageBytes,
  messageBytes,
  taskState,
  tasksFor,
  taskStatusText,
  teammatesFor,
  teamProgress,
  type TaskState,
} from './team'
import { useTwoPress } from './twoPress'

const dotStates: Record<TaskState, string> = {
  in_progress: 'running',
  in_review: 'running',
  pending: 'idle',
  blocked: 'warning',
  completed: 'done',
}

function useBoard({ panel }: PanelSectionProps) {
  const team = useStore(panel.store, (state) => state.team)
  return useMemo(
    () => ({ tasks: tasksFor(team, panel.sessionId), members: teammatesFor(team, panel.sessionId) }),
    [panel.sessionId, team],
  )
}

function TeamProgress(props: PanelSectionProps) {
  const progress = teamProgress(useBoard(props).tasks)
  return progress === '' ? null : <span>{progress}</span>
}

function TeamBody(props: PanelSectionProps) {
  const { tasks, members } = useBoard(props)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [unfolded, setUnfolded] = useState(false)
  // The roster draws no section for a session with neither tasks nor
  // teammates (isEmpty below).
  const folds = foldable(tasks.length)
  const shown = folds && !unfolded ? tasks.slice(0, foldLimit) : tasks
  return (
    <div className={styles.board} data-team-panel="">
      {tasks.length > 0 ? (
        <ul className={styles.tasks}>
          {shown.map((task) => (
            <TaskRow
              key={task.id}
              task={task}
              expanded={expanded === task.id}
              onToggle={() => setExpanded((current) => (current === task.id ? null : task.id))}
            />
          ))}
        </ul>
      ) : (
        <p className={panelStyles.note}>No shared tasks yet.</p>
      )}
      {folds ? <Fold expanded={unfolded} hidden={tasks.length - foldLimit} onToggle={() => setUnfolded((value) => !value)} /> : null}
      {members.length > 0 ? (
        <>
          <h3 className={styles.subhead}>Teammates</h3>
          <ul className={styles.members}>
            {members.map((member) => (
              <MemberRow key={member.id} member={member} {...props} />
            ))}
          </ul>
        </>
      ) : null}
    </div>
  )
}

function TaskRow({ task, expanded, onToggle }: { task: TeamTask; expanded: boolean; onToggle(): void }) {
  const detailsId = useId()
  const state = taskState(task)
  const status = taskStatusText[state]
  return (
    <li className={styles.task} data-expanded={expanded}>
      <button
        type="button"
        className={styles.taskRow}
        aria-expanded={expanded}
        aria-controls={detailsId}
        aria-label={`${task.subject}, ${status}`}
        onClick={onToggle}
      >
        <span className={styles.glyph} aria-hidden="true">
          <span className={panelStyles.dot} data-state={dotStates[state]} />
        </span>
        <span className={styles.subject}>{task.subject}</span>
        <span className={styles.chevron} aria-hidden="true">
          ▾
        </span>
      </button>
      {expanded ? (
        <div id={detailsId} className={styles.details}>
          {task.description === '' ? null : <p>{task.description}</p>}
          <p>Owner: {task.owner_name === '' ? (task.owner_id === '' ? 'nobody yet' : task.owner_id) : task.owner_name}</p>
          {task.blocked_by.length > 0 ? <p>Blocked by {task.blocked_by.join(', ')}</p> : null}
        </div>
      ) : null}
    </li>
  )
}

const memberDots: Record<string, string> = { running: 'running', failed: 'error', provisioning: 'warning' }

function MemberRow({ member, panel }: PanelSectionProps & { member: TeamMember }) {
  const [composing, setComposing] = useState(false)
  // focusMessage is a counter the effect consumes once: the button takes
  // the focus back after the form that held it goes.
  const [focusMessage, setFocusMessage] = useState(0)
  const messageButton = useRef<HTMLButtonElement>(null)
  const interrupt = useTwoPress()
  const interruptButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (focusMessage > 0) {
      messageButton.current?.focus()
    }
  }, [focusMessage])
  // The armed button changes its name: the focus stays on it.
  useEffect(() => {
    if (interrupt.state === 'armed') {
      interruptButton.current?.focus()
    }
  }, [interrupt.state])
  const close = () => {
    setComposing(false)
    setFocusMessage((count) => count + 1)
  }
  const detail = member.role_name !== '' ? member.role_name : member.description
  const armed = interrupt.state === 'armed'
  return (
    <li>
      <div className={styles.member}>
        <span className={styles.glyph} aria-hidden="true">
          <span className={panelStyles.dot} data-state={memberDots[member.status] ?? 'idle'} />
        </span>
        <span className={styles.memberText}>
          <span className={styles.memberName}>{member.name}</span>
          {detail === '' ? null : <span className={styles.memberDetail}>{detail}</span>}
        </span>
        {composing ? null : (
          <button
            ref={messageButton}
            type="button"
            className={styles.action}
            aria-label={`Message ${member.name}`}
            onClick={() => setComposing(true)}
          >
            Message
          </button>
        )}
        <button
          ref={interruptButton}
          type="button"
          className={styles.action}
          aria-label={armed ? `Confirm interrupting ${member.name}` : `Interrupt ${member.name}`}
          aria-disabled={interrupt.state === 'pending' ? true : undefined}
          onClick={() =>
            interrupt.press(async () => {
              try {
                await panel.api.interruptTeammate(panel.sessionId, member.name)
                panel.toasts.push('info', `Interrupted ${member.name}.`)
              } catch (cause) {
                panel.toasts.push('error', errorText(cause))
              }
            })
          }
        >
          {armed ? 'Confirm' : 'Interrupt'}
        </button>
      </div>
      {composing ? <MessageForm member={member} panel={panel} onDone={close} /> : null}
    </li>
  )
}

interface MessageFormProps {
  member: TeamMember
  panel: PanelSectionProps['panel']
  onDone(): void
}

function MessageForm({ member, panel, onDone }: MessageFormProps) {
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const hintId = useId()
  const over = messageBytes(text) > maxTeamMessageBytes
  const blocked = sending || over || text.trim() === ''
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (blocked) {
      return
    }
    setSending(true)
    panel.api
      .messageTeammate(panel.sessionId, member.name, text)
      .then(() => {
        panel.toasts.push('info', `Sent to ${member.name}.`)
        onDone()
      })
      .catch((cause: unknown) => {
        panel.toasts.push('error', errorText(cause))
        setSending(false)
      })
  }
  // Escape ends the field, not the panel: the key is taken here, so the
  // overlay's own listener sees it handled (Ruling R8).
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Escape' || event.repeat || isComposingKey(event.nativeEvent)) {
      return
    }
    event.preventDefault()
    onDone()
  }
  return (
    <form className={styles.form} onSubmit={submit}>
      <textarea
        className={styles.field}
        aria-label={`Message to ${member.name}`}
        aria-describedby={over ? hintId : undefined}
        value={text}
        autoFocus
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className={styles.formRow}>
        {over ? (
          <p id={hintId} className={styles.hint}>
            The message is over 64 KiB.
          </p>
        ) : null}
        <button type="button" className={styles.action} onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className={styles.action} aria-disabled={blocked ? true : undefined}>
          Send
        </button>
      </div>
    </form>
  )
}

export const teamSection: PanelSectionDef = {
  id: 'team',
  title: 'Shared tasks',
  Body: TeamBody,
  Progress: TeamProgress,
  isEmpty: (state, sessionId) =>
    tasksFor(state.team, sessionId).length === 0 && teammatesFor(state.team, sessionId).length === 0,
}
```

`autoFocus` on the field is the one focus the form takes on open; it is
an attribute React applies at mount, not an effect.

In `web/src/panel/sections.ts`:

```ts
import { subagentsSection } from './SubagentsSection'
import { teamSection } from './TeamSection'
```

```ts
export const panelSections: readonly PanelSectionDef[] = [subagentsSection, teamSection]
```

In `web/src/theme/panelColors.test.ts`, add the import and the pins:

```ts
import teamCss from '../panel/TeamBoard.module.css?raw'
```

```ts
pinned('the shared tasks board', teamCss, [
  ['team-fg', 'team-surface'],
  ['team-secondary-fg', 'team-surface'],
  ['team-muted-fg', 'team-surface'],
  ['team-fg', 'team-hover-bg'],
  ['team-fg', 'team-field-bg'],
  ['team-fg', 'team-button-bg'],
])
```

In `web/THIRD_PARTY_NOTICES.md`, add after the toggle's entry:

```markdown
- `web/src/panel/TeamBoard.module.css`
  (`packages/client/ui-agent-team/src/client/TeamBoard.module.css`).
```

- [ ] **Step 6: Run the tests**

Run: `cd web && npm run typecheck && npx vitest run src/panel src/theme/panelColors.test.ts; cd ..`
Expected: PASS.

- [ ] **Step 7: Rebuild, check the budget and commit**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: every test passes; six lazy markers; first paint unchanged
from Task 7.

```bash
git add web/src/panel web/src/theme/panelColors.test.ts web/THIRD_PARTY_NOTICES.md internal/web/dist
git commit -m "feat(web): show the Agent Team board in the session panel"
```

---
## Task 9: The Background jobs section

The third section lists the jobs Task 2's routes answer for the open
session: running ones first (newest start first), then finished ones
(newest finish first), each with a dot, its description or command, its
state (Running, Done, or "Exited N" for a non-zero code), and its elapsed
time. A row discloses its output, the terminal card the chat already
draws, read every second while the job runs and once when it has ended.
A running job carries a two-press Stop (Task 8's `useTwoPress`). The
section draws the panel's one job read (Task 5's `useJobs`, Ruling R6a),
which polls every two seconds while the panel shows, stops for good once
the gateway says the list is not available and pauses while the tab is
hidden (Ruling R6d), so a closed panel costs nothing; a poll that fails
keeps the rows it had and says so in plain text. A session with no job
shows no Background jobs section; in client/server mode the section says
the jobs are not listed here (Ruling R2). A stop that finds the job
already gone just refreshes: the person wanted it gone, and it is. A
stopped row's focus goes to the section's heading, or to the toggle when
the last job went and the section with it (Ruling R6b); a Stop button
that goes because its job ended hands the focus to its row (Ruling R11).

**Files:**
- Create: `web/src/panel/jobs.ts`, `web/src/panel/jobs.test.ts`
- Create: `web/src/panel/JobsSection.tsx`,
  `web/src/panel/JobsSection.module.css` (lifted),
  `web/src/panel/JobsSection.test.tsx`
- Modify: `web/src/panel/sections.ts` (`panelSections`)
- Modify: `web/src/theme/panelColors.test.ts`
- Modify: `web/THIRD_PARTY_NOTICES.md`

**Interfaces:**
- Consumes: `PanelApi.jobOutput`, `killJob`, `isUnknownJob`, `Job`,
  `JobOutput`, `JobsView`, `isAbort`, `landInPanel`, `panelServices`,
  `fakePanelApi` (Task 5); `SessionPanel` (Task 6); `elapsedText`,
  `useNow` (Task 7); `useTwoPress` (Task 8); `Terminal`
  (`tools/Terminal.tsx`: `command`, `output`, `follow`, `maxLines`);
  `useFocusLeave` (`interactions/focus.ts`); `errorText`.
- Produces (TS):
  - `panel/jobs.ts`: `outputPollMs = 1000`,
    `type JobState = 'running' | 'done' | 'warning'`,
    `jobState(job: Job): JobState`, `jobStatusText(job: Job): string`,
    `jobLabel(job: Job): string`, `orderJobs(jobs: readonly Job[]): Job[]`,
    `jobElapsed(job: Job, now: number): string`,
    `jobProgress(jobs: readonly Job[]): string`,
    `jobsEmpty(jobs: JobsView): boolean`.
  - `panel/JobsSection.tsx`: `jobsSection: PanelSectionDef` (with
    `readsJobs: true`).

- [ ] **Step 1: Write the failing model tests**

`web/src/panel/jobs.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import type { Job } from './api'
import { jobElapsed, jobLabel, jobProgress, jobsEmpty, jobState, jobStatusText, orderJobs } from './jobs'

function job(id: string, overrides: Partial<Job> = {}): Job {
  return { id, command: `cmd ${id}`, description: '', session_id: 's1', started_at: 100, finished_at: 0, done: false, exit_code: 0, ...overrides }
}

describe('the job model', () => {
  it('orders running jobs by newest start, then finished ones by newest finish', () => {
    const ordered = orderJobs([
      job('a', { started_at: 100, done: true, finished_at: 150 }),
      job('b', { started_at: 120 }),
      job('c', { started_at: 130 }),
      job('d', { started_at: 90, done: true, finished_at: 200 }),
    ])
    expect(ordered.map((entry) => entry.id)).toEqual(['c', 'b', 'd', 'a'])
  })

  it('names the state, the label and the elapsed time', () => {
    expect([jobState(job('a')), jobStatusText(job('a'))]).toEqual(['running', 'Running'])
    expect([jobState(job('a', { done: true })), jobStatusText(job('a', { done: true }))]).toEqual(['done', 'Done'])
    expect(jobStatusText(job('a', { done: true, exit_code: 2 }))).toBe('Exited 2')
    expect(jobState(job('a', { done: true, exit_code: 2 }))).toBe('warning')
    expect(jobLabel(job('a', { command: 'npm run dev\n--watch' }))).toBe('npm run dev')
    expect(jobLabel(job('a', { description: 'dev server' }))).toBe('dev server')
    expect(jobElapsed(job('a', { started_at: 100 }), 165_000)).toBe('1m 05s')
    expect(jobElapsed(job('a', { started_at: 100, done: true, finished_at: 104 }), 999_000)).toBe('4s')
    expect(jobProgress([job('a'), job('b', { done: true })])).toBe('1 running · 1 done')
  })

  it('calls a section empty until the list says there is a job, or that it is not listed here', () => {
    const view = (list: { available: boolean; jobs: Job[] } | null) => ({ list, failed: false, refresh: () => undefined })
    expect(jobsEmpty(view(null))).toBe(true)
    expect(jobsEmpty(view({ available: true, jobs: [] }))).toBe(true)
    expect(jobsEmpty(view({ available: true, jobs: [job('a')] }))).toBe(false)
    expect(jobsEmpty(view({ available: false, jobs: [] })), 'client/server mode says so (Ruling R2)').toBe(false)
  })
})
```

- [ ] **Step 2: Write the failing section tests**

`web/src/panel/JobsSection.test.tsx`:

```tsx
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import type { Job } from './api'
import { jobsSection } from './JobsSection'
import SessionPanel from './SessionPanel'
import { fakePanelApi, panelServices } from './testing'

const now = Date.parse('2026-11-29T12:00:00Z')
const at = now / 1000

function job(id: string, overrides: Partial<Job> = {}): Job {
  return { id, command: `cmd ${id}`, description: '', session_id: 's1', started_at: at - 30, finished_at: 0, done: false, exit_code: 0, ...overrides }
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.setSystemTime(now)
})
afterEach(() => vi.useRealTimers())

async function mount(jobs: Job[], available = true) {
  const api = fakePanelApi()
  vi.mocked(api.listJobs).mockResolvedValue({ available, jobs })
  const panel = panelServices({ api })
  const view = render(
    <>
      <button type="button" data-session-panel-toggle="">
        Session panel
      </button>
      <SessionPanel panel={panel} dismiss={() => undefined} presentation="docked" sections={[jobsSection]} />
    </>,
  )
  await act(async () => undefined)
  return { panel, api, view, user: userEvent.setup({ advanceTimers: vi.advanceTimersByTime }) }
}

describe('the Background jobs section', () => {
  it('renders nothing when the session has no job', async () => {
    await mount([])
    expect(screen.queryByRole('region', { name: 'Background jobs' })).toBeNull()
  })

  it('says when this Crush cannot list its jobs', async () => {
    await mount([], false)
    expect(screen.getByRole('region', { name: 'Background jobs' })).toHaveTextContent(
      'Background jobs are listed only when Crush runs in one process.',
    )
  })

  it('lists the jobs in order with their state and time, and counts them', async () => {
    await mount([job('a', { done: true, exit_code: 2, finished_at: at - 10 }), job('b', { description: 'dev server' })])
    const region = screen.getByRole('region', { name: 'Background jobs' })
    expect(region).toHaveTextContent('1 running · 1 done')
    // The row buttons disclose; the Stop buttons do not.
    const rows = within(region).getAllByRole('button', { expanded: false })
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual(['dev server, Running', 'cmd a, Exited 2'])
    expect(region).toHaveTextContent('30s')
    expect(region).toHaveTextContent('20s')
  })

  it('reads the list through the panel, and stops reading when the panel goes', async () => {
    const { api, view } = await mount([job('a')])
    expect(api.listJobs).toHaveBeenCalledTimes(1)
    await act(async () => vi.advanceTimersByTime(2000))
    expect(api.listJobs).toHaveBeenCalledTimes(2)
    view.unmount()
    await act(async () => vi.advanceTimersByTime(6000))
    expect(api.listJobs).toHaveBeenCalledTimes(2)
  })

  it('keeps the rows a failed poll left, and says so', async () => {
    const { api } = await mount([job('a')])
    vi.mocked(api.listJobs).mockRejectedValue(new HttpError(500, 'list_jobs', 'the workspace could not complete the request'))
    await act(async () => vi.advanceTimersByTime(2000))
    expect(screen.getByRole('button', { name: 'cmd a, Running' })).toBeInTheDocument()
    expect(screen.getByText('The job list could not be refreshed.')).toBeInTheDocument()
  })

  it('discloses a job’s output and follows it while it runs', async () => {
    const { api, user } = await mount([job('a')])
    vi.mocked(api.jobOutput).mockResolvedValue({ output: 'line one\n', truncated: true, done: false })
    await user.click(screen.getByRole('button', { name: 'cmd a, Running' }))
    expect(await screen.findByRole('group', { name: 'Command output' })).toHaveTextContent('line one')
    expect(screen.getByText('Showing the last 64 KiB.')).toBeInTheDocument()
    vi.mocked(api.jobOutput).mockResolvedValue({ output: 'line one\nline two\n', truncated: false, done: false })
    await act(async () => vi.advanceTimersByTime(1000))
    expect(screen.getByRole('group', { name: 'Command output' })).toHaveTextContent('line two')
  })

  it('stops a job on the second press and hands the focus to the heading', async () => {
    const { api, panel, user } = await mount([job('a'), job('b')])
    await user.click(screen.getByRole('button', { name: 'Stop cmd a' }))
    expect(api.killJob).not.toHaveBeenCalled()
    vi.mocked(api.listJobs).mockResolvedValue({ available: true, jobs: [job('b')] })
    await user.click(screen.getByRole('button', { name: 'Confirm stopping cmd a' }))
    expect(api.killJob).toHaveBeenCalledWith('s1', 'a')
    await act(async () => undefined)
    expect(panel.toasts.get().map((toast) => toast.text)).toEqual(['Stopped cmd a.'])
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'cmd a, Running' })).toBeNull())
    expect(screen.getByRole('heading', { name: 'Background jobs' })).toHaveFocus()
  })

  it('hands the focus to the toggle when the last job stops and the section goes', async () => {
    const { api, user } = await mount([job('a')])
    await user.click(screen.getByRole('button', { name: 'Stop cmd a' }))
    vi.mocked(api.listJobs).mockResolvedValue({ available: true, jobs: [] })
    await user.click(screen.getByRole('button', { name: 'Confirm stopping cmd a' }))
    await vi.waitFor(() => expect(screen.queryByRole('region', { name: 'Background jobs' })).toBeNull())
    await act(async () => undefined)
    expect(screen.getByRole('button', { name: 'Session panel' })).toHaveFocus()
  })

  it('hands the focus to the row when its job ends under the Stop button', async () => {
    const { api } = await mount([job('a')])
    screen.getByRole('button', { name: 'Stop cmd a' }).focus()
    vi.mocked(api.listJobs).mockResolvedValue({ available: true, jobs: [job('a', { done: true, finished_at: at })] })
    await act(async () => vi.advanceTimersByTime(2000))
    await act(async () => undefined)
    expect(screen.queryByRole('button', { name: 'Stop cmd a' })).toBeNull()
    expect(screen.getByRole('button', { name: 'cmd a, Done' })).toHaveFocus()
  })

  it('takes a stop that finds the job gone quietly', async () => {
    const { api, panel, user } = await mount([job('a')])
    vi.mocked(api.killJob).mockRejectedValue(new HttpError(404, 'unknown_job', 'no such background job in this session'))
    await user.click(screen.getByRole('button', { name: 'Stop cmd a' }))
    await user.click(screen.getByRole('button', { name: 'Confirm stopping cmd a' }))
    await act(async () => undefined)
    expect(panel.toasts.get()).toEqual([])
    expect(api.listJobs).toHaveBeenCalledTimes(2)
  })
})
```

- [ ] **Step 3: Run them to verify they fail**

Run: `cd web && npx vitest run src/panel/jobs.test.ts src/panel/JobsSection.test.tsx; cd ..`
Expected: FAIL with `Failed to resolve import "./jobs"` and
`"./JobsSection"`.

- [ ] **Step 4: Write the model**

`web/src/panel/jobs.ts`:

```ts
import type { Job } from './api'
import { elapsedText } from './runs'
import type { JobsView } from './useJobs'

// outputPollMs is how often an open running job reads its output. The
// list's own poll is the panel's (useJobs).
export const outputPollMs = 1000

export type JobState = 'running' | 'done' | 'warning'

export function jobState(job: Job): JobState {
  if (!job.done) {
    return 'running'
  }
  return job.exit_code === 0 ? 'done' : 'warning'
}

export function jobStatusText(job: Job): string {
  if (!job.done) {
    return 'Running'
  }
  return job.exit_code === 0 ? 'Done' : `Exited ${job.exit_code}`
}

// jobLabel is the job's description, or its command's first line.
export function jobLabel(job: Job): string {
  return job.description !== '' ? job.description : (job.command.split('\n')[0] ?? job.command)
}

export function orderJobs(jobs: readonly Job[]): Job[] {
  return [...jobs].sort((left, right) => {
    if (left.done !== right.done) {
      return left.done ? 1 : -1
    }
    if (!left.done) {
      return right.started_at - left.started_at
    }
    return right.finished_at - left.finished_at || right.started_at - left.started_at
  })
}

export function jobElapsed(job: Job, now: number): string {
  const end = job.done && job.finished_at > 0 ? job.finished_at * 1000 : now
  return elapsedText(end - job.started_at * 1000)
}

export function jobProgress(jobs: readonly Job[]): string {
  const running = jobs.filter((job) => !job.done).length
  const done = jobs.length - running
  return [...(running > 0 ? [`${running} running`] : []), ...(done > 0 ? [`${done} done`] : [])].join(' · ')
}

// jobsEmpty reports a section with nothing to show: no answer yet, or a
// list with no job. A list that is not available is not empty: the
// section says the jobs run elsewhere (Ruling R2).
export function jobsEmpty(jobs: JobsView): boolean {
  return jobs.list === null || (jobs.list.available && jobs.list.jobs.length === 0)
}
```

- [ ] **Step 5: Write the lifted sheet**

`web/src/panel/JobsSection.module.css`:

```css
/* Adapted from DeepSeek Harness
 * packages/client/ui-jobs/src/client/JobsSection.module.css at
 * 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT; see
 * web/THIRD_PARTY_NOTICES.md). Kept: the list, the 28px row line whose
 * button overlay covers the line, the glyph, label and duration columns,
 * the chevron, the two-press stop that widens into a labelled pill, and
 * the output panel's inset. Changed: no settled-group fold or clear, no
 * hover card or marquee; the output is the chat's own Terminal card; the
 * armed pill's fill is an opaque mix on the panel surface; every ink is a
 * local property pinned by theme/panelColors.test.ts. */
.jobs {
  --jobs-surface: var(--dsw-alias-bg-base);
  --jobs-fg: var(--dsw-alias-label-primary);
  --jobs-muted-fg: var(--dsw-alias-label-tertiary);
  --jobs-hover-bg: var(--dsw-alias-markdown-tag);
  --jobs-armed-fg: color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-900));
  --jobs-armed-bg: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, var(--dsw-alias-bg-base));
  min-width: 0;
}

[data-ds-theme='dark'] .jobs {
  --jobs-surface: var(--dsw-alias-bg-layer-1);
  --jobs-armed-fg: color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-100));
  --jobs-armed-bg: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, var(--dsw-alias-bg-layer-1));
}

.list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.rowLine {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  box-sizing: border-box;
  min-height: 28px;
  padding: 4px 6px;
  border-radius: var(--dsw-radius-sm);
}

@media (hover: hover) {
  .rowLine:hover {
    background: var(--jobs-hover-bg);
  }
}

.rowLine:has(> .row:focus-visible) {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: -2px;
}

.row {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--jobs-fg);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.row::after {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  content: '';
}

.row:focus-visible {
  outline: none;
}

.glyph,
.chevron {
  display: grid;
  flex: none;
  place-items: center;
  width: 16px;
  height: 20px;
  color: var(--jobs-muted-fg);
}

.label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 13px;
  line-height: 20px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.duration {
  flex: none;
  color: var(--jobs-muted-fg);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  line-height: 20px;
}

.chevronOpen {
  transform: rotate(180deg);
}

.stop {
  position: relative;
  z-index: 1;
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  height: 24px;
  margin: -2px -4px;
  padding: 0 4px;
  border: 0;
  border-radius: var(--dsw-radius-xs);
  background: transparent;
  color: var(--jobs-muted-fg);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.stop:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: -2px;
}

.stop[data-state='armed'] {
  height: 20px;
  margin: 0;
  padding: 0 6px;
  border-radius: var(--dsw-radius-sm);
  background: var(--jobs-armed-bg);
  color: var(--jobs-armed-fg);
}

.stop[aria-disabled='true'] {
  cursor: default;
  opacity: 0.6;
}

.output {
  margin: 2px 6px 6px;
}

.notice {
  margin: 0 8px 6px;
  color: var(--jobs-muted-fg);
  font-size: 11px;
  line-height: 16px;
}
```

- [ ] **Step 6: Write the section**

`web/src/panel/JobsSection.tsx`:

```tsx
import { clsx } from 'clsx'
import { useEffect, useId, useRef, useState } from 'react'

import { errorText } from '../app/toasts'
import { useFocusLeave } from '../interactions/focus'
import Terminal from '../tools/Terminal'
import { isUnknownJob, type Job, type JobOutput } from './api'
import { landInPanel } from './control'
import Fold, { foldLimit, foldable } from './Fold'
import { jobElapsed, jobLabel, jobProgress, jobsEmpty, jobState, jobStatusText, orderJobs, outputPollMs } from './jobs'
import styles from './JobsSection.module.css'
import { useNow } from './runs'
import type { PanelSectionDef, PanelSectionProps } from './sections'
import panelStyles from './SessionPanel.module.css'
import { useTwoPress } from './twoPress'
import { isAbort } from './useJobs'

// JobsProgress is the count beside the title, read from the panel's one
// job read like the body.
function JobsProgress({ jobs }: PanelSectionProps) {
  const progress = jobProgress(jobs.list?.jobs ?? [])
  return progress === '' ? null : <span>{progress}</span>
}

function JobsBody(props: PanelSectionProps) {
  const { panel, headingId, jobs: view } = props
  const [expanded, setExpanded] = useState<string | null>(null)
  const [unfolded, setUnfolded] = useState(false)
  const jobs = orderJobs(view.list?.jobs ?? [])
  const now = useNow(jobs.some((job) => !job.done))
  if (view.list !== null && !view.list.available) {
    return <p className={panelStyles.note}>Background jobs are listed only when Crush runs in one process.</p>
  }
  const stopped = (job: Job, outcome: 'stopped' | 'stopping' | 'gone') => {
    if (outcome === 'stopped') {
      panel.toasts.push('info', `Stopped ${jobLabel(job)}.`)
    } else if (outcome === 'stopping') {
      panel.toasts.push('info', `${jobLabel(job)} is stopping.`)
    }
    view.refresh()
    // The row leaves from under the focus: the section's heading takes
    // it, or the toggle once the section went with its last row.
    queueMicrotask(() => landInPanel(headingId))
  }
  const folds = foldable(jobs.length)
  const shown = folds && !unfolded ? jobs.slice(0, foldLimit) : jobs
  return (
    <div className={styles.jobs}>
      {view.failed ? <p className={styles.notice}>The job list could not be refreshed.</p> : null}
      <ul className={styles.list}>
        {shown.map((job) => (
          <JobRow
            key={job.id}
            job={job}
            now={now}
            headingId={headingId}
            expanded={expanded === job.id}
            onToggle={() => setExpanded((current) => (current === job.id ? null : job.id))}
            onStopped={(outcome) => stopped(job, outcome)}
            panel={panel}
          />
        ))}
      </ul>
      {folds ? <Fold expanded={unfolded} hidden={jobs.length - foldLimit} onToggle={() => setUnfolded((value) => !value)} /> : null}
    </div>
  )
}

interface JobRowProps {
  job: Job
  now: number
  headingId: string
  expanded: boolean
  onToggle(): void
  onStopped(outcome: 'stopped' | 'stopping' | 'gone'): void
  panel: PanelSectionProps['panel']
}

function JobRow({ job, now, headingId, expanded, onToggle, onStopped, panel }: JobRowProps) {
  const outputId = useId()
  const rowButton = useRef<HTMLButtonElement>(null)
  const label = jobLabel(job)
  const status = jobStatusText(job)
  // A Stop that goes because its job ended hands the focus to its row
  // (Ruling R11); a row that went too hands it on through landInPanel.
  const leaveStop = () => {
    if (rowButton.current?.isConnected === true) {
      rowButton.current.focus()
    } else {
      landInPanel(headingId)
    }
  }
  return (
    <li>
      <div className={styles.rowLine}>
        <button
          ref={rowButton}
          type="button"
          className={styles.row}
          aria-expanded={expanded}
          aria-controls={expanded ? outputId : undefined}
          aria-label={`${label}, ${status}`}
          onClick={onToggle}
        >
          <span className={styles.glyph} aria-hidden="true">
            <span className={panelStyles.dot} data-state={jobState(job)} />
          </span>
          <span className={styles.label}>{label}</span>
          <span className={styles.duration}>{jobElapsed(job, now)}</span>
        </button>
        {job.done ? null : <StopControl job={job} label={label} panel={panel} onStopped={onStopped} onLeave={leaveStop} />}
        <span className={clsx(styles.chevron, expanded && styles.chevronOpen)} aria-hidden="true">
          ▾
        </span>
      </div>
      {expanded ? <JobOutputPanel id={outputId} job={job} panel={panel} /> : null}
    </li>
  )
}

interface StopControlProps {
  job: Job
  label: string
  panel: PanelSectionProps['panel']
  onStopped(outcome: 'stopped' | 'stopping' | 'gone'): void
  onLeave(): void
}

// StopControl is a running job's two-press Stop. It is its own component
// so its unmount, when the job ends, can hand the focus on (Ruling M6).
function StopControl({ job, label, panel, onStopped, onLeave }: StopControlProps) {
  const node = useRef<HTMLButtonElement>(null)
  const stop = useTwoPress()
  const armed = stop.state === 'armed'
  useFocusLeave(node, (held) => {
    if (held) {
      queueMicrotask(onLeave)
    }
  })
  return (
    <button
      ref={node}
      type="button"
      className={styles.stop}
      data-state={stop.state}
      aria-label={armed ? `Confirm stopping ${label}` : `Stop ${label}`}
      aria-disabled={stop.state === 'pending' ? true : undefined}
      onClick={() =>
        stop.press(async () => {
          try {
            onStopped(await panel.api.killJob(panel.sessionId, job.id))
          } catch (cause) {
            if (isUnknownJob(cause)) {
              onStopped('gone')
              return
            }
            panel.toasts.push('error', errorText(cause))
          }
        })
      }
    >
      {armed ? 'Stop' : '■'}
    </button>
  )
}

// JobOutputPanel reads a job's output while it is open: every
// outputPollMs while the job runs, once when it has ended.
function JobOutputPanel({ id, job, panel }: { id: string; job: Job; panel: PanelSectionProps['panel'] }) {
  const [output, setOutput] = useState<JobOutput | null>(null)
  const [failed, setFailed] = useState(false)
  const { api, sessionId } = panel
  useEffect(() => {
    let alive = true
    let controller: AbortController | null = null
    const read = () => {
      controller?.abort()
      const own = new AbortController()
      controller = own
      api
        .jobOutput(sessionId, job.id, own.signal)
        .then((answer) => {
          if (alive && !own.signal.aborted) {
            setOutput(answer)
            setFailed(false)
          }
        })
        .catch((cause: unknown) => {
          if (alive && !isAbort(cause)) {
            setFailed(true)
          }
        })
    }
    read()
    const timer = job.done ? undefined : window.setInterval(read, outputPollMs)
    return () => {
      alive = false
      controller?.abort()
      window.clearInterval(timer)
    }
  }, [api, job.done, job.id, sessionId])
  return (
    <div id={id} className={styles.output}>
      {failed ? <p className={styles.notice}>The output could not be read.</p> : null}
      {output?.truncated === true ? <p className={styles.notice}>Showing the last 64 KiB.</p> : null}
      {output === null ? (
        failed ? null : <p className={styles.notice}>Reading the output…</p>
      ) : output.output === '' ? (
        <p className={styles.notice}>No output yet.</p>
      ) : (
        <Terminal command={job.command} output={output.output} follow={!job.done} maxLines={400} />
      )}
    </div>
  )
}

export const jobsSection: PanelSectionDef = {
  id: 'jobs',
  title: 'Background jobs',
  Body: JobsBody,
  Progress: JobsProgress,
  readsJobs: true,
  isEmpty: (_state, _sessionId, jobs) => jobsEmpty(jobs),
}
```

The title row's count and the body read the same `JobsView`, the panel's
one poll (Ruling R6a): no section polls on its own.

In `web/src/panel/sections.ts`:

```ts
import { jobsSection } from './JobsSection'
import { subagentsSection } from './SubagentsSection'
import { teamSection } from './TeamSection'
```

```ts
export const panelSections: readonly PanelSectionDef[] = [subagentsSection, teamSection, jobsSection]
```

In `web/src/theme/panelColors.test.ts`, add:

```ts
import jobsCss from '../panel/JobsSection.module.css?raw'
```

```ts
pinned('the background jobs', jobsCss, [
  ['jobs-fg', 'jobs-surface'],
  ['jobs-muted-fg', 'jobs-surface'],
  ['jobs-fg', 'jobs-hover-bg'],
  ['jobs-muted-fg', 'jobs-hover-bg'],
  ['jobs-armed-fg', 'jobs-armed-bg'],
])
```

In `web/THIRD_PARTY_NOTICES.md`, add after the team board's entry:

```markdown
- `web/src/panel/JobsSection.module.css`
  (`packages/client/ui-jobs/src/client/JobsSection.module.css`).
```

- [ ] **Step 7: Run the tests**

Run: `cd web && npm run typecheck && npx vitest run src/panel src/theme/panelColors.test.ts; cd ..`
Expected: PASS. The Subagents and Shared tasks tests that render the
whole panel through `SessionPanelHost` now also run the panel's jobs
poll against `fakePanelApi`'s empty list, which draws no section: they
stay green.

- [ ] **Step 8: Rebuild, check the budget and commit**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: every test passes; six lazy markers; first paint unchanged.

```bash
git add web/src/panel web/src/theme/panelColors.test.ts web/THIRD_PARTY_NOTICES.md internal/web/dist
git commit -m "feat(web): list and stop background jobs in the session panel"
```

---
## Task 10: The settings API client, launcher, services and roster

DSH's settings is a trigger at the sidebar's foot and a centred modal
with a section rail. This task writes the model under it, with no view
yet: the settings API client (written whole, because the services object
the shell builds carries it), the launcher that opens the dialog on a
section, the services every section reads, the roster Tasks 12 to 16
fill, and the test helpers. Task 11 draws the dialog. Nothing reaches
these modules from the shell yet, so the build output does not move.

**Files:**
- Create: `web/src/settings/api.ts`, `web/src/settings/api.test.ts`
- Create: `web/src/settings/launcher.ts`, `web/src/settings/launcher.test.ts`
- Create: `web/src/settings/services.ts`, `web/src/settings/sections.ts`,
  `web/src/settings/testing.ts`

**Interfaces:**
- Consumes: `createComposerApi(client).providers`, `listSkills`,
  `ModelChoice`, `SkillInfo` (`composer/api.ts`),
  `createInteractionApi(client).signInProviders`, `SignInTarget`
  (`interactions/api.ts`), `modelInfoSchema`, `ModelInfo`, `rowsOf`
  (`api/wire.ts`), `SignInLauncher`, `createSignInLauncher`
  (`interactions/signin/launcher.ts`), `Toasts`, `createAppStore`.
- Produces (TS):
  - `settings/api.ts`: `type ConfigInfo = { agent_teams: boolean; project_needs_init: boolean }`,
    `type LspServer = { name; state; error; diagnostics: { error; warning; information; hint } }`,
    `type McpServer = { name; state; tools; prompts; error; disabled; needs_auth; channel }`,
    `type McpAction = 'start' | 'refresh' | 'enable' | 'disable' | 'auth' | 'auth_cancel'`,
    `interface SettingsApi { config; reloadConfig; setAgentTeams; initProject; detach; modelChoices; selectModel; signInProviders; lspServers; startLsp; stopLsp; mcpServers; mcpAction; setDockerMcp; skills; reloadSkills; setSkillDisabled }`
    (signatures in Step 3), `createSettingsApi(client: ApiClient): SettingsApi`,
    `settingsRequestMs = 30_000`, `lspStateText(state: string): string`
    (`lsp.ServerState` 0 to 4; any other value reads "Unknown").
  - `settings/launcher.ts`: `type SettingsSectionId = 'general' | 'models' | 'systems' | 'config' | 'shortcuts'`,
    `interface SettingsRequest { id: number; section: SettingsSectionId }`,
    `interface SettingsLauncher { get(); open(section?); select(section); close(); subscribe(listener) }`,
    `createSettingsLauncher()`, `SettingsContext`, `useSettings()`.
  - `settings/services.ts`: `interface SettingsServices { api: SettingsApi; store: Store<AppState> & AppStore; launcher: SettingsLauncher; signIn: SignInLauncher; storage: Storage; toasts: Toasts }`
    (Task 12 adds `theme` and `fonts`, Task 16 adds `shortcuts`).
  - `settings/sections.ts`: `interface SettingsSectionProps { services: SettingsServices }`,
    `interface SettingsSectionDef { id: SettingsSectionId; label: string; Body: ComponentType<SettingsSectionProps> }`,
    `settingsSections: readonly SettingsSectionDef[]` (empty here).
  - `settings/testing.ts`: `fakeSettingsApi(): SettingsApi`,
    `settingsServices(options?): SettingsServices`.

- [ ] **Step 1: Write the failing API and launcher tests**

`web/src/settings/api.test.ts`:

`web/src/settings/api.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest'

import { ApiClient } from '../api/http'
import { memoryStorage } from '../app/storage'
import { createSettingsApi, lspStateText } from './api'

function client(answer: (path: string, init?: RequestInit) => Response) {
  const fetchImpl = vi.fn(async (path: string, init?: RequestInit) => answer(path, init))
  const api = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl: fetchImpl as unknown as typeof fetch })
  return { api: createSettingsApi(api), fetchImpl }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const body = (call: unknown[]) => JSON.parse(String((call[1] as RequestInit | undefined)?.body))

describe('createSettingsApi', () => {
  it('reads the config, the servers and the skills', async () => {
    const { api } = client((path) => {
      switch (path) {
        case '/api/config':
          return json({ agent_teams: true, project_needs_init: false })
        case '/api/lsp':
          return json({ servers: [{ name: 'gopls', state: '2', diagnostics: { error: 1, warning: 0, information: 0, hint: 0 } }] })
        case '/api/mcp':
          return json({ servers: [{ name: 'fs', state: 'connected', tools: 3, prompts: 0, disabled: false, needs_auth: false, channel: false }], docker: { available: true, enabled: false } })
        default:
          return json({ skills: [{ name: 'go', disabled: false }] })
      }
    })
    expect(await api.config()).toEqual({ agent_teams: true, project_needs_init: false })
    expect((await api.lspServers())[0]).toMatchObject({ name: 'gopls', state: '2', error: '' })
    expect(await api.mcpServers()).toMatchObject({ docker: { available: true, enabled: false } })
    expect((await api.skills())[0]).toMatchObject({ name: 'go', disabled: false })
  })

  it('sends each action to its route', async () => {
    const { api, fetchImpl } = client((path) =>
      path === '/api/project/init' ? json({ session_id: 's9' }, 202) : path.endsWith('/auth') ? json({ url: 'https://idp/x' }) : new Response(null, { status: 204 }),
    )
    await api.reloadConfig()
    await api.setAgentTeams(true)
    expect(await api.initProject()).toBe('s9')
    await api.startLsp()
    await api.stopLsp()
    expect(await api.mcpAction('fs a', 'auth')).toEqual({ url: 'https://idp/x' })
    expect(await api.mcpAction('fs', 'disable')).toEqual({})
    await api.setDockerMcp(false)
    await api.setSkillDisabled('go', true)
    await api.reloadSkills()
    await api.detach()
    const paths = fetchImpl.mock.calls.map((call) => call[0])
    expect(paths).toEqual([
      '/api/config/reload',
      '/api/agent-teams',
      '/api/project/init',
      '/api/lsp/start',
      '/api/lsp/stop',
      '/api/mcp/fs%20a/auth',
      '/api/mcp/fs/disable',
      '/api/docker-mcp/disable',
      '/api/skills/go/disable',
      '/api/skills/reload',
      '/api/detach',
    ])
    expect(body(fetchImpl.mock.calls[1])).toEqual({ enabled: true })
    expect(body(fetchImpl.mock.calls[3])).toEqual({ path: '' })
  })

  it('selects a main or a small model', async () => {
    const info = { id: 'm', name: 'M', provider: 'p', context_window: 1, agent_ready: true }
    const { api, fetchImpl } = client(() => json(info))
    await api.selectModel('small', 'p', 'm')
    expect(body(fetchImpl.mock.calls[0])).toEqual({ type: 'small', provider: 'p', model: 'm' })
  })

  it('names the LSP states the gateway sends as numbers', () => {
    // lsp.ServerState runs 0 to 4; anything else is a state the tab
    // does not know (Ruling R11).
    expect(['0', '1', '2', '3', '4', '5', '9'].map(lspStateText)).toEqual([
      'Not started',
      'Starting',
      'Ready',
      'Error',
      'Stopped',
      'Unknown',
      'Unknown',
    ])
  })
})
```

`web/src/settings/launcher.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest'

import { createSettingsLauncher } from './launcher'

describe('createSettingsLauncher', () => {
  it('opens on General, numbers each open and switches sections only while open', () => {
    const launcher = createSettingsLauncher()
    const listener = vi.fn()
    launcher.subscribe(listener)
    launcher.select('systems')
    expect(launcher.get(), 'a closed dialog has no section to switch').toBeNull()
    launcher.open()
    expect(launcher.get()).toEqual({ id: 1, section: 'general' })
    launcher.select('systems')
    expect(launcher.get()).toEqual({ id: 1, section: 'systems' })
    launcher.close()
    launcher.open('config')
    expect(launcher.get()).toEqual({ id: 2, section: 'config' })
    expect(listener).toHaveBeenCalledTimes(4)
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/settings; cd ..`
Expected: FAIL with `Failed to resolve import "./api"` and `"./launcher"`.

- [ ] **Step 3: Write the API client, the launcher, the services, the roster and the helpers**

`web/src/settings/api.ts`:

```ts
import { z } from 'zod'

import type { ApiClient } from '../api/http'
import { modelInfoSchema, rowsOf, type ModelInfo } from '../api/wire'
import { createComposerApi, type ModelChoice, type SkillInfo } from '../composer/api'
import { createInteractionApi, type SignInTarget } from '../interactions/api'

const configSchema = z
  .object({ agent_teams: z.boolean(), project_needs_init: z.boolean().optional().default(false) })
  .passthrough()
export type ConfigInfo = z.infer<typeof configSchema>

const diagnosticsSchema = z
  .object({ error: z.number(), warning: z.number(), information: z.number(), hint: z.number() })
  .passthrough()

const lspServerSchema = z
  .object({ name: z.string(), state: z.string(), error: z.string().optional().default(''), diagnostics: diagnosticsSchema })
  .passthrough()
export type LspServer = z.infer<typeof lspServerSchema>

const mcpServerSchema = z
  .object({
    name: z.string(),
    state: z.string(),
    tools: z.number().optional().default(0),
    prompts: z.number().optional().default(0),
    error: z.string().optional().default(''),
    disabled: z.boolean().optional().default(false),
    needs_auth: z.boolean().optional().default(false),
    channel: z.boolean().optional().default(false),
  })
  .passthrough()
export type McpServer = z.infer<typeof mcpServerSchema>

const mcpListSchema = z
  .object({
    servers: rowsOf(mcpServerSchema),
    docker: z.object({ available: z.boolean(), enabled: z.boolean() }).passthrough(),
  })
  .passthrough()
export type McpList = z.infer<typeof mcpListSchema>

export type McpAction = 'start' | 'refresh' | 'enable' | 'disable' | 'auth' | 'auth_cancel'

export interface SettingsApi {
  config(signal?: AbortSignal): Promise<ConfigInfo>
  reloadConfig(): Promise<void>
  setAgentTeams(enabled: boolean): Promise<void>
  // initProject answers the session the initialization runs in.
  initProject(): Promise<string>
  detach(): Promise<void>
  modelChoices(signal?: AbortSignal): Promise<ModelChoice[]>
  selectModel(type: 'main' | 'small', provider: string, model: string): Promise<ModelInfo>
  signInProviders(signal?: AbortSignal): Promise<SignInTarget[]>
  lspServers(signal?: AbortSignal): Promise<LspServer[]>
  startLsp(): Promise<void>
  stopLsp(): Promise<void>
  mcpServers(signal?: AbortSignal): Promise<McpList>
  // mcpAction answers the sign-in page for auth; every other action
  // answers nothing.
  mcpAction(name: string, action: McpAction): Promise<{ url?: string }>
  setDockerMcp(enabled: boolean): Promise<void>
  skills(signal?: AbortSignal): Promise<SkillInfo[]>
  reloadSkills(): Promise<void>
  setSkillDisabled(name: string, disabled: boolean): Promise<void>
}

// settingsRequestMs bounds every settings request; a config reload or a
// server start answers as soon as the gateway has scheduled it.
export const settingsRequestMs = 30_000

// lspStates names lsp.ServerState (internal/lsp/client.go): StateUnstarted
// to StateStopped.
const lspStates: Record<string, string> = {
  '0': 'Not started',
  '1': 'Starting',
  '2': 'Ready',
  '3': 'Error',
  '4': 'Stopped',
}

// lspStateText names an LSP state: the gateway sends lsp.ServerState as
// its number.
export function lspStateText(state: string): string {
  return lspStates[state] ?? 'Unknown'
}

export function createSettingsApi(client: ApiClient): SettingsApi {
  const composer = createComposerApi(client)
  const interactions = createInteractionApi(client)
  const quick = { timeoutMs: settingsRequestMs }
  const post = async (path: string, body?: unknown) => {
    await client.send('POST', path, body, quick)
  }
  return {
    config: async (signal) => configSchema.parse(await client.get('/api/config', { signal, ...quick })),
    reloadConfig: () => post('/api/config/reload'),
    setAgentTeams: (enabled) => post('/api/agent-teams', { enabled }),
    initProject: async () =>
      z.object({ session_id: z.string() }).parse(await client.send('POST', '/api/project/init', undefined, quick)).session_id,
    detach: () => post('/api/detach'),
    modelChoices: (signal) => composer.providers(signal),
    selectModel: async (type, provider, model) =>
      modelInfoSchema.parse(await client.send('POST', '/api/models/select', { type, provider, model }, quick)),
    signInProviders: (signal) => interactions.signInProviders(signal),
    lspServers: async (signal) =>
      z.object({ servers: rowsOf(lspServerSchema) }).parse(await client.get('/api/lsp', { signal, ...quick })).servers,
    startLsp: () => post('/api/lsp/start', { path: '' }),
    stopLsp: () => post('/api/lsp/stop'),
    mcpServers: async (signal) => mcpListSchema.parse(await client.get('/api/mcp', { signal, ...quick })),
    mcpAction: async (name, action) => {
      const answer = await client.send<{ url?: string } | undefined>(
        'POST',
        `/api/mcp/${encodeURIComponent(name)}/${action}`,
        undefined,
        quick,
      )
      return answer?.url === undefined ? {} : { url: answer.url }
    },
    setDockerMcp: (enabled) => post(enabled ? '/api/docker-mcp/enable' : '/api/docker-mcp/disable'),
    skills: (signal) => composer.listSkills(signal),
    reloadSkills: () => post('/api/skills/reload'),
    setSkillDisabled: (name, disabled) => post(`/api/skills/${encodeURIComponent(name)}/${disabled ? 'disable' : 'enable'}`),
  }
}
```


`web/src/settings/launcher.ts`:

```ts
import { createContext, useContext } from 'react'

export type SettingsSectionId = 'general' | 'models' | 'systems' | 'config' | 'shortcuts'

// SettingsRequest is the open dialog: the open's own number, which keys
// the dialog so a fresh open starts its sections over, and the section
// on screen.
export interface SettingsRequest {
  id: number
  section: SettingsSectionId
}

export interface SettingsLauncher {
  get(): SettingsRequest | null
  open(section?: SettingsSectionId): void
  // select switches the open dialog's section; it does nothing while the
  // dialog is closed.
  select(section: SettingsSectionId): void
  close(): void
  subscribe(listener: () => void): () => void
}

// createSettingsLauncher is the tab's one settings switch: the sidebar's
// trigger and a toast action open it; App renders the dialog while it is
// open.
export function createSettingsLauncher(): SettingsLauncher {
  let request: SettingsRequest | null = null
  let next = 1
  const listeners = new Set<() => void>()
  const set = (value: SettingsRequest | null) => {
    if (value === request) {
      return
    }
    request = value
    for (const listener of listeners) {
      listener()
    }
  }
  return {
    get: () => request,
    open: (section = 'general') => {
      const id = next
      next += 1
      set({ id, section })
    },
    select: (section) => {
      if (request !== null && request.section !== section) {
        set({ ...request, section })
      }
    },
    close: () => set(null),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

const inert: SettingsLauncher = {
  get: () => null,
  open: () => undefined,
  select: () => undefined,
  close: () => undefined,
  subscribe: () => () => undefined,
}

export const SettingsContext = createContext<SettingsLauncher>(inert)

export function useSettings(): SettingsLauncher {
  return useContext(SettingsContext)
}
```

`web/src/settings/services.ts`:

```ts
import type { Toasts } from '../app/toasts'
import type { SignInLauncher } from '../interactions/signin/launcher'
import type { AppState, AppStore } from '../store/app'
import type { Store } from '../store/store'
import type { SettingsApi } from './api'
import type { SettingsLauncher } from './launcher'

// SettingsServices is what every settings section reads. The shell builds
// it once; it lives as long as the tab.
export interface SettingsServices {
  api: SettingsApi
  store: Store<AppState> & AppStore
  launcher: SettingsLauncher
  signIn: SignInLauncher
  storage: Storage
  toasts: Toasts
}
```

`web/src/settings/sections.ts`:

```ts
import type { ComponentType } from 'react'

import type { SettingsSectionId } from './launcher'
import type { SettingsServices } from './services'

export interface SettingsSectionProps {
  services: SettingsServices
}

export interface SettingsSectionDef {
  id: SettingsSectionId
  label: string
  Body: ComponentType<SettingsSectionProps>
}

// settingsSections is the dialog's rail, in order. Tasks 12 to 16 of the
// M6 plan add General, Models and providers, Systems, Config and
// Keyboard shortcuts.
export const settingsSections: readonly SettingsSectionDef[] = []
```

`web/src/settings/testing.ts`:

```ts
import { vi } from 'vitest'

import { memoryStorage } from '../app/storage'
import { createToasts } from '../app/toasts'
import { createSignInLauncher } from '../interactions/signin/launcher'
import { createAppStore } from '../store/app'
import type { SettingsApi } from './api'
import { createSettingsLauncher } from './launcher'
import type { SettingsServices } from './services'

// fakeSettingsApi answers empty lists and accepts every action; a test
// replaces the method it drives.
export function fakeSettingsApi(): SettingsApi {
  return {
    config: vi.fn(async () => ({ agent_teams: false, project_needs_init: false })),
    reloadConfig: vi.fn(async () => undefined),
    setAgentTeams: vi.fn(async () => undefined),
    initProject: vi.fn(async () => 's-init'),
    detach: vi.fn(async () => undefined),
    modelChoices: vi.fn(async () => []),
    selectModel: vi.fn(async () => ({
      id: 'm',
      name: 'M',
      provider: 'p',
      context_window: 1,
      agent_ready: true,
      can_reason: false,
      effort_levels: [],
      reasoning_effort: '',
      think: false,
    })),
    signInProviders: vi.fn(async () => []),
    lspServers: vi.fn(async () => []),
    startLsp: vi.fn(async () => undefined),
    stopLsp: vi.fn(async () => undefined),
    mcpServers: vi.fn(async () => ({ servers: [], docker: { available: false, enabled: false } })),
    mcpAction: vi.fn(async () => ({})),
    setDockerMcp: vi.fn(async () => undefined),
    skills: vi.fn(async () => []),
    reloadSkills: vi.fn(async () => undefined),
    setSkillDisabled: vi.fn(async () => undefined),
  }
}

export function settingsServices(options: { api?: SettingsApi; storage?: Storage } = {}): SettingsServices {
  const storage = options.storage ?? memoryStorage()
  return {
    api: options.api ?? fakeSettingsApi(),
    store: createAppStore(storage),
    launcher: createSettingsLauncher(),
    signIn: createSignInLauncher(),
    storage,
    toasts: createToasts(),
  }
}
```

- [ ] **Step 4: Run the tests and the type check**

Run: `cd web && npm run typecheck && npx vitest run src/settings; cd ..`
Expected: PASS.

- [ ] **Step 5: Check the build and commit**

Run: `cd web && npm test && npm run build && npm run budget; cd .. && git status --porcelain internal/web/dist`
Expected: every test passes; six lazy markers as after Task 9; the status
prints nothing, because nothing in the shell reaches `web/src/settings`
yet.

```bash
git add web/src/settings
git commit -m "feat(web): add the settings client, launcher and roster"
```

---
## Task 11: The settings dialog, its sidebar trigger and the lazy chunk

This task draws Task 10's model the way DSH does: a **Settings** button
at the foot of the sidebar (in the rail too, as an icon), the
first-paint host that mounts the shared `Modal` (in a new `wide` size)
the moment the launcher opens, so the shell goes inert and the focus is
recorded in one commit, and the lazy chunk (marker `crush-lazy:settings`)
with the rail, the header and the active section. Sections register in
Task 10's roster, which Tasks 12 to 16 fill.

**Files:**
- Create: `web/src/settings/SettingsTrigger.tsx`,
  `web/src/settings/SettingsHost.tsx`,
  `web/src/settings/SettingsDialog.tsx`,
  `web/src/settings/Section.tsx`,
  `web/src/settings/Settings.module.css` (lifted),
  `web/src/settings/SettingsDialog.test.tsx`
- Create: `web/src/theme/settingsColors.test.ts`
- Modify: `web/src/interactions/Modal.tsx` (`ModalProps.wide`),
  `web/src/interactions/Modal.module.css` (`.wide`),
  `web/src/interactions/Modal.test.tsx`
- Modify: `web/src/layout/AppFrame.tsx` (`AppFrameProps.foot`),
  `web/src/layout/AppFrame.module.css` (`.foot`),
  `web/src/layout/AppFrame.test.tsx`
- Modify: `web/src/App.tsx` (`Shell`)
- Modify: `web/scripts/budget.mjs`, `web/THIRD_PARTY_NOTICES.md`

**Interfaces:**
- Consumes: everything Task 10 produces; `Modal`
  (`interactions/Modal.tsx`); `SignInLauncher`; `Toasts`.
- Produces (TS):
  - `settings/Section.tsx`: `SettingRow({ title, description?, error?, children })`,
    `SettingsGroup({ title, children })`.
  - `settings/SettingsHost.tsx`: `default function SettingsHost({ services, request, sections? })`.
  - `settings/SettingsDialog.tsx`: `settingsMarker`.
  - `Modal`'s new optional prop `wide?: boolean`.
  - `AppFrame`'s new optional prop `foot?: ReactNode`.

- [ ] **Step 1: Write the failing dialog, Modal and frame tests**

`web/src/settings/SettingsDialog.test.tsx`:

```tsx
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useSyncExternalStore } from 'react'
import { describe, expect, it } from 'vitest'

import { SettingsContext } from './launcher'
import type { SettingsSectionDef } from './sections'
import type { SettingsServices } from './services'
import SettingsHost from './SettingsHost'
import SettingsTrigger from './SettingsTrigger'
import { settingsServices } from './testing'

const sections: SettingsSectionDef[] = [
  { id: 'general', label: 'General', Body: () => <p>General body</p> },
  { id: 'systems', label: 'Systems', Body: () => <p>Systems body</p> },
]

// Harness renders the trigger and, while the launcher is open, the host,
// the way App does.
function Harness({ services, roster = sections }: { services: SettingsServices; roster?: SettingsSectionDef[] }) {
  const request = useSyncExternalStore(services.launcher.subscribe, services.launcher.get)
  return (
    <SettingsContext.Provider value={services.launcher}>
      <SettingsTrigger />
      {request === null ? null : <SettingsHost key={request.id} services={services} request={request} sections={roster} />}
    </SettingsContext.Provider>
  )
}

describe('the settings dialog', () => {
  it('opens from the trigger on General, with the active cell focused', async () => {
    const services = settingsServices()
    render(<Harness services={services} />)
    const trigger = screen.getByRole('button', { name: 'Settings' })
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog')
    await userEvent.click(trigger)
    const dialog = screen.getByRole('dialog', { name: 'Settings' })
    expect(await screen.findByText('General body')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'General' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: 'General' })).toHaveFocus()
    expect(dialog).toHaveAttribute('aria-modal', 'true')
  })

  it('switches sections from the rail and from the launcher', async () => {
    const services = settingsServices()
    render(<Harness services={services} />)
    act(() => services.launcher.open('systems'))
    expect(await screen.findByText('Systems body')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'General' }))
    expect(screen.getByText('General body')).toBeInTheDocument()
    expect(services.launcher.get()?.section).toBe('general')
    expect(screen.getByRole('region', { name: 'General' })).toBeInTheDocument()
  })

  it('closes on Escape and on Close, handing the focus back to the trigger', async () => {
    const services = settingsServices()
    render(<Harness services={services} />)
    const trigger = screen.getByRole('button', { name: 'Settings' })
    await userEvent.click(trigger)
    await screen.findByText('General body')
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    await act(async () => undefined)
    expect(trigger).toHaveFocus()

    await userEvent.click(trigger)
    await userEvent.click(await screen.findByRole('button', { name: 'Close settings' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await act(async () => undefined)
    expect(trigger).toHaveFocus()
  })

  it('says so when no section is registered', async () => {
    const services = settingsServices()
    render(<Harness services={services} roster={[]} />)
    act(() => services.launcher.open())
    expect(await screen.findByText('Nothing to set yet.')).toBeInTheDocument()
  })
})
```

In `web/src/interactions/Modal.test.tsx`, add:

```tsx
  it('takes the wide size only when asked', () => {
    const { rerender } = render(
      <Modal labelledBy="t">
        <h2 id="t">Title</h2>
      </Modal>,
    )
    expect(screen.getByRole('dialog').className).not.toMatch(/wide/)
    rerender(
      <Modal labelledBy="t" wide>
        <h2 id="t">Title</h2>
      </Modal>,
    )
    expect(screen.getByRole('dialog').className).toMatch(/wide/)
  })
```

In `web/src/layout/AppFrame.test.tsx`, add:

```tsx
  it('draws the sidebar foot open and as a rail', async () => {
    render(
      <AppFrame sidebar={<nav aria-label="Sessions" />} foot={<button type="button">Foot</button>} storage={memoryStorage()}>
        <p>content</p>
      </AppFrame>,
    )
    expect(screen.getByRole('button', { name: 'Foot' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(screen.queryByRole('navigation', { name: 'Sessions' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Foot' }), 'the rail keeps the foot').toBeInTheDocument()
    expect(screen.getByTestId('sidebar-panel').querySelector('[data-rail="true"]')).not.toBeNull()
  })
```

`web/src/theme/settingsColors.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import settingsCss from '../settings/Settings.module.css?raw'
import { rgbOf } from './contrast'
import { below, darkSheet, lightSheet, themes } from './sheetContrast'

// pinned measures one sheet's ink and surface pairs in both themes, and
// checks every surface it names is opaque. Task 16 adds the reference.
function pinned(name: string, css: string, pairs: [string, string][]) {
  describe(name, () => {
    const { lightLocal, darkLocal } = themes(css)
    it('keeps every ink at 4.5:1 in the light theme', () => {
      expect(below(lightSheet, lightLocal, pairs)).toEqual([])
    })
    it('keeps every ink at 4.5:1 in the dark theme', () => {
      expect(below(darkSheet, darkLocal, pairs)).toEqual([])
    })
    it('paints opaque surfaces only', () => {
      for (const [, surface] of pairs) {
        expect(() => rgbOf(lightLocal.get(surface) ?? surface, lightSheet)).not.toThrow()
        expect(() => rgbOf(darkLocal.get(surface) ?? surface, darkSheet)).not.toThrow()
      }
    })
  })
}

pinned('the settings dialog', settingsCss, [
  ['settings-fg', 'settings-surface'],
  ['settings-secondary-fg', 'settings-surface'],
  ['settings-muted-fg', 'settings-surface'],
  ['settings-fg', 'settings-nav-active-bg'],
  ['settings-fg', 'settings-hover-bg'],
  ['settings-fg', 'settings-button-bg'],
  ['settings-error-fg', 'settings-surface'],
  ['settings-fg', 'settings-trigger-surface'],
])
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/settings src/interactions/Modal.test.tsx src/layout/AppFrame.test.tsx src/theme/settingsColors.test.ts; cd ..`
Expected: FAIL with `Failed to resolve import "./SettingsHost"`,
`"./SettingsTrigger"` and `"../settings/Settings.module.css?raw"`; the
Modal and AppFrame cases fail on the missing `wide` class and `foot`.

- [ ] **Step 3: Give the Modal a wide size and the frame a foot**

In `web/src/interactions/Modal.tsx`, add `import { clsx } from 'clsx'`,
add to `ModalProps`:

```ts
  // wide is the settings size: a large panel whose own sheet lays out
  // its inside, with no padding of the Modal's.
  wide?: boolean
```

take it in the signature (`{ labelledBy, describedBy, busy = false, wide = false, onEscape, children }`)
and change the dialog's class to `className={clsx(styles.dialog, wide && styles.wide)}`.

In `web/src/interactions/Modal.module.css`, add after `.dialog`:

```css
.wide {
  width: min(824px, 100%);
  height: min(800px, calc(100dvh - 48px));
  max-height: none;
  padding: 0;
  overflow: hidden;
}

@media (max-width: 767px) {
  .wide {
    width: 100%;
    height: 100%;
    border-radius: 0;
  }
}
```

In `web/src/layout/AppFrame.tsx`, add to `AppFrameProps`:

```ts
  // foot is the sidebar's last row: the settings trigger. It shows in the
  // rail too, so settings stay one press away with the sidebar collapsed.
  foot?: ReactNode
```

take `foot` in the signature, and after `{sidebarHidden ? null : sidebar}`
add:

```tsx
            {foot === undefined ? null : (
              <div className={styles.foot} data-rail={collapsed && !narrow ? 'true' : 'false'}>
                {foot}
              </div>
            )}
```

In `web/src/layout/AppFrame.module.css`, add after `.collapse`:

```css
/* The sidebar's foot sits under the session list, at the bottom of the
 * column in both the full sidebar and the rail. */
.foot {
  flex: none;
  margin-top: auto;
  padding: 4px 8px 8px;
  border-top: 1px solid var(--dsw-alias-border-l2);
}

.foot[data-rail='true'] {
  padding: 8px 0;
  border-top: 0;
}
```

- [ ] **Step 4: Write the lifted sheet, the trigger, the host and the dialog**

`web/src/settings/Settings.module.css`:

```css
/* Adapted from DeepSeek Harness
 * packages/client/ui-settings-general/src/client/SettingsRoot.module.css
 * and the .setting rows of
 * packages/client/ui-shortcuts/src/client/Reference.module.css at
 * 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT; see
 * web/THIRD_PARTY_NOTICES.md). Kept: the sidebar-foot trigger row and its
 * 36px rail box, the 212px rail and options grid with the title and header
 * sharing the first row, the 40px nav cells and their selected fill, the
 * 28px close control, the scrolling options column, the narrow layout's
 * horizontal strip, and the 60px setting rows with their title,
 * description and button. Changed: the mask and the overlay are the
 * shared Modal's (wide size); no notice row, connection pill, desktop
 * update or onboarding seats; no icon set; every ink is a local property
 * on the Modal's opaque surface, pinned by theme/settingsColors.test.ts;
 * hover fills are opaque. */
.trigger {
  --settings-trigger-surface: var(--dsw-alias-bg-layer-1);
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 36px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 14px;
  cursor: pointer;
}

@media (hover: hover) {
  .trigger:hover {
    background: var(--dsw-alias-markdown-tag);
  }
}

.trigger:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: -2px;
}

[data-rail='true'] .trigger {
  justify-content: center;
  width: 36px;
  margin: 0 auto;
  padding: 0;
}

[data-rail='true'] .triggerLabel {
  display: none;
}

.panel {
  --settings-surface: var(--dsw-alias-bg-layer-1);
  --settings-fg: var(--dsw-alias-label-primary);
  --settings-secondary-fg: var(--dsw-alias-label-secondary);
  --settings-muted-fg: var(--dsw-alias-label-tertiary);
  --settings-nav-active-bg: var(--dsw-specific-sidebar-nav-item-active);
  --settings-hover-bg: var(--dsw-alias-markdown-tag);
  --settings-button-bg: var(--dsw-alias-bg-module-platform);
  --settings-rule: var(--dsw-alias-border-l2);
  --settings-error-fg: color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-900));
  display: grid;
  grid-template-columns: 212px minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  grid-template-areas:
    'title header'
    'nav options';
  height: 100%;
  color: var(--settings-fg);
  background: var(--settings-surface);
}

[data-ds-theme='dark'] .panel {
  --settings-surface: var(--dsw-alias-bg-layer-2);
  --settings-hover-bg: var(--dsw-alias-bg-layer-1);
  --settings-error-fg: color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-100));
}

.navTitle {
  grid-area: title;
  margin: 0;
  padding: 22px 12px 8px 24px;
  font-size: 16px;
  font-weight: 500;
  line-height: 24px;
}

.navTitle:focus {
  outline: none;
}

.nav {
  grid-area: nav;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  padding: 10px 12px 0;
}

.navList {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 0;
  overflow-y: auto;
}

.navCell {
  display: flex;
  align-items: center;
  height: 40px;
  padding: 9px 16px 9px 12px;
  box-sizing: border-box;
  border: 0;
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--settings-fg);
  font: inherit;
  font-size: 14px;
  line-height: 22px;
  text-align: left;
  cursor: pointer;
}

@media (hover: hover) {
  .navCell:hover {
    background: var(--settings-hover-bg);
  }
}

.navCell[aria-current='page'] {
  background: var(--settings-nav-active-bg);
}

.navCell:focus-visible,
.close:focus-visible,
.button:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: -2px;
}

.header {
  grid-area: header;
  display: flex;
  align-items: flex-start;
  justify-content: flex-end;
  height: 54px;
  padding: 20px 14px 8px 10px;
  box-sizing: border-box;
}

.close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--settings-fg);
  font: inherit;
  cursor: pointer;
}

@media (hover: hover) {
  .close:hover {
    background: var(--settings-hover-bg);
  }
}

.options {
  grid-area: options;
  min-width: 0;
  min-height: 0;
  padding: 0 24px 24px;
  overflow-y: auto;
}

.options:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: -2px;
}

.sectionTitle {
  margin: 0 0 4px;
  font-size: 15px;
  font-weight: 500;
  line-height: 24px;
}

.group + .group {
  margin-top: 20px;
}

.groupTitle {
  margin: 0;
  color: var(--settings-muted-fg);
  font-size: 12px;
  font-weight: 500;
  line-height: 18px;
}

.setting {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  box-sizing: border-box;
  min-height: 60px;
  padding: 16px 0;
  border-bottom: 0.5px solid var(--settings-rule);
}

.settingText {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  padding-right: 24px;
}

.settingTitle {
  font-size: 14px;
  line-height: 22px;
  overflow-wrap: anywhere;
}

.settingDescription {
  margin: 0;
  color: var(--settings-muted-fg);
  font-size: 12px;
  line-height: 18px;
  overflow-wrap: anywhere;
}

.settingError {
  margin: 0;
  color: var(--settings-error-fg);
  font-size: 12px;
  line-height: 18px;
  overflow-wrap: anywhere;
}

.controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.button {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  height: 32px;
  min-width: 72px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--dsw-radius-md);
  background: var(--settings-button-bg);
  color: var(--settings-fg);
  font: inherit;
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
}

.button[aria-disabled='true'] {
  cursor: default;
  opacity: 0.6;
}

.select,
.number {
  height: 32px;
  padding: 0 8px;
  border: 1px solid var(--settings-rule);
  border-radius: var(--dsw-radius-sm);
  background: var(--settings-surface);
  color: var(--settings-fg);
  font: inherit;
  font-size: 13px;
}

.number {
  width: 72px;
}

.note {
  margin: 12px 0;
  color: var(--settings-muted-fg);
  font-size: 13px;
}

@media (max-width: 767px) {
  .panel {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-rows: auto auto minmax(0, 1fr);
    grid-template-areas:
      'title header'
      'nav nav'
      'options options';
  }

  .navTitle {
    padding: 22px 0 0 16px;
  }

  .header {
    height: auto;
    padding: 20px 16px 0 10px;
  }

  .nav {
    padding: 0;
  }

  .navList {
    flex-direction: row;
    padding: 12px 16px 14px;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
  }

  .navCell {
    flex: 1 0 auto;
    justify-content: center;
    min-width: 108px;
    padding: 0 14px;
  }

  .options {
    padding: 0 16px 24px;
  }
}
```

`web/src/settings/SettingsTrigger.tsx`:

```tsx
import { useSyncExternalStore } from 'react'

import { useSettings } from './launcher'
import styles from './Settings.module.css'

// SettingsTrigger is the sidebar foot's row that opens Settings. In the
// rail it is a 36px icon with the same name.
export default function SettingsTrigger() {
  const launcher = useSettings()
  const open = useSyncExternalStore(launcher.subscribe, () => launcher.get() !== null)
  return (
    <button
      type="button"
      className={styles.trigger}
      aria-label="Settings"
      aria-haspopup="dialog"
      aria-expanded={open}
      data-settings-trigger=""
      onClick={() => launcher.open()}
    >
      <span aria-hidden="true">⚙</span>
      <span className={styles.triggerLabel} aria-hidden="true">
        Settings
      </span>
    </button>
  )
}
```

`web/src/settings/SettingsHost.tsx`:

```tsx
import { Component, Suspense, lazy, useId, type ReactNode } from 'react'

import Modal from '../interactions/Modal'
import type { SettingsRequest } from './launcher'
import type { SettingsSectionDef } from './sections'
import type { SettingsServices } from './services'
import styles from './Settings.module.css'

// The dialog's inside is a chunk of its own; the Modal around it is first
// paint, so the shell goes inert and the opener is recorded in the commit
// that opens it, before the chunk has loaded.
const SettingsDialog = lazy(() => import('./SettingsDialog'))

class DialogBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (this.state.failed) {
      return <p className={styles.note}>Settings could not load. Reload the page to try again.</p>
    }
    return this.props.children
  }
}

export interface SettingsHostProps {
  services: SettingsServices
  request: SettingsRequest
  // sections replaces the rail in a test.
  sections?: readonly SettingsSectionDef[]
}

export default function SettingsHost({ services, request, sections }: SettingsHostProps) {
  const titleId = useId()
  return (
    <Modal labelledBy={titleId} wide onEscape={() => services.launcher.close()}>
      <div className={styles.panel}>
        <h2 id={titleId} className={styles.navTitle} tabIndex={-1}>
          Settings
        </h2>
        <DialogBoundary>
          <Suspense fallback={<p className={styles.note}>Loading settings…</p>}>
            <SettingsDialog services={services} request={request} sections={sections} />
          </Suspense>
        </DialogBoundary>
      </div>
    </Modal>
  )
}
```

`web/src/settings/Section.tsx`:

```tsx
import { useId, type ReactNode } from 'react'

import styles from './Settings.module.css'

export interface SettingRowProps {
  title: string
  description?: ReactNode
  // error is the row's refusal, plain text under its description.
  error?: string | null
  children?: ReactNode
}

// SettingRow is one line of a section: its title and description on the
// start side, its controls on the end side.
export function SettingRow({ title, description, error = null, children }: SettingRowProps) {
  const titleId = useId()
  return (
    <div className={styles.setting} role="group" aria-labelledby={titleId}>
      <div className={styles.settingText}>
        <span id={titleId} className={styles.settingTitle}>
          {title}
        </span>
        {description === undefined ? null : <p className={styles.settingDescription}>{description}</p>}
        {error === null ? null : <p className={styles.settingError}>{error}</p>}
      </div>
      {children === undefined ? null : <div className={styles.controls}>{children}</div>}
    </div>
  )
}

// SettingsGroup is a titled run of rows inside a section.
export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  const titleId = useId()
  return (
    <section className={styles.group} aria-labelledby={titleId}>
      <h4 id={titleId} className={styles.groupTitle}>
        {title}
      </h4>
      {children}
    </section>
  )
}
```

`web/src/settings/SettingsDialog.tsx`:

```tsx
import { useEffect, useId, useRef } from 'react'

import type { SettingsRequest } from './launcher'
import { settingsSections, type SettingsSectionDef } from './sections'
import type { SettingsServices } from './services'
import styles from './Settings.module.css'

// settingsMarker is the budget check's marker for this lazy chunk.
export const settingsMarker = 'crush-lazy:settings'

export interface SettingsDialogProps {
  services: SettingsServices
  request: SettingsRequest
  sections?: readonly SettingsSectionDef[]
}

// SettingsDialog is the inside of the settings Modal: the rail, the close
// control and the active section. The section on screen is the
// launcher's, so a toast action or the shortcuts key can open it on one.
export default function SettingsDialog({ services, request, sections = settingsSections }: SettingsDialogProps) {
  const active = sections.find((section) => section.id === request.section) ?? sections[0]
  const activeCell = useRef<HTMLButtonElement>(null)
  const sectionTitleId = useId()
  // A chunk already loaded mounts with the Modal, which focuses the cell
  // marked data-autofocus. A first open loads it after the Modal focused
  // its own root: once the rail exists, the active cell takes the focus,
  // once (StrictMode's second run finds the focus already moved).
  useEffect(() => {
    const dialog = activeCell.current?.closest<HTMLElement>('[role="dialog"]')
    if (dialog !== null && dialog !== undefined && document.activeElement === dialog) {
      activeCell.current?.focus()
    }
  }, [])
  if (active === undefined) {
    return <p className={styles.note} data-marker={settingsMarker}>Nothing to set yet.</p>
  }
  const Body = active.Body
  return (
    <>
      <nav className={styles.nav} aria-label="Settings sections" data-marker={settingsMarker}>
        <div className={styles.navList}>
          {sections.map((section) => (
            <button
              key={section.id}
              ref={section.id === active.id ? activeCell : undefined}
              data-autofocus={section.id === active.id ? '' : undefined}
              type="button"
              className={styles.navCell}
              aria-current={section.id === active.id ? 'page' : undefined}
              onClick={() => services.launcher.select(section.id)}
            >
              {section.label}
            </button>
          ))}
        </div>
      </nav>
      <div className={styles.header}>
        <button type="button" className={styles.close} aria-label="Close settings" onClick={() => services.launcher.close()}>
          <span aria-hidden="true">✕</span>
        </button>
      </div>
      <section className={styles.options} aria-labelledby={sectionTitleId} tabIndex={-1}>
        <h3 id={sectionTitleId} className={styles.sectionTitle}>
          {active.label}
        </h3>
        <Body services={services} />
      </section>
    </>
  )
}
```

- [ ] **Step 5: Wire the shell**

In `web/src/App.tsx`, add the imports:

```ts
import { createSettingsApi } from './settings/api'
import { SettingsContext, createSettingsLauncher } from './settings/launcher'
import SettingsHost from './settings/SettingsHost'
import type { SettingsServices } from './settings/services'
import SettingsTrigger from './settings/SettingsTrigger'
```

In `Shell`, after the sign-in launcher lines:

```ts
  const [settingsLauncher] = useState(createSettingsLauncher)
  const settingsRequest = useSyncExternalStore(settingsLauncher.subscribe, settingsLauncher.get)
  const settingsApi = useMemo(() => createSettingsApi(client), [client])
  const settings = useMemo<SettingsServices>(
    () => ({ api: settingsApi, store, launcher: settingsLauncher, signIn: launcher, storage, toasts }),
    [launcher, settingsApi, settingsLauncher, storage, store, toasts],
  )
```

change `const modal = securePrompt !== null || signInRequest !== null` to:

```ts
  const modal = securePrompt !== null || signInRequest !== null || settingsRequest !== null
```

and add after `const signInInert = …`:

```ts
  // Settings sits under a sign-in it opened and under a secure prompt.
  const settingsInert = securePrompt !== null || signInRequest !== null ? { inert: '' } : {}
```

Wrap the existing `<SignInContext.Provider value={launcher}>` children in
`<SettingsContext.Provider value={settingsLauncher}>…</SettingsContext.Provider>`,
pass `foot={<SettingsTrigger />}` to `AppFrame`, and render, after
`<SignInWatch store={store} />` and before the sign-in dialog block:

```tsx
      {settingsRequest !== null ? (
        <div {...settingsInert}>
          <SettingsHost key={settingsRequest.id} services={settings} request={settingsRequest} />
        </div>
      ) : null}
```

In `web/scripts/budget.mjs`, add to `lazyMarkers`:

```js
  { name: 'Settings', text: 'crush-lazy:settings' },
```

In `web/THIRD_PARTY_NOTICES.md`, add after the jobs entry:

```markdown
- `web/src/settings/Settings.module.css`
  (`packages/client/ui-settings-general/src/client/SettingsRoot.module.css`
  and the setting rows of
  `packages/client/ui-shortcuts/src/client/Reference.module.css`).
```

- [ ] **Step 6: Run the tests and the type check**

Run: `cd web && npm run typecheck && npx vitest run src/settings src/interactions src/layout src/theme src/App.test.tsx; cd ..`
Expected: PASS. A dark nav fill the colour test reports equal to the
surface is a fail of intent, not of contrast: `--settings-nav-active-bg`
is the sidebar's own selected fill (bluish-750 in dark, bluish-100 in
light), distinct from both surfaces.

- [ ] **Step 7: Rebuild, check the budget and commit**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: every test passes; `Settings: lazy (…)` among seven markers;
first paint up by the host, the trigger, the launcher and the API client
only (under 3 KiB), which this task is the first to reach.

```bash
git add web/src/settings web/src/theme/settingsColors.test.ts web/src/interactions/Modal.tsx web/src/interactions/Modal.module.css web/src/interactions/Modal.test.tsx web/src/layout/AppFrame.tsx web/src/layout/AppFrame.module.css web/src/layout/AppFrame.test.tsx web/src/App.tsx web/scripts/budget.mjs web/THIRD_PARTY_NOTICES.md internal/web/dist
git commit -m "feat(web): add the settings dialog and its sidebar trigger"
```

---
## Task 12: General settings (theme, font sizes, saved drafts)

Settings > General holds what the browser keeps for itself (spec
"Browser-side state"): the theme (light, dark or system), the three font
sizes DSH offers (text, code and terminal, defaults 14, 11 and 13), and a
**Clear saved drafts** control, which closes the M3 limitation "no
clear-drafts control until M6". The theme select still sits in the
banner until Task 17 removes it, so this task first lifts the preference
out of `AppFrame` into a small shared store both read. The font sizes ride
the root's custom properties through `style.setProperty`, so the CSP sees
no style attribute; `main.tsx` paints the saved sizes before React
renders, the way it already paints the theme, so a saved size never
jumps on the first frame (Ruling R11); the terminal size, declared since
M1 and never used, now sizes the terminal card.

**Files:**
- Create: `web/src/theme/preference.ts`, `web/src/theme/preference.test.ts`
- Create: `web/src/theme/fonts.ts`, `web/src/theme/fonts.test.ts`
- Create: `web/src/settings/GeneralSection.tsx`,
  `web/src/settings/GeneralSection.test.tsx`
- Modify: `web/src/layout/AppFrame.tsx` (`AppFrameProps.theme`, the
  preference state), `web/src/layout/AppFrame.test.tsx`
- Modify: `web/src/composer/drafts.ts` (`clearDrafts`),
  `web/src/composer/drafts.test.ts`
- Modify: `web/src/tools/Terminal.module.css` (`.terminal`)
- Modify: `web/src/settings/services.ts`, `web/src/settings/testing.ts`,
  `web/src/settings/sections.ts`
- Modify: `web/src/App.tsx` (`Shell`)
- Modify: `web/src/main.tsx` (the sizes painted before render)

**Interfaces:**
- Consumes: `readPreference`, `writePreference`, `resolveTheme`,
  `applyTheme`, `ThemePreference` (`theme/theme.ts`); `draftsKey`
  (`composer/drafts.ts`); `createStore`, `useStore`; `useTwoPress`
  (Task 8); `SettingsSectionDef`, `settingsServices` (Task 10);
  `SettingRow`, `SettingsGroup` (Task 11); `setMediaQueryMatches` (`test/mediaQueries.ts`).
- Produces (TS):
  - `theme/preference.ts`: `interface ThemeStore { get(): ThemePreference; set(preference: ThemePreference): void; subscribe(listener: () => void): () => void }`,
    `createThemeStore(storage: Storage | undefined): ThemeStore`,
    `usePaintTheme(store: ThemeStore): ThemePreference`.
  - `theme/fonts.ts`: `interface FontSizes { text: number; code: number; terminal: number }`,
    `fontsKey = 'crush.fonts'`, `defaultFonts`, `fontRanges: Record<keyof FontSizes, [number, number]>`,
    `clampFonts(value: unknown): FontSizes`, `readFonts(storage: Storage): FontSizes`,
    `applyFonts(root: HTMLElement, sizes: FontSizes): void`,
    `interface FontStore extends Store<FontSizes> { change(key: keyof FontSizes, size: number): void; reset(): void }`,
    `createFontStore(storage: Storage): FontStore`, `useApplyFonts(store: FontStore): void`.
  - `composer/drafts.ts`: `clearDrafts(storage: Storage): boolean`.
  - `SettingsServices` gains `theme: ThemeStore` and `fonts: FontStore`.
  - `AppFrame`'s new optional prop `theme?: ThemeStore`.
  - `settings/GeneralSection.tsx`: `generalSection: SettingsSectionDef`.

- [ ] **Step 1: Write the failing theme and font tests**

`web/src/theme/preference.test.ts`:

```tsx
import { act, render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { memoryStorage } from '../app/storage'
import { setMediaQueryMatches } from '../test/mediaQueries'
import { createThemeStore, usePaintTheme, type ThemeStore } from './preference'

function Painter({ store }: { store: ThemeStore }) {
  usePaintTheme(store)
  return null
}

describe('createThemeStore', () => {
  it('reads the stored preference and writes a new one', () => {
    const storage = memoryStorage({ 'crush.theme': 'dark' })
    const store = createThemeStore(storage)
    expect(store.get()).toBe('dark')
    let heard = 0
    store.subscribe(() => {
      heard += 1
    })
    store.set('light')
    expect(store.get()).toBe('light')
    expect(storage.getItem('crush.theme')).toBe('light')
    expect(heard).toBe(1)
    store.set('light')
    expect(heard, 'the same preference changes nothing').toBe(1)
  })

  it('reads a corrupt or missing preference as system', () => {
    expect(createThemeStore(memoryStorage({ 'crush.theme': 'neon' })).get()).toBe('system')
    expect(createThemeStore(undefined).get()).toBe('system')
  })

  it('keeps a preference a blocked storage refused, for the page', () => {
    const blocked = { ...memoryStorage(), setItem: () => { throw new Error('blocked') } } as Storage
    const store = createThemeStore(blocked)
    store.set('dark')
    expect(store.get()).toBe('dark')
  })
})

describe('usePaintTheme', () => {
  it('paints the preference and follows the system while it is system', () => {
    const store = createThemeStore(memoryStorage())
    setMediaQueryMatches('(prefers-color-scheme: dark)', false)
    render(<Painter store={store} />)
    expect(document.documentElement.dataset.dsTheme).toBe('light')
    act(() => setMediaQueryMatches('(prefers-color-scheme: dark)', true))
    expect(document.documentElement.dataset.dsTheme).toBe('dark')
    act(() => store.set('light'))
    expect(document.documentElement.dataset.dsTheme).toBe('light')
    act(() => setMediaQueryMatches('(prefers-color-scheme: dark)', false))
    act(() => setMediaQueryMatches('(prefers-color-scheme: dark)', true))
    expect(document.documentElement.dataset.dsTheme, 'an explicit preference ignores the system').toBe('light')
  })
})
```

`web/src/theme/fonts.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import { memoryStorage } from '../app/storage'
import { applyFonts, clampFonts, createFontStore, defaultFonts, fontsKey, readFonts } from './fonts'

describe('the font sizes', () => {
  it('default to DSH’s 14, 11 and 13', () => {
    expect(readFonts(memoryStorage())).toEqual({ text: 14, code: 11, terminal: 13 })
  })

  it('read a corrupt, foreign or hand-edited value as the defaults or the nearest size', () => {
    expect(readFonts(memoryStorage({ [fontsKey]: '{not json' }))).toEqual(defaultFonts)
    expect(readFonts(memoryStorage({ [fontsKey]: '"big"' }))).toEqual(defaultFonts)
    expect(readFonts(memoryStorage({ [fontsKey]: '{"text":99,"code":"x","terminal":12.6}' }))).toEqual({
      text: 20,
      code: 11,
      terminal: 13,
    })
    expect(clampFonts({ text: 1 })).toEqual({ text: 12, code: 11, terminal: 13 })
  })

  it('reads a storage that throws as the defaults', () => {
    const blocked = { ...memoryStorage(), getItem: () => { throw new Error('blocked') } } as Storage
    expect(readFonts(blocked)).toEqual(defaultFonts)
  })

  it('apply as custom properties on the root', () => {
    const root = document.createElement('div')
    applyFonts(root, { text: 16, code: 12, terminal: 14 })
    expect(root.style.getPropertyValue('--crush-font-size-text')).toBe('16px')
    expect(root.style.getPropertyValue('--crush-font-size-code')).toBe('12px')
    expect(root.style.getPropertyValue('--crush-font-size-terminal')).toBe('14px')
    expect(root.getAttribute('style')).not.toContain('color')
  })

  it('save each change and a reset', () => {
    const storage = memoryStorage()
    const fonts = createFontStore(storage)
    fonts.change('text', 17)
    expect(fonts.get().text).toBe(17)
    expect(JSON.parse(storage.getItem(fontsKey) ?? '{}')).toEqual({ text: 17, code: 11, terminal: 13 })
    fonts.change('code', 40)
    expect(fonts.get().code, 'a change clamps to its range').toBe(16)
    fonts.reset()
    expect(fonts.get()).toEqual(defaultFonts)
    expect(storage.getItem(fontsKey)).toBeNull()
  })
})
```

In `web/src/composer/drafts.test.ts`, add (with `clearDrafts` and
`draftsKey` in the import from `./drafts`):

```ts
describe('clearDrafts', () => {
  it('removes every saved draft and nothing else', () => {
    const storage = memoryStorage({ [draftsKey]: '{"s1":{"text":"hi"}}', 'crush.theme': 'dark' })
    expect(clearDrafts(storage)).toBe(true)
    expect(storage.getItem(draftsKey)).toBeNull()
    expect(storage.getItem('crush.theme')).toBe('dark')
  })

  it('answers false when the storage refuses', () => {
    const blocked = { ...memoryStorage(), removeItem: () => { throw new Error('blocked') } } as Storage
    expect(clearDrafts(blocked)).toBe(false)
  })
})
```

- [ ] **Step 2: Write the failing section test**

`web/src/settings/GeneralSection.test.tsx`:

```tsx
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { memoryStorage } from '../app/storage'
import { draftsKey } from '../composer/drafts'
import { fontsKey } from '../theme/fonts'
import { generalSection } from './GeneralSection'
import { settingsServices } from './testing'

const General = generalSection.Body

afterEach(() => vi.useRealTimers())

describe('General settings', () => {
  it('switches the theme', async () => {
    const services = settingsServices()
    render(<General services={services} />)
    const group = screen.getByRole('radiogroup', { name: 'Theme' })
    expect(screen.getByRole('radio', { name: 'System' })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: 'Dark' }))
    expect(services.theme.get()).toBe('dark')
    expect(services.storage.getItem('crush.theme')).toBe('dark')
    expect(group).toBeInTheDocument()
  })

  it('changes and resets the font sizes', async () => {
    const services = settingsServices()
    render(<General services={services} />)
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Text size' }), '16')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Terminal size' }), '15')
    expect(services.fonts.get()).toEqual({ text: 16, code: 11, terminal: 15 })
    expect(services.storage.getItem(fontsKey)).not.toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Reset sizes' }))
    expect(services.fonts.get()).toEqual({ text: 14, code: 11, terminal: 13 })
    expect(screen.getByRole('combobox', { name: 'Code size' })).toHaveValue('11')
  })

  it('clears the saved drafts on the second press', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const services = settingsServices({ storage: memoryStorage({ [draftsKey]: '{"s1":{"text":"hi"}}' }) })
    render(<General services={services} />)
    await user.click(screen.getByRole('button', { name: 'Clear saved drafts' }))
    expect(services.storage.getItem(draftsKey), 'the first press only arms').not.toBeNull()
    expect(screen.getByRole('button', { name: 'Confirm clearing every saved draft' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Confirm clearing every saved draft' }))
    expect(services.storage.getItem(draftsKey)).toBeNull()
    expect(services.toasts.get().map((toast) => toast.text)).toEqual(['Saved drafts cleared.'])
  })
})
```

- [ ] **Step 3: Run them to verify they fail**

Run: `cd web && npx vitest run src/theme/preference.test.ts src/theme/fonts.test.ts src/composer/drafts.test.ts src/settings/GeneralSection.test.tsx; cd ..`
Expected: FAIL with `Failed to resolve import "./preference"`,
`"./fonts"` and `"./GeneralSection"`, and `clearDrafts` is not exported.

- [ ] **Step 4: Write the theme store and the fonts**

`web/src/theme/preference.ts`:

```ts
import { useEffect, useSyncExternalStore } from 'react'

import { applyTheme, readPreference, resolveTheme, writePreference, type ThemePreference } from './theme'

const darkQuery = '(prefers-color-scheme: dark)'

// ThemeStore is the tab's one theme preference: Settings writes it and the
// frame paints it.
export interface ThemeStore {
  get(): ThemePreference
  set(preference: ThemePreference): void
  subscribe(listener: () => void): () => void
}

// createThemeStore reads the stored preference once. A storage that is
// missing or refuses keeps the preference for the page.
export function createThemeStore(storage: Storage | undefined): ThemeStore {
  let current: ThemePreference = storage === undefined ? 'system' : readPreference(storage)
  const listeners = new Set<() => void>()
  return {
    get: () => current,
    set: (preference) => {
      if (preference === current) {
        return
      }
      current = preference
      if (storage !== undefined) {
        try {
          writePreference(preference, storage)
        } catch {
          // A blocked storage keeps the preference for the page only.
        }
      }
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

// usePaintTheme paints the preference on the root, and while it is system
// follows the operating system; the listener comes off with the effect.
export function usePaintTheme(store: ThemeStore): ThemePreference {
  const preference = useSyncExternalStore(store.subscribe, store.get)
  useEffect(() => {
    const media = window.matchMedia(darkQuery)
    const paint = () => applyTheme(document.documentElement, resolveTheme(preference, media.matches))
    paint()
    const onChange = () => {
      if (preference === 'system') {
        paint()
      }
    }
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [preference])
  return preference
}
```

`web/src/theme/fonts.ts`:

```ts
import { useEffect } from 'react'
import { z } from 'zod'

import '../api/wire'
import { createStore, useStore, type Store } from '../store/store'

export interface FontSizes {
  text: number
  code: number
  terminal: number
}

export const fontsKey = 'crush.fonts'

// defaultFonts are DSH's: 14 px text, 11 px code, 13 px terminal.
export const defaultFonts: FontSizes = { text: 14, code: 11, terminal: 13 }

export const fontRanges: Record<keyof FontSizes, [number, number]> = {
  text: [12, 20],
  code: [10, 16],
  terminal: [10, 18],
}

const keys = Object.keys(defaultFonts) as (keyof FontSizes)[]

// clampFonts reads any value as sizes: each key a whole pixel size in its
// range, and the default for a key that is missing or not a number.
export function clampFonts(value: unknown): FontSizes {
  const record = z.record(z.string(), z.unknown()).safeParse(value)
  const out = { ...defaultFonts }
  if (!record.success) {
    return out
  }
  for (const key of keys) {
    const size = record.data[key]
    if (typeof size === 'number' && Number.isFinite(size)) {
      const [low, high] = fontRanges[key]
      out[key] = Math.min(high, Math.max(low, Math.round(size)))
    }
  }
  return out
}

export function readFonts(storage: Storage): FontSizes {
  try {
    const raw = storage.getItem(fontsKey)
    return raw === null ? { ...defaultFonts } : clampFonts(JSON.parse(raw))
  } catch {
    return { ...defaultFonts }
  }
}

const properties: Record<keyof FontSizes, string> = {
  text: '--crush-font-size-text',
  code: '--crush-font-size-code',
  terminal: '--crush-font-size-terminal',
}

// applyFonts sets the sizes as the root's custom properties: CSSOM, not a
// style attribute, so the page CSP holds.
export function applyFonts(root: HTMLElement, sizes: FontSizes): void {
  for (const key of keys) {
    root.style.setProperty(properties[key], `${sizes[key]}px`)
  }
}

export interface FontStore extends Store<FontSizes> {
  change(key: keyof FontSizes, size: number): void
  reset(): void
}

export function createFontStore(storage: Storage): FontStore {
  const store = createStore<FontSizes>(readFonts(storage))
  const save = (sizes: FontSizes | null) => {
    try {
      if (sizes === null) {
        storage.removeItem(fontsKey)
      } else {
        storage.setItem(fontsKey, JSON.stringify(sizes))
      }
    } catch {
      // A blocked storage keeps the sizes for the page only.
    }
  }
  return Object.assign(store, {
    change: (key: keyof FontSizes, size: number) => {
      const next = clampFonts({ ...store.get(), [key]: size })
      store.set(next)
      save(next)
    },
    reset: () => {
      store.set({ ...defaultFonts })
      save(null)
    },
  })
}

// useApplyFonts keeps the root's sizes in step with the store.
export function useApplyFonts(store: FontStore): void {
  const sizes = useStore(store, (state) => state)
  useEffect(() => applyFonts(document.documentElement, sizes), [sizes])
}
```

In `web/src/composer/drafts.ts`, add after `pruneDrafts`:

```ts
// clearDrafts forgets every saved draft, Settings' "Clear saved drafts".
// The draft in an open composer stays on screen until it is sent or
// cleared, and saves again on its next edit.
export function clearDrafts(storage: Storage): boolean {
  try {
    storage.removeItem(draftsKey)
    return true
  } catch {
    return false
  }
}
```

In `web/src/tools/Terminal.module.css`, `.terminal`, change
`font-size: var(--crush-font-size-code);` to:

```css
  font-size: var(--crush-font-size-terminal);
```

- [ ] **Step 5: Move the frame onto the theme store**

In `web/src/layout/AppFrame.tsx`, drop the `applyTheme`, `readPreference`,
`resolveTheme` and `writePreference` imports and the `storedPreference`,
`rememberPreference` functions, add:

```ts
import { createThemeStore, usePaintTheme, type ThemeStore } from '../theme/preference'
import type { ThemePreference } from '../theme/theme'
```

add to `AppFrameProps`:

```ts
  // theme is the tab's preference store, shared with Settings. Without one
  // the frame keeps its own over storage, as in a unit test.
  theme?: ThemeStore
```

take `theme` in the signature, and replace the
`const [preference, setPreference] = useState<ThemePreference>(…)` line
and the theme `useEffect` that follows the breakpoint effect with:

```ts
  const [ownTheme] = useState(() => createThemeStore(store))
  const themeStore = theme ?? ownTheme
  const preference = usePaintTheme(themeStore)
```

and `choosePreference` with:

```ts
  const choosePreference = (event: ChangeEvent<HTMLSelectElement>) => {
    themeStore.set(event.target.value as ThemePreference)
  }
```

The `darkQuery` constant goes with the effect. The existing AppFrame
theme tests keep passing unchanged: they drive the banner's select and
the stored preference.

- [ ] **Step 6: Write the section and register it**

`web/src/settings/GeneralSection.tsx`:

```tsx
import { useEffect, useRef, useSyncExternalStore } from 'react'

import { clearDrafts } from '../composer/drafts'
import { useTwoPress } from '../panel/twoPress'
import { useStore } from '../store/store'
import { fontRanges, type FontSizes } from '../theme/fonts'
import type { ThemePreference } from '../theme/theme'
import { SettingRow, SettingsGroup } from './Section'
import type { SettingsSectionDef, SettingsSectionProps } from './sections'
import styles from './Settings.module.css'

const themes: [ThemePreference, string][] = [
  ['light', 'Light'],
  ['dark', 'Dark'],
  ['system', 'System'],
]

const sizes: [keyof FontSizes, string][] = [
  ['text', 'Text size'],
  ['code', 'Code size'],
  ['terminal', 'Terminal size'],
]

function range([low, high]: [number, number]): number[] {
  return Array.from({ length: high - low + 1 }, (_, index) => low + index)
}

function GeneralBody({ services }: SettingsSectionProps) {
  const preference = useSyncExternalStore(services.theme.subscribe, services.theme.get)
  const fonts = useStore(services.fonts, (state) => state)
  const clear = useTwoPress()
  const clearButton = useRef<HTMLButtonElement>(null)
  // The armed button changes its name: the focus stays on it.
  useEffect(() => {
    if (clear.state === 'armed') {
      clearButton.current?.focus()
    }
  }, [clear.state])
  return (
    <>
      <SettingsGroup title="Appearance">
        <SettingRow title="Theme" description="Light, dark, or the operating system's choice.">
          <div role="radiogroup" aria-label="Theme" className={styles.controls}>
            {themes.map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="crush-theme"
                  value={value}
                  checked={preference === value}
                  onChange={() => services.theme.set(value)}
                />{' '}
                {label}
              </label>
            ))}
          </div>
        </SettingRow>
        {sizes.map(([key, label]) => (
          <SettingRow key={key} title={label} description={`${fontRanges[key][0]} to ${fontRanges[key][1]} px.`}>
            <select
              className={styles.select}
              aria-label={label}
              value={String(fonts[key])}
              onChange={(event) => services.fonts.change(key, Number(event.target.value))}
            >
              {range(fontRanges[key]).map((size) => (
                <option key={size} value={String(size)}>
                  {size} px
                </option>
              ))}
            </select>
          </SettingRow>
        ))}
        <SettingRow title="Default sizes" description="Text 14 px, code 11 px, terminal 13 px.">
          <button type="button" className={styles.button} onClick={() => services.fonts.reset()}>
            Reset sizes
          </button>
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title="This browser">
        <SettingRow
          title="Saved drafts"
          description="Removes every session's unsent draft from this browser. The draft on screen stays until you send or clear it."
        >
          <button
            ref={clearButton}
            type="button"
            className={styles.button}
            aria-label={clear.state === 'armed' ? 'Confirm clearing every saved draft' : 'Clear saved drafts'}
            onClick={() =>
              clear.press(async () => {
                const cleared = clearDrafts(services.storage)
                services.toasts.push(
                  cleared ? 'info' : 'error',
                  cleared ? 'Saved drafts cleared.' : 'This browser refused to clear the drafts.',
                )
              })
            }
          >
            {clear.state === 'armed' ? 'Clear them' : 'Clear saved drafts'}
          </button>
        </SettingRow>
      </SettingsGroup>
    </>
  )
}

export const generalSection: SettingsSectionDef = { id: 'general', label: 'General', Body: GeneralBody }
```

In `web/src/settings/services.ts`, add the imports and two fields:

```ts
import type { FontStore } from '../theme/fonts'
import type { ThemeStore } from '../theme/preference'
```

```ts
  theme: ThemeStore
  fonts: FontStore
```

In `web/src/settings/testing.ts`, add the imports
`import { createFontStore } from '../theme/fonts'` and
`import { createThemeStore } from '../theme/preference'`, and to the
object `settingsServices` returns:

```ts
    theme: createThemeStore(storage),
    fonts: createFontStore(storage),
```

In `web/src/settings/sections.ts`:

```ts
import { generalSection } from './GeneralSection'
```

```ts
export const settingsSections: readonly SettingsSectionDef[] = [generalSection]
```

In `web/src/App.tsx`, add the imports
`import { createFontStore, useApplyFonts } from './theme/fonts'` and
`import { createThemeStore } from './theme/preference'`; in `Shell`, before
the settings services:

```ts
  // The theme and the font sizes are the browser's own: Settings writes
  // them, the frame paints the theme, and the root carries the sizes.
  const [theme] = useState(() => createThemeStore(storage))
  const [fonts] = useState(() => createFontStore(storage))
  useApplyFonts(fonts)
```

add `theme, fonts` to the `settings` services object and its
dependencies, and pass `theme={theme}` to `AppFrame`.

In `web/src/main.tsx`, add the imports
`import { safeStorage } from './app/storage'` and
`import { applyFonts, readFonts } from './theme/fonts'`, and after the
theme's `try … catch` block:

```ts
// The saved font sizes are painted before React renders too, so the first
// frame already has them; useApplyFonts keeps them in step from there.
// readFonts reads a blocked or corrupt value as the defaults.
applyFonts(document.documentElement, readFonts(safeStorage('local')))
```

- [ ] **Step 7: Run the tests and the type check**

Run: `cd web && npm run typecheck && npx vitest run src/theme src/settings src/layout src/composer/drafts.test.ts src/tools src/App.test.tsx; cd ..`
Expected: PASS.

- [ ] **Step 8: Rebuild, check the budget and commit**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: every test passes; seven lazy markers; first paint up by the
two small stores only.

```bash
git add web/src/theme web/src/settings web/src/layout/AppFrame.tsx web/src/layout/AppFrame.test.tsx web/src/composer/drafts.ts web/src/composer/drafts.test.ts web/src/tools/Terminal.module.css web/src/App.tsx web/src/main.tsx internal/web/dist
git commit -m "feat(web): add theme, font sizes and saved drafts to Settings"
```

---
## Task 13: Models and providers settings

Settings > Models and providers switches the main and the small model
(the composer's picker switches only the main one) through `POST
/api/models/select`, and lists every provider the sign-in dialog knows
with whether it is signed in, each with a **Sign in** button that opens
the M4 sign-in dialog on that provider. The dialog stacks over Settings:
App already makes Settings inert while a sign-in stands (Task 11), and
`Modal` hands the focus back to the button that opened it. When the
sign-in closes the section reads both lists again, so a new provider's
models appear without a reload. A refused switch is an error toast in the
gateway's words ("Choose this model in the terminal; it needs a
sign-in", "the agent is busy").

**Files:**
- Create: `web/src/settings/ModelsSection.tsx`,
  `web/src/settings/ModelsSection.test.tsx`
- Modify: `web/src/settings/sections.ts` (`settingsSections`)

**Interfaces:**
- Consumes: `SettingsApi.modelChoices`, `selectModel`, `signInProviders`
  (Task 10), `ModelChoice` (`composer/api.ts`), `SignInTarget`
  (`interactions/api.ts`), `AppStore.applyModel`, `AppState.bootstrap.model`,
  `SignInLauncher.open`, `Modal`, `SettingRow`, `SettingsGroup`,
  `settingsServices`, `fakeSettingsApi`.
- Produces (TS): `settings/ModelsSection.tsx`:
  `modelsSection: SettingsSectionDef`, `choiceKey(provider: string, id: string): string`.

- [ ] **Step 1: Write the failing section test**

`web/src/settings/ModelsSection.test.tsx`:

```tsx
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useSyncExternalStore } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import { bootstrapSchema } from '../api/wire'
import type { ModelChoice } from '../composer/api'
import Modal from '../interactions/Modal'
import { modelsSection } from './ModelsSection'
import type { SettingsServices } from './services'
import { fakeSettingsApi, settingsServices } from './testing'

const Models = modelsSection.Body

const choices: ModelChoice[] = [
  { provider: 'anthropic', provider_name: 'Anthropic', id: 'sonnet', name: 'Claude Sonnet', context_window: 200_000, can_reason: true, effort_levels: [], default_effort: '' },
  { provider: 'anthropic', provider_name: 'Anthropic', id: 'haiku', name: 'Claude Haiku', context_window: 200_000, can_reason: false, effort_levels: [], default_effort: '' },
  { provider: 'openai', provider_name: 'OpenAI', id: 'gpt', name: 'GPT', context_window: 128_000, can_reason: true, effort_levels: [], default_effort: '' },
]

function services(): SettingsServices {
  const api = fakeSettingsApi()
  vi.mocked(api.modelChoices).mockResolvedValue(choices)
  vi.mocked(api.signInProviders).mockResolvedValue([
    { id: 'anthropic', name: 'Anthropic', configured: true, methods: ['api_key'], oauth_kind: '' },
    { id: 'openai', name: 'OpenAI', configured: false, methods: ['oauth', 'api_key'], oauth_kind: 'browser' },
  ])
  const value = settingsServices({ api })
  value.store.applyBootstrap(
    bootstrapSchema.parse({
      version: 't',
      working_dir: '/w',
      current_session_id: '',
      sessions: [],
      model: { id: 'sonnet', name: 'Claude Sonnet', provider: 'anthropic', context_window: 1, agent_ready: true, small: { id: 'haiku', provider: 'anthropic' } },
      agent_ready: true,
      permission_mode: 'normal',
      input_mode: 'code',
      lsp: {},
      mcp: {},
      agent_runs: [],
    }),
  )
  return value
}

describe('Models and providers', () => {
  it('shows the main and small models and switches the main one', async () => {
    const value = services()
    vi.mocked(value.api.selectModel).mockResolvedValue({
      id: 'gpt',
      name: 'GPT',
      provider: 'openai',
      context_window: 1,
      agent_ready: true,
      can_reason: true,
      effort_levels: [],
      reasoning_effort: '',
      think: false,
    })
    render(<Models services={value} />)
    const main = await screen.findByRole('combobox', { name: 'Main model' })
    expect(main).toHaveDisplayValue('Claude Sonnet')
    expect(screen.getByRole('combobox', { name: 'Small model' })).toHaveDisplayValue('Claude Haiku')
    await userEvent.selectOptions(main, 'GPT')
    expect(value.api.selectModel).toHaveBeenCalledWith('main', 'openai', 'gpt')
    expect(value.store.get().bootstrap?.model.id).toBe('gpt')
    expect(value.toasts.get().map((toast) => toast.text)).toEqual(['Main model: GPT.'])
  })

  it('switches the small model and says why a switch was refused', async () => {
    const value = services()
    vi.mocked(value.api.selectModel).mockRejectedValue(new HttpError(409, 'agent_busy', 'the agent is busy'))
    render(<Models services={value} />)
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Small model' }), 'GPT')
    expect(value.api.selectModel).toHaveBeenCalledWith('small', 'openai', 'gpt')
    expect(value.toasts.get().map((toast) => toast.text)).toEqual(['the agent is busy'])
    expect(screen.getByRole('combobox', { name: 'Small model' }), 'a refused switch shows the model in use').toHaveDisplayValue('Claude Haiku')
  })

  it('lists the providers and opens the sign-in on one', async () => {
    const value = services()
    render(<Models services={value} />)
    expect(await screen.findByText('Signed in')).toBeInTheDocument()
    expect(screen.getByText('Not signed in')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Sign in to OpenAI' }))
    expect(value.signIn.get()?.provider).toBe('openai')
  })

  it('reads the lists again once a sign-in closes, and gets the focus back', async () => {
    const value = services()
    // Harness stacks a stand-in sign-in dialog over the section, the way
    // App stacks the real one over Settings.
    function Harness() {
      const request = useSyncExternalStore(value.signIn.subscribe, value.signIn.get)
      return (
        <>
          <div {...(request === null ? {} : { inert: '' })}>
            <Models services={value} />
          </div>
          {request === null ? null : (
            <Modal labelledBy="signin" onEscape={() => value.signIn.close()}>
              <h2 id="signin">Sign in to a provider</h2>
              <button type="button" data-autofocus="">
                Use a key
              </button>
            </Modal>
          )}
        </>
      )
    }
    render(<Harness />)
    const button = await screen.findByRole('button', { name: 'Sign in to OpenAI' })
    expect(value.api.modelChoices).toHaveBeenCalledTimes(1)
    await userEvent.click(button)
    expect(screen.getByRole('button', { name: 'Use a key' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await act(async () => undefined)
    expect(button).toHaveFocus()
    expect(value.api.modelChoices).toHaveBeenCalledTimes(2)
    expect(value.api.signInProviders).toHaveBeenCalledTimes(2)
  })
})
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd web && npx vitest run src/settings/ModelsSection.test.tsx; cd ..`
Expected: FAIL with `Failed to resolve import "./ModelsSection"`.

- [ ] **Step 3: Write the section**

`web/src/settings/ModelsSection.tsx`:

```tsx
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { z } from 'zod'

import { errorText } from '../app/toasts'
import type { ModelChoice } from '../composer/api'
import type { SignInTarget } from '../interactions/api'
import { useStore } from '../store/store'
import { SettingRow, SettingsGroup } from './Section'
import type { SettingsSectionDef, SettingsSectionProps } from './sections'
import styles from './Settings.module.css'

// choiceKey names one model in a select: a provider id and a model id can
// each hold any character but NUL.
export function choiceKey(provider: string, id: string): string {
  return `${provider}\u0000${id}`
}

const smallSchema = z.object({ id: z.string(), provider: z.string() }).passthrough()

interface Lists {
  choices: ModelChoice[] | null
  providers: SignInTarget[] | null
  failed: boolean
}

// useLists reads the model choices and the providers on mount and again
// each time a sign-in dialog closes, which is when either can change.
function useLists({ services }: SettingsSectionProps): Lists {
  const signingIn = useSyncExternalStore(services.signIn.subscribe, () => services.signIn.get() !== null)
  const [lists, setLists] = useState<Lists>({ choices: null, providers: null, failed: false })
  useEffect(() => {
    if (signingIn) {
      return
    }
    const controller = new AbortController()
    Promise.all([services.api.modelChoices(controller.signal), services.api.signInProviders(controller.signal)])
      .then(([choices, providers]) => setLists({ choices, providers, failed: false }))
      .catch(() => {
        if (!controller.signal.aborted) {
          setLists((current) => ({ ...current, failed: true }))
        }
      })
    return () => controller.abort()
  }, [services.api, signingIn])
  return lists
}

function ModelSelect({
  label,
  type,
  current,
  choices,
  services,
}: {
  label: string
  type: 'main' | 'small'
  current: string
  choices: ModelChoice[]
  services: SettingsSectionProps['services']
}) {
  const [busy, setBusy] = useState(false)
  const ready = useStore(services.store, (state) => state.bootstrap?.agent_ready ?? false)
  const groups = useMemo(() => {
    const byProvider = new Map<string, { name: string; models: ModelChoice[] }>()
    for (const choice of choices) {
      const group = byProvider.get(choice.provider) ?? { name: choice.provider_name, models: [] }
      group.models.push(choice)
      byProvider.set(choice.provider, group)
    }
    return [...byProvider.values()]
  }, [choices])
  const known = choices.some((choice) => choiceKey(choice.provider, choice.id) === current)
  const pick = (key: string) => {
    const choice = choices.find((entry) => choiceKey(entry.provider, entry.id) === key)
    if (choice === undefined || busy) {
      return
    }
    setBusy(true)
    services.api
      .selectModel(type, choice.provider, choice.id)
      .then((info) => {
        services.store.applyModel(info)
        services.toasts.push('info', `${type === 'main' ? 'Main' : 'Small'} model: ${choice.name}.`)
      })
      .catch((cause: unknown) => services.toasts.push('error', errorText(cause)))
      .finally(() => setBusy(false))
  }
  return (
    <select
      className={styles.select}
      aria-label={label}
      aria-busy={busy}
      disabled={!ready}
      value={known ? current : ''}
      onChange={(event) => pick(event.target.value)}
    >
      {known ? null : <option value="">Not set</option>}
      {groups.map((group) => (
        <optgroup key={group.name} label={group.name}>
          {group.models.map((choice) => (
            <option key={choiceKey(choice.provider, choice.id)} value={choiceKey(choice.provider, choice.id)}>
              {choice.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  )
}

function ModelsBody(props: SettingsSectionProps) {
  const { services } = props
  const { choices, providers, failed } = useLists(props)
  const model = useStore(services.store, (state) => state.bootstrap?.model ?? null)
  const ready = useStore(services.store, (state) => state.bootstrap?.agent_ready ?? false)
  const small = smallSchema.safeParse(model?.small)
  const main = model === null ? '' : choiceKey(model.provider, model.id)
  const smallKey = small.success ? choiceKey(small.data.provider, small.data.id) : ''
  return (
    <>
      <SettingsGroup title="Models">
        {choices === null ? (
          <p className={styles.note}>{failed ? 'The models could not be read.' : 'Reading the models…'}</p>
        ) : (
          <>
            <SettingRow
              title="Main model"
              description={ready ? "The model every session's turns run on." : 'Finish setting up Crush in the terminal, then choose a model.'}
            >
              <ModelSelect label="Main model" type="main" current={main} choices={choices} services={services} />
            </SettingRow>
            <SettingRow title="Small model" description="The model Crush uses for titles and summaries.">
              <ModelSelect label="Small model" type="small" current={smallKey} choices={choices} services={services} />
            </SettingRow>
          </>
        )}
      </SettingsGroup>
      <SettingsGroup title="Providers">
        {providers === null ? (
          <p className={styles.note}>{failed ? 'The providers could not be read.' : 'Reading the providers…'}</p>
        ) : (
          providers.map((provider) => (
            <SettingRow key={provider.id} title={provider.name} description={provider.configured ? 'Signed in' : 'Not signed in'}>
              <button
                type="button"
                className={styles.button}
                aria-label={`Sign in to ${provider.name}`}
                onClick={() => services.signIn.open(provider.id)}
              >
                {provider.configured ? 'Sign in again' : 'Sign in'}
              </button>
            </SettingRow>
          ))
        )}
      </SettingsGroup>
    </>
  )
}

export const modelsSection: SettingsSectionDef = { id: 'models', label: 'Models and providers', Body: ModelsBody }
```

In `web/src/settings/sections.ts`:

```ts
import { generalSection } from './GeneralSection'
import { modelsSection } from './ModelsSection'
```

```ts
export const settingsSections: readonly SettingsSectionDef[] = [generalSection, modelsSection]
```

- [ ] **Step 4: Run the tests and the type check**

Run: `cd web && npm run typecheck && npx vitest run src/settings; cd ..`
Expected: PASS.

- [ ] **Step 5: Rebuild, check the budget and commit**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: every test passes; seven lazy markers; first paint unchanged.

```bash
git add web/src/settings internal/web/dist
git commit -m "feat(web): switch models and sign in from Settings"
```

---
## Task 14: Systems settings (LSP, MCP, Docker MCP)

The spec maps DSH's plugin pages onto a Systems page: the LSP and MCP
servers with their states, start and stop, enable and disable, sign-in,
and the Docker MCP catalog. Every route exists (`internal/web/api_systems.go`);
this task gives them a page. The lists are read when the section opens
and again whenever an `lsp_event` or `mcp_event` frame moves Task 4's
`systemsRevision`, so a server that connects or fails while the page is
open shows it; a burst of frames costs one read in flight and one
trailing read (Ruling R11). An MCP server waiting for a sign-in gets **Sign in**,
which opens the provider page the gateway answers in a new window (only
an `http:` or `https:` address, the gateway's own check). A refused
action is an error toast in the gateway's words.

**Files:**
- Create: `web/src/settings/SystemsSection.tsx`,
  `web/src/settings/SystemsSection.test.tsx`
- Modify: `web/src/settings/sections.ts` (`settingsSections`)

**Interfaces:**
- Consumes: `SettingsApi.lspServers`, `startLsp`, `stopLsp`, `mcpServers`,
  `mcpAction`, `setDockerMcp`, `lspStateText`, `LspServer`, `McpServer`,
  `McpList`, `settingsServices`, `fakeSettingsApi` (Task 10);
  `AppState.systemsRevision` (Task 4); `SettingRow`, `SettingsGroup`
  (Task 11);
  `errorText`.
- Produces (TS): `settings/SystemsSection.tsx`:
  `systemsSection: SettingsSectionDef`,
  `diagnosticsText(diagnostics: LspServer['diagnostics']): string`,
  `mcpActions(server: McpServer): McpAction[]`,
  `openSignInPage(url: string): boolean`.

- [ ] **Step 1: Write the failing section test**

`web/src/settings/SystemsSection.test.tsx`:

```tsx
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import type { LspServer, McpServer } from './api'
import { diagnosticsText, mcpActions, openSignInPage, systemsSection } from './SystemsSection'
import { fakeSettingsApi, settingsServices } from './testing'

const Systems = systemsSection.Body

function mcp(name: string, overrides: Partial<McpServer> = {}): McpServer {
  return { name, state: 'connected', tools: 3, prompts: 1, error: '', disabled: false, needs_auth: false, channel: false, ...overrides }
}

function mount() {
  const api = fakeSettingsApi()
  vi.mocked(api.lspServers).mockResolvedValue([
    { name: 'gopls', state: '2', error: '', diagnostics: { error: 1, warning: 2, information: 0, hint: 0 } },
    { name: 'tsserver', state: '3', error: 'exec: not found', diagnostics: { error: 0, warning: 0, information: 0, hint: 0 } },
  ])
  vi.mocked(api.mcpServers).mockResolvedValue({
    servers: [mcp('fs'), mcp('github', { state: 'needs auth', needs_auth: true }), mcp('old', { state: 'disabled', disabled: true }), mcp('broken', { state: 'error', error: 'exit 1' })],
    docker: { available: true, enabled: false },
  })
  const services = settingsServices({ api })
  render(<Systems services={services} />)
  return { api, services }
}

afterEach(() => vi.restoreAllMocks())

describe('the Systems helpers', () => {
  it('words diagnostics and picks the actions a server offers', () => {
    expect(diagnosticsText({ error: 1, warning: 2, information: 0, hint: 0 })).toBe('1 error, 2 warnings')
    expect(diagnosticsText({ error: 0, warning: 0, information: 0, hint: 0 })).toBe('No diagnostics')
    expect(mcpActions(mcp('a'))).toEqual(['refresh', 'disable'])
    expect(mcpActions(mcp('a', { state: 'needs auth', needs_auth: true }))).toEqual(['auth', 'disable'])
    expect(mcpActions(mcp('a', { state: 'disabled', disabled: true }))).toEqual(['enable'])
    expect(mcpActions(mcp('a', { state: 'error' }))).toEqual(['start', 'disable'])
  })

  it('opens only a web address', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    expect(openSignInPage('javascript:alert(1)')).toBe(false)
    expect(openSignInPage('https://idp.example/auth')).toBe(true)
    expect(open).toHaveBeenCalledWith('https://idp.example/auth', '_blank', 'noopener,noreferrer')
  })
})

describe('Systems settings', () => {
  it('lists the language servers and starts and stops them', async () => {
    const { api, services } = mount()
    const gopls = await screen.findByRole('group', { name: 'gopls' })
    expect(gopls).toHaveTextContent('Ready · 1 error, 2 warnings')
    expect(screen.getByRole('group', { name: 'tsserver' })).toHaveTextContent('exec: not found')
    await userEvent.click(screen.getByRole('button', { name: 'Start the language servers' }))
    await userEvent.click(screen.getByRole('button', { name: 'Stop every language server' }))
    expect(api.startLsp).toHaveBeenCalledTimes(1)
    expect(api.stopLsp).toHaveBeenCalledTimes(1)
    expect(services.toasts.get().map((toast) => toast.text)).toEqual([
      'Starting the language servers.',
      'Stopped the language servers.',
    ])
  })

  it('reads the lists again on a systems frame', async () => {
    const { api, services } = mount()
    await screen.findByRole('group', { name: 'gopls' })
    expect(api.lspServers).toHaveBeenCalledTimes(1)
    act(() => services.store.set({ systemsRevision: 1 }))
    await vi.waitFor(() => expect(api.lspServers).toHaveBeenCalledTimes(2))
    expect(api.mcpServers).toHaveBeenCalledTimes(2)
  })

  it('reads once in flight and once more after a burst of frames', async () => {
    const { api, services } = mount()
    await screen.findByRole('group', { name: 'gopls' })
    let finish: (servers: LspServer[]) => void = () => undefined
    vi.mocked(api.lspServers).mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    act(() => services.store.set({ systemsRevision: 1 }))
    act(() => services.store.set({ systemsRevision: 2 }))
    act(() => services.store.set({ systemsRevision: 3 }))
    expect(api.lspServers, 'one read in flight').toHaveBeenCalledTimes(2)
    await act(async () => finish([]))
    await vi.waitFor(() => expect(api.lspServers, 'and one trailing read').toHaveBeenCalledTimes(3))
    await act(async () => finish([]))
    expect(api.lspServers).toHaveBeenCalledTimes(3)
  })

  it('offers each MCP server its own actions', async () => {
    const { api } = mount()
    const fs = await screen.findByRole('group', { name: 'fs' })
    expect(fs).toHaveTextContent('connected · 3 tools · 1 prompt')
    await userEvent.click(within(fs).getByRole('button', { name: 'Disable fs' }))
    expect(api.mcpAction).toHaveBeenCalledWith('fs', 'disable')
    await userEvent.click(within(screen.getByRole('group', { name: 'old' })).getByRole('button', { name: 'Enable old' }))
    expect(api.mcpAction).toHaveBeenCalledWith('old', 'enable')
    expect(screen.getByRole('group', { name: 'broken' })).toHaveTextContent('exit 1')
  })

  it('opens an MCP sign-in page in a new window', async () => {
    const { api } = mount()
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    vi.mocked(api.mcpAction).mockResolvedValue({ url: 'https://github.com/login/oauth' })
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in to github' }))
    expect(api.mcpAction).toHaveBeenCalledWith('github', 'auth')
    expect(open).toHaveBeenCalledWith('https://github.com/login/oauth', '_blank', 'noopener,noreferrer')
  })

  it('toggles Docker MCP', async () => {
    const { api } = mount()
    await userEvent.click(await screen.findByRole('button', { name: 'Enable Docker MCP' }))
    expect(api.setDockerMcp).toHaveBeenCalledWith(true)
  })

  it('names a refused action and a failed read', async () => {
    const { api, services } = mount()
    vi.mocked(api.mcpAction).mockRejectedValue(new HttpError(503, 'mcp_state_unavailable', 'Crush could not read the MCP server state. Try again in a moment.'))
    await userEvent.click(await screen.findByRole('button', { name: 'Refresh fs' }))
    expect(services.toasts.get().map((toast) => toast.text)).toContain('Crush could not read the MCP server state. Try again in a moment.')
    vi.mocked(api.lspServers).mockRejectedValue(new Error('down'))
    act(() => services.store.set({ systemsRevision: 2 }))
    expect(await screen.findByText('The server list could not be refreshed.')).toBeInTheDocument()
  })
})
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd web && npx vitest run src/settings/SystemsSection.test.tsx; cd ..`
Expected: FAIL with `Failed to resolve import "./SystemsSection"`.

- [ ] **Step 3: Write the section**

`web/src/settings/SystemsSection.tsx`:

```tsx
import { useCallback, useEffect, useRef, useState } from 'react'

import { errorText } from '../app/toasts'
import { useStore } from '../store/store'
import { lspStateText, type LspServer, type McpAction, type McpList, type McpServer } from './api'
import { SettingRow, SettingsGroup } from './Section'
import type { SettingsSectionDef, SettingsSectionProps } from './sections'
import styles from './Settings.module.css'

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

export function diagnosticsText(diagnostics: LspServer['diagnostics']): string {
  const parts = [
    ...(diagnostics.error > 0 ? [plural(diagnostics.error, 'error', 'errors')] : []),
    ...(diagnostics.warning > 0 ? [plural(diagnostics.warning, 'warning', 'warnings')] : []),
    ...(diagnostics.information > 0 ? [plural(diagnostics.information, 'note', 'notes')] : []),
    ...(diagnostics.hint > 0 ? [plural(diagnostics.hint, 'hint', 'hints')] : []),
  ]
  return parts.length === 0 ? 'No diagnostics' : parts.join(', ')
}

// mcpActions answers what a server offers in its state, the terminal's
// systems dialog's choices: a disabled server only comes back; one that
// waits for a sign-in signs in; a connected one refreshes; any other
// starts.
export function mcpActions(server: McpServer): McpAction[] {
  if (server.disabled) {
    return ['enable']
  }
  if (server.needs_auth) {
    return ['auth', 'disable']
  }
  if (server.state === 'connected') {
    return ['refresh', 'disable']
  }
  return ['start', 'disable']
}

const actionText: Record<McpAction, string> = {
  start: 'Start',
  refresh: 'Refresh',
  enable: 'Enable',
  disable: 'Disable',
  auth: 'Sign in',
  auth_cancel: 'Cancel sign-in',
}

// openSignInPage opens an MCP sign-in page in a new window. Only a web
// address opens: the gateway refuses any other scheme, and the tab checks
// again rather than trust the answer.
export function openSignInPage(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false
  }
  window.open(parsed.href, '_blank', 'noopener,noreferrer')
  return true
}

interface Lists {
  lsp: LspServer[] | null
  mcp: McpList | null
  failed: boolean
}

interface Reader {
  // busy is a read in flight; again is a read asked for meanwhile.
  busy: boolean
  again: boolean
  alive: boolean
  controller: AbortController | null
}

// useSystems reads both lists on mount, after each action, and whenever a
// server frame moves the store's systemsRevision. A burst of frames (every
// server reporting at start-up) costs one read in flight and one trailing
// read, never a read per frame (Ruling R11). A read that fails keeps what
// the page shows.
function useSystems({ services }: SettingsSectionProps, refresh: number): Lists {
  const revision = useStore(services.store, (state) => state.systemsRevision)
  const [lists, setLists] = useState<Lists>({ lsp: null, mcp: null, failed: false })
  const reader = useRef<Reader>({ busy: false, again: false, alive: true, controller: null })
  const read = useCallback(
    function read() {
      const state = reader.current
      if (state.busy) {
        state.again = true
        return
      }
      state.busy = true
      const controller = new AbortController()
      state.controller = controller
      Promise.all([services.api.lspServers(controller.signal), services.api.mcpServers(controller.signal)])
        .then(([lsp, mcp]) => {
          if (state.alive) {
            setLists({ lsp, mcp, failed: false })
          }
        })
        .catch(() => {
          if (state.alive && !controller.signal.aborted) {
            setLists((current) => ({ ...current, failed: true }))
          }
        })
        .finally(() => {
          state.busy = false
          state.controller = null
          if (state.alive && state.again) {
            state.again = false
            read()
          }
        })
    },
    [services.api],
  )
  // The reader lives as long as the section: an unmount aborts the read in
  // flight and drops a trailing one (StrictMode's remount revives it).
  useEffect(() => {
    const state = reader.current
    state.alive = true
    return () => {
      state.alive = false
      state.again = false
      state.controller?.abort()
    }
  }, [])
  useEffect(() => {
    read()
  }, [read, refresh, revision])
  return lists
}

function SystemsBody(props: SettingsSectionProps) {
  const { services } = props
  const [refresh, setRefresh] = useState(0)
  const { lsp, mcp, failed } = useSystems(props, refresh)
  // perform runs one action and reads the lists again; a refusal is a
  // toast.
  const perform = (run: () => Promise<unknown>, done?: string) => {
    run()
      .then(() => {
        if (done !== undefined) {
          services.toasts.push('info', done)
        }
      })
      .catch((cause: unknown) => services.toasts.push('error', errorText(cause)))
      .finally(() => setRefresh((count) => count + 1))
  }
  const mcpAct = (server: McpServer, action: McpAction) => {
    if (action !== 'auth') {
      perform(() => services.api.mcpAction(server.name, action))
      return
    }
    perform(async () => {
      const answer = await services.api.mcpAction(server.name, 'auth')
      if (answer.url !== undefined && answer.url !== '' && !openSignInPage(answer.url)) {
        services.toasts.push('error', 'The MCP server did not return a web address.')
      }
    })
  }
  if (lsp === null || mcp === null) {
    return <p className={styles.note}>{failed ? 'The server lists could not be read.' : 'Reading the servers…'}</p>
  }
  return (
    <>
      {failed ? <p className={styles.note}>The server list could not be refreshed.</p> : null}
      <SettingsGroup title="Language servers">
        {lsp.length === 0 ? <p className={styles.note}>No language servers are configured.</p> : null}
        {lsp.map((server) => (
          <SettingRow
            key={server.name}
            title={server.name}
            description={`${lspStateText(server.state)} · ${diagnosticsText(server.diagnostics)}`}
            error={server.error === '' ? null : server.error}
          />
        ))}
        <SettingRow title="All language servers" description="Start the servers for the working directory, or stop every one.">
          <button
            type="button"
            className={styles.button}
            aria-label="Start the language servers"
            onClick={() => perform(() => services.api.startLsp(), 'Starting the language servers.')}
          >
            Start
          </button>
          <button
            type="button"
            className={styles.button}
            aria-label="Stop every language server"
            onClick={() => perform(() => services.api.stopLsp(), 'Stopped the language servers.')}
          >
            Stop all
          </button>
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title="MCP servers">
        {mcp.servers.length === 0 ? <p className={styles.note}>No MCP servers are configured.</p> : null}
        {mcp.servers.map((server) => (
          <SettingRow
            key={server.name}
            title={server.name}
            description={[
              server.state,
              plural(server.tools, 'tool', 'tools'),
              plural(server.prompts, 'prompt', 'prompts'),
              ...(server.disabled ? ['disabled for this repository'] : []),
              ...(server.channel ? ['channel'] : []),
            ].join(' · ')}
            error={server.error === '' ? null : server.error}
          >
            {mcpActions(server).map((action) => (
              <button
                key={action}
                type="button"
                className={styles.button}
                aria-label={action === 'auth' ? `Sign in to ${server.name}` : `${actionText[action]} ${server.name}`}
                onClick={() => mcpAct(server, action)}
              >
                {actionText[action]}
              </button>
            ))}
          </SettingRow>
        ))}
        <SettingRow
          title="Docker MCP catalog"
          description={
            mcp.docker.available
              ? mcp.docker.enabled
                ? 'The Docker MCP server is in the config.'
                : 'Adds the Docker MCP server to the config.'
              : "Docker MCP is not available. Make sure Docker is installed and 'docker mcp version' works."
          }
        >
          {mcp.docker.available ? (
            <button
              type="button"
              className={styles.button}
              aria-label={mcp.docker.enabled ? 'Disable Docker MCP' : 'Enable Docker MCP'}
              onClick={() => perform(() => services.api.setDockerMcp(!mcp.docker.enabled))}
            >
              {mcp.docker.enabled ? 'Disable' : 'Enable'}
            </button>
          ) : undefined}
        </SettingRow>
      </SettingsGroup>
    </>
  )
}

export const systemsSection: SettingsSectionDef = { id: 'systems', label: 'Systems', Body: SystemsBody }
```

In `web/src/settings/sections.ts`:

```ts
import { generalSection } from './GeneralSection'
import { modelsSection } from './ModelsSection'
import { systemsSection } from './SystemsSection'
```

```ts
export const settingsSections: readonly SettingsSectionDef[] = [generalSection, modelsSection, systemsSection]
```

- [ ] **Step 4: Run the tests and the type check**

Run: `cd web && npm run typecheck && npx vitest run src/settings; cd ..`
Expected: PASS. `SettingRow` renders no controls for a row without
children, so the LSP rows draw their text only.

- [ ] **Step 5: Rebuild, check the budget and commit**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: every test passes; seven lazy markers; first paint unchanged.

```bash
git add web/src/settings internal/web/dist
git commit -m "feat(web): show the LSP and MCP servers in Settings"
```

---
## Task 15: Config settings (reload, Agent Teams, project init, skills, Stop web mode)

Settings > Config gathers the terminal actions the spec's mapping puts
"in the `/` menu and Settings" and the old web UI's palette carried:
**Reload configuration** (`POST /api/config/reload`, with the stale notice
a `config_stale` frame raises), the **Agent Teams** switch (`POST
/api/agent-teams`), **Initialize project** (`POST /api/project/init`,
which opens the new session it runs in), the skills with enable and
disable for this repository and **Reload skills**, and **Stop web mode**
(`POST /api/detach`, two presses, as the old display dialog confirmed
it). The config is read again on every `config_changed` frame, through
Task 4's `configRevision`.

**Files:**
- Create: `web/src/settings/ConfigSection.tsx`,
  `web/src/settings/ConfigSection.test.tsx`
- Modify: `web/src/settings/sections.ts` (`settingsSections`)

**Interfaces:**
- Consumes: `SettingsApi.config`, `reloadConfig`, `setAgentTeams`,
  `initProject`, `detach`, `skills`, `reloadSkills`, `setSkillDisabled`
  (Task 10); `AppState.configRevision`, `AppState.configStale` (Task 4);
  `AppStore.selectSession`; `SettingsLauncher.close`; `useTwoPress`
  (Task 8); `SettingRow`, `SettingsGroup`, `settingsServices`,
  `fakeSettingsApi`; `SkillInfo` (`composer/api.ts`); `errorText`.
- Produces (TS): `settings/ConfigSection.tsx`: `configSection: SettingsSectionDef`.

- [ ] **Step 1: Write the failing section test**

`web/src/settings/ConfigSection.test.tsx`:

```tsx
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import { configSection } from './ConfigSection'
import { fakeSettingsApi, settingsServices } from './testing'

const Config = configSection.Body

function mount() {
  const api = fakeSettingsApi()
  vi.mocked(api.config).mockResolvedValue({ agent_teams: false, project_needs_init: true })
  vi.mocked(api.skills).mockResolvedValue([
    { name: 'go-style', description: 'Go conventions', disabled: false },
    { name: 'old-skill', description: '', disabled: true },
  ])
  const services = settingsServices({ api })
  services.launcher.open('config')
  render(<Config services={services} />)
  return { api, services }
}

afterEach(() => vi.useRealTimers())

describe('Config settings', () => {
  it('reloads the configuration and says when a file changed on disk', async () => {
    const { api, services } = mount()
    await screen.findByRole('group', { name: 'Configuration' })
    expect(screen.queryByText('A config file changed on disk. Reload to apply it.')).toBeNull()
    act(() => services.store.set({ configStale: true }))
    expect(screen.getByText('A config file changed on disk. Reload to apply it.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Reload configuration' }))
    expect(api.reloadConfig).toHaveBeenCalledTimes(1)
    expect(services.toasts.get().map((toast) => toast.text)).toEqual(['Configuration reloaded.'])
  })

  it('names a refused reload', async () => {
    const { api, services } = mount()
    vi.mocked(api.reloadConfig).mockRejectedValue(new HttpError(409, 'agent_busy', 'The agent is busy with a run; reload once it finishes'))
    await userEvent.click(await screen.findByRole('button', { name: 'Reload configuration' }))
    expect(services.toasts.get().map((toast) => toast.text)).toEqual(['The agent is busy with a run; reload once it finishes'])
  })

  it('turns Agent Teams on and reads the config again', async () => {
    const { api } = mount()
    const toggle = await screen.findByRole('checkbox', { name: 'Agent Teams' })
    expect(toggle).not.toBeChecked()
    vi.mocked(api.config).mockResolvedValue({ agent_teams: true, project_needs_init: true })
    await userEvent.click(toggle)
    expect(api.setAgentTeams).toHaveBeenCalledWith(true)
    await vi.waitFor(() => expect(screen.getByRole('checkbox', { name: 'Agent Teams' })).toBeChecked())
  })

  it('initializes the project in a new session and shows it', async () => {
    const { api, services } = mount()
    expect(await screen.findByText('This project has not been initialized yet.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Initialize project' }))
    expect(api.initProject).toHaveBeenCalledTimes(1)
    expect(services.store.get().selectedSessionId).toBe('s-init')
    expect(services.launcher.get(), 'Settings closes onto the new session').toBeNull()
  })

  it('lists the skills and toggles one for this repository', async () => {
    const { api } = mount()
    const row = await screen.findByRole('group', { name: 'go-style' })
    expect(row).toHaveTextContent('Go conventions')
    await userEvent.click(within(row).getByRole('button', { name: 'Disable go-style' }))
    expect(api.setSkillDisabled).toHaveBeenCalledWith('go-style', true)
    await userEvent.click(screen.getByRole('button', { name: 'Enable old-skill' }))
    expect(api.setSkillDisabled).toHaveBeenCalledWith('old-skill', false)
    await userEvent.click(screen.getByRole('button', { name: 'Reload skills' }))
    expect(api.reloadSkills).toHaveBeenCalledTimes(1)
    expect(api.skills).toHaveBeenCalledTimes(4)
  })

  it('stops web mode on the second press', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const { api } = mount()
    await user.click(await screen.findByRole('button', { name: 'Stop web mode' }))
    expect(api.detach).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Confirm stopping web mode' }))
    expect(api.detach).toHaveBeenCalledTimes(1)
  })
})
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd web && npx vitest run src/settings/ConfigSection.test.tsx; cd ..`
Expected: FAIL with `Failed to resolve import "./ConfigSection"`.

- [ ] **Step 3: Write the section**

`web/src/settings/ConfigSection.tsx`:

```tsx
import { useEffect, useRef, useState } from 'react'

import { errorText } from '../app/toasts'
import type { SkillInfo } from '../composer/api'
import { useTwoPress } from '../panel/twoPress'
import { useStore } from '../store/store'
import type { ConfigInfo } from './api'
import { SettingRow, SettingsGroup } from './Section'
import type { SettingsSectionDef, SettingsSectionProps } from './sections'
import styles from './Settings.module.css'

// useConfig reads the config on mount, after each change made here, and
// whenever a config_changed frame moves the store's configRevision.
function useConfig({ services }: SettingsSectionProps, refresh: number) {
  const revision = useStore(services.store, (state) => state.configRevision)
  const [config, setConfig] = useState<ConfigInfo | null>(null)
  const [skills, setSkills] = useState<SkillInfo[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    Promise.all([services.api.config(controller.signal), services.api.skills(controller.signal)])
      .then(([nextConfig, nextSkills]) => {
        setConfig(nextConfig)
        setSkills(nextSkills)
        setFailed(false)
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFailed(true)
        }
      })
    return () => controller.abort()
  }, [refresh, revision, services.api])
  return { config, skills, failed }
}

function ConfigBody(props: SettingsSectionProps) {
  const { services } = props
  const [refresh, setRefresh] = useState(0)
  const { config, skills, failed } = useConfig(props, refresh)
  const stale = useStore(services.store, (state) => state.configStale)
  const stop = useTwoPress()
  const stopButton = useRef<HTMLButtonElement>(null)
  // The armed button changes its name: the focus stays on it.
  useEffect(() => {
    if (stop.state === 'armed') {
      stopButton.current?.focus()
    }
  }, [stop.state])
  const perform = (run: () => Promise<unknown>, done?: string) => {
    run()
      .then(() => {
        if (done !== undefined) {
          services.toasts.push('info', done)
        }
      })
      .catch((cause: unknown) => services.toasts.push('error', errorText(cause)))
      .finally(() => setRefresh((count) => count + 1))
  }
  const initialize = () => {
    services.api
      .initProject()
      .then((sessionId) => {
        services.store.selectSession(sessionId)
        services.toasts.push('info', 'Initializing the project in a new session.')
        services.launcher.close()
      })
      .catch((cause: unknown) => services.toasts.push('error', errorText(cause)))
  }
  if (config === null || skills === null) {
    return <p className={styles.note}>{failed ? 'The configuration could not be read.' : 'Reading the configuration…'}</p>
  }
  return (
    <>
      {failed ? <p className={styles.note}>The configuration could not be refreshed.</p> : null}
      <SettingsGroup title="Crush">
        <SettingRow
          title="Configuration"
          description={
            stale
              ? 'A config file changed on disk. Reload to apply it.'
              : 'Read the config files again and apply them, as the terminal’s Reload Configuration does.'
          }
        >
          <button
            type="button"
            className={styles.button}
            aria-label="Reload configuration"
            onClick={() => perform(() => services.api.reloadConfig(), 'Configuration reloaded.')}
          >
            Reload
          </button>
        </SettingRow>
        <SettingRow title="Agent Teams" description="Let the agent lead a team of teammates. Saved in the global config.">
          <label>
            <input
              type="checkbox"
              aria-label="Agent Teams"
              checked={config.agent_teams}
              onChange={() =>
                perform(
                  () => services.api.setAgentTeams(!config.agent_teams),
                  config.agent_teams ? 'Agent Teams off.' : 'Agent Teams on.',
                )
              }
            />{' '}
            {config.agent_teams ? 'On' : 'Off'}
          </label>
        </SettingRow>
        <SettingRow
          title="Project"
          description={
            config.project_needs_init
              ? 'This project has not been initialized yet.'
              : 'This project is initialized. Running it again writes the project notes anew.'
          }
        >
          <button type="button" className={styles.button} onClick={initialize}>
            Initialize project
          </button>
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title="Skills">
        {skills.length === 0 ? <p className={styles.note}>No skills were found.</p> : null}
        {skills.map((skill) => (
          <SettingRow
            key={skill.name}
            title={skill.name}
            description={[skill.description, skill.disabled ? 'Disabled for this repository' : 'Enabled']
              .filter((part) => part !== '')
              .join(' · ')}
          >
            <button
              type="button"
              className={styles.button}
              aria-label={`${skill.disabled ? 'Enable' : 'Disable'} ${skill.name}`}
              onClick={() => perform(() => services.api.setSkillDisabled(skill.name, !skill.disabled))}
            >
              {skill.disabled ? 'Enable' : 'Disable'}
            </button>
          </SettingRow>
        ))}
        <SettingRow title="All skills" description="Look for new and changed skills on disk.">
          <button
            type="button"
            className={styles.button}
            aria-label="Reload skills"
            onClick={() => perform(() => services.api.reloadSkills(), 'Skills reloaded.')}
          >
            Reload
          </button>
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title="Web mode">
        <SettingRow
          title="Stop web mode"
          description="Disconnects every tab of this Crush. The terminal and the session keep running; /web starts it again."
        >
          <button
            ref={stopButton}
            type="button"
            className={styles.button}
            aria-label={stop.state === 'armed' ? 'Confirm stopping web mode' : 'Stop web mode'}
            onClick={() =>
              stop.press(async () => {
                try {
                  await services.api.detach()
                } catch (cause) {
                  services.toasts.push('error', errorText(cause))
                }
              })
            }
          >
            {stop.state === 'armed' ? 'Stop now' : 'Stop web mode'}
          </button>
        </SettingRow>
      </SettingsGroup>
    </>
  )
}

export const configSection: SettingsSectionDef = { id: 'config', label: 'Config', Body: ConfigBody }
```

In `web/src/settings/sections.ts`:

```ts
import { configSection } from './ConfigSection'
import { generalSection } from './GeneralSection'
import { modelsSection } from './ModelsSection'
import { systemsSection } from './SystemsSection'
```

```ts
export const settingsSections: readonly SettingsSectionDef[] = [
  generalSection,
  modelsSection,
  systemsSection,
  configSection,
]
```

- [ ] **Step 4: Run the tests and the type check**

Run: `cd web && npm run typecheck && npx vitest run src/settings; cd ..`
Expected: PASS. The skills count in the test is four reads: the mount,
then one after each of the three actions.

- [ ] **Step 5: Rebuild, check the budget and commit**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: every test passes; seven lazy markers; first paint unchanged.

```bash
git add web/src/settings internal/web/dist
git commit -m "feat(web): reload config, toggle teams and skills from Settings"
```

---
## Task 16: The shortcuts reference on `Mod+/` and its settings section

The spec lists a shortcuts reference on `Mod+/` (`Ctrl+/`, or `Cmd+/` on
macOS). Crush's web keys are fixed, so the reference is DSH's searchable
list without the editor: one catalog, grouped (the app, the composer, the
`/` and `@` menus, the approval and question cards, the side panel), each
row a description and its keys. The catalog names the keys the code
binds today, including the M4 carry that Tab picks a menu row like Enter.
`Mod+/` is the tab's first global key: a window listener that toggles the
reference, ignores a held key, an IME composition and any other dialog
standing, and takes the chord even inside the composer, which has no use
for it. The reference is a lazy chunk (marker `crush-lazy:shortcuts`)
inside a first-paint `Modal`, as Settings is. Settings > Keyboard
shortcuts shows the same list and a button that opens the searchable
reference over Settings.

**Files:**
- Create: `web/src/shortcuts/catalog.ts`, `web/src/shortcuts/catalog.test.ts`
- Create: `web/src/shortcuts/keys.ts`, `web/src/shortcuts/keys.test.ts`
- Create: `web/src/shortcuts/launcher.ts`
- Create: `web/src/shortcuts/ShortcutsHost.tsx`,
  `web/src/shortcuts/ShortcutsHost.test.tsx`
- Create: `web/src/shortcuts/ShortcutsReference.tsx`,
  `web/src/shortcuts/ShortcutList.tsx`,
  `web/src/shortcuts/Reference.module.css` (lifted),
  `web/src/shortcuts/ShortcutsReference.test.tsx`
- Create: `web/src/settings/ShortcutsSection.tsx`
- Modify: `web/src/settings/sections.ts`, `web/src/settings/services.ts`,
  `web/src/settings/testing.ts`
- Modify: `web/src/theme/settingsColors.test.ts`
- Modify: `web/src/App.tsx` (`Shell`)
- Modify: `web/scripts/budget.mjs`, `web/THIRD_PARTY_NOTICES.md`

**Interfaces:**
- Consumes: `Modal`, `topDialog` (`interactions/focus.ts`),
  `isComposingKey`, `SettingsSectionDef`, `SettingRow`, `settingsServices`.
- Produces (TS):
  - `shortcuts/catalog.ts`: `type ShortcutGroup = 'app' | 'composer' | 'menus' | 'cards' | 'panels'`,
    `interface ShortcutEntry { id: string; group: ShortcutGroup; label: string; keys: string[][] }`
    (each inner array is one chord, `'Mod'` the platform modifier),
    `groupTitles: Record<ShortcutGroup, string>`, `shortcutCatalog`,
    `keyLabel(key: string, mac: boolean): string`,
    `matchShortcuts(query: string, mac: boolean, entries?): ShortcutEntry[]`.
  - `shortcuts/keys.ts`: `isMacPlatform(): boolean`,
    `isReferenceChord(event: KeyboardEvent, mac: boolean): boolean`.
  - `shortcuts/launcher.ts`: `interface ShortcutsLauncher { get(): number | null; open(): void; close(): void; toggle(): void; subscribe(listener): () => void }`
    (the value is the open's own number), `createShortcutsLauncher()`.
  - `shortcuts/ShortcutsHost.tsx`: `useShortcutKeys(launcher: ShortcutsLauncher, mac?: boolean): void`,
    `default ShortcutsHost({ launcher })`.
  - `shortcuts/ShortcutList.tsx`: `default ShortcutList({ entries, mac })`.
  - `SettingsServices` gains `shortcuts: ShortcutsLauncher`.
  - `settings/ShortcutsSection.tsx`: `shortcutsSection: SettingsSectionDef`.

- [ ] **Step 1: Write the failing key and catalog tests**

`web/src/shortcuts/keys.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import { isReferenceChord } from './keys'

const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init)

describe('isReferenceChord', () => {
  it('takes Ctrl+/ off macOS and Cmd+/ on it', () => {
    expect(isReferenceChord(key({ key: '/', code: 'Slash', ctrlKey: true }), false)).toBe(true)
    expect(isReferenceChord(key({ key: '/', code: 'Slash', metaKey: true }), true)).toBe(true)
    expect(isReferenceChord(key({ key: '/', code: 'Slash', metaKey: true }), false)).toBe(false)
    expect(isReferenceChord(key({ key: '/', code: 'Slash', ctrlKey: true }), true)).toBe(false)
  })

  it('refuses the slash alone, Alt, and a shifted slash key', () => {
    expect(isReferenceChord(key({ key: '/', code: 'Slash' }), false)).toBe(false)
    expect(isReferenceChord(key({ key: '/', code: 'Slash', ctrlKey: true, altKey: true }), false)).toBe(false)
    expect(isReferenceChord(key({ key: '?', code: 'Slash', ctrlKey: true, shiftKey: true }), false)).toBe(false)
  })

  it('takes a layout whose slash needs Shift', () => {
    // A German keyboard types / as Shift+7.
    expect(isReferenceChord(key({ key: '/', code: 'Digit7', ctrlKey: true, shiftKey: true }), false)).toBe(true)
  })
})
```

`web/src/shortcuts/catalog.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import { keyLabel, matchShortcuts, shortcutCatalog } from './catalog'

describe('the shortcut catalog', () => {
  it('names the platform modifier', () => {
    expect(keyLabel('Mod', true)).toBe('⌘')
    expect(keyLabel('Mod', false)).toBe('Ctrl')
    expect(keyLabel('Enter', true)).toBe('Enter')
  })

  it('opens with the reference itself and documents Tab in the menus', () => {
    expect(shortcutCatalog[0]).toMatchObject({ id: 'shortcuts.open', keys: [['Mod', '/']] })
    const pick = shortcutCatalog.find((entry) => entry.id === 'menu.pick')
    expect(pick?.keys).toEqual([['Enter'], ['Tab']])
  })

  it('matches a description or a key, case aside', () => {
    expect(matchShortcuts('NEW LINE', false).map((entry) => entry.id)).toEqual(['composer.newline'])
    expect(matchShortcuts('tab', false).map((entry) => entry.id)).toContain('menu.pick')
    expect(matchShortcuts('ctrl', false).map((entry) => entry.id)).toContain('shortcuts.open')
    expect(matchShortcuts('⌘', true).map((entry) => entry.id)).toContain('shortcuts.open')
    expect(matchShortcuts('nothing like this', false)).toEqual([])
    expect(matchShortcuts('  ', false)).toHaveLength(shortcutCatalog.length)
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/shortcuts; cd ..`
Expected: FAIL with `Failed to resolve import "./keys"` and `"./catalog"`.

- [ ] **Step 3: Write the catalog, the keys and the launcher**

`web/src/shortcuts/catalog.ts`:

```ts
export type ShortcutGroup = 'app' | 'composer' | 'menus' | 'cards' | 'panels'

// ShortcutEntry is one row of the reference: what the keys do, and each
// chord that does it. 'Mod' is Ctrl, or Cmd on macOS.
export interface ShortcutEntry {
  id: string
  group: ShortcutGroup
  label: string
  keys: string[][]
}

export const groupTitles: Record<ShortcutGroup, string> = {
  app: 'Anywhere',
  composer: 'Composer',
  menus: 'The / and @ menus',
  cards: 'Approval and question cards',
  panels: 'Sidebar and side panel',
}

// shortcutCatalog names the keys the tab binds, in the order the
// reference shows them. Each row is checked against its handler: the
// composer's keymap, recall and trigger keys (composer/editor,
// composer/triggers), the cards (interactions), the tree, tabs and image
// preview (right/), the frame's resizers and the sidebar's rename.
export const shortcutCatalog: readonly ShortcutEntry[] = [
  { id: 'shortcuts.open', group: 'app', label: 'Show the keyboard shortcuts', keys: [['Mod', '/']] },
  { id: 'app.escape', group: 'app', label: 'Close a dialog, a menu or a panel over the conversation', keys: [['Esc']] },
  { id: 'composer.send', group: 'composer', label: 'Send the message, or run a ! command', keys: [['Enter']] },
  { id: 'composer.newline', group: 'composer', label: 'New line', keys: [['Shift', 'Enter']] },
  { id: 'composer.older', group: 'composer', label: 'Earlier prompt, at the start of the draft', keys: [['↑']] },
  { id: 'composer.newer', group: 'composer', label: 'Later prompt, at the end of the draft', keys: [['↓']] },
  { id: 'composer.commands', group: 'composer', label: 'Commands, skills and prompts, at the start of the draft', keys: [['/']] },
  { id: 'composer.mention', group: 'composer', label: 'Mention a file', keys: [['@']] },
  { id: 'composer.shell', group: 'composer', label: 'Run a shell command, at the start of the draft', keys: [['!']] },
  { id: 'composer.word', group: 'composer', label: 'Move a word at a time, over a chip', keys: [['Ctrl', '←'], ['Ctrl', '→']] },
  { id: 'menu.move', group: 'menus', label: 'Move through the menu', keys: [['↑'], ['↓']] },
  { id: 'menu.pick', group: 'menus', label: 'Pick the highlighted row', keys: [['Enter'], ['Tab']] },
  { id: 'menu.close', group: 'menus', label: 'Close the menu', keys: [['Esc']] },
  { id: 'card.answer', group: 'cards', label: 'Allow, or send the answer (a flagged request denies)', keys: [['Enter']] },
  { id: 'card.deny', group: 'cards', label: 'Deny, or cancel the questions', keys: [['Esc']] },
  { id: 'tab.close', group: 'panels', label: 'Close the side panel tab', keys: [['Delete']] },
  { id: 'tree.move', group: 'panels', label: 'Move through the file tree', keys: [['↑'], ['↓'], ['Home'], ['End']] },
  { id: 'tree.fold', group: 'panels', label: 'Open or close a folder', keys: [['→'], ['←']] },
  { id: 'tree.open', group: 'panels', label: 'Open the file or folder', keys: [['Enter'], ['Space']] },
  { id: 'image.zoom', group: 'panels', label: 'Zoom an image in or out, or fit it', keys: [['+'], ['−'], ['0']] },
  { id: 'image.pan', group: 'panels', label: 'Pan a zoomed image', keys: [['←'], ['→'], ['↑'], ['↓']] },
  { id: 'frame.resize', group: 'panels', label: 'Resize the side panel from its divider', keys: [['←'], ['→'], ['Home'], ['End']] },
  { id: 'session.rename', group: 'panels', label: 'Save or cancel a session rename', keys: [['Enter'], ['Esc']] },
]

export function keyLabel(key: string, mac: boolean): string {
  if (key === 'Mod') {
    return mac ? '⌘' : 'Ctrl'
  }
  return key
}

// matchShortcuts filters the catalog by a substring of a row's words or
// its keys as the platform names them; an empty query keeps every row.
export function matchShortcuts(
  query: string,
  mac: boolean,
  entries: readonly ShortcutEntry[] = shortcutCatalog,
): ShortcutEntry[] {
  const needle = query.trim().toLowerCase()
  if (needle === '') {
    return [...entries]
  }
  return entries.filter((entry) => {
    const keys = entry.keys.map((chord) => chord.map((part) => keyLabel(part, mac)).join('+')).join(' ')
    return `${entry.label} ${keys}`.toLowerCase().includes(needle)
  })
}
```

`web/src/shortcuts/keys.ts`:

```ts
// isMacPlatform tells macOS, where Mod is Cmd.
export function isMacPlatform(): boolean {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
}

// isReferenceChord is Mod+/ with no Alt. A layout whose slash needs Shift
// (Shift+7 on a German keyboard) still produces "/", so a "/" key passes
// with Shift; the slash key with Shift is "?", which does not.
export function isReferenceChord(event: KeyboardEvent, mac: boolean): boolean {
  const mod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  if (!mod || event.altKey) {
    return false
  }
  return event.key === '/' || (event.code === 'Slash' && !event.shiftKey && event.key !== '?')
}
```

`web/src/shortcuts/launcher.ts`:

```ts
import { createContext, useContext } from 'react'

// ShortcutsLauncher opens and closes the reference. Its value is the
// open's own number, which keys the dialog, or null while it is closed.
export interface ShortcutsLauncher {
  get(): number | null
  open(): void
  close(): void
  toggle(): void
  subscribe(listener: () => void): () => void
}

export function createShortcutsLauncher(): ShortcutsLauncher {
  let open: number | null = null
  let next = 1
  const listeners = new Set<() => void>()
  const set = (value: number | null) => {
    if (value === open) {
      return
    }
    open = value
    for (const listener of listeners) {
      listener()
    }
  }
  const launcher: ShortcutsLauncher = {
    get: () => open,
    open: () => {
      if (open === null) {
        set(next)
        next += 1
      }
    },
    close: () => set(null),
    toggle: () => (open === null ? launcher.open() : launcher.close()),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
  return launcher
}

const inert: ShortcutsLauncher = {
  get: () => null,
  open: () => undefined,
  close: () => undefined,
  toggle: () => undefined,
  subscribe: () => () => undefined,
}

export const ShortcutsContext = createContext<ShortcutsLauncher>(inert)

export function useShortcuts(): ShortcutsLauncher {
  return useContext(ShortcutsContext)
}
```

- [ ] **Step 4: Run the key and catalog tests**

Run: `cd web && npx vitest run src/shortcuts/keys.test.ts src/shortcuts/catalog.test.ts; cd ..`
Expected: PASS.

- [ ] **Step 5: Write the failing host and reference tests**

`web/src/shortcuts/ShortcutsHost.test.tsx`:

```tsx
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useSyncExternalStore } from 'react'
import { describe, expect, it } from 'vitest'

import Modal from '../interactions/Modal'
import { createShortcutsLauncher, type ShortcutsLauncher } from './launcher'
import ShortcutsHost, { useShortcutKeys } from './ShortcutsHost'

function Harness({ launcher, other = false }: { launcher: ShortcutsLauncher; other?: boolean }) {
  useShortcutKeys(launcher, false)
  const openId = useSyncExternalStore(launcher.subscribe, launcher.get)
  return (
    <>
      <button type="button">Before</button>
      {other ? (
        <Modal labelledBy="other">
          <h2 id="other">Other dialog</h2>
        </Modal>
      ) : null}
      {openId === null ? null : <ShortcutsHost key={openId} launcher={launcher} />}
    </>
  )
}

const chord = (init: KeyboardEventInit = {}) =>
  new KeyboardEvent('keydown', { key: '/', code: 'Slash', ctrlKey: true, bubbles: true, cancelable: true, ...init })

describe('the Mod+/ key', () => {
  it('opens the reference and closes it again, handing the focus back', async () => {
    const launcher = createShortcutsLauncher()
    render(<Harness launcher={launcher} />)
    const before = screen.getByRole('button', { name: 'Before' })
    before.focus()
    act(() => {
      window.dispatchEvent(chord())
    })
    expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument()
    expect(await screen.findByRole('searchbox', { name: 'Search shortcuts' })).toHaveFocus()
    act(() => {
      window.dispatchEvent(chord())
    })
    expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull()
    await act(async () => undefined)
    expect(before).toHaveFocus()
  })

  it('ignores a held key, a composition and another dialog', () => {
    const launcher = createShortcutsLauncher()
    const { rerender } = render(<Harness launcher={launcher} />)
    act(() => {
      window.dispatchEvent(chord({ repeat: true }))
      window.dispatchEvent(chord({ isComposing: true }))
    })
    expect(launcher.get()).toBeNull()
    rerender(<Harness launcher={launcher} other />)
    act(() => {
      window.dispatchEvent(chord())
    })
    expect(launcher.get(), 'another dialog owns the keyboard').toBeNull()
  })

  it('closes on Escape', async () => {
    const launcher = createShortcutsLauncher()
    render(<Harness launcher={launcher} />)
    act(() => launcher.open())
    await screen.findByRole('searchbox', { name: 'Search shortcuts' })
    await userEvent.keyboard('{Escape}')
    expect(launcher.get()).toBeNull()
  })
})
```

`web/src/shortcuts/ShortcutsReference.test.tsx`:

```tsx
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useSyncExternalStore } from 'react'
import { describe, expect, it } from 'vitest'

import { shortcutsSection } from '../settings/ShortcutsSection'
import { settingsServices } from '../settings/testing'
import Modal from '../interactions/Modal'
import ShortcutsHost from './ShortcutsHost'

describe('the shortcuts reference', () => {
  it('lists the groups and filters by a search', async () => {
    const services = settingsServices()
    render(<ShortcutsHost launcher={services.shortcuts} />)
    const search = await screen.findByRole('searchbox', { name: 'Search shortcuts' })
    expect(screen.getByRole('region', { name: 'Composer' })).toHaveTextContent('New line')
    await userEvent.type(search, 'tab')
    expect(screen.queryByRole('region', { name: 'Composer' })).toBeNull()
    expect(screen.getByRole('region', { name: 'The / and @ menus' })).toHaveTextContent('Pick the highlighted row')
    await userEvent.keyboard('{Enter}')
    expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' }), 'Enter in the search closes nothing').toBeInTheDocument()
    await userEvent.clear(search)
    await userEvent.type(search, 'zzz')
    expect(screen.getByText('No shortcut matches.')).toBeInTheDocument()
  })

  it('opens over Settings and closes back into it', async () => {
    const services = settingsServices()
    const Section = shortcutsSection.Body
    function Harness() {
      const openId = useSyncExternalStore(services.shortcuts.subscribe, services.shortcuts.get)
      return (
        <>
          <div {...(openId === null ? {} : { inert: '' })}>
            <Modal labelledBy="settings">
              <h2 id="settings">Settings</h2>
              <Section services={services} />
            </Modal>
          </div>
          {openId === null ? null : <ShortcutsHost key={openId} launcher={services.shortcuts} />}
        </>
      )
    }
    render(<Harness />)
    expect(screen.getByRole('region', { name: 'Anywhere' })).toHaveTextContent('Show the keyboard shortcuts')
    const opener = screen.getByRole('button', { name: 'Search the shortcuts' })
    await userEvent.click(opener)
    await screen.findByRole('searchbox', { name: 'Search shortcuts' })
    await userEvent.keyboard('{Escape}')
    await act(async () => undefined)
    expect(opener).toHaveFocus()
  })
})
```

- [ ] **Step 6: Run them to verify they fail**

Run: `cd web && npx vitest run src/shortcuts src/settings; cd ..`
Expected: FAIL with `Failed to resolve import "./ShortcutsHost"` and
`"../settings/ShortcutsSection"`.

- [ ] **Step 7: Write the lifted sheet, the list, the reference and the host**

`web/src/shortcuts/Reference.module.css`:

```css
/* Adapted from DeepSeek Harness
 * packages/client/ui-shortcuts/src/client/Reference.module.css at
 * 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT; see
 * web/THIRD_PARTY_NOTICES.md). Kept: the 480px by 600px dialog, the
 * header and its title, the 36px search field, the scrolling list, the
 * group headings, the 42px rows and the key badges. Changed: no editor,
 * recorder, reset footer, toast or row actions (the keys are fixed); the
 * dialog box is the shared Modal's; every ink is a local property on the
 * Modal's opaque surface, pinned by theme/settingsColors.test.ts. */
.contents {
  --ref-surface: var(--dsw-alias-bg-layer-1);
  --ref-fg: var(--dsw-alias-label-primary);
  --ref-secondary-fg: var(--dsw-alias-label-secondary);
  --ref-muted-fg: var(--dsw-alias-label-tertiary);
  --ref-field-bg: var(--dsw-alias-markdown-code-block);
  --ref-badge-bg: var(--dsw-alias-bg-module-platform);
  display: flex;
  flex-direction: column;
  height: min(560px, calc(100dvh - 72px));
  min-height: 0;
  color: var(--ref-fg);
}

[data-ds-theme='dark'] .contents {
  --ref-surface: var(--dsw-alias-bg-layer-2);
}

.header {
  flex: none;
  padding: 2px 0 0;
}

.title {
  margin: 0;
  font-size: 16px;
  font-weight: 500;
  line-height: 24px;
}

.searchRow {
  flex: none;
  padding: 12px 0 10px;
}

.search {
  box-sizing: border-box;
  width: 100%;
  height: 36px;
  padding: 8px 14px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: 12px;
  background: var(--ref-field-bg);
  color: var(--ref-fg);
  font: inherit;
  font-size: 13px;
}

.search::placeholder {
  color: var(--ref-muted-fg);
  opacity: 1;
}

.list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.list:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
}

.group {
  margin: 14px 8px 4px;
  color: var(--ref-muted-fg);
  font-size: 12px;
  font-weight: 400;
  line-height: 18px;
}

.rows {
  margin: 0;
  padding: 0;
  list-style: none;
}

.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  box-sizing: border-box;
  min-height: 42px;
  padding: 8px;
  font-size: 13px;
  line-height: 18px;
}

.label {
  min-width: 0;
}

.chords {
  display: inline-flex;
  flex: none;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 4px;
  color: var(--ref-secondary-fg);
}

.chord {
  display: inline-flex;
  gap: 2px;
}

.key {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  min-width: 26px;
  height: 26px;
  padding: 0 8px;
  border-radius: 10px;
  background: var(--ref-badge-bg);
  color: var(--ref-fg);
  font: inherit;
  font-size: 12px;
}

.empty {
  margin: 6px 8px;
  color: var(--ref-muted-fg);
  font-size: 12px;
  line-height: 18px;
}
```

`web/src/shortcuts/ShortcutList.tsx`:

```tsx
import { useId } from 'react'

import { groupTitles, keyLabel, type ShortcutEntry, type ShortcutGroup } from './catalog'
import styles from './Reference.module.css'

const order: ShortcutGroup[] = ['app', 'composer', 'menus', 'cards', 'panels']

// ShortcutList draws catalog rows under their group headings; a group
// with no row left draws nothing.
export default function ShortcutList({ entries, mac }: { entries: readonly ShortcutEntry[]; mac: boolean }) {
  return (
    <>
      {order.map((group) => {
        const rows = entries.filter((entry) => entry.group === group)
        return rows.length === 0 ? null : <Group key={group} title={groupTitles[group]} rows={rows} mac={mac} />
      })}
    </>
  )
}

function Group({ title, rows, mac }: { title: string; rows: ShortcutEntry[]; mac: boolean }) {
  const titleId = useId()
  return (
    <section aria-labelledby={titleId}>
      <h3 id={titleId} className={styles.group}>
        {title}
      </h3>
      <ul className={styles.rows}>
        {rows.map((entry) => (
          <li key={entry.id} className={styles.row}>
            <span className={styles.label}>{entry.label}</span>
            <span className={styles.chords}>
              {entry.keys.map((chord) => (
                <span key={chord.join('+')} className={styles.chord}>
                  {chord.map((part) => (
                    <kbd key={part} className={styles.key}>
                      {keyLabel(part, mac)}
                    </kbd>
                  ))}
                </span>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
```

`web/src/shortcuts/ShortcutsReference.tsx`:

```tsx
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

import { matchShortcuts } from './catalog'
import { isMacPlatform } from './keys'
import styles from './Reference.module.css'
import ShortcutList from './ShortcutList'

// shortcutsMarker is the budget check's marker for this lazy chunk.
export const shortcutsMarker = 'crush-lazy:shortcuts'

// ShortcutsReference is the inside of the reference's Modal: the search
// and the filtered list. The count of matches is plain text, never a live
// region.
export default function ShortcutsReference() {
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const [mac] = useState(isMacPlatform)
  const matches = matchShortcuts(query, mac)
  // The Modal focused its own root while this chunk loaded; the search
  // takes the focus once it exists, once.
  useEffect(() => {
    const dialog = search.current?.closest<HTMLElement>('[role="dialog"]')
    if (dialog !== null && dialog !== undefined && document.activeElement === dialog) {
      search.current?.focus()
    }
  }, [])
  // Enter in the search is a search, not a submit: nothing else takes it.
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
    }
  }
  return (
    <>
      <div className={styles.searchRow} data-marker={shortcutsMarker}>
        <input
          ref={search}
          type="search"
          className={styles.search}
          aria-label="Search shortcuts"
          placeholder="Search shortcuts"
          data-autofocus=""
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>
      <div className={styles.list} tabIndex={0} role="group" aria-label="Shortcuts">
        <ShortcutList entries={matches} mac={mac} />
        {matches.length === 0 ? <p className={styles.empty}>No shortcut matches.</p> : null}
      </div>
    </>
  )
}
```

`web/src/shortcuts/ShortcutsHost.tsx`:

```tsx
import { Component, Suspense, lazy, useEffect, useId, type ReactNode } from 'react'

import { isComposingKey } from '../composer/editor/keymap'
import { topDialog } from '../interactions/focus'
import Modal from '../interactions/Modal'
import { isMacPlatform, isReferenceChord } from './keys'
import type { ShortcutsLauncher } from './launcher'
import styles from './Reference.module.css'

const ShortcutsReference = lazy(() => import('./ShortcutsReference'))

class ReferenceBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (this.state.failed) {
      return <p className={styles.empty}>The shortcuts could not load. Reload the page to try again.</p>
    }
    return this.props.children
  }
}

// useShortcutKeys binds Mod+/ on the window: it opens the reference, and
// closes it while it is the dialog on top. A held key, an IME composition,
// a key another handler took and any other dialog leave it alone (Ruling
// R8). The composer has no use for the chord, so it works there too.
export function useShortcutKeys(launcher: ShortcutsLauncher, mac: boolean = isMacPlatform()): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || isComposingKey(event) || !isReferenceChord(event, mac)) {
        return
      }
      // Another dialog on top owns the keyboard; the reference on top is
      // closed by its own chord.
      const top = topDialog()
      if (top !== null && top.querySelector('[data-shortcuts-reference]') === null) {
        return
      }
      event.preventDefault()
      launcher.toggle()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [launcher, mac])
}

// ShortcutsHost is the reference's first-paint half: the Modal, so the
// focus is recorded and the shell goes inert in the commit that opens it,
// around the lazy list.
export default function ShortcutsHost({ launcher }: { launcher: ShortcutsLauncher }) {
  const titleId = useId()
  return (
    <Modal labelledBy={titleId} onEscape={() => launcher.close()}>
      <div className={styles.contents} data-shortcuts-reference="">
        <div className={styles.header}>
          <h2 id={titleId} className={styles.title}>
            Keyboard shortcuts
          </h2>
        </div>
        <ReferenceBoundary>
          <Suspense fallback={<p className={styles.empty}>Loading the shortcuts…</p>}>
            <ShortcutsReference />
          </Suspense>
        </ReferenceBoundary>
      </div>
    </Modal>
  )
}
```

`web/src/settings/ShortcutsSection.tsx`:

```tsx
import { useState } from 'react'

import { shortcutCatalog } from '../shortcuts/catalog'
import { isMacPlatform } from '../shortcuts/keys'
import ShortcutList from '../shortcuts/ShortcutList'
import { SettingRow } from './Section'
import type { SettingsSectionDef, SettingsSectionProps } from './sections'
import styles from './Settings.module.css'

function ShortcutsBody({ services }: SettingsSectionProps) {
  const [mac] = useState(isMacPlatform)
  return (
    <>
      <SettingRow title="Search" description={`${mac ? '⌘' : 'Ctrl'}+/ opens the reference anywhere in the tab.`}>
        <button type="button" className={styles.button} aria-label="Search the shortcuts" onClick={() => services.shortcuts.open()}>
          Search
        </button>
      </SettingRow>
      <ShortcutList entries={shortcutCatalog} mac={mac} />
    </>
  )
}

export const shortcutsSection: SettingsSectionDef = { id: 'shortcuts', label: 'Keyboard shortcuts', Body: ShortcutsBody }
```

- [ ] **Step 8: Register the section, the services and the shell**

In `web/src/settings/sections.ts`, add `import { shortcutsSection } from './ShortcutsSection'`
and append `shortcutsSection` to `settingsSections`.

In `web/src/settings/services.ts`, add
`import type { ShortcutsLauncher } from '../shortcuts/launcher'` and the
field `shortcuts: ShortcutsLauncher`. In `web/src/settings/testing.ts`,
add `import { createShortcutsLauncher } from '../shortcuts/launcher'` and
`shortcuts: createShortcutsLauncher(),` to `settingsServices`.

In `web/src/theme/settingsColors.test.ts`, add:

```ts
import referenceCss from '../shortcuts/Reference.module.css?raw'
```

```ts
pinned('the shortcuts reference', referenceCss, [
  ['ref-fg', 'ref-surface'],
  ['ref-secondary-fg', 'ref-surface'],
  ['ref-muted-fg', 'ref-surface'],
  ['ref-fg', 'ref-field-bg'],
  ['ref-muted-fg', 'ref-field-bg'],
  ['ref-fg', 'ref-badge-bg'],
])
```

In `web/src/App.tsx`, add the imports:

```ts
import { createShortcutsLauncher } from './shortcuts/launcher'
import ShortcutsHost, { useShortcutKeys } from './shortcuts/ShortcutsHost'
```

in `Shell`, before the settings services:

```ts
  const [shortcuts] = useState(createShortcutsLauncher)
  const shortcutsOpen = useSyncExternalStore(shortcuts.subscribe, shortcuts.get)
  useShortcutKeys(shortcuts)
```

add `shortcuts` to the `settings` services object and its dependencies;
add `|| shortcutsOpen !== null` to `modal`; change `settingsInert` to:

```ts
  const settingsInert =
    securePrompt !== null || signInRequest !== null || shortcutsOpen !== null ? { inert: '' } : {}
  // The reference sits over Settings, under a sign-in and a secure prompt.
  const shortcutsInert = securePrompt !== null || signInRequest !== null ? { inert: '' } : {}
```

and render, after the settings block and before the sign-in block:

```tsx
      {shortcutsOpen !== null ? (
        <div {...shortcutsInert}>
          <ShortcutsHost key={shortcutsOpen} launcher={shortcuts} />
        </div>
      ) : null}
```

In `web/scripts/budget.mjs`, add `{ name: 'Shortcuts', text: 'crush-lazy:shortcuts' },`
to `lazyMarkers`. In `web/THIRD_PARTY_NOTICES.md`, add after the settings
entry:

```markdown
- `web/src/shortcuts/Reference.module.css`
  (`packages/client/ui-shortcuts/src/client/Reference.module.css`).
```

- [ ] **Step 9: Run the tests and the type check**

Run: `cd web && npm run typecheck && npx vitest run src/shortcuts src/settings src/theme src/App.test.tsx; cd ..`
Expected: PASS. `ShortcutList` is reached from both lazy chunks; Vite
puts it in a shared chunk, never in first paint.

- [ ] **Step 10: Rebuild, check the budget and commit**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: every test passes; `Shortcuts: lazy (…)` among eight markers;
first paint up by the host, the keys and the launcher only.

```bash
git add web/src/shortcuts web/src/settings web/src/theme/settingsColors.test.ts web/src/App.tsx web/scripts/budget.mjs web/THIRD_PARTY_NOTICES.md internal/web/dist
git commit -m "feat(web): add the keyboard shortcuts reference on Mod+/"
```

---
## Task 17: The preview banner goes

The spec's M6 row: "The preview banner goes away." The banner row held
three things: the "Preview: the new web UI is incomplete" text, the theme
select (in Settings > General since Task 12), and, below the drawer
breakpoint, the button that opens the sidebar drawer. The text and the
select go; the opener stays in a bare top bar drawn only below 768 px, so
the narrow layout keeps a way into the sidebar and the drawer and the
side-panel overlay still hang under it. Above the breakpoint nothing sits
over the columns any more. The browser specs that waited on the banner
text, and the axe helper that switched the theme through its select, move
to the frame and to Settings.

**Files:**
- Modify: `web/src/layout/AppFrame.tsx` (the banner, `choosePreference`)
- Modify: `web/src/layout/AppFrame.module.css` (`.banner`, `.bannerText`,
  `.theme`, `.themeSelect`, the two `inset` rules)
- Modify: `web/src/theme/app.css` (`--crush-layout-banner-height`)
- Modify: `web/src/layout/AppFrame.test.tsx`
- Modify: `web/e2e/shell.spec.ts`, `web/e2e/accessibility.spec.ts`
  (`darkTheme`, the first scan)

**Interfaces:**
- Consumes: `ThemeStore`, `createThemeStore` (Task 12); the Settings
  dialog, its trigger and the General section's Theme radios (Tasks 11, 12).
- Produces: the narrow `div[data-topbar]` holding the "Open sidebar"
  button; the custom property `--crush-layout-topbar-height` (0 at 768 px
  and up, 30 px below); the e2e helper `darkTheme(page)` through Settings.

- [ ] **Step 1: Change the frame tests to the frame without a banner**

In `web/src/layout/AppFrame.test.tsx`, replace
`it('shows the preview banner above everything', …)` and
`it('renders the connection status row above the columns', …)` with:

```tsx
  it('draws no preview banner and no theme select', () => {
    render(
      <AppFrame sidebar={<p>sidebar</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    expect(screen.queryByText('Preview: the new web UI is incomplete')).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Theme' })).toBeNull()
    expect(document.querySelector('[data-topbar]'), 'a wide window has no top bar').toBeNull()
    expect(screen.getByText('sidebar')).toBeInTheDocument()
    expect(screen.getByText('conversation')).toBeInTheDocument()
  })

  it('renders the connection status row above the columns', () => {
    render(
      <AppFrame sidebar={<p>sidebar</p>} status={<p>Reconnecting…</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    const status = screen.getByText('Reconnecting…')
    const frame = screen.getByTestId('app-frame')
    expect(status.compareDocumentPosition(frame) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('keeps the sidebar opener in a narrow top bar', () => {
    setMediaQueryMatches('(max-width: 767px)', true)
    render(
      <AppFrame sidebar={<p>sidebar</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    const bar = document.querySelector('[data-topbar]')
    expect(bar).not.toBeNull()
    expect(bar).toContainElement(screen.getByRole('button', { name: 'Open sidebar' }))
    expect(bar).toHaveTextContent('»')
  })
```

and replace `it('applies the chosen theme and stores the preference', …)`
with (adding `act` to the Testing Library import and
`import { createThemeStore } from '../theme/preference'`):

```tsx
  it('paints the preference Settings writes and stores it', () => {
    const storage = memoryStorage()
    const theme = createThemeStore(storage)
    render(
      <AppFrame storage={storage} theme={theme} sidebar={<p>sidebar</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    expect(document.documentElement.dataset.dsTheme).toBe('light')
    act(() => theme.set('dark'))
    expect(storage.getItem('crush.theme')).toBe('dark')
    expect(document.documentElement.dataset.dsTheme).toBe('dark')
    act(() => theme.set('light'))
    expect(document.documentElement.dataset.dsTheme).toBe('light')
  })
```

Any other case in the file that found the opener through the banner
keeps working: the button keeps its name, `aria-controls` and
`aria-expanded`.

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/layout/AppFrame.test.tsx; cd ..`
Expected: FAIL: the banner text and the Theme select are still drawn,
and no `[data-topbar]` exists.

- [ ] **Step 3: Take the banner out**

In `web/src/layout/AppFrame.tsx`, delete `choosePreference` and the
`ThemePreference` and `ChangeEvent` imports it alone used (the frame
still calls `usePaintTheme(themeStore)`, which paints the preference),
and replace the whole `<div className={styles.banner}>…</div>` element
with:

```tsx
        {/* Below the breakpoint the drawer's own toggle is hidden with the
            panel, so a bare top bar carries the opener. Above it nothing
            sits over the columns: the preview banner is gone (M6). */}
        {narrow ? (
          <div className={styles.topbar} data-topbar="">
            <button
              ref={opener}
              type="button"
              className={styles.opener}
              onClick={() => setDrawerOpen(true)}
              aria-label="Open sidebar"
              aria-controls={panelId}
              aria-expanded={drawerOpen}
            >
              »
            </button>
          </div>
        ) : null}
```

Update the comment on the `status` prop to "rendered above the columns".

In `web/src/layout/AppFrame.module.css`, replace the `.banner`,
`.bannerText`, `.theme` and `.themeSelect` rules with:

```css
/* The narrow top bar: only the sidebar opener, under 768px. */
.topbar {
  display: flex;
  flex: none;
  align-items: center;
  height: var(--crush-layout-topbar-height);
  padding: 0 8px;
  background: var(--dsw-alias-bg-layer-2);
  border-bottom: 1px solid var(--dsw-alias-border-l2);
}
```

and in the two rules that read `inset: var(--crush-layout-banner-height) …`
(the drawer and the side-panel overlay), change the property to
`--crush-layout-topbar-height`.

In `web/src/theme/app.css`, replace `--crush-layout-banner-height: 30px;`
with `--crush-layout-topbar-height: 0px;` and add after the `:root`
block:

```css
@media (max-width: 767px) {
  :root {
    --crush-layout-topbar-height: 30px;
  }
}
```

- [ ] **Step 4: Run the frame tests and the whole suite**

Run: `cd web && npm run typecheck && npm test; cd ..`
Expected: PASS, and the preview banner's own names are gone (the word
"banner" alone also names the preview pane's notices, a design token
and the connection row's comment, so the check names the banner's
pieces, Ruling R11):

```bash
grep -rnE "styles\.banner|bannerText|--crush-layout-banner-height|Preview: the new web UI|preview banner" web/src --include=*.ts --include=*.tsx --include=*.css | grep -v '\.test\.' || echo "no preview banner left"
```

prints the echo.

- [ ] **Step 5: Move the browser specs off the banner**

In `web/e2e/shell.spec.ts`, `test('boots from the launch link …')`,
replace the banner line with:

```ts
  await expect(page.getByRole('navigation', { name: 'Sessions' })).toBeVisible()
  await expect(page.getByText('Preview: the new web UI is incomplete')).toHaveCount(0)
```

In `web/e2e/accessibility.spec.ts`, in the first test replace the banner
line with `await expect(page.getByRole('navigation', { name: 'Sessions' })).toBeVisible()`,
and replace `darkTheme` and its comment with:

```ts
// darkTheme switches through Settings > General, the app's own control,
// so the scan runs on the tokens the app paints, with no rule
// exclusions. It closes Settings again, so it runs before any other
// dialog is opened.
async function darkTheme(page: Page) {
  await page.getByRole('button', { name: 'Settings' }).click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await settings.getByRole('radio', { name: 'Dark' }).check()
  await page.keyboard.press('Escape')
  await expect(settings).toHaveCount(0)
  await expect(page.locator('html')).toHaveAttribute('data-ds-theme', 'dark')
}
```

and change the two comments that say "a modal makes the banner's select
inert" to "a modal makes the Settings trigger inert".

- [ ] **Step 6: Run the browser suite**

Run: `cd web && npm run build && LD_LIBRARY_PATH=/tmp/alsa-stub npm run e2e; cd ..`
Expected: every spec passes: shell, chat, composer, interactions, right,
right-overlay, image-zoom and accessibility. A narrow case that clicked
"Open sidebar" still finds it, now in the top bar.

- [ ] **Step 7: Commit**

```bash
git add web/src/layout web/src/theme/app.css web/e2e/shell.spec.ts web/e2e/accessibility.spec.ts internal/web/dist
git commit -m "feat(web): drop the preview banner"
```

---
## Task 18: `docs/web-mode.md` rewritten, the README's web mode section updated

`docs/web-mode.md` still describes the old UI under M0's "being rebuilt"
note (the holodeck, the chronoline, browsing, the display settings, the
palette), and the README says the tab "serves a placeholder page for
now". The spec's cleanup note says the guide keeps its note until M6;
this task replaces it with a guide to the UI M1 to M6 built. The parts
that did not change (starting, signing the tab in, WSL, the AWS SSO card,
GPG and SSH prompts, client/server mode, the security model) keep their
text, edited only where an entry point moved. Every control the guide
names is named the way the UI names it (the accessible names the browser
specs use), so a reader can find it.

**Files:**
- Modify: `docs/web-mode.md` (whole file)
- Modify: `README.md` (the "Web mode" section under the client/server
  notes)

**Interfaces:**
- Consumes: the names of Tasks 5 to 17 ("Session panel", "Settings",
  "Keyboard shortcuts", "Stop web mode", "Initialize project", "Reload
  configuration"), the M1 to M5 surfaces as their specs and plans name
  them.
- Produces: the user guide the PR points to.

- [ ] **Step 1: Write the guide**

Replace `docs/web-mode.md` with the text below. The sections "How the tab
signs in", "WSL", "AWS SSO", "GPG and SSH prompts" and "Security model"
are the current file's, word for word.

````markdown
# Web mode

Web mode serves a running Crush to a browser tab. The terminal stays open
next to the tab, and either side can drive the work: prompts, permission
requests, questions, the input mode and the files are shared. The tab is
modelled on the DeepSeek Harness web client: a sessions sidebar on the
left, the conversation in the middle, and a side panel on the right.

## Starting web mode

To start with a tab:

```sh
crush --web
```

To make it the default, set the option in your config:

```sh
# crushrc
option web true
```

```json
{ "options": { "web": true } }
```

An explicit `--web` wins over the option, so `crush --web=false` turns off a
default you set.

In a running session, type `/web`. Crush starts the gateway if it is not
running, shows the link in a notification, copies it to the clipboard, and
opens a tab. The notification stays for 30 seconds, so a slow or missing
browser never hides the link.

Each Crush process serves its own gateway on `127.0.0.1` at its own random
port, so two terminals give two independent tabs, one per process. While the
gateway runs, the status bar carries a `WEB` badge.

## How the tab signs in

Each gateway run generates a random token. It is the only credential the tab
gets; there is no cookie.

The browser opener never receives the link, because another local user can
read a process's arguments. It receives a private redirect file instead:

- The file is `launch.html` in a `crush-web-*` directory created with `0700`
  permissions, under `$XDG_RUNTIME_DIR` when that directory exists and under
  the temp directory otherwise.
- The file itself is `0600` and holds an HTML redirect to the link.
- Crush removes it when the first tab signs in, two minutes after writing it
  when no tab has signed in, and when the process exits.

The link appears in the terminal notification and in the clipboard. Opening
it in a new tab checks the token with `POST /api/auth`, keeps it in the tab's
`sessionStorage`, and strips it from the address bar. A reload keeps the tab
signed in.

`sessionStorage` belongs to the tab. A tab you duplicate, and a window the
tab opens itself, inherit it and are signed in too. Any other new tab starts
empty and shows a page titled "This tab is not linked to a crush session":

> This tab has no link to a crush session: the run has ended, or the tab was
> opened without its link. In the crush terminal, run `/web` to open a working
> link. Each new tab needs its own link from `/web`.

The link is the same for the whole run. It stops working when Crush exits,
and a token that a tab stored from an earlier run is dropped when the gateway
refuses it.

## WSL

Under WSL the launch file is a Linux path, which a Windows browser cannot
read. Crush maps it with `wslpath -w` and opens the result, so the tab loads
through a `file://wsl.localhost/<distro>/...` address. On older Windows
builds `wslpath -w` answers with a `\\wsl$\<distro>\...` path instead, and
Crush opens either form. `wslpath` ships with WSL.

Crush detects WSL through the `WSL_DISTRO_NAME` environment variable only. A
shell reached through `ssh` or `su` inside WSL may not have it. Crush then
treats the machine as plain Linux and hands the opener a plain
`file:///run/user/...` or `file:///tmp/...` address that the Windows browser
cannot read: either no tab opens, or the browser shows an error page. The link
still appears in the terminal. Paste it into a browser on the Windows side, or
start Crush from a normal WSL terminal where `WSL_DISTRO_NAME` is set.

When Crush does detect WSL but `wslpath` is missing or fails, the open fails
outright: Crush does not fall back to the link. The terminal then shows "Web
mode is running. Open <link>" with the link, for 30 seconds, so copy it into a
browser on the Windows side.

## The tab

- **Sidebar.** The working directory's name and branch, **New Session**,
  and every top-level session, newest first. A row shows whether its
  session is running, has a prompt queued, or waits for you (a permission
  or a question), and marks a session that changed since you last opened
  it. **Rename session**, **Copy ID**, **Open in terminal** and **Delete
  session** act on one row; a running session, or the one the terminal
  shows, cannot be deleted. **Settings** sits at the bottom of the
  sidebar. **Collapse sidebar** folds it to a rail; below 768 px it opens
  as a drawer from **Open sidebar** at the top left.
- **Conversation.** The session's messages, streamed as they arrive, with
  Markdown, code, math, reasoning, and each tool call as a row you can
  open (a terminal card for commands, a diff for edits, a tree of
  subagent calls). Older messages load as you scroll up; **Back to
  bottom** returns to the live end. The header shows the session's
  context use and cost, the **Session panel** toggle and the **Side
  panel** toggle.
- **Composer.** Type a prompt and press Enter. `/` at the start opens
  commands, skills, MCP prompts and Crush actions (compact, export, goal
  and loop, note, side question); `@` mentions a file; a draft that
  starts with `!` runs a shell command. Attach files by dropping them or
  with **Attach files**. The model and reasoning picker, the
  permissions picker (Ask or Auto-approve) and plan mode sit under the
  field. A prompt sent while a turn runs queues behind it; **Stop**
  cancels the turn. Each session keeps its own draft in the browser.
- **Approvals and questions.** A permission request or a question batch
  appears as a card in place of the composer: Enter answers (a request
  flagged as dangerous answers Deny), Escape denies or cancels.

The tab does not follow the terminal: it has its own open session, and
several sessions can run at once, each driven from the tab. **Open in
terminal** asks the terminal to show a session.

## The side panel

**Side panel** in the conversation header opens a dock of at most two
panes, laid out per session and saved in the browser. Its tabs are:

- **Files**: the working directory as a tree, with a name search. Ignored
  files are listed greyed; a link out of the working directory is listed
  but never opens.
- **Review**: the files the session and its subagents edited, each as a
  diff from its first version to its latest.
- **Previews** of Markdown, code and images, opened from the tree, the
  search, the review, or a tool row's **Open in the side panel**.

## The session panel

**Session panel** in the conversation header shows what runs around the
open session. It docks beside the conversation by default when the
window is wide enough; hiding it is remembered for every session. In a
narrow window it lays over the transcript instead, closing on Escape or a
click outside. A section shows only when it has something in it, so a
session with nothing running shows no panel at all, and the conversation
keeps its full width; opened over the transcript, the panel then says
"Nothing is running in this session." While the tab is in the
background, the panel stops reading the job list.

- **Subagents**: each subagent the session started, running ones first,
  with its state and elapsed time, and its own error when it failed.
  Choosing a subagent the session started directly scrolls the
  conversation to the call that started it and opens it.
- **Shared tasks**: the Agent Team board the session leads, in progress
  first, each task opening to its description, owner and blockers, and
  the session's teammates with **Message** and **Interrupt** (press
  twice to confirm).
- **Background jobs**: the commands the agent left running in the
  background for this session or its subagents, with their state and
  output. **Stop** (press twice) ends one; the agent is told it ended.
  Jobs are listed only when Crush runs in one process: in client/server
  mode they run in the server, and the section says so.

## Settings

**Settings** opens a dialog with five sections:

- **General**: the theme (Light, Dark or System), the text, code and
  terminal font sizes, and **Clear saved drafts**, which removes every
  session's unsent draft from this browser.
- **Models and providers**: the main and the small model, and every
  provider the sign-in knows with **Sign in**.
- **Systems**: the language servers with their state and diagnostics
  (**Start**, **Stop all**), the MCP servers with their state, tools and
  prompts (**Start**, **Refresh**, **Enable**, **Disable**, **Sign in**),
  and the Docker MCP catalog.
- **Config**: **Reload configuration** (the section says when a config
  file changed on disk), the **Agent Teams** switch, **Initialize
  project**, the skills with **Enable** and **Disable** for this
  repository and **Reload skills**, and **Stop web mode**.
- **Keyboard shortcuts**: every key the tab binds.

The theme, the font sizes, the session panel's docking, the side panel's
layouts, the unread markers and the drafts live in this browser's
storage, not in the config.

## Keyboard shortcuts

`Ctrl+/` (`Cmd+/` on macOS) opens a searchable list of the keys from
anywhere in the tab, the composer included; press it again or Escape to
close it.

## Signing in to providers

Open the dialog with **Sign in to a provider…** at the bottom of the model
picker, or with **Sign in** beside a provider in Settings > Models and
providers. When a provider login expires, a toast says so and carries a
**Sign in** button.

With an API key, type it and sign in: Crush checks the key with the
provider before saving it to the global config, with the same scope and
file the terminal's key dialog writes. A key that contains a shell
expression (`$` or a backtick) is refused, because only the terminal
expands those. With an account, the dialog shows the provider's device
code or a link to its sign-in page and waits for the provider. The
gateway runs one sign-in at a time, and starting another one stops the
running flow.

ChatGPT's browser flow uses the fixed loopback ports 1455 and 1457, which
Codex also uses; when both are busy the sign-in answers "Another sign-in is
using the callback port. Finish or cancel it first."

Signing in never switches the model: choose one in the picker or in
Settings afterwards. On a first run there is no provider and no agent;
choosing the first model and starting the agent still happens in the
terminal's onboarding.

## AWS SSO

When a Bedrock request needs refreshed AWS credentials, Crush runs the
provider's refresh command, such as `aws sso login`. The tab shows an **AWS
sign-in** card with the command, a link to **Open the AWS sign-in page** once
the command prints a URL, and the status **Waiting for the AWS CLI to
finish**.

The command runs where Crush runs, next to the model calls. In client/server
mode that is the machine with the server. The terminal shows its own dialog
for the same refresh, and the tab's card follows it: it appears when the
refresh starts, fills in the URL when the command prints one, and clears when
the refresh succeeds. A failed refresh stays on the card as the error with a
**Dismiss** button.

## GPG and SSH prompts

When a GPG operation or an SSH connection needs typed input or a
confirmation, Crush shows the prompt in the terminal and in the tab at the
same time, with the same message and key details. The tab labels it **Secure
prompt** and names the field **Passphrase**, **PIN** or **Password**;
**Unlock** sends it and **Cancel** dismisses it. A confirmation prompt shows
**Confirm** and **Decline**.

The first answer wins. When the terminal answers first, the tab closes the
dialog and toasts **Answered in the terminal**. When the tab answers first,
the terminal dialog closes. A late answer from the tab is refused with "The
prompt was already answered or has expired." and shows as a toast.

Security key touches work differently. The touch on the key is the approval,
and the terminal answers the prompt by itself. The tab shows no dialog and no
notice for one; it shows a warning toast carrying the prompt's message. An
answer or cancel from the tab is refused.

The tab sends the secret in the request body, clears the field when you
submit, and keeps no copy.

## Stopping web mode

Settings > Config > **Stop web mode** (press twice) disconnects every tab of
this gateway; each shows "Crush has stopped. Run /web in Crush to
reconnect." The terminal keeps running and the session is
untouched. The terminal's command palette (`Ctrl+P`) lists **Stop Web
Mode** while a gateway runs, which does the same. Run `/web` to start a new
gateway; the new link works in the same tab. If the terminal exits
instead, the tab says the session ended and points at the same `/web`
command.

## Client/server mode

With `CRUSH_CLIENT_SERVER=1`, Crush runs as a client of a Crush server. Web
mode works the same way: `crush --web` and `/web` start a gateway in the
client process, and the tab mirrors that client's workspace.

Sign-in flows and their loopback callback listeners run in the client
process, and the credential is saved through the server, so it lands in the
config of the machine that runs the server. GPG and SSH prompts come from
the server's tools, and the first answer still wins. Background jobs run in
the server and are not listed in the session panel.

## Security model

- The gateway binds `127.0.0.1` on a random port and is not reachable from
  another machine.
- `Host` must name the gateway's own address and port, either
  `127.0.0.1:<port>` or `localhost:<port>`. Anything else answers 403.
- Every request that changes state must carry an `Origin` for that same
  address. A missing `Origin` is accepted only on GET and HEAD. A cross-origin
  request answers 403 "cross-origin request rejected".
- Every `/api` request except `POST /api/auth` carries
  `Authorization: Bearer <token>`. A WebSocket upgrade cannot set that header,
  so the stream sends the token in the `crush.auth.<token>` subprotocol and
  the gateway selects `crush.v2`. Crush sets no cookie.
- The token travels in the URL fragment, which the browser never sends to the
  server, and lives in the tab's `sessionStorage`, which is isolated per
  origin including the port. Crush does not log it, and a secret-bearing
  request that puts its secret in a query string is refused with "secrets are
  accepted in the request body only".
- The launch file keeps the token out of the browser opener's process
  arguments, where other local users could read it. It is `0600` in a `0700`
  directory, and it is removed as described above.
- The link stays in the terminal notification, in the clipboard and in any
  clipboard history until Crush exits.
- Secrets typed in the tab, such as API keys, passphrases and SSH answers, are
  sent only in request bodies, never echoed in a response or an event, and
  never written to the log. The field is cleared when you submit.
- Web mode assumes a single-user host. It does not defend against another
  process running as your user.

## Troubleshooting

- **The tab says "This tab is not linked to a crush session".** The tab has
  no valid token. Run `/web` in the terminal and open the link it shows. A
  tab left over from an earlier run cannot sign back in; close it.
- **No tab opens on WSL, or the browser shows a file error.** See WSL above:
  paste the link from the terminal into a Windows browser.
- **"Another sign-in is using the callback port. Finish or cancel it
  first."** Both fixed ports 1455 and 1457 are in use; free them and start
  again.
- **"The prompt was already answered or has expired."** The GPG or SSH
  prompt was answered elsewhere, or the command that asked has ended.
- **"The agent is busy with a run; reload once it finishes."** A config
  reload waits for the running turn; reload again when it ends.
- **The session panel shows no background jobs in client/server mode.**
  The jobs run in the server process; the terminal's `job_output` and
  `job_kill` tools still reach them.
````

- [ ] **Step 2: Update the README**

In `README.md`, under `### Web mode`, replace the paragraph that starts
"The web UI is being rebuilt" with:

```markdown
The tab is a full web client modelled on the DeepSeek Harness web UI: a
sessions sidebar with several sessions running at once, the streamed
conversation and composer, approval and question cards, a side panel with
the file tree, reviews and previews, a session panel with subagents, the
Agent Team board and background jobs, and Settings. The gateway is
loopback only, with a per-run token sent as a header, and a private launch
file for the browser opener. See [docs/web-mode.md](docs/web-mode.md) for
the guide, the security model, client/server mode and troubleshooting.
```

- [ ] **Step 3: Check nothing stale is left**

Run:

```bash
grep -niE "holodeck|chronoline|\bHUD\b|browse here|display settings|web_display|being rebuilt|placeholder|cinematic|transmission log" docs/web-mode.md README.md || echo "no stale web mode terms"
```

Expected: the echo.

- [ ] **Step 4: Commit**

```bash
git add docs/web-mode.md README.md
git commit -m "docs: rewrite the web mode guide for the new web UI"
```

---
## Task 19: The webfake `m6` panels-and-settings scenario

The browser specs need a session with something in every panel section
and a gateway with something on every settings page. `m6` is the `m3`
composer scenario (its model config, skills and commands feed Settings)
plus `SeedM6`: the session "Run the parser team", whose agent call started
the subagent "Map the tokenizer" (its session id is the call's
`<message>$$<call>` id, so the panel can jump to it); a finished subagent;
an Agent Team the session leads (teammate alice, three tasks, one
blocked); three background jobs (a running dev server of the session, a
failed test run of its subagent, and a job of `s1` the panel must not
show); two language servers (one ready with diagnostics, one failed); three
MCP servers (connected, waiting for a sign-in with an auth address, and
disabled); Docker MCP available; and a project that still needs
initializing. The team and run files are written into the fake's team
directory over `SeedHolodeck`'s, with real start times, because the run
registry drops a running entry older than 35 minutes.

**Files:**
- Create: `internal/web/webtest/seed_m6.go`, `internal/web/webtest/seed_m6_test.go`
- Modify: `internal/web/cmd/webfake/main.go`

**Interfaces:**
- Consumes: `Fake.AddSession`, `AddMessage`, `SetJob` (Task 2),
  `SetProjectNeedsInit` (Task 3), `Fake.LSP`, `LSPDiagnostics`, `MCP`,
  `MCPPending`, `AuthURL`, `writeFileAtomic` (`seed.go`),
  `SignInSeams` (`seed_m4.go`); `agentteam.State`, `agentrun.Run`.
- Produces (Go): `const PanelSession = "s-m6-panel"`,
  `const PanelChild = "s-m6-panel-a$$m6-tc-agent"`,
  `func SeedM6(f *Fake, teamDir string, clock time.Time) error`.
- Produces (webfake): `WEBFAKE_SCENARIO=m6`, with Docker MCP available and
  the m4 sign-in providers (Hyper, GitHub Copilot, OpenAI, xAI, Anthropic).

- [ ] **Step 1: Write the failing seed test**

`internal/web/webtest/seed_m6_test.go`:

```go
package webtest

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/charmbracelet/crush/internal/agentrun"
	"github.com/charmbracelet/crush/internal/agentteam"
	"github.com/stretchr/testify/require"
)

func TestSeedM6FillsEveryPanelAndPage(t *testing.T) {
	t.Parallel()
	f := NewFake()
	teamDir := t.TempDir()
	clock := time.Unix(1_800_000_000, 0)
	require.NoError(t, SeedM6(f, teamDir, clock))

	lead, err := f.GetSession(t.Context(), PanelSession)
	require.NoError(t, err)
	require.Equal(t, "Run the parser team", lead.Title)
	child, err := f.GetSession(t.Context(), PanelChild)
	require.NoError(t, err)
	require.Equal(t, PanelSession, child.ParentSessionID)
	msgs, err := f.ListMessages(t.Context(), PanelSession)
	require.NoError(t, err)
	require.Len(t, msgs, 3)

	jobs := f.BackgroundJobs()
	require.Len(t, jobs, 3)
	sessions := map[string]string{}
	for _, job := range jobs {
		sessions[job.ID] = job.SessionID
	}
	require.Equal(t, map[string]string{"m6-dev": PanelSession, "m6-test": PanelChild, "m6-other": "s1"}, sessions)

	var team agentteam.State
	data, err := os.ReadFile(filepath.Join(teamDir, "team.json"))
	require.NoError(t, err)
	require.NoError(t, json.Unmarshal(data, &team))
	require.Len(t, team.Tasks, 3)
	require.Equal(t, PanelSession, team.Tasks[0].SessionID)

	runs, err := agentrun.LoadErr(filepath.Join(teamDir, "agents.json"))
	require.NoError(t, err)
	require.Len(t, runs, 3, "the running and the just-finished runs are fresh enough to list")

	require.Contains(t, f.LSP, "gopls")
	require.Contains(t, f.MCP, "github")
	require.Equal(t, "github", f.MCPPending[0].Name)
	needs, err := f.ProjectNeedsInitialization()
	require.NoError(t, err)
	require.True(t, needs)
}
```

- [ ] **Step 2: Run it to verify it fails**

Run: `go test ./internal/web/webtest -run TestSeedM6 -count=1`
Expected: FAIL to compile with `undefined: SeedM6` and `undefined:
PanelSession`.

- [ ] **Step 3: Write the seed**

`internal/web/webtest/seed_m6.go`:

```go
package webtest

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"time"

	"github.com/charmbracelet/crush/internal/agent/tools/mcp"
	"github.com/charmbracelet/crush/internal/agentrun"
	"github.com/charmbracelet/crush/internal/agentteam"
	"github.com/charmbracelet/crush/internal/lsp"
	"github.com/charmbracelet/crush/internal/message"
	"github.com/charmbracelet/crush/internal/session"
	"github.com/charmbracelet/crush/internal/shell"
	"github.com/charmbracelet/crush/internal/workspace"
)

const (
	// PanelSession is the session the M6 browser specs open.
	PanelSession = "s-m6-panel"
	panelMessage = PanelSession + "-a"
	panelCall    = "m6-tc-agent"
	// PanelChild is the subagent the panel session's agent call started;
	// its id is the call's, the way the coordinator names it.
	PanelChild = panelMessage + "$$" + panelCall
)

// SeedM6 adds what the M6 browser surfaces show: the panel session and
// its subagent, the team it leads and its runs (written into teamDir over
// SeedHolodeck's files), three background jobs, the LSP and MCP servers
// the Systems page lists, and a project that needs initializing. Call it
// before the gateway starts: the server maps are read without a lock.
func SeedM6(f *Fake, teamDir string, clock time.Time) error {
	at := clock.Unix()
	f.AddSession(session.Session{ID: PanelSession, Title: "Run the parser team", CreatedAt: at, UpdatedAt: at + 4})
	f.AddSession(session.Session{ID: PanelChild, ParentSessionID: PanelSession, Title: "Map the tokenizer", CreatedAt: at + 1, UpdatedAt: at + 2})
	input, err := json.Marshal(map[string]string{"prompt": "Map the tokenizer entry points"})
	if err != nil {
		return err
	}
	f.AddMessage(message.Message{
		ID: PanelSession + "-u", SessionID: PanelSession, Role: message.User, CreatedAt: at, UpdatedAt: at,
		Parts: []message.ContentPart{message.TextContent{Text: "Split the parser work across the team"}},
	})
	f.AddMessage(message.Message{
		ID: panelMessage, SessionID: PanelSession, Role: message.Assistant, CreatedAt: at + 1, UpdatedAt: at + 1,
		Model: "claude-sonnet", Provider: "anthropic",
		Parts: []message.ContentPart{
			message.TextContent{Text: "A subagent maps the tokenizer while alice ports the parser."},
			message.ToolCall{ID: panelCall, Name: "agent", Input: string(input), Finished: true},
			message.Finish{Reason: message.FinishReasonToolUse, Time: at + 1},
		},
	})
	f.AddMessage(message.Message{
		ID: PanelSession + "-t", SessionID: PanelSession, Role: message.Tool, CreatedAt: at + 2, UpdatedAt: at + 2,
		Parts: []message.ContentPart{message.ToolResult{ToolCallID: panelCall, Name: "agent", Content: "The tokenizer starts in lexer.go."}},
	})
	f.AddMessage(message.Message{
		ID: PanelChild + "-a", SessionID: PanelChild, Role: message.Assistant, CreatedAt: at + 1, UpdatedAt: at + 1,
		Model: "claude-haiku", Provider: "anthropic",
		Parts: []message.ContentPart{message.TextContent{Text: "Scanning lexer.go for the entry points."}},
	})

	// The jobs carry real times: the panel counts their elapsed time from
	// the browser's clock.
	now := time.Now()
	f.SetJob(shell.BackgroundShellInfo{
		ID: "m6-dev", Command: "npm run dev", Description: "dev server", SessionID: PanelSession,
		StartedAt: now.Add(-90 * time.Second),
	}, "VITE ready in 312 ms\n  Local: http://localhost:5173/\n", "")
	f.SetJob(shell.BackgroundShellInfo{
		ID: "m6-test", Command: "go test ./internal/parser/...", SessionID: PanelChild,
		StartedAt: now.Add(-60 * time.Second), CompletedAt: now.Add(-48 * time.Second), Done: true, ExitCode: 1,
	}, "--- FAIL: TestTokenize (0.00s)\nFAIL\n", "exit status 1\n")
	f.SetJob(shell.BackgroundShellInfo{ID: "m6-other", Command: "sleep 600", SessionID: "s1", StartedAt: now.Add(-30 * time.Second)}, "", "")

	f.LSP = map[string]workspace.LSPClientInfo{
		"gopls":    {Name: "gopls", State: lsp.StateReady, DiagnosticCount: 2},
		"tsserver": {Name: "tsserver", State: lsp.StateError, Error: errors.New(`exec: "typescript-language-server": executable file not found in $PATH`)},
	}
	f.LSPDiagnostics = map[string]lsp.DiagnosticCounts{"gopls": {Error: 1, Warning: 1}}
	f.MCP = map[string]mcp.ClientInfo{
		"fs":     {Name: "fs", State: mcp.StateConnected, Counts: mcp.Counts{Tools: 3, Prompts: 1}},
		"github": {Name: "github", State: mcp.StateNeedsAuth},
		"old":    {Name: "old", State: mcp.StateDisabled},
	}
	f.MCPPending = []mcp.PendingAuthServer{{Name: "github"}}
	f.AuthURL = "https://github.com/login/oauth/authorize?client_id=crush-m6"
	f.SetProjectNeedsInit(true, nil)
	return writePanelTeam(teamDir, clock, now)
}

// writePanelTeam writes the team the panel session leads and the runs the
// Subagents section lists.
func writePanelTeam(teamDir string, clock, now time.Time) error {
	team := agentteam.State{
		Version: 1, TeamID: "team-m6", CreatedAt: clock,
		Members: []agentteam.Member{
			{ID: "lead", Name: agentteam.LeadName, Role: agentteam.RoleLead, SessionID: PanelSession},
			{
				ID: "m6-alice", Name: "alice", Role: agentteam.RoleTeammate, Description: "Ports the parser",
				SessionID: "team-m6-alice", ParentID: PanelSession, Status: agentteam.StatusRunning,
				Model: "claude-sonnet", ModelProvider: "anthropic",
			},
		},
		Tasks: []agentteam.Task{
			{ID: "m6-task-1", Revision: 2, Subject: "Port the tokenizer", Description: "Move Parse onto the token stream.", Status: agentteam.TaskInProgress, OwnerID: "m6-alice", BlockedBy: []string{}, WriteScopes: []string{"internal/parser"}, SessionID: PanelSession},
			{ID: "m6-task-2", Revision: 1, Subject: "Write parser tests", Description: "Cover the token stream.", Status: agentteam.TaskPending, BlockedBy: []string{"m6-task-1"}, WriteScopes: []string{}, SessionID: PanelSession},
			{ID: "m6-task-3", Revision: 3, Subject: "Map the parser", Description: "List the entry points.", Status: agentteam.TaskCompleted, BlockedBy: []string{}, WriteScopes: []string{}, SessionID: PanelSession},
		},
	}
	runs := map[string]any{"version": 1, "runs": []agentrun.Run{
		{ID: PanelChild, Kind: agentrun.KindSubagent, Name: "Map the tokenizer", SessionID: PanelChild, ParentSessionID: PanelSession, Status: agentrun.StatusRunning, StartedAt: now.Add(-40 * time.Second)},
		{ID: "m6-done", Kind: agentrun.KindSubagent, Name: "Read the grammar", SessionID: "m6-done", ParentSessionID: PanelSession, Status: agentrun.StatusDone, StartedAt: now.Add(-70 * time.Second), FinishedAt: now.Add(-50 * time.Second)},
		{ID: "team-m6-alice", Kind: agentrun.KindTeammate, Name: "alice", SessionID: "team-m6-alice", ParentSessionID: PanelSession, Status: agentrun.StatusRunning, StartedAt: now.Add(-80 * time.Second)},
	}}
	if err := os.MkdirAll(teamDir, 0o755); err != nil {
		return err
	}
	for name, v := range map[string]any{"team.json": team, "agents.json": runs} {
		data, err := json.Marshal(v)
		if err != nil {
			return err
		}
		if err := writeFileAtomic(filepath.Join(teamDir, name), data); err != nil {
			return err
		}
	}
	return nil
}
```

A finished run stays in the registry two minutes; the "Read the grammar"
run finished 50 s before the seed, so a spec that starts within a minute
sees it.

- [ ] **Step 4: Wire the scenario into webfake**

In `internal/web/cmd/webfake/main.go`, after `m5 := scenario == "m5"`, add:

```go
	// m6 is the panels-and-settings scenario: the m3 composer seeds plus
	// the session panel's sections and the Settings pages' servers.
	m6 := scenario == "m6"
```

change the `m3` line to:

```go
	m3 := scenario == "m3" || interactions || m5 || m6
```

change `signIn := interactions || legacyM4` to:

```go
	signIn := interactions || legacyM4 || m6
```

after the `if interactions {…}` block, add:

```go
	// Settings lists the sign-in providers, which come from the m4 seams.
	if m6 {
		seams = webtest.SignInSeams(fake, signinDone)
	}
```

and inside the `if m3 {…}` block, after the `if m5 {…}` block, add:

```go
		if m6 {
			if err := webtest.SeedM6(fake, teamDir, clock); err != nil {
				fmt.Fprintln(os.Stderr, "webfake:", err)
				cleanup()
				os.Exit(1)
			}
			// The Systems page offers the Docker MCP catalog.
			opts.DockerMCPAvailable = func() bool { return true }
		}
```

- [ ] **Step 5: Run the tests and verify they pass**

Run: `gofumpt -w internal/web && go vet ./internal/web/... && go test -race ./internal/web/... -count=1`
Expected: `ok` for `internal/web` and `internal/web/webtest`.

Run: `go build ./internal/web/cmd/webfake && WEBFAKE_SCENARIO=m6 timeout 5 ./webfake; rm -f webfake`
Expected: the launch URL on stdout, then the timeout ends it (exit 124).

- [ ] **Step 6: Commit**

```bash
git add internal/web/webtest/seed_m6.go internal/web/webtest/seed_m6_test.go internal/web/cmd/webfake/main.go
git commit -m "test(web): add the webfake panels-and-settings scenario"
```

---
## Task 20: The Playwright panels-and-settings spec, the axe scans and the spec's M6 notes

The browser proves what jsdom cannot: the panel's dock decision at real
widths, real focus through stacked dialogs, `Mod+/` from inside the
Lexical composer, the CSP during font-size and theme changes, and the
gateway's job routes behind the token. `web/e2e/panels.spec.ts` drives the
`m6` fake through the session panel (docked by default, an empty one
drawing nothing, Ruling R6) and every Settings page and the reference;
`web/e2e/accessibility.spec.ts` scans each new surface in both themes
with no exclusions and a CSP listener. The chat screen's visual
baselines are not part of M6 (Ruling R5): the spec says they wait for a
run inside the pinned Playwright container image, and colour stays
pinned by the P4 unit tests and axe. The spec gains its M6 known
limitations (with Rulings R1 and R4, Ruling R10) and the baselines'
testing note, and the M3 limitation the clear-drafts control closed is
updated.

**Files:**
- Modify: `web/e2e/support/webfake.ts` (`StartOptions.scenario`, the
  `panelApp` fixture)
- Create: `web/e2e/panels.spec.ts`
- Modify: `web/e2e/accessibility.spec.ts`
- Modify: `docs/superpowers/specs/2026-11-27-web-ui-dsh-design.md`
  ("Testing", "Known limitations (M3)", a new "Known limitations (M6)")

**Interfaces:**
- Consumes: the `m6` scenario (Task 19); every accessible name of Tasks
  5 to 17; `hideSessionPanel` (Task 6); `seriousViolations`, `watchCsp`
  and `darkTheme` (`accessibility.spec.ts`).
- Produces: the per-test `panelApp: Webfake` fixture.

- [ ] **Step 1: Give the fixture an `m6` gateway**

In `web/e2e/support/webfake.ts`, in `StartOptions`, change the scenario
line to:

```ts
  scenario?: 'm1' | 'm2' | 'm3' | 'm4' | 'm5' | 'm6'
```

add `panelApp: Webfake` to the first type argument of `base.extend`, and
the fixture after `rightApp`:

```ts
  // panelApp is a fresh m6 gateway per test: a stopped job, a sent
  // message or a changed setting changes what the next test would see.
  panelApp: async ({}, use) => {
    const running = await startWebfake({ scenario: 'm6' })
    await use(running.app)
    await running.stop()
  },
```

- [ ] **Step 2: Write the browser spec**

`web/e2e/panels.spec.ts`:

```ts
import type { Page } from '@playwright/test'

import { expect, test } from './support/webfake'

const panelTitle = 'Run the parser team'

async function openSession(page: Page, title: string) {
  await page.getByRole('navigation', { name: 'Sessions' }).getByText(title, { exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
}

function sessionPanel(page: Page) {
  return page.getByRole('complementary', { name: 'Session panel' })
}

async function openSettings(page: Page, section?: string) {
  await page.getByRole('button', { name: 'Settings' }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await expect(dialog).toBeVisible()
  if (section !== undefined) {
    await dialog.getByRole('button', { name: section, exact: true }).click()
  }
  return dialog
}

// watchCsp collects every content security policy report the page makes.
async function watchCsp(page: Page): Promise<string[]> {
  const violations: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) {
      violations.push(message.text())
    }
  })
  await page.addInitScript(() => {
    window.addEventListener('securitypolicyviolation', (event) => {
      console.error(`Content Security Policy: ${event.violatedDirective} blocked ${event.blockedURI || 'inline'}`)
    })
  })
  return violations
}

// This spec tests the panel, so it does not call hideSessionPanel: the
// panel docks by default (Ruling R6).
test('docks the session panel beside a wide conversation by default, and remembers hiding it', async ({ page, panelApp }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(panelApp.launchUrl)
  await openSession(page, panelTitle)
  await expect(sessionPanel(page)).toHaveAttribute('data-session-panel', 'docked')
  const subagents = sessionPanel(page).getByRole('region', { name: 'Subagents' })
  await expect(subagents).toContainText('Map the tokenizer')
  await expect(subagents).toContainText('Running')
  await expect(subagents).toContainText('Read the grammar')
  const team = sessionPanel(page).getByRole('region', { name: 'Shared tasks' })
  await expect(team.getByRole('button', { name: 'Port the tokenizer, In progress' })).toBeVisible()
  await expect(team.getByRole('button', { name: 'Write parser tests, Blocked' })).toBeVisible()
  await expect(team.getByRole('button', { name: 'Message alice' })).toBeVisible()
  const jobs = sessionPanel(page).getByRole('region', { name: 'Background jobs' })
  await expect(jobs.getByRole('button', { name: 'dev server, Running' })).toBeVisible()
  await expect(jobs.getByRole('button', { name: 'go test ./internal/parser/..., Exited 1' })).toBeVisible()
  await expect(jobs).not.toContainText('sleep 600')

  const toggle = page.getByRole('button', { name: /^Session panel/ })
  await toggle.click()
  await expect(sessionPanel(page)).toHaveCount(0)
  await page.reload()
  await openSession(page, panelTitle)
  await expect(sessionPanel(page), 'hiding is remembered').toHaveCount(0)
  await toggle.click()
  await expect(sessionPanel(page)).toHaveAttribute('data-session-panel', 'docked')
})

test('a session with nothing running draws no panel, and its overlay says so', async ({ page, panelApp }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(panelApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  const toggle = page.getByRole('button', { name: /^Session panel/ })
  await expect(toggle, 'the toggle always stays').toBeVisible()
  await expect(page.locator('#crush-session-panel')).toBeHidden()
  await expect(sessionPanel(page)).toHaveCount(0)
  // The conversation keeps its full width: no row keeps the docked
  // panel's 348 px gutter (Ruling R6a).
  const padded = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="conversation-log"] *')].some(
      (node) => getComputedStyle(node).paddingRight === '348px',
    ),
  )
  expect(padded).toBe(false)

  await page.setViewportSize({ width: 1000, height: 800 })
  await toggle.click()
  await expect(sessionPanel(page)).toHaveAttribute('data-session-panel', 'overlay')
  await expect(sessionPanel(page)).toHaveText('Nothing is running in this session.')
})

test('lays the panel over a narrow conversation, and Escape hands the focus back', async ({ page, panelApp }) => {
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(panelApp.launchUrl)
  await openSession(page, panelTitle)
  const toggle = page.getByRole('button', { name: /^Session panel/ })
  await toggle.click()
  await expect(sessionPanel(page)).toHaveAttribute('data-session-panel', 'overlay')
  await sessionPanel(page).getByRole('button', { name: 'Message alice' }).focus()
  await page.keyboard.press('Escape')
  await expect(sessionPanel(page)).toHaveCount(0)
  await expect(toggle).toBeFocused()
})

test('jumps from a subagent to the call that started it', async ({ page, panelApp }) => {
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(panelApp.launchUrl)
  await openSession(page, panelTitle)
  await page.getByRole('button', { name: /^Session panel/ }).click()
  await page.getByRole('button', { name: 'Show Map the tokenizer in the conversation' }).click()
  await expect(sessionPanel(page), 'the overlay makes way for the call').toHaveCount(0)
  const call = page.getByTestId('conversation-log').locator('[data-call-id="m6-tc-agent"] > button')
  await expect(call).toHaveAttribute('aria-expanded', 'true')
  await expect(call).toBeFocused()
})

test('reads a job’s output and stops a job with two presses', async ({ page, panelApp }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(panelApp.launchUrl)
  await openSession(page, panelTitle)
  const jobs = sessionPanel(page).getByRole('region', { name: 'Background jobs' })
  await jobs.getByRole('button', { name: 'go test ./internal/parser/..., Exited 1' }).click()
  await expect(jobs.getByRole('group', { name: 'Command output' })).toContainText('FAIL: TestTokenize')

  await jobs.getByRole('button', { name: 'Stop dev server' }).click()
  await jobs.getByRole('button', { name: 'Confirm stopping dev server' }).click()
  await expect(page.getByText('Stopped dev server.')).toBeVisible()
  await expect(jobs.getByRole('button', { name: 'dev server, Running' })).toHaveCount(0)
  await expect(jobs.getByRole('heading', { name: 'Background jobs' })).toBeFocused()
})

test('sends a teammate a message', async ({ page, panelApp }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(panelApp.launchUrl)
  await openSession(page, panelTitle)
  await sessionPanel(page).getByRole('button', { name: 'Message alice' }).click()
  await page.getByRole('textbox', { name: 'Message to alice' }).fill('Rebase on main first')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.getByText('Sent to alice.')).toBeVisible()
  await expect(sessionPanel(page).getByRole('button', { name: 'Message alice' })).toBeFocused()
})

test('the job routes refuse another session’s job and a missing token', async ({ page, panelApp }) => {
  await page.goto(panelApp.launchUrl)
  await expect(page.getByRole('navigation', { name: 'Sessions' })).toBeVisible()
  const statuses = await page.evaluate(async () => {
    const token = sessionStorage.getItem('crush.token')
    const authed = { Authorization: `Bearer ${token}` }
    const base = '/api/sessions/s-m6-panel/jobs'
    return {
      list: (await fetch(base, { headers: authed })).status,
      other: (await fetch(`${base}/m6-other/output`, { headers: authed })).status,
      otherKill: (await fetch(`${base}/m6-other/kill`, { method: 'POST', headers: authed })).status,
      noToken: (await fetch(base)).status,
    }
  })
  expect(statuses).toEqual({ list: 200, other: 404, otherKill: 404, noToken: 401 })
})

test('Settings switches the theme and the font sizes, and closes to its trigger', async ({ page, panelApp }) => {
  const violations = await watchCsp(page)
  await page.goto(panelApp.launchUrl)
  const trigger = page.getByRole('button', { name: 'Settings' })
  const settings = await openSettings(page)
  await expect(settings.getByRole('button', { name: 'General', exact: true })).toBeFocused()
  await settings.getByRole('radio', { name: 'Dark' }).check()
  await expect(page.locator('html')).toHaveAttribute('data-ds-theme', 'dark')
  await settings.getByRole('combobox', { name: 'Text size' }).selectOption('18')
  const size = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--crush-font-size-text'))
  expect(size.trim()).toBe('18px')
  await page.keyboard.press('Escape')
  await expect(settings).toHaveCount(0)
  await expect(trigger).toBeFocused()

  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-ds-theme', 'dark')
  expect(violations).toEqual([])
})

test('Settings opens a sign-in over itself and gets the focus back', async ({ page, panelApp }) => {
  await page.goto(panelApp.launchUrl)
  const settings = await openSettings(page, 'Models and providers')
  await expect(settings.getByRole('combobox', { name: 'Main model' })).toBeVisible()
  const signIn = settings.getByRole('button', { name: 'Sign in to OpenAI' })
  await signIn.click()
  await expect(page.getByRole('dialog', { name: 'Sign in to a provider' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Sign in to a provider' })).toHaveCount(0)
  await expect(settings).toBeVisible()
  await expect(signIn).toBeFocused()
})

test('Systems lists the servers and opens an MCP sign-in page', async ({ page, panelApp }) => {
  await page.context().route('https://github.com/**', (route) => route.fulfill({ status: 200, body: 'signed in' }))
  await page.goto(panelApp.launchUrl)
  const settings = await openSettings(page, 'Systems')
  await expect(settings.getByRole('group', { name: 'gopls' })).toContainText('Ready · 1 error, 1 warning')
  await expect(settings.getByRole('group', { name: 'tsserver' })).toContainText('executable file not found')
  await expect(settings.getByRole('group', { name: 'old' })).toContainText('disabled')
  const popup = page.waitForEvent('popup')
  await settings.getByRole('button', { name: 'Sign in to github' }).click()
  expect((await popup).url()).toContain('github.com/login/oauth/authorize')
  // The fake records the enable and keeps its config, so the page reads
  // the catalog as still off: the row stays, with no refusal toast.
  await settings.getByRole('button', { name: 'Enable Docker MCP' }).click()
  await expect(settings.getByRole('group', { name: 'Docker MCP catalog' })).toBeVisible()
  await expect(page.getByText(/Docker MCP is not available/)).toHaveCount(0)
})

test('Config reloads, initializes the project and stops web mode', async ({ page, panelApp }) => {
  await page.goto(panelApp.launchUrl)
  let settings = await openSettings(page, 'Config')
  await expect(settings.getByText('This project has not been initialized yet.')).toBeVisible()
  await settings.getByRole('button', { name: 'Reload configuration' }).click()
  await expect(page.getByText('Configuration reloaded.')).toBeVisible()
  await settings.getByRole('button', { name: 'Initialize project' }).click()
  await expect(settings).toHaveCount(0)
  await expect(page.getByText('Initializing the project in a new session.')).toBeVisible()

  settings = await openSettings(page, 'Config')
  await settings.getByRole('button', { name: 'Stop web mode' }).click()
  await settings.getByRole('button', { name: 'Confirm stopping web mode' }).click()
  await expect(page.getByText('Crush has stopped. Run /web in Crush to reconnect.')).toBeVisible()
})

test('Mod+/ opens the shortcuts from the composer and closes back into it', async ({ page, panelApp }) => {
  await page.goto(panelApp.launchUrl)
  await openSession(page, panelTitle)
  const composer = page.getByRole('textbox', { name: 'Message' })
  await composer.click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Slash' : 'Control+Slash')
  const reference = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(reference).toBeVisible()
  await expect(reference.getByRole('searchbox', { name: 'Search shortcuts' })).toBeFocused()
  await page.keyboard.type('tab')
  await expect(reference.getByRole('region', { name: 'The / and @ menus' })).toContainText('Pick the highlighted row')
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Slash' : 'Control+Slash')
  await expect(reference).toHaveCount(0)
  await expect(composer).toBeFocused()
  await expect(composer, 'the chord typed nothing into the draft').toHaveText('')
})
```

- [ ] **Step 3: Scan the new surfaces with axe in both themes**

Add to `web/e2e/accessibility.spec.ts`, at the end:

```ts
// openPanelSession opens the m6 panel session in a wide window.
async function openPanelSession(page: Page, launchUrl: string, width = 1440) {
  await page.setViewportSize({ width, height: 900 })
  await page.goto(launchUrl)
  await page.getByRole('navigation', { name: 'Sessions' }).getByText('Run the parser team', { exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Run the parser team' })).toBeVisible()
}

for (const theme of ['light', 'dark'] as const) {
  test(`the session panel has no serious violations (${theme})`, async ({ page, panelApp }) => {
    const violations = await watchCsp(page)
    await openPanelSession(page, panelApp.launchUrl)
    if (theme === 'dark') {
      await darkTheme(page)
    }
    // The file's beforeEach saves the panel hidden (Task 6): one press
    // docks it at this width.
    await page.getByRole('button', { name: /^Session panel/ }).click()
    const panel = page.getByRole('complementary', { name: 'Session panel' })
    await expect(panel).toHaveAttribute('data-session-panel', 'docked')
    await expect(panel.getByRole('region', { name: 'Background jobs' })).toContainText('dev server')
    expect(await seriousViolations(page)).toEqual([])

    await panel.getByRole('button', { name: 'Port the tokenizer, In progress' }).click()
    await panel.getByRole('button', { name: 'go test ./internal/parser/..., Exited 1' }).click()
    await expect(panel.getByRole('group', { name: 'Command output' })).toBeVisible()
    await panel.getByRole('button', { name: 'Message alice' }).click()
    await panel.getByRole('button', { name: 'Stop dev server' }).click()
    expect(await seriousViolations(page)).toEqual([])
    expect(violations, `the ${theme} session panel broke the content security policy`).toEqual([])
  })

  test(`the session panel overlay has no serious violations (${theme})`, async ({ page, panelApp }) => {
    await openPanelSession(page, panelApp.launchUrl, 1000)
    if (theme === 'dark') {
      await darkTheme(page)
    }
    await page.getByRole('button', { name: /^Session panel/ }).click()
    await expect(page.getByRole('complementary', { name: 'Session panel' })).toHaveAttribute('data-session-panel', 'overlay')
    expect(await seriousViolations(page)).toEqual([])
  })

  test(`every Settings section and the shortcuts have no serious violations (${theme})`, async ({ page, panelApp }) => {
    const violations = await watchCsp(page)
    await openPanelSession(page, panelApp.launchUrl)
    if (theme === 'dark') {
      await darkTheme(page)
    }
    await page.getByRole('button', { name: 'Settings' }).click()
    const settings = page.getByRole('dialog', { name: 'Settings' })
    for (const section of ['General', 'Models and providers', 'Systems', 'Config', 'Keyboard shortcuts']) {
      await settings.getByRole('button', { name: section, exact: true }).click()
      await expect(settings.getByRole('region', { name: section })).toBeVisible()
      // A section that reads the gateway draws its rows before the scan.
      await expect(settings.getByText(/^Reading /)).toHaveCount(0)
      expect(await seriousViolations(page), section).toEqual([])
    }
    await settings.getByRole('button', { name: 'Search the shortcuts' }).click()
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])
    expect(violations, `the ${theme} settings broke the content security policy`).toEqual([])
  })

  test(`the narrow top bar has no serious violations (${theme})`, async ({ page, panelApp }) => {
    await page.setViewportSize({ width: 700, height: 900 })
    await page.goto(panelApp.launchUrl)
    if (theme === 'dark') {
      await page.getByRole('button', { name: 'Open sidebar' }).click()
      await darkTheme(page)
    }
    await expect(page.getByRole('button', { name: 'Open sidebar' })).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])
  })
}
```

`watchCsp`, `seriousViolations` and `darkTheme` are the file's own
helpers (the M5 scans use the first two; Task 17 rewrote the third).

- [ ] **Step 4: Write the spec's M6 notes**

In `docs/superpowers/specs/2026-11-27-web-ui-dsh-design.md`, "Known
limitations (M3)", replace the bullet "Drafts have no cross-tab sync; the
last writer wins, and there is no clear-drafts control until M6." with:

```markdown
- Drafts have no cross-tab sync; the last writer wins. Settings > General
  clears every saved draft (M6); the draft on screen stays until it is
  sent or cleared.
```

add after "Known limitations (M5)" (Ruling R10 records Rulings R1 and R4
there):

```markdown
### Known limitations (M6)

- Background jobs are listed only when Crush runs in one process: in
  client/server mode they run in the server and the section says so. The
  open panel reads the list once for all its sections, every 2 s; it
  pauses while the tab is hidden (a job can take up to 2 s to show once
  the tab comes back) and stops for good once the gateway says the list
  is not available. An open job's output is read every 1 s, the last
  64 KiB of it. A stopped job leaves the list at once, as the manager
  forgets it, so its last output is not shown.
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
```

In "Testing", replace the bullet that starts "Visual baselines for light
and dark at 1440 and 1280 wide" with (Ruling R5):

```markdown
- Visual baselines for light and dark at 1440 and 1280 wide wait for a
  run inside the pinned Playwright container image, so the fonts and the
  renderer that draw them are the ones CI compares against. Until then
  colour is pinned by the contrast unit tests (P4) and the axe scans, and
  no screen has a pixel baseline.
```

- [ ] **Step 5: Run the whole web suite and the e2e suite**

Run: `cd web && npm test && npm run build && npm run budget && LD_LIBRARY_PATH=/tmp/alsa-stub npm run e2e; cd ..`
Expected: every unit test and every browser spec passes (shell, chat,
composer, interactions, right, right-overlay, image-zoom, panels and
accessibility). An axe violation is fixed in the sheet or
the markup that owns it (never by an exclusion) and the colour pair
pinned in `panelColors.test.ts` or `settingsColors.test.ts`; a failed
focus case is fixed in the component, not by a wait.

- [ ] **Step 6: Commit**

```bash
git add web/e2e docs/superpowers/specs/2026-11-27-web-ui-dsh-design.md
git commit -m "test(web): cover the panels and settings in the browser"
```

---
## Task 21: Whole-branch verification

No commit: this task either passes or sends the work back to the task
that broke it. Run it on `crush/web-ui-m6` after Task 20, from a clean
tree (`git status --porcelain` prints nothing).

**Files:** none.

**Interfaces:**
- Consumes: every task above.
- Produces: a verified M6, the end of the rebuild's milestones.

- [ ] **Step 1: Run the Go side**

```bash
export PATH="$HOME/.local/bin:$PATH"
go build ./...
go test ./internal/web/... ./internal/wire/... ./internal/shell/... ./internal/workspace/... -count=1 -race
go test ./internal/web -run 'TestEveryRouteRequiresTheToken|TestStateChangingRequestsNeedAnOrigin|TestStaticServedWithoutAuthAndHeaders|TestGoldenCoversEveryFrameType|TestFrameGolden|TestJobsListOnlyTheSessionsOwn|TestJobsRefuseAnotherSessionsJob|TestJobKillAnswersEachOutcome|TestJobOutputKeepsTheTailOnARuneBoundary|TestJobsAnswerUnavailableWithoutTheCapability|TestJobsResolveEachSessionOncePerRequest|TestConfigGetAnswersProjectInit|TestConfigGetDoesNotWaitOnASlowProjectRead' -count=1 -v
go test ./internal/web/... -count=5
go vet ./...
gofumpt -l . | tee /tmp/gofumpt-m6.txt
test ! -s /tmp/gofumpt-m6.txt
task lint
./scripts/check_log_capitalization.sh
```

Expected: the build prints nothing; every package reports `ok`, five
times over for the repeated run; each named test prints `--- PASS`, and
`TestEveryRouteRequiresTheToken` now walks the three jobs routes;
`TestFrameGolden` passes with the golden unchanged (no frame was added);
`go vet` and `gofumpt -l` are quiet; `task lint` and the log check exit 0.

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
`Shiki: lazy`, `KaTeX: lazy`, `Composer extras: lazy`, `Trigger menu:
lazy`, `Right panel: lazy`, `Session panel: lazy`, `Settings: lazy` and
`Shortcuts: lazy` with first paint under 600 KiB (record the figure
against M5's 252.5 KiB in the PR description); the committed build
matching a fresh one byte for byte.

- [ ] **Step 3: Run the browser suite twice**

```bash
cd web && LD_LIBRARY_PATH=/tmp/alsa-stub npm run e2e && LD_LIBRARY_PATH=/tmp/alsa-stub npm run e2e && cd ..
```

Expected: every spec passes both times; no spec writes or compares a
screenshot (Ruling R5).

- [ ] **Step 4: Check the global rules hold in the source**

```bash
grep -rnE 'dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML' web/src --include=*.ts --include=*.tsx | grep -v '\.test\.' || echo "no HTML injection"
grep -rnE "new Function|\beval\(" web/src || echo "no eval"
grep -rnE "style=\{\{" web/src --include=*.tsx | grep -v 'conversation/Conversation.tsx' || echo "inline style only for virtualizer geometry"
grep -rnE "localStorage|sessionStorage" web/src/panel web/src/settings web/src/shortcuts web/src/theme/fonts.ts web/src/theme/preference.ts --include=*.ts --include=*.tsx | grep -v '\.test\.' || echo "the new modules reach storage only through the Storage they are given"
grep -rnE 'role="(alert|status)"|aria-live' web/src --include=*.tsx | grep -v '\.test\.'
grep -rln "4b399c39a6d1479cd84ca591b4d7c88e24d38a96" web/src | sort
grep -nE "panel/|settings/|shortcuts/" web/THIRD_PARTY_NOTICES.md
grep -rnE "from '\./(SessionPanel|SettingsDialog|ShortcutsReference)'" web/src --include=*.ts --include=*.tsx | grep -v "import type" | grep -v '\.test\.' || echo "the three lazy chunks are reached only through their dynamic imports"
grep -rnE "panel/(SubagentsSection|TeamSection|JobsSection|sections|runs|team|jobs|useJobs|Fold)|settings/(GeneralSection|ModelsSection|SystemsSection|ConfigSection|ShortcutsSection|sections|SettingsDialog)|shortcuts/(ShortcutsReference|ShortcutList|catalog)" web/src --include=*.ts --include=*.tsx | grep -v '\.test\.' | grep -vE '^web/src/(panel|settings|shortcuts)/' || echo "nothing outside the three folders imports their lazy halves"
grep -rnE "styles\.banner|bannerText|--crush-layout-banner-height|Preview: the new web UI|preview banner" web/src --include=*.ts --include=*.tsx --include=*.css | grep -v '\.test\.' || echo "no preview banner left"
```

Expected: the echoes; the live-region list names exactly the eight
files it names on `origin/main` at `ac9989707` (`app/Toaster.tsx`, `app/ConnectionStatus.tsx`,
`conversation/ReplyStatus.tsx`, `chat/CopyButton.tsx`,
`conversation/EndOfTurn.tsx`, the pre-M3 alerts in `sidebar/Sidebar.tsx`
and `conversation/Conversation.tsx`, and the agent row's alert in
`tools/views/AgentView.tsx`) and nothing under `web/src/panel`,
`web/src/settings` or `web/src/shortcuts`; the DSH-pinned list now also
names the six files of this plan's lift table, each listed in
`web/THIRD_PARTY_NOTICES.md`.

- [ ] **Step 5: Check the milestone by hand**

Run `go run . --web` in a real repository, with Agent Teams on, and
confirm, in the tab:

1. No preview banner. Below 768 px a bare top bar holds **Open sidebar**.
2. **Session panel** docks by default beside a wide conversation and lays
   over a narrow one; a session with nothing running shows no panel and
   keeps its full width, and the overlay says "Nothing is running in this
   session."; Escape and a click outside close the overlay; the toggle's
   name counts running subagents while the panel is hidden; with the tab
   in the background the jobs list is not read.
3. Ask for work that starts a subagent: its row appears running, counts
   its time, turns Done; choosing it scrolls to and opens its call.
4. Ask the agent to run `npm run dev` (or any long command) in the
   background: the job appears under Background jobs with its output;
   **Stop** twice ends it and the agent's next turn mentions it ended.
5. Lead an Agent Team: the board shows the tasks as the teammates work;
   **Message** and **Interrupt** reach the teammate.
6. **Settings**: the theme and the three font sizes apply at once and
   survive a reload; **Clear saved drafts** empties drafts of other
   sessions; main and small model switch; **Sign in** opens the sign-in
   over Settings and returns to it; Systems shows the LSP and MCP servers
   with live states; Config reloads, toggles Agent Teams, initializes the
   project into a new session, toggles a skill, and **Stop web mode**
   disconnects the tab.
7. `Ctrl+/` (`Cmd+/`) opens the shortcuts anywhere, the composer
   included, and again closes them; a screen reader reads each row's
   description and keys.
8. Light and dark themes keep every new surface legible; the console
   shows no CSP report.

---
### M4 and M5 carries: disposition

- **A watched subagent's error shares the open session's slot** (Ruling
  M13, deferred by M4 "until M6's session panel"): planned, Task 4. A
  child's `web_error` goes to `childErrors`; the agent row (Task 4) and
  the Subagents row (Task 7) read it there.
- **With the trigger menu open, Tab picks a row** (M3 Task 19, deferred
  by M4 to "M6's shortcuts reference documents it"): planned, Task 16's
  catalog (`menu.pick`: Enter and Tab).
- **No clear-drafts control until M6** (spec, M3 limitations): planned,
  Task 12, and the spec's note is updated in Task 20.
- **`skills_event` and `host_theme` join the frame golden in M6** (M1
  plan, "M6's systems page adds them"): not planned (Ruling R4). The
  Systems page this plan builds reads `lsp_event` and `mcp_event` only,
  and the skills list is read on demand; neither frame is constructed
  inside `internal/web`, which is the golden's scope. Task 20's spec note
  records it (Ruling R10).
- **The manual checks M4 and M5 still owe** (headed Chrome's
  password-save prompt; the IME and screen-reader passes over the cards,
  the dialogs, the notices and the side panel): untouched by the code and
  still owed; Task 21 Step 5 adds the new surfaces' screen-reader check.
- **M5 rulings that bind the code this plan touches**: R8 (every new key
  handler: Tasks 6, 8, 16), R14 and R17 (the right overlay still closes
  on a card arrival; the session panel's overlay lies inside the
  conversation body, above the interaction dock, so it never covers a
  card and needs no such rule), M6 and M27 (every hand-back through `useFocusLeave` and `land`),
  the four live regions, CSP, the P4 pins and the lazy-chunk budget.

### Preflight rulings applied

The M6 preflight's rulings (R1 to R11, in
`.superpowers/sdd/2026-11-29-web-ui-m6-panels-settings/progress.md`) win
over anything above them. Where this plan names "Ruling R…" for M6 it
means these; R8, R14, R17, M6 and M27 elsewhere are M5's.

- **R1**: fork and session search stay out of M6; Task 20's spec note
  lists them as a follow-up gap.
- **R2**: background jobs show only for the in-process workspace; in
  client/server mode the Background jobs section says they are not listed
  there (Tasks 2, 9).
- **R3**: skills and **Stop web mode** live under Settings > Config
  (Task 15).
- **R4**: the frame golden adds no `skills_event` or `host_theme`; Task
  20's spec note says so.
- **R5**: no chat-screen baselines in M6: no `toHaveScreenshot`, PNGs,
  `snapshotPathTemplate` or baseline fixture; Task 20 rewrites the spec's
  "Testing" bullet to wait for the pinned Playwright container image.
- **R6**: the panel docks by default (`crush.panel` read as
  `!== 'hidden'`) and empty sections are hidden, as in DSH (Tasks 5
  to 9).
- **R6a**: the panel reads the job list once (`useJobs` in
  `SessionPanel`, Tasks 5 and 6), not per section; an empty section
  renders no `<section>`, docked or laid over; a docked panel with every
  section empty renders nothing and the 348 px gutter keys on a non-empty
  docked panel; such an overlay shows "Nothing is running in this
  session."; the toggle always stays (Task 6).
- **R6b**: a control whose section goes hands the focus to
  `land(panelToggle())` (`landInPanel`, Task 5; the section's own
  hand-back, Task 6).
- **R6c**: the M1 to M5 browser specs seed `crush.panel=hidden` through
  an init script (`hideSessionPanel`), and Task 6 runs the whole e2e
  suite.
- **R6d**: the jobs poll stops after `available: false` and pauses while
  `document.hidden` (Task 5); the gateway resolves each job session once
  per request (Task 2).
- **R7**: the theme select moves to Settings > General, a bare top bar
  keeps the narrow sidebar opener, and the axe helper switches the theme
  through Settings (Tasks 12, 17).
- **R9**: the panel frame is split into Task 5 (model and API) and Task
  6 (view and wiring), the settings frame into Task 10 (API and
  launcher) and Task 11 (dialog and wiring), and every task renumbered
  1 to 21. Task 8 (the ruling's Task 7, Shared tasks) stays whole: its
  board and its message and interrupt controls share one sheet, one
  roster entry and one test file.
- **R10**: the spec's M6 known limitations record R1 and R4 (Task 20).
- **R11**: the preflight minors, each in its task: the banner check names
  the banner's own pieces (Tasks 17, 21); `main.tsx` paints the saved font
  sizes before render (Task 12); Systems reads with one request in flight
  and one trailing (Task 14); a Stop that goes because its job ended hands
  the focus to its row through `useFocusLeave` (Task 9); the composer
  takes an Escape it acted on, so the overlay does not also close (Task
  6); `ProjectNeedsInitialization` answers under a 2 s deadline (Task 3);
  `lspStateText` drops the `'5'` state `lsp.ServerState` never sends
  (Task 10).

### Decisions this plan made that the brief did not

- **Background jobs are read through an optional workspace capability**
  (`jobSource`), like `messagePager`, so client/server mode answers
  `available: false` instead of an empty list (Ruling R2). Cost if wrong:
  jobs in client/server mode need a server route later.
- **The open panel polls the list every 2 s and an open job's output
  every 1 s**, instead of a new stream frame: the shell broker announces
  only completions, so a frame would need a gateway poll anyway, and no
  frame type is added. The list poll pauses while the tab is hidden and
  stops once the list is not available (Ruling R6d). Cost if wrong: up to
  2 s before a new job shows.
- **A job is scoped to the top-level session it runs under**
  (`resolveRoot`), so a subagent's jobs show on its parent and another
  session's id answers 404. Cost if wrong: none visible.
- **A stop from the browser is the manager's own `Kill`**, not the
  model's `job_kill`: the job leaves the list and its completion still
  reaches the agent. Cost if wrong: the agent hears of a stop it did not
  make (which is the point).
- **A docked panel waits for its chunk to say a section has something to
  show before it appears**, so a session with nothing running never
  flashes an empty box; the price is that the first docked panel of a tab
  appears a moment after the session opens. Cost if wrong: a short delay.
- **An unavailable job list counts as something to show** (Ruling R2 over
  R6a): in client/server mode the Background jobs section keeps its one
  line, so every session's docked panel shows it. Cost if wrong: see open
  question 2.
- **No section reordering, hover cards or marquee.** Cost if wrong: less
  than DSH's panel.
- **Settings' dialog and the reference mount a first-paint `Modal` and
  lazy-load only their inside**, so the opener is recorded and the shell
  goes inert in one commit. Cost if wrong: about 1 KiB of first paint per
  host.
- **The font sizes are selects of whole pixels** (text 12 to 20, code 10
  to 16, terminal 10 to 18), not free number fields that clamp while
  typing. Cost if wrong: no 13.5 px.
- **`Clear saved drafts` clears storage, not the open editor.** Cost if
  wrong: a person who wanted the visible draft gone clears it by hand.
- **`Mod+/` works inside the composer** and is ignored while any other
  dialog stands. Cost if wrong: a person who binds `Ctrl+/` elsewhere in
  the browser loses it on this tab.

### Open questions that need a ruling

1. Stop on a job: two presses (this plan, DSH), or one?
2. In client/server mode, should the Background jobs section's "not
   listed here" line keep a docked panel showing on every session (this
   plan, Ruling R2 read literally), or count as empty under Ruling R6a and
   show only in the overlay?

### Notes for whoever executes this

- The Go tests must keep working at every intermediate commit; only
  Tasks 1, 2, 3 and 19 touch Go.
- `web/node_modules` is absent in a fresh worktree: Task 4's Step 1 runs
  `npm ci` once; later tasks assume it.
- Tasks 5 and 10 write modules nothing reaches yet: their commits leave
  `internal/web/dist` as it was.
- Tasks 6 and 11 add frames whose rosters are empty until the next tasks
  register sections: the docked panel draws nothing (its overlay says
  "Nothing is running in this session.") and Settings says "Nothing to
  set yet." in between, and their tests inject their own rosters.
- From Task 6 on, every new browser spec that does not test the panel
  calls `hideSessionPanel` in a `beforeEach`.
- Task 12 keeps the banner's theme select working on the shared store;
  Task 17 removes it. Do not reorder them.
- The m6 seed writes `team.json` and `agents.json` over `SeedHolodeck`'s:
  a spec that needs the `s1` team uses another scenario.
- A finished run stays in the run registry for two minutes: a browser
  spec that checks "Read the grammar" must run within a minute of the
  fake's start, which a fresh `panelApp` per test guarantees.
