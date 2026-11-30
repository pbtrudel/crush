# Web UI M5 (Right sidebar) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the web UI the DSH right sidebar: a lightweight dock of at
most two panes with tabs, laid out per session and saved in the browser,
holding a guide (home) tab, a file tree with search, a review tab that
shows the session's edited files as diffs, and previews for Markdown,
code and images.

**Architecture:** The gateway gains three read-only, token-guarded routes
under `/api/workspace/` (one directory level, a file name search, and the
raw bytes of one file). All three clean the path, resolve every symlink,
refuse anything that lands outside the working directory with a 403, and
open through an `os.Root` of the resolved directory, the way the M3
mention reader already does; the file route caps at 32 MiB, refuses
special files at once, serves only images whose bytes match their name,
SVG and UTF-8 text, and answers everything else 415. The review tab needs
no new route: `GET /api/sessions/{sid}/files` and
`/files/diff` already serve the session tree's history, and the per-session
`file` frame already says when it changed. The frontend gains
`web/src/right/`: a pure dock reducer and its per-session `localStorage`
store (first paint, small), a right column in `AppFrame` with its own
resizer and a narrow-screen overlay, a header toggle, and one lazy chunk
(`RightPanel`, marker `crush-lazy:right-panel`) holding the dock UI and
every tab body. Images reach the page as `blob:` URLs fetched with the
bearer token, because an `<img src>` cannot send it; the CSP already
allows `img-src blob:`.

**Tech Stack:** React 18.3, Vite 6, TypeScript strict, CSS Modules,
`clsx`, `zod` 4 (jitless), Vitest 4 with Testing Library and jsdom,
Playwright with `@axe-core/playwright`. No new npm dependency and no new
Go module. Go 1.27.4 and testify for the Go tasks.

**Spec:** `docs/superpowers/specs/2026-11-27-web-ui-dsh-design.md`. Read
"Milestones" (the M5 row), "Gateway API and stream" (the three
`/api/workspace/*` endpoints and "Browser-side state"), "Frontend
structure" (`right/`, `layout/`), "Porting rule", "Bundle budget",
"Known limitations (M3)" and "(M4)", "Error handling" (the 32 MiB cap
and explicit errors) and "Testing" (the path-escape tests) before
Task 1. The M4 plan (`git show
20a9d0314:docs/superpowers/plans/2026-11-28-web-ui-m4-interactions.md`)
and the M3 plan (`docs/superpowers/plans/2026-11-28-web-ui-m3-composer.md`)
show the conventions this plan follows; the M3 and M4 ledgers
(`/tmp/m3-archive/progress.md`, `/tmp/m4-archive/progress.md`) hold the
rulings it carries.

Every file, symbol and test name below was checked against `origin/main`
at `51165918a` (2026-11-28, the M4 merge). The plan names code by symbol,
never by line number.

Worktree: `/home/pbtrudel/git/.crush-worktrees/web-ui-m5`, branch
`crush/web-ui-m5` from `origin/main` at `51165918a`. Every path in a
command below is relative to that worktree.

Date: 2026-11-29.

### What already exists, feature by feature

| M5 feature | Gateway route or frame | State |
|---|---|---|
| File tree | none (`GET /api/complete/files` is a 50-entry glob for `@` completion) | new route: **Task 1** |
| File search | none | new route: **Task 3** |
| Previews | none; `attachmentMime` sniffs uploads | new route: **Task 2** |
| Review list | `GET /api/sessions/{sid}/files` answers `FileSummary[]` (absolute `path`, `versions`, `additions`, `removals`, `updated_at`, `stats_unknown`) for the session and every session below it, newest first | exists |
| Review diff | `GET /api/sessions/{sid}/files/diff?path=&from=&to=` answers `FileDiff` (`old`, `new`, `unified`, `language`, `truncated`; 1 MiB cap); path is a history key, never opened | exists |
| Review refresh | per-session `file` frame (`{type, payload: {session_id, path, …}}`, content dropped by `withoutFileContent`); `run_complete` | exists; the store ignores `file`: **Task 4** |
| Session snapshot | `session_snapshot.files` (`{path}[]`) lands in `SessionData.files` | exists |
| Right column | `AppFrame` takes `right?: ReactNode` and draws an `<aside>`; CSS has `--crush-layout-right-default: 45vw`, `--crush-layout-right-max: 70vw`, `--crush-layout-center-min: 400px` | exists, unused: **Task 6** |
| Diff view | `web/src/tools/DiffView.tsx` (`lines`, `revealKey`; 40-line clip; 480 px cap), `diffFromPatch` in `tools/diff.ts` | exists; needs a whole mode: **Task 12** |
| Markdown, code | `chat/markdown/Markdown.tsx` (32 KiB parse cap, rest as text), `chat/markdown/CodeBlock.tsx` (`lineNumbers`, lazy Shiki under 16 KiB via `useHighlight`), `languageForPath` | exists |
| webfake | `m3` writes `composerFiles` into a temp project dir | the `m5` scenario: **Task 14** |

Three routes are added; `TestEveryRouteRequiresTheToken` walks
`g.apiRoutes` and its `want` list gains the three patterns (Tasks 1, 2
and 3). No frame type is added, so `TestFrameGolden` and the golden stay
as they are.

### What we copy from DSH, and what we do not

DSH's right sidebar is three packages at the pin:
`packages/client/ui-sidebar-right` (the seat, the tab registry, the guide,
per-session persistence under `dsh.sidebar-right.v1`), `ui-dockkit` (a
general dock engine: split trees, floating panes, drag and drop, a spring
animator) and the bodies in `ui-sidebar-files`, `ui-sidebar-documentpreview`
and `ui-deliverables` (`ReviewTab`, `FileDiff`). All of it is Cordis
slots, faces and `renderSlot` seats, so by the porting rule the React code
is rewritten and only leaf pieces are lifted:

| Lifted into | From (`packages/client/…`) | Task |
|---|---|---|
| `web/src/right/Dock.module.css` | `ui-dockkit/src/components/dockkit.module.css` (strip, chip, close mark, icon button, pane body, divider) | 7 |
| `web/src/right/GuideTab.module.css` | `ui-sidebar-right/src/client/tabs/guide/GuideBody.module.css` | 7 |
| `web/src/right/files/FileTree.module.css` | `ui-sidebar-files/src/client/FileTree.module.css` | 8 |
| `web/src/right/files/FilesTab.module.css` | `ui-sidebar-files/src/client/FilesBody.module.css` (header, path, tool, search bar, status) | 8, 9 |
| `web/src/right/files/searchTree.ts` | `ui-sidebar-files/src/client/search-tree.ts` (`buildSearchTree`, `matchRanges`) | 9 |
| `web/src/right/preview/suffix.ts` | `ui-sidebar-documentpreview/src/client/document/suffix.ts` | 10 |
| `web/src/right/preview/Preview.module.css` | `ui-sidebar-documentpreview/src/client/code/CodeBody.module.css` | 10 |
| `web/src/right/preview/ImagePreview.module.css` | `ui-sidebar-documentpreview/src/client/image/ImageBody.module.css` | 10, 11 |
| `web/src/right/preview/pan.ts` | `ui-sidebar-documentpreview/src/client/image/pan.ts` | 11 |
| `web/src/right/review/ReviewTab.module.css` | `ui-deliverables/src/client/ReviewTab.module.css` and the header and status rules of `FileDiff.module.css` | 12 |

Not copied: the dock engine (planner, sequence, spring, floats, drop
zones: the spec asks for a lightweight dock of at most two panes), the
file watch and the search preferences of `ui-sidebar-files`, the Office,
PDF, spreadsheet and HTML bodies (follow-up specs), the review tab's
split view and per-turn addressing (Crush's history is per session, not
per turn), and DSH's icon set (the controls use text glyphs with
`aria-label`s).

### Execution order

The tasks run in order on `crush/web-ui-m5`, one reviewer gate each, and
the branch merges as one PR after Task 16, as M3 and M4 did. Each task
stays near 400 changed lines, excluding `web/package-lock.json`, the
committed `internal/web/dist` build output, so the lead can still cut any
task into its own PR. Tasks 1 to 3 all edit `internal/web/gateway.go`
or `internal/web/workspace_files.go`; Tasks 7, 8, 10 and 12 edit
`web/src/right/bodies.ts`; Tasks 7 to 12 edit
`web/src/theme/rightColors.test.ts`; Tasks 6 and 7 edit `web/src/App.tsx`
and `web/src/layout/AppFrame.tsx`: out-of-order or parallel work
guarantees a conflict.

Every task that touches `web/` ends by rebuilding the committed bundle
(`npm run build` in `web/`) and committing `internal/web/dist` with it,
because CI fails on a stale build.

| Task | Scope |
|---|---|
| 1 | Go: path confinement and the directory listing (`GET /api/workspace/files`) |
| 2 | Go: the raw file route (`GET /api/workspace/file`) |
| 3 | Go: the file name search (`GET /api/workspace/search`) |
| 4 | Web: the workspace API client and the files revision in the store |
| 5 | Web: the dock model and its per-session persistence |
| 6 | Web: the right column in the frame |
| 7 | Web: the dock UI, the guide tab, the header toggle and the lazy chunk |
| 8 | Web: the Files tab tree |
| 9 | Web: file search in the Files tab |
| 10 | Web: the preview tab for Markdown, code and images |
| 11 | Web: image zoom and pan |
| 12 | Web: the review tab |
| 13 | Web: open files and reviews from the chat |
| 14 | The webfake `m5` right-sidebar scenario |
| 15 | The Playwright right-sidebar spec, the axe scans and the spec's M5 notes |
| 16 | Whole-branch verification |

## Global Constraints

- Frontend stack is unchanged from M4: React 18, Vite 6, TypeScript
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
  `web/src/conversation/Conversation.tsx`. A width or split share rides a
  custom property set through `element.style.setProperty` from an
  effect, the way `AppFrame` already sets `--crush-sidebar-width`. File
  contents render as React text or through the existing Markdown and
  CodeBlock renderers, never as markup; an SVG is only ever the `src` of
  an `<img>`.
- First-paint JavaScript stays under 600 KiB gzipped
  (`web/scripts/budget.mjs`; 244.9 KiB at the M4 merge). The four lazy
  markers (`ShikiError`, `KaTeX parse error`, `crush-lazy:composer-extras`,
  `crush-lazy:trigger-menu`) must stay out of first paint and in some
  chunk, and Task 7 adds a fifth, `crush-lazy:right-panel`; every web task
  runs `npm run budget`. Only `right/dock.ts`, `right/tabs.ts`,
  `right/paths.ts`, `right/persist.ts`, `right/layouts.ts`,
  `right/control.ts`, `right/services.ts`, `right/api.ts`,
  `right/files/tree.ts`, `right/RightColumn.tsx` and
  `right/RightToggle.tsx` may be reached from
  first paint; everything under `right/` else is reached only through the
  `import('./RightPanel')` in `RightColumn.tsx`.
- Workspace routes: read-only (`GET` only), behind the token like every
  `/api` route, confined to the working directory after symlinks
  (`filepath.EvalSymlinks` then `insideRoot`, then an open through
  `os.Root`), opened with `O_NONBLOCK` (`mentionOpenFlag`) and checked
  with `Stat` on the handle, and they answer the gateway's fixed
  sentences, never a path or an operating-system message. Caps: 32 MiB
  per file (spec), 2,000 entries per directory answer (20,000 read),
  200 search results, 200,000 entries walked, 3 s per search, 256
  characters per query, 4 concurrent file reads, 2 concurrent searches.
- DSH porting rule: every lifted file starts with a comment naming its
  DSH source path and the pinned commit
  `4b399c39a6d1479cd84ca591b4d7c88e24d38a96` and lists what changed;
  `web/THIRD_PARTY_NOTICES.md` names every lifted file. The pinned clone
  is `/tmp/dsh-research/repo` (read only, never build or run from it).
  The lifted set is the table above.
- Text colours meet 4.5:1 in both themes, pinned by unit tests through
  `web/src/theme/contrast.ts` (`vars`, `rgbOf`, `contrast`) and the
  `below`/`themes` helpers, which Task 7 moves out of
  `web/src/theme/interactionColors.test.ts` into the test helper
  `web/src/theme/sheetContrast.ts` (a test file must not import another
  test file: its cases would run twice), in the new
  `web/src/theme/rightColors.test.ts`. The M3 sheet rule holds: the dark
  map is the light block with the dark block on top; every surface an
  ink is measured on is opaque (the panel paints `--dsw-alias-bg-base`,
  hover fills use the opaque `--dsw-alias-markdown-tag`, never the
  translucent `--dsw-alias-interactive-bg-hover`); an ink under 4.5:1 is
  colour-mixed toward the higher-contrast end of its own ramp and the mix
  is pinned (the review counts reuse `DiffView`'s mixes: light success
  green is 2.28:1 and light error red 4.50:1 on white, both below AA as
  tokens). jsdom applies no media CSS, so a colour test reads the sheet
  with `?raw`, never `getComputedStyle`.
- Live regions: the log stays `aria-live="off"`, and the only live
  regions stay the toast region, the reply status, the copy result and
  the error row (M3 ruling on Task 10, held through M4). M5 adds none:
  a search count, a loading line and a refusal are plain text in the
  tab; a person who opens a tab gets the focus on it.
- Focus: every control that removes itself hands the focus on. A closed
  tab gives it to the pane's new active tab; collapsing the panel, or
  Escape in the narrow overlay, gives it to the header toggle through
  `land()` from `web/src/interactions/focus.ts` (Ruling M27), from a
  `useFocusLeave` cleanup (Ruling M6). Effects are StrictMode-safe: a
  focus request is a counter or a ref the effect consumes once, and no
  timer lives in a ref a second mount cannot reset (M3 ruling).
- Storage: the dock layout per session lives under `crush.right` in
  `localStorage` (spec "Browser-side state"), validated with zod on
  read, at most 64 sessions, pruned with the session list (an empty list
  prunes nothing, the M3 draft rule). It holds tab kinds and paths only:
  no file content, no diff, no token. M5 reads no secret.
- Every `/api` route stays behind the token: `TestEveryRouteRequiresTheToken`
  walks `g.apiRoutes`.
- Tests: Vitest 4 with jsdom; any test that needs storage injects
  `memoryStorage()` from `web/src/app/storage.ts`, never `localStorage`.
  jsdom has no `URL.createObjectURL`; an image test stubs it and
  `URL.revokeObjectURL` with `vi.fn` and restores them.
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

1. A path that leaves the working directory must answer 403 with no
   bytes and no listing on every workspace route, whatever spelling it
   takes: `..`, an absolute path, a symlinked file or directory that
   points out, a link swapped in after the check. Pinned by
   `TestWorkspaceFilesRefusesPathsOutside` (Task 1),
   `TestWorkspaceFileRefusesOutsideAndSpecialPaths` and
   `TestOpenWorkspaceRefusesALinkSwappedInAfterTheCheck` (Task 2),
   `TestWorkspaceSearchNeverFollowsSymlinks` (Task 3), and the e2e
   "the gateway refuses paths outside" case (Task 15).
2. A huge, special or binary file must not hang the gateway or flood the
   tab: over 32 MiB is a 413 before any read, a FIFO is refused at once,
   a binary is a 415 the tab words as "no preview", a 2 MiB log shows
   its first 5,000 lines with a note, a directory answers 2,000 entries,
   and a search stops at its caps. Pinned by
   `TestWorkspaceFileRefusesAFileOverTheCap`,
   `TestWorkspaceFileRefusesAFIFOWithoutBlocking` (Task 2),
   `TestWorkspaceFilesCapsADirectory` (Task 1),
   `TestWorkspaceSearchCapsResults` and the visit-cap test (Task 3),
   the `clipPreview` cases of `web/src/right/preview/kind.test.ts`
   (Task 10) and the e2e "big, huge and binary files" case (Task 15).
3. An SVG or HTML file from the repository must never run script in the
   tab: the file route answers with its own `sandbox` policy,
   `Content-Disposition: attachment` and `nosniff`; text is React text;
   an SVG is only the `src` of an `<img>` from a `blob:` URL. Pinned by
   `TestWorkspaceFileAnswersCarryTheirOwnPolicy` (Task 2), the "never
   markup" cases of `ImagePreview.test.tsx` (Tasks 10, 11) and
   `PreviewTab.test.tsx` (Task 10), and the e2e SVG case that checks the
   page title and the CSP listener (Task 15).
4. A corrupt, foreign or hand-edited `crush.right` entry, or one from a
   deleted session, must not break the panel or another session's
   layout: it is dropped and that session opens with the default.
   Pinned by `web/src/right/persist.test.ts` and
   `web/src/right/layouts.test.ts` (Task 5) and the e2e "the layout
   survives a reload, per session" case (Task 15).
5. Closing a tab, a pane or the panel must never drop the keyboard to
   the body: Delete on a tab focuses the next tab, closing a pane focuses
   the remaining pane's tab, collapsing or Escape in the narrow overlay
   focuses the header toggle. Pinned by the "hands the focus on" cases of
   `web/src/right/RightPanel.test.tsx` (Task 7), the narrow cases of
   `web/src/layout/AppFrame.test.tsx` (Task 6) and the e2e narrow case
   (Task 15).

---

## File map

`internal/web/` (Go):

- `workspace_files.go`, `workspace_files_test.go` (Task 1): the path
  rules (`cleanWorkspacePath`, `resolveWorkspacePath`, `openWorkspace`,
  `writeWorkspacePathError`, `resolveRequest`), `classifyEntry`, the
  listing, and `registerWorkspaceRoutes`.
- `workspace_file.go`, `workspace_file_test.go`,
  `workspace_file_unix_test.go` (Task 2): the raw file route.
- `workspace_search.go`, `workspace_search_test.go` (Task 3).
- `api.go` (Task 1: one call to `registerWorkspaceRoutes`),
  `gateway.go` (Tasks 2, 3: `fileReads`, `searches`), `auth_test.go`
  (Tasks 1, 2, 3: the `want` list).
- `webtest/seed_m5.go`, `webtest/seed_m5_test.go`,
  `cmd/webfake/main.go` (Task 14).

`web/src/right/` (new):

- `api.ts`, `api.test.ts`, `paths.ts`, `paths.test.ts` (Task 4).
- `tabs.ts`, `dock.ts`, `dock.test.ts`, `persist.ts`, `persist.test.ts`,
  `layouts.ts`, `layouts.test.ts` (Task 5).
- `control.ts`, `services.ts`, `bodies.ts`, `RightColumn.tsx`,
  `RightColumn.module.css`, `RightToggle.tsx`, `RightToggle.module.css`,
  `RightPanel.tsx`, `Pane.tsx`, `Dock.module.css`, `GuideTab.tsx`,
  `GuideTab.module.css`, `testing.ts`, `RightPanel.test.tsx`,
  `GuideTab.test.tsx` (Task 7).
- `files/tree.ts`, `files/tree.test.ts`, `files/rows.ts`,
  `files/rows.test.ts`, `files/FileTree.tsx`, `files/FileTree.module.css`,
  `files/FileTree.test.tsx`, `files/FilesTab.tsx`,
  `files/FilesTab.module.css`, `files/FilesTab.test.tsx` (Task 8; Task 9
  grows `FilesTab.tsx`, `FilesTab.module.css`, `FileTree.tsx` and their
  tests and adds `files/searchTree.ts`, `files/searchTree.test.ts`).
- `preview/kind.ts`, `preview/kind.test.ts`, `preview/suffix.ts`,
  `preview/PreviewTab.tsx`, `preview/PreviewTab.test.tsx`,
  `preview/CodePreview.tsx`, `preview/MarkdownPreview.tsx`,
  `preview/Preview.module.css`, `preview/ImagePreview.tsx`,
  `preview/ImagePreview.module.css`, `preview/ImagePreview.test.tsx`
  (Task 10; Task 11 adds `preview/pan.ts`, `preview/pan.test.ts` and
  grows `ImagePreview.*`).
- `review/ReviewTab.tsx`, `review/ReviewTab.module.css`,
  `review/ReviewTab.test.tsx` (Task 12).

Elsewhere in `web/`:

- `src/api/http.ts`, `src/api/http.test.ts` (Task 4: `getBlob`).
- `src/store/app.ts`, `src/store/app.test.ts` (Task 4: `filesRevision`).
- `src/layout/AppFrame.tsx`, `src/layout/AppFrame.module.css`,
  `src/layout/AppFrame.test.tsx`, `src/layout/rightWidth.ts`,
  `src/layout/rightWidth.test.ts`, `src/theme/app.css` (Task 6).
- `src/App.tsx`, `src/conversation/Conversation.tsx`,
  `src/conversation/Conversation.module.css`, `scripts/budget.mjs`
  (Task 7).
- `src/tools/DiffView.tsx`, `src/tools/DiffView.module.css`,
  `src/tools/DiffView.test.tsx` (Task 12).
- `src/tools/views/FileViews.tsx`, `src/tools/views/PanelActions.tsx`,
  `src/tools/views/PanelActions.test.tsx` (Task 13).
- `src/theme/rightColors.test.ts` (Tasks 7, 8, 9, 10, 12);
  `src/theme/sheetContrast.ts` and `src/theme/interactionColors.test.ts`
  (Task 7).
- `THIRD_PARTY_NOTICES.md` (Tasks 7 to 12).
- `e2e/support/webfake.ts`, `e2e/right.spec.ts`,
  `e2e/accessibility.spec.ts` (Task 15).

Spec: `docs/superpowers/specs/2026-11-27-web-ui-dsh-design.md` (Task 15).

---
## Task 1: Path confinement and the directory listing

The spec's `GET /api/workspace/files?path=` answers one directory level
of the working directory. This task also lays down the path rules the
other two routes reuse: a path the browser sends is cleaned (a NUL byte
is a 400; an absolute path or a `..` that climbs out is a 403), every
symlink on it is resolved, the result must stay inside the resolved
working directory (403 otherwise), and the open goes through an
`os.Root` of that directory with `O_NONBLOCK`, so a link swapped in
after the check still cannot lead outside. A symlink entry reports what
it resolves to inside the working directory, and `other` when it leads
out or nowhere: the tree lists it greyed and never opens it. Each entry
is marked `ignored` by the same `.gitignore`, `.crushignore` and hidden
rules the agent's own glob applies (`fsext.NewFastGlobWalker`).

**Files:**
- Create: `internal/web/workspace_files.go`
- Create: `internal/web/workspace_files_test.go`
- Modify: `internal/web/api.go` (`registerAPI`)
- Modify: `internal/web/auth_test.go` (`TestEveryRouteRequiresTheToken`)

**Interfaces:**
- Consumes: `insideRoot(root, path string) bool` and `mentionOpenFlag`
  (`internal/web/mentions.go`, `mention_open_*.go`);
  `writeError`, `writeJSON` (`auth.go`), `writeInternal` (`api.go`);
  `fsext.NewFastGlobWalker(root) *FastGlobWalker` with
  `ShouldSkip(path) bool` and `ShouldSkipDir(path) bool`; test helpers
  `startTestAt(t, dir)`, `writeFile(t, path, content)` (`mentions_test.go`),
  `authedClient(t, g)` (`auth_test.go`), `doJSON(t, c, method, url, body)`
  (`api_test.go`).
- Produces (Go):
  - `const maxListEntries = 2000`, `const maxListScan = 20_000`
  - `const entryFile = "file"`, `entryDirectory = "directory"`,
    `entryOther = "other"`
  - `var errBadPath`, `var errOutsideWorkspace`
  - `type workspaceEntry struct { Name string; Type string; Size int64; Ignored bool }`
    (JSON `name`, `type`, `size`, `ignored`)
  - `type workspaceListing struct { Path string; Entries []workspaceEntry; Truncated bool }`
    (JSON `path`, `entries`, `truncated`)
  - `type workspaceTarget struct { root, rel string }`
  - `func cleanWorkspacePath(p string) (string, error)`
  - `func resolveWorkspacePath(realRoot, rel string) (workspaceTarget, error)`
  - `func openWorkspace(t workspaceTarget) (*os.File, os.FileInfo, error)`
  - `func writeWorkspacePathError(w http.ResponseWriter, err error)`
  - `func (g *Gateway) resolveRequest(w http.ResponseWriter, r *http.Request) (workspaceTarget, string, bool)`
  - `func classifyEntry(realRoot, dirAbs string, d fs.DirEntry) (string, int64)`
  - `func (g *Gateway) registerWorkspaceRoutes(api *http.ServeMux)`
  - `func workspaceURL(g *Gateway, route, key, value string) string` (test helper)
- Produces (wire): `GET /api/workspace/files?path=<slash path>` →
  200 `{"path":"internal/web","entries":[{"name","type","size","ignored"}],"truncated":false}`
  (root is `path=` or `path=.`, answered as `"path":""`); 400
  `bad_path`, 403 `outside_workspace`, 404 `not_found`, 400
  `not_a_directory`. Task 4 reads it.

- [ ] **Step 1: Write the failing Go tests**

`internal/web/workspace_files_test.go`:

```go
package web

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"
)

// workspaceURL builds a workspace route URL with its one query parameter.
func workspaceURL(g *Gateway, route, key, value string) string {
	return g.URL() + "/api/workspace/" + route + "?" + url.Values{key: {value}}.Encode()
}

// listWorkspace asks for one directory level and decodes a 200 answer.
func listWorkspace(t *testing.T, g *Gateway, c *http.Client, path string) (int, workspaceListing, string) {
	t.Helper()
	rsp, body := doJSON(t, c, http.MethodGet, workspaceURL(g, "files", "path", path), "")
	rsp.Body.Close()
	var listing workspaceListing
	if rsp.StatusCode == http.StatusOK {
		require.NoError(t, json.Unmarshal(body, &listing))
	}
	return rsp.StatusCode, listing, string(body)
}

func TestWorkspaceFilesListsOneLevel(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "b.go"), "package b\n")
	writeFile(t, filepath.Join(root, "A.md"), "# A\n")
	writeFile(t, filepath.Join(root, "internal", "parser", "parser.go"), "package parser\n")
	require.NoError(t, os.Mkdir(filepath.Join(root, "docs"), 0o755))
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)

	status, listing, body := listWorkspace(t, g, c, "")
	require.Equal(t, http.StatusOK, status, body)
	require.Equal(t, "", listing.Path)
	require.False(t, listing.Truncated)
	// Directories first, then names without regard to case.
	require.Equal(t, []workspaceEntry{
		{Name: "docs", Type: entryDirectory},
		{Name: "internal", Type: entryDirectory},
		{Name: "A.md", Type: entryFile, Size: 4},
		{Name: "b.go", Type: entryFile, Size: 10},
	}, listing.Entries)

	status, listing, body = listWorkspace(t, g, c, ".")
	require.Equal(t, http.StatusOK, status, body)
	require.Equal(t, "", listing.Path, "the root answers as the empty path")

	status, listing, body = listWorkspace(t, g, c, "internal/parser")
	require.Equal(t, http.StatusOK, status, body)
	require.Equal(t, "internal/parser", listing.Path)
	require.Equal(t, []workspaceEntry{{Name: "parser.go", Type: entryFile, Size: 15}}, listing.Entries)
}

// TestWorkspaceFilesMarksIgnoredEntries pins the greyed rows: what the
// agent's own glob skips is listed but marked.
func TestWorkspaceFilesMarksIgnoredEntries(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, ".gitignore"), "build/\n*.log\n")
	writeFile(t, filepath.Join(root, "build", "out.txt"), "x\n")
	writeFile(t, filepath.Join(root, "run.log"), "x\n")
	writeFile(t, filepath.Join(root, "main.go"), "package main\n")
	require.NoError(t, os.Mkdir(filepath.Join(root, ".git"), 0o755))
	g, _ := startTestAt(t, root)

	status, listing, body := listWorkspace(t, g, authedClient(t, g), "")
	require.Equal(t, http.StatusOK, status, body)
	ignored := map[string]bool{}
	for _, entry := range listing.Entries {
		ignored[entry.Name] = entry.Ignored
	}
	require.True(t, ignored[".git"])
	require.True(t, ignored["build"])
	require.True(t, ignored["run.log"])
	require.False(t, ignored["main.go"])
}

// TestWorkspaceFilesRefusesPathsOutside pins the confinement: a path that
// leaves the working directory, by itself or through a symlink, is a 403
// and lists nothing.
func TestWorkspaceFilesRefusesPathsOutside(t *testing.T) {
	t.Parallel()
	outside := t.TempDir()
	writeFile(t, filepath.Join(outside, "secret.txt"), "secret\n")
	root := t.TempDir()
	require.NoError(t, os.Symlink(outside, filepath.Join(root, "elsewhere")))
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)
	for _, p := range []string{"..", "../", "a/../..", "/etc", outside, "elsewhere", "elsewhere/"} {
		status, _, body := listWorkspace(t, g, c, p)
		require.Equal(t, http.StatusForbidden, status, p)
		require.Contains(t, body, "outside_workspace", p)
		require.NotContains(t, body, "secret.txt", p)
	}
}

func TestWorkspaceFilesAnswersMissingFilesAndBadPaths(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "main.go"), "package main\n")
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)

	status, _, body := listWorkspace(t, g, c, "missing")
	require.Equal(t, http.StatusNotFound, status)
	require.Contains(t, body, "not_found")

	status, _, body = listWorkspace(t, g, c, "main.go")
	require.Equal(t, http.StatusBadRequest, status)
	require.Contains(t, body, "not_a_directory")

	status, _, body = listWorkspace(t, g, c, "bad\x00path")
	require.Equal(t, http.StatusBadRequest, status)
	require.Contains(t, body, "bad_path")
}

// TestWorkspaceFilesFollowsInsideSymlinks pins what a link reports: what
// it leads to inside the working directory, and other when it leads out
// or nowhere.
func TestWorkspaceFilesFollowsInsideSymlinks(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "real", "file.txt"), "inside\n")
	require.NoError(t, os.Symlink("real", filepath.Join(root, "linkdir")))
	require.NoError(t, os.Symlink("real/file.txt", filepath.Join(root, "link.txt")))
	require.NoError(t, os.Symlink(t.TempDir(), filepath.Join(root, "away")))
	require.NoError(t, os.Symlink("missing", filepath.Join(root, "dangling")))
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)

	status, listing, body := listWorkspace(t, g, c, "")
	require.Equal(t, http.StatusOK, status, body)
	require.Equal(t, []workspaceEntry{
		{Name: "linkdir", Type: entryDirectory},
		{Name: "real", Type: entryDirectory},
		{Name: "away", Type: entryOther},
		{Name: "dangling", Type: entryOther},
		{Name: "link.txt", Type: entryFile, Size: 7},
	}, listing.Entries)

	status, listing, body = listWorkspace(t, g, c, "linkdir")
	require.Equal(t, http.StatusOK, status, body)
	require.Equal(t, "linkdir", listing.Path, "the answer names the path the tab asked for")
	require.Equal(t, []workspaceEntry{{Name: "file.txt", Type: entryFile, Size: 7}}, listing.Entries)
}

func TestWorkspaceFilesCapsADirectory(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	for i := range maxListEntries + 5 {
		writeFile(t, filepath.Join(root, fmt.Sprintf("f-%05d", i)), "")
	}
	g, _ := startTestAt(t, root)

	status, listing, body := listWorkspace(t, g, authedClient(t, g), "")
	require.Equal(t, http.StatusOK, status, body)
	require.True(t, listing.Truncated)
	require.Len(t, listing.Entries, maxListEntries)
	require.Equal(t, "f-00000", listing.Entries[0].Name)
	require.Equal(t, fmt.Sprintf("f-%05d", maxListEntries-1), listing.Entries[maxListEntries-1].Name)
}

func TestCleanWorkspacePath(t *testing.T) {
	t.Parallel()
	for in, want := range map[string]string{"": ".", ".": ".", "a/b/": "a/b", "a/./b": "a/b", "a/../b": "b"} {
		got, err := cleanWorkspacePath(in)
		require.NoError(t, err, in)
		require.Equal(t, filepath.FromSlash(want), got, in)
	}
	for _, in := range []string{"..", "../x", "a/../../x", "/etc/passwd"} {
		_, err := cleanWorkspacePath(in)
		require.ErrorIs(t, err, errOutsideWorkspace, in)
	}
	_, err := cleanWorkspacePath("a\x00b")
	require.ErrorIs(t, err, errBadPath)
}
```

In `internal/web/auth_test.go`, `TestEveryRouteRequiresTheToken`, add
to the `want` list after `"POST /api/ssh/cancel",`:

```go
		"GET /api/workspace/files",
```

- [ ] **Step 2: Run them to verify they fail**

Run: `go test ./internal/web -run 'TestWorkspaceFiles|TestCleanWorkspacePath|TestEveryRouteRequiresTheToken' -count=1`
Expected: FAIL to compile with `undefined: workspaceListing` and
`undefined: cleanWorkspacePath`.

- [ ] **Step 3: Write the path rules and the listing**

`internal/web/workspace_files.go`:

```go
package web

import (
	"cmp"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/charmbracelet/crush/internal/fsext"
)

const (
	// maxListEntries bounds one directory answer. A larger directory
	// answers its first entries in order and says it was cut.
	maxListEntries = 2000
	// maxListScan bounds the entries one listing reads before it sorts,
	// so a directory of a million files costs a bounded read. A directory
	// larger than this answers a sorted share of what was read.
	maxListScan = 20_000
)

// Entry types the workspace routes report. A symlink reports what it
// resolves to inside the working directory; one that resolves outside
// it, or nowhere, and any special file, is other: listed, never opened.
const (
	entryFile      = "file"
	entryDirectory = "directory"
	entryOther     = "other"
)

var (
	// errBadPath reports a path no file can have: one with a NUL byte.
	errBadPath = errors.New("web: bad workspace path")
	// errOutsideWorkspace reports a path that leaves the working
	// directory: absolute, climbing out with .., or resolving through a
	// symlink to somewhere else.
	errOutsideWorkspace = errors.New("web: path outside the working directory")
)

// workspaceEntry is one entry of a directory listing. Size is the
// file's size in bytes, and 0 for anything else.
type workspaceEntry struct {
	Name    string `json:"name"`
	Type    string `json:"type"`
	Size    int64  `json:"size"`
	Ignored bool   `json:"ignored"`
}

// workspaceListing is one directory level of the working directory. Path
// is the directory as the tab asked for it, slash-separated, "" for the
// root.
type workspaceListing struct {
	Path      string           `json:"path"`
	Entries   []workspaceEntry `json:"entries"`
	Truncated bool             `json:"truncated"`
}

// workspaceTarget is a path inside the working directory with every
// symlink resolved: root is the resolved working directory and rel the
// target relative to it, "." for the root itself.
type workspaceTarget struct {
	root string
	rel  string
}

// registerWorkspaceRoutes installs the read-only workspace routes the
// side panel browses with. Like every API route they register through
// g.route, so the auth test walks them.
func (g *Gateway) registerWorkspaceRoutes(api *http.ServeMux) {
	g.route(api, "GET /api/workspace/files", g.handleWorkspaceFiles)
}

// cleanWorkspacePath turns a path the browser sent into a clean relative
// path. Empty and "." name the root. A NUL byte is a bad path; an
// absolute path, a volume name or a .. that climbs out is outside the
// workspace.
func cleanWorkspacePath(p string) (string, error) {
	if strings.ContainsRune(p, 0) {
		return "", errBadPath
	}
	if p == "" {
		return ".", nil
	}
	native := filepath.FromSlash(p)
	if strings.HasPrefix(p, "/") || filepath.IsAbs(native) || filepath.VolumeName(native) != "" {
		return "", errOutsideWorkspace
	}
	rel := filepath.Clean(native)
	if rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", errOutsideWorkspace
	}
	return rel, nil
}

// resolveWorkspacePath resolves a cleaned relative path against the
// resolved working directory. Every symlink on the way is followed, and
// the result must stay inside the root: a link that leads out is
// errOutsideWorkspace, like a .. path. A path that cannot be resolved
// answers the resolver's error, which the caller words as not found.
func resolveWorkspacePath(realRoot, rel string) (workspaceTarget, error) {
	resolved, err := filepath.EvalSymlinks(filepath.Join(realRoot, rel))
	if err != nil {
		return workspaceTarget{}, err
	}
	if !insideRoot(realRoot, resolved) {
		return workspaceTarget{}, errOutsideWorkspace
	}
	target, err := filepath.Rel(realRoot, resolved)
	if err != nil {
		return workspaceTarget{}, errOutsideWorkspace
	}
	return workspaceTarget{root: realRoot, rel: target}, nil
}

// openWorkspace opens a resolved target through an os.Root of the
// resolved working directory, so a path swapped for a symlink after the
// resolve cannot lead the open outside it. O_NONBLOCK keeps a FIFO from
// waiting for a writer; the caller decides from the handle's own Stat.
func openWorkspace(t workspaceTarget) (*os.File, os.FileInfo, error) {
	dir, err := os.OpenRoot(t.root)
	if err != nil {
		return nil, nil, err
	}
	defer dir.Close()
	f, err := dir.OpenFile(t.rel, os.O_RDONLY|mentionOpenFlag, 0)
	if err != nil {
		return nil, nil, err
	}
	info, err := f.Stat()
	if err != nil {
		f.Close()
		return nil, nil, err
	}
	return f, info, nil
}

// writeWorkspacePathError answers a path that could not be cleaned,
// resolved or opened. The answer names the rule, never the path or the
// operating system's message.
func writeWorkspacePathError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, errBadPath):
		writeError(w, http.StatusBadRequest, "bad_path", "the path is not a valid workspace path")
	case errors.Is(err, errOutsideWorkspace):
		writeError(w, http.StatusForbidden, "outside_workspace", "the path is outside the working directory")
	default:
		writeError(w, http.StatusNotFound, "not_found", "no such file or directory in the working directory")
	}
}

// resolveRequest cleans and resolves the request's path parameter. It
// answers a refusal itself, and ok is false once it has. rel is the
// cleaned path as the tab named it, before symlinks.
func (g *Gateway) resolveRequest(w http.ResponseWriter, r *http.Request) (target workspaceTarget, rel string, ok bool) {
	rel, err := cleanWorkspacePath(r.URL.Query().Get("path"))
	if err != nil {
		writeWorkspacePathError(w, err)
		return workspaceTarget{}, "", false
	}
	realRoot, err := filepath.EvalSymlinks(g.ws.WorkingDir())
	if err != nil {
		writeInternal(w, "workspace_root", err)
		return workspaceTarget{}, "", false
	}
	target, err = resolveWorkspacePath(realRoot, rel)
	if err != nil {
		writeWorkspacePathError(w, err)
		return workspaceTarget{}, "", false
	}
	return target, rel, true
}

// classifyEntry reports what one directory entry is, and a file's size.
// A symlink is followed: a link to a file or a directory inside the
// working directory is that, with the target's size; anything else it
// resolves to, and a link that does not resolve, is other.
func classifyEntry(realRoot, dirAbs string, d fs.DirEntry) (string, int64) {
	mode := d.Type()
	switch {
	case mode.IsDir():
		return entryDirectory, 0
	case mode.IsRegular():
		info, err := d.Info()
		if err != nil {
			return entryOther, 0
		}
		return entryFile, info.Size()
	case mode&fs.ModeSymlink != 0:
		resolved, err := filepath.EvalSymlinks(filepath.Join(dirAbs, d.Name()))
		if err != nil || !insideRoot(realRoot, resolved) {
			return entryOther, 0
		}
		info, err := os.Stat(resolved)
		if err != nil {
			return entryOther, 0
		}
		if info.IsDir() {
			return entryDirectory, 0
		}
		if info.Mode().IsRegular() {
			return entryFile, info.Size()
		}
	}
	return entryOther, 0
}

func (g *Gateway) handleWorkspaceFiles(w http.ResponseWriter, r *http.Request) {
	target, rel, ok := g.resolveRequest(w, r)
	if !ok {
		return
	}
	f, info, err := openWorkspace(target)
	if err != nil {
		writeWorkspacePathError(w, err)
		return
	}
	defer f.Close()
	if !info.IsDir() {
		writeError(w, http.StatusBadRequest, "not_a_directory", "the path is not a directory")
		return
	}
	requested := filepath.ToSlash(rel)
	if requested == "." {
		requested = ""
	}
	listing, err := listWorkspaceDir(f, target, requested)
	if err != nil {
		writeInternal(w, "list_workspace", err)
		return
	}
	writeJSON(w, http.StatusOK, listing)
}

// listWorkspaceDir reads one directory level through its open handle,
// directories first, then by name without regard to case, then by name,
// so the order is stable. Only the first maxListEntries are answered.
func listWorkspaceDir(f *os.File, target workspaceTarget, requested string) (workspaceListing, error) {
	dirents, err := f.ReadDir(maxListScan)
	if err != nil && !errors.Is(err, io.EOF) {
		return workspaceListing{}, err
	}
	truncated := false
	if len(dirents) == maxListScan {
		if more, _ := f.ReadDir(1); len(more) > 0 {
			truncated = true
		}
	}
	dirAbs := filepath.Join(target.root, target.rel)
	walker := fsext.NewFastGlobWalker(target.root)
	entries := make([]workspaceEntry, 0, len(dirents))
	for _, d := range dirents {
		typ, size := classifyEntry(target.root, dirAbs, d)
		abs := filepath.Join(dirAbs, d.Name())
		ignored := walker.ShouldSkip(abs)
		if typ == entryDirectory {
			ignored = walker.ShouldSkipDir(abs)
		}
		entries = append(entries, workspaceEntry{Name: d.Name(), Type: typ, Size: size, Ignored: ignored})
	}
	slices.SortFunc(entries, func(a, b workspaceEntry) int {
		return cmp.Or(
			cmp.Compare(entryRank(a.Type), entryRank(b.Type)),
			cmp.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name)),
			cmp.Compare(a.Name, b.Name),
		)
	})
	if len(entries) > maxListEntries {
		entries, truncated = entries[:maxListEntries], true
	}
	return workspaceListing{Path: requested, Entries: entries, Truncated: truncated}, nil
}

// entryRank puts directories before everything else.
func entryRank(typ string) int {
	if typ == entryDirectory {
		return 0
	}
	return 1
}
```

In `internal/web/api.go`, `registerAPI`, add after
`g.route(api, "GET /api/complete/files", g.handleCompleteFiles)`:

```go
	g.registerWorkspaceRoutes(api)
```

- [ ] **Step 4: Run the new tests and verify they pass**

Run: `go test ./internal/web -run 'TestWorkspaceFiles|TestCleanWorkspacePath|TestEveryRouteRequiresTheToken|TestMention' -count=1 -race`
Expected: `ok  github.com/charmbracelet/crush/internal/web`.

- [ ] **Step 5: Run the whole Go package, format and lint the logs**

Run: `gofumpt -w internal/web && go vet ./internal/web/... && go test -race ./internal/web/... -count=1 && ./scripts/check_log_capitalization.sh`
Expected: `ok` for `internal/web` and `internal/web/webtest`; the log
check exits 0.

- [ ] **Step 6: Commit**

```bash
git add internal/web/workspace_files.go internal/web/workspace_files_test.go internal/web/api.go internal/web/auth_test.go
git commit -m "feat(web): list one level of the working directory"
```

---
## Task 2: The raw file route

`GET /api/workspace/file?path=` answers the bytes a preview draws. It
reuses Task 1's path rules, then refuses anything that is not a regular
file (a directory, a FIFO, a device) at once, refuses a file over the
spec's 32 MiB cap from its `Stat` before reading a byte, and reads
through `readMentionData` (a `LimitReader` of the cap plus one) so a file
that grew after the stat cannot cost more. The type is decided from the
bytes: an image whose extension and sniffed type agree (PNG, JPEG, GIF,
WebP, BMP, ICO), an `.svg` that is UTF-8 text (`image/svg+xml`), or
UTF-8 text with no NUL byte (`text/plain; charset=utf-8`); everything
else is binary and answers 415, so the tab never downloads 30 MiB to say
"no preview". Every 200 carries its own
`Content-Security-Policy: default-src 'none'; sandbox`,
`Content-Disposition: attachment` and the `nosniff` the guard already
sets, so the bytes stay inert even if a browser rendered the answer as a
document. Four reads run at once across every tab.

**Files:**
- Create: `internal/web/workspace_file.go`
- Create: `internal/web/workspace_file_test.go`
- Create: `internal/web/workspace_file_unix_test.go`
- Modify: `internal/web/workspace_files.go` (`registerWorkspaceRoutes`)
- Modify: `internal/web/gateway.go` (`Gateway.fileReads`, `Start`)
- Modify: `internal/web/auth_test.go` (`TestEveryRouteRequiresTheToken`)

**Interfaces:**
- Consumes: `resolveRequest`, `openWorkspace`, `writeWorkspacePathError`,
  `workspaceURL` (Task 1); `readMentionData(r io.Reader, limit int64) ([]byte, bool, error)`
  (`mentions.go`); `newDiffSlots(n int) *diffSlots` with
  `acquire(ctx) (func(), error)` (`diffslots.go`); `writeSparseFile(t, path, size)`
  (`mentions_test.go`).
- Produces (Go):
  - `const maxWorkspaceFileBytes = 32 << 20`, `const sniffBytes = 8 << 10`,
    `const maxConcurrentFileReads = 4`,
    `const fileCSP = "default-src 'none'; sandbox"`
  - `var previewImages map[string]string`
  - `func fileContentType(name string, head []byte) (string, bool)`
  - `func isText(head []byte) bool`
  - `Gateway.fileReads *diffSlots`
- Produces (wire): `GET /api/workspace/file?path=` → 200 with the raw
  bytes and `Content-Type` one of `image/png`, `image/jpeg`,
  `image/gif`, `image/webp`, `image/bmp`, `image/x-icon`,
  `image/svg+xml`, `text/plain; charset=utf-8`; 400 `bad_path`, 403
  `outside_workspace`, 404 `not_found`, 400 `not_a_file`, 413
  `file_too_large`, 415 `unsupported_type`. Task 4 reads it.

- [ ] **Step 1: Write the failing Go tests**

`internal/web/workspace_file_test.go`:

```go
package web

import (
	"encoding/base64"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"
)

// onePixelPNG is a valid 1x1 PNG.
const onePixelPNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="

// readWorkspace asks for one file's bytes.
func readWorkspace(t *testing.T, g *Gateway, c *http.Client, path string) (*http.Response, []byte) {
	t.Helper()
	rsp, body := doJSON(t, c, http.MethodGet, workspaceURL(g, "file", "path", path), "")
	rsp.Body.Close()
	return rsp, body
}

func pngBytes(t *testing.T) []byte {
	t.Helper()
	data, err := base64.StdEncoding.DecodeString(onePixelPNG)
	require.NoError(t, err)
	return data
}

func TestWorkspaceFileServesTextAndImages(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "docs", "guide.md"), "# Guide\n")
	png := pngBytes(t)
	require.NoError(t, os.WriteFile(filepath.Join(root, "logo.png"), png, 0o644))
	writeFile(t, filepath.Join(root, "empty.txt"), "")
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)

	rsp, body := readWorkspace(t, g, c, "docs/guide.md")
	require.Equal(t, http.StatusOK, rsp.StatusCode, string(body))
	require.Equal(t, "text/plain; charset=utf-8", rsp.Header.Get("Content-Type"))
	require.Equal(t, "# Guide\n", string(body))

	rsp, body = readWorkspace(t, g, c, "logo.png")
	require.Equal(t, http.StatusOK, rsp.StatusCode)
	require.Equal(t, "image/png", rsp.Header.Get("Content-Type"))
	require.Equal(t, png, body)

	rsp, body = readWorkspace(t, g, c, "empty.txt")
	require.Equal(t, http.StatusOK, rsp.StatusCode)
	require.Equal(t, "text/plain; charset=utf-8", rsp.Header.Get("Content-Type"))
	require.Empty(t, body)
}

// TestWorkspaceFileAnswersCarryTheirOwnPolicy pins the headers that keep a
// file's bytes inert even if a browser rendered them as a document.
func TestWorkspaceFileAnswersCarryTheirOwnPolicy(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "page.html"), "<script>alert(1)</script>\n")
	g, _ := startTestAt(t, root)

	rsp, body := readWorkspace(t, g, authedClient(t, g), "page.html")
	require.Equal(t, http.StatusOK, rsp.StatusCode, string(body))
	require.Equal(t, "text/plain; charset=utf-8", rsp.Header.Get("Content-Type"), "HTML is served as text")
	require.Equal(t, fileCSP, rsp.Header.Get("Content-Security-Policy"))
	require.Equal(t, "attachment", rsp.Header.Get("Content-Disposition"))
	require.Equal(t, "nosniff", rsp.Header.Get("X-Content-Type-Options"))
	require.Equal(t, "no-store", rsp.Header.Get("Cache-Control"))
}

// TestWorkspaceFileTypesFollowTheBytes pins the type rules: an image only
// when its name and its bytes agree, SVG only when it is text, and a
// binary refused.
func TestWorkspaceFileTypesFollowTheBytes(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	svg := `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`
	writeFile(t, filepath.Join(root, "logo.svg"), svg)
	writeFile(t, filepath.Join(root, "fake.png"), "<html>not an image</html>\n")
	require.NoError(t, os.WriteFile(filepath.Join(root, "data.bin"), []byte{0, 1, 2, 0xff}, 0o644))
	require.NoError(t, os.WriteFile(filepath.Join(root, "pic.txt"), pngBytes(t), 0o644))
	require.NoError(t, os.WriteFile(filepath.Join(root, "latin1.svg"), []byte("<svg>\xe9\xff</svg>"), 0o644))
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)

	rsp, body := readWorkspace(t, g, c, "logo.svg")
	require.Equal(t, http.StatusOK, rsp.StatusCode)
	require.Equal(t, "image/svg+xml", rsp.Header.Get("Content-Type"))
	require.Equal(t, svg, string(body))

	rsp, _ = readWorkspace(t, g, c, "fake.png")
	require.Equal(t, http.StatusOK, rsp.StatusCode)
	require.Equal(t, "text/plain; charset=utf-8", rsp.Header.Get("Content-Type"), "the bytes say text, whatever the name says")

	for _, p := range []string{"data.bin", "pic.txt", "latin1.svg"} {
		rsp, body = readWorkspace(t, g, c, p)
		require.Equal(t, http.StatusUnsupportedMediaType, rsp.StatusCode, p)
		require.Contains(t, string(body), "unsupported_type", p)
	}
}

func TestWorkspaceFileRefusesOutsideAndSpecialPaths(t *testing.T) {
	t.Parallel()
	outside := t.TempDir()
	writeFile(t, filepath.Join(outside, "secret.txt"), "top secret\n")
	root := t.TempDir()
	require.NoError(t, os.Symlink(filepath.Join(outside, "secret.txt"), filepath.Join(root, "leak.txt")))
	require.NoError(t, os.Symlink(outside, filepath.Join(root, "elsewhere")))
	require.NoError(t, os.Mkdir(filepath.Join(root, "docs"), 0o755))
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)

	for _, p := range []string{"../secret.txt", "/etc/passwd", filepath.Join(outside, "secret.txt"), "leak.txt", "elsewhere/secret.txt"} {
		rsp, body := readWorkspace(t, g, c, p)
		require.Equal(t, http.StatusForbidden, rsp.StatusCode, p)
		require.Contains(t, string(body), "outside_workspace", p)
		require.NotContains(t, string(body), "top secret", p)
	}
	for p, code := range map[string]string{"docs": "not_a_file", "": "not_a_file", "a\x00b": "bad_path"} {
		rsp, body := readWorkspace(t, g, c, p)
		require.Equal(t, http.StatusBadRequest, rsp.StatusCode, p)
		require.Contains(t, string(body), code, p)
	}
	rsp, body := readWorkspace(t, g, c, "missing.txt")
	require.Equal(t, http.StatusNotFound, rsp.StatusCode)
	require.Contains(t, string(body), "not_found")
}

func TestWorkspaceFileRefusesAFileOverTheCap(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeSparseFile(t, filepath.Join(root, "huge.log"), maxWorkspaceFileBytes+1)
	g, _ := startTestAt(t, root)

	rsp, body := readWorkspace(t, g, authedClient(t, g), "huge.log")
	require.Equal(t, http.StatusRequestEntityTooLarge, rsp.StatusCode)
	require.Contains(t, string(body), "file_too_large")
}

// TestOpenWorkspaceRefusesALinkSwappedInAfterTheCheck pins the os.Root
// guard: the resolve saw a plain name, and a link that replaced it
// before the open still cannot lead the read outside.
func TestOpenWorkspaceRefusesALinkSwappedInAfterTheCheck(t *testing.T) {
	t.Parallel()
	outside := t.TempDir()
	writeFile(t, filepath.Join(outside, "secret.txt"), "top secret\n")
	root := t.TempDir()
	realRoot, err := filepath.EvalSymlinks(root)
	require.NoError(t, err)
	require.NoError(t, os.Symlink(filepath.Join(outside, "secret.txt"), filepath.Join(realRoot, "swapped.txt")))

	f, _, err := openWorkspace(workspaceTarget{root: realRoot, rel: "swapped.txt"})
	if f != nil {
		f.Close()
	}
	require.Error(t, err)
}

func TestIsText(t *testing.T) {
	t.Parallel()
	require.True(t, isText([]byte("plain\n")))
	require.True(t, isText([]byte("caf\xc3\xa9")), "valid UTF-8")
	require.True(t, isText([]byte("caf\xc3")), "a rune the sniff window cut is not binary")
	require.False(t, isText([]byte("a\x00b")))
	require.False(t, isText([]byte("\xff\xfe")))
}
```

`internal/web/workspace_file_unix_test.go`:

```go
//go:build unix

package web

import (
	"net/http"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"golang.org/x/sys/unix"
)

// TestWorkspaceFileRefusesAFIFOWithoutBlocking pins the non-blocking
// open: a FIFO is refused at once, never waiting for a writer.
func TestWorkspaceFileRefusesAFIFOWithoutBlocking(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	require.NoError(t, unix.Mkfifo(filepath.Join(root, "pipe"), 0o644))
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)

	done := make(chan int, 1)
	go func() {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, workspaceURL(g, "file", "path", "pipe"), nil)
		if err != nil {
			done <- 0
			return
		}
		rsp, err := c.Do(req)
		if err != nil {
			done <- 0
			return
		}
		rsp.Body.Close()
		done <- rsp.StatusCode
	}()
	select {
	case status := <-done:
		require.Equal(t, http.StatusBadRequest, status)
	case <-time.After(5 * time.Second):
		t.Fatal("the file route waited for a writer on a FIFO")
	}
}
```

In `internal/web/auth_test.go`, `TestEveryRouteRequiresTheToken`, add
after `"GET /api/workspace/files",`:

```go
		"GET /api/workspace/file",
```

- [ ] **Step 2: Run them to verify they fail**

Run: `go test ./internal/web -run 'TestWorkspaceFile|TestOpenWorkspace|TestIsText|TestEveryRouteRequiresTheToken' -count=1`
Expected: FAIL to compile with `undefined: fileCSP`,
`undefined: maxWorkspaceFileBytes` and `undefined: isText`.

- [ ] **Step 3: Write the file route**

`internal/web/workspace_file.go`:

```go
package web

import (
	"bytes"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"unicode/utf8"
)

const (
	// maxWorkspaceFileBytes is the largest file the preview route answers
	// (spec: 32 MiB). A larger one is refused from its stat, unread.
	maxWorkspaceFileBytes = 32 << 20
	// sniffBytes is how much of a file decides whether it is text.
	sniffBytes = 8 << 10
	// maxConcurrentFileReads bounds the file reads every tab makes at
	// once: each holds its file in memory until it is written.
	maxConcurrentFileReads = 4
	// fileCSP is the policy a raw file answer carries instead of the
	// page's: nothing in it may run or load anything, even if a browser
	// were to render it as a document.
	fileCSP = "default-src 'none'; sandbox"
)

// previewImages maps the image extensions the preview draws to the type
// their bytes must sniff as. A file whose bytes do not match its name is
// not served as an image.
var previewImages = map[string]string{
	".png":  "image/png",
	".jpg":  "image/jpeg",
	".jpeg": "image/jpeg",
	".gif":  "image/gif",
	".webp": "image/webp",
	".bmp":  "image/bmp",
	".ico":  "image/x-icon",
}

// fileContentType decides how the preview may use a file's bytes: an
// image the name and the bytes agree on, an SVG that is text, or UTF-8
// text. Anything else is binary, and ok is false.
func fileContentType(name string, head []byte) (string, bool) {
	ext := strings.ToLower(filepath.Ext(name))
	if want, ok := previewImages[ext]; ok && http.DetectContentType(head) == want {
		return want, true
	}
	if !isText(head) {
		return "", false
	}
	if ext == ".svg" {
		return "image/svg+xml", true
	}
	return "text/plain; charset=utf-8", true
}

// isText reports whether head reads as text: no NUL byte, and valid
// UTF-8 apart from a last rune the sniff window cut short.
func isText(head []byte) bool {
	if bytes.IndexByte(head, 0) >= 0 {
		return false
	}
	for cut := len(head) - 1; cut >= 0 && cut >= len(head)-utf8.UTFMax; cut-- {
		if utf8.RuneStart(head[cut]) {
			if !utf8.FullRune(head[cut:]) {
				head = head[:cut]
			}
			break
		}
	}
	return utf8.Valid(head)
}

// handleWorkspaceFile answers the bytes of one regular file inside the
// working directory. The type comes from the bytes, by the rules of
// fileContentType, and the answer carries its own inert policy.
func (g *Gateway) handleWorkspaceFile(w http.ResponseWriter, r *http.Request) {
	target, rel, ok := g.resolveRequest(w, r)
	if !ok {
		return
	}
	f, info, err := openWorkspace(target)
	if err != nil {
		writeWorkspacePathError(w, err)
		return
	}
	defer f.Close()
	if !info.Mode().IsRegular() {
		writeError(w, http.StatusBadRequest, "not_a_file", "the path is not a regular file")
		return
	}
	if info.Size() > maxWorkspaceFileBytes {
		writeError(w, http.StatusRequestEntityTooLarge, "file_too_large", "the file is over the 32 MiB preview cap")
		return
	}
	release, err := g.fileReads.acquire(r.Context())
	if err != nil {
		// The client went away while the request waited for a slot.
		return
	}
	defer release()
	data, within, err := readMentionData(f, maxWorkspaceFileBytes)
	if err != nil {
		writeWorkspacePathError(w, err)
		return
	}
	if !within {
		writeError(w, http.StatusRequestEntityTooLarge, "file_too_large", "the file is over the 32 MiB preview cap")
		return
	}
	typ, ok := fileContentType(rel, data[:min(len(data), sniffBytes)])
	if !ok {
		writeError(w, http.StatusUnsupportedMediaType, "unsupported_type", "the file is binary and has no preview")
		return
	}
	h := w.Header()
	h.Set("Content-Security-Policy", fileCSP)
	h.Set("Content-Disposition", "attachment")
	h.Set("Content-Type", typ)
	h.Set("Content-Length", strconv.Itoa(len(data)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}
```

In `internal/web/workspace_files.go`, `registerWorkspaceRoutes` gains:

```go
	g.route(api, "GET /api/workspace/file", g.handleWorkspaceFile)
```

In `internal/web/gateway.go`, add to the `Gateway` struct after `diffs`:

```go
	// fileReads bounds the workspace file reads every tab shares: each
	// holds up to 32 MiB until it is written.
	fileReads *diffSlots
```

and in `Start`, in the `&Gateway{…}` literal after `diffs: slots,`:

```go
		fileReads: newDiffSlots(maxConcurrentFileReads),
```

- [ ] **Step 4: Run the new tests and verify they pass**

Run: `go test ./internal/web -run 'TestWorkspaceFile|TestOpenWorkspace|TestIsText|TestEveryRouteRequiresTheToken|TestStaticServedWithoutAuthAndHeaders' -count=1 -race`
Expected: `ok  github.com/charmbracelet/crush/internal/web`.

- [ ] **Step 5: Run the whole Go package and format**

Run: `gofumpt -w internal/web && go vet ./internal/web/... && go test -race ./internal/web/... -count=1`
Expected: `ok` for `internal/web` and `internal/web/webtest`.

- [ ] **Step 6: Commit**

```bash
git add internal/web/workspace_file.go internal/web/workspace_file_test.go internal/web/workspace_file_unix_test.go internal/web/workspace_files.go internal/web/gateway.go internal/web/auth_test.go
git commit -m "feat(web): serve workspace files for previews"
```

---
## Task 3: The file name search

`GET /api/workspace/search?q=` answers the entries whose name contains
the query, without regard to case; a query with a `/` matches against
the relative path instead, so `parser/pa` finds `internal/parser/parser.go`.
The walk is `filepath.WalkDir` from the resolved working directory: it
never follows a symlink (a link is matched by its own name and reported
by `classifyEntry`), skips what the agent's glob skips, and stops at 200
matches, 200,000 entries walked or 3 s, any of which marks the answer
truncated. Two searches run at once across every tab.

**Files:**
- Create: `internal/web/workspace_search.go`
- Create: `internal/web/workspace_search_test.go`
- Modify: `internal/web/workspace_files.go` (`registerWorkspaceRoutes`)
- Modify: `internal/web/gateway.go` (`Gateway.searches`, `Start`)
- Modify: `internal/web/auth_test.go` (`TestEveryRouteRequiresTheToken`)

**Interfaces:**
- Consumes: `classifyEntry`, `workspaceURL` (Task 1);
  `fsext.NewFastGlobWalker`; `newDiffSlots`.
- Produces (Go):
  - `const maxSearchResults = 200`, `maxSearchVisits = 200_000`,
    `maxSearchQuery = 256`, `searchTimeout = 3 * time.Second`,
    `maxConcurrentSearches = 2`
  - `type workspaceMatch struct { Path string; Type string }` (JSON `path`, `type`)
  - `type workspaceSearch struct { Query string; Matches []workspaceMatch; Truncated bool }`
    (JSON `query`, `matches`, `truncated`)
  - `func searchWorkspace(ctx context.Context, root, query string, limit, visits int) ([]workspaceMatch, bool)`
  - `Gateway.searches *diffSlots`
- Produces (wire): `GET /api/workspace/search?q=` → 200
  `{"query":"parser","matches":[{"path":"internal/parser","type":"directory"}],"truncated":false}`
  in walk (lexical) order; an empty query answers no matches; 400
  `bad_query`. Task 4 reads it.

- [ ] **Step 1: Write the failing Go tests**

`internal/web/workspace_search_test.go`:

```go
package web

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

// searchRoute asks the search route and decodes a 200 answer.
func searchRoute(t *testing.T, g *Gateway, c *http.Client, q string) (int, workspaceSearch, string) {
	t.Helper()
	rsp, body := doJSON(t, c, http.MethodGet, workspaceURL(g, "search", "q", q), "")
	rsp.Body.Close()
	var out workspaceSearch
	if rsp.StatusCode == http.StatusOK {
		require.NoError(t, json.Unmarshal(body, &out))
	}
	return rsp.StatusCode, out, string(body)
}

// searchTree writes the tree the name tests search.
func searchTree(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "internal", "parser", "parser.go"), "package parser\n")
	writeFile(t, filepath.Join(root, "internal", "parser", "Parser_test.go"), "package parser\n")
	writeFile(t, filepath.Join(root, "docs", "parser notes.md"), "# Notes\n")
	writeFile(t, filepath.Join(root, "README.md"), "# Parser\n")
	writeFile(t, filepath.Join(root, ".gitignore"), "build/\n")
	writeFile(t, filepath.Join(root, "build", "parser.txt"), "ignored\n")
	return root
}

func TestWorkspaceSearchMatchesNamesWithoutCase(t *testing.T) {
	t.Parallel()
	g, _ := startTestAt(t, searchTree(t))

	status, out, body := searchRoute(t, g, authedClient(t, g), "PARSER")
	require.Equal(t, http.StatusOK, status, body)
	require.Equal(t, "PARSER", out.Query)
	require.False(t, out.Truncated)
	require.Equal(t, []workspaceMatch{
		{Path: "docs/parser notes.md", Type: entryFile},
		{Path: "internal/parser", Type: entryDirectory},
		{Path: "internal/parser/Parser_test.go", Type: entryFile},
		{Path: "internal/parser/parser.go", Type: entryFile},
	}, out.Matches, "the ignored build directory is not searched")
}

func TestWorkspaceSearchMatchesPathsWithASlash(t *testing.T) {
	t.Parallel()
	g, _ := startTestAt(t, searchTree(t))

	status, out, body := searchRoute(t, g, authedClient(t, g), "parser/par")
	require.Equal(t, http.StatusOK, status, body)
	require.Equal(t, []workspaceMatch{
		{Path: "internal/parser/Parser_test.go", Type: entryFile},
		{Path: "internal/parser/parser.go", Type: entryFile},
	}, out.Matches)
}

func TestWorkspaceSearchEmptyAndBadQueries(t *testing.T) {
	t.Parallel()
	g, _ := startTestAt(t, searchTree(t))
	c := authedClient(t, g)

	for _, q := range []string{"", "   "} {
		status, out, body := searchRoute(t, g, c, q)
		require.Equal(t, http.StatusOK, status, body)
		require.Empty(t, out.Matches)
		require.Contains(t, body, `"matches":[]`, "an empty answer is still a list")
	}
	for _, q := range []string{strings.Repeat("a", maxSearchQuery+1), "a\x00"} {
		status, _, body := searchRoute(t, g, c, q)
		require.Equal(t, http.StatusBadRequest, status)
		require.Contains(t, body, "bad_query")
	}
}

func TestWorkspaceSearchCapsResults(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	for i := range maxSearchResults + 3 {
		writeFile(t, filepath.Join(root, fmt.Sprintf("hit-%03d.txt", i)), "")
	}
	g, _ := startTestAt(t, root)

	status, out, body := searchRoute(t, g, authedClient(t, g), "hit")
	require.Equal(t, http.StatusOK, status, body)
	require.True(t, out.Truncated)
	require.Len(t, out.Matches, maxSearchResults)
}

// TestWorkspaceSearchNeverFollowsSymlinks pins the walk's confinement: a
// link is matched by its own name, and nothing behind it is searched.
func TestWorkspaceSearchNeverFollowsSymlinks(t *testing.T) {
	t.Parallel()
	outside := t.TempDir()
	writeFile(t, filepath.Join(outside, "secret-parser.go"), "package secret\n")
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "parser.go"), "package parser\n")
	require.NoError(t, os.Symlink(outside, filepath.Join(root, "elsewhere")))
	require.NoError(t, os.Symlink(outside, filepath.Join(root, "parser-link")))
	g, _ := startTestAt(t, root)
	c := authedClient(t, g)

	status, out, body := searchRoute(t, g, c, "parser")
	require.Equal(t, http.StatusOK, status, body)
	require.Equal(t, []workspaceMatch{
		{Path: "parser-link", Type: entryOther},
		{Path: "parser.go", Type: entryFile},
	}, out.Matches)

	status, out, body = searchRoute(t, g, c, "secret")
	require.Equal(t, http.StatusOK, status, body)
	require.Empty(t, out.Matches)
}

func TestSearchWorkspaceStopsAtTheVisitCap(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	for i := range 20 {
		writeFile(t, filepath.Join(root, fmt.Sprintf("f-%02d.txt", i)), "")
	}
	matches, truncated := searchWorkspace(t.Context(), root, "zzz", 10, 5)
	require.True(t, truncated)
	require.Empty(t, matches)
}

func TestSearchWorkspaceStopsWhenTheContextEnds(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "parser.go"), "package parser\n")
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	matches, truncated := searchWorkspace(ctx, root, "parser", 10, 100)
	require.True(t, truncated)
	require.Empty(t, matches)
}
```

In `internal/web/auth_test.go`, `TestEveryRouteRequiresTheToken`, add
after `"GET /api/workspace/file",`:

```go
		"GET /api/workspace/search",
```

- [ ] **Step 2: Run them to verify they fail**

Run: `go test ./internal/web -run 'TestWorkspaceSearch|TestSearchWorkspace|TestEveryRouteRequiresTheToken' -count=1`
Expected: FAIL to compile with `undefined: workspaceSearch` and
`undefined: searchWorkspace`.

- [ ] **Step 3: Write the search**

`internal/web/workspace_search.go`:

```go
package web

import (
	"context"
	"io/fs"
	"net/http"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/charmbracelet/crush/internal/fsext"
)

const (
	// maxSearchResults bounds one search answer.
	maxSearchResults = 200
	// maxSearchVisits bounds the entries one search walks, so a huge
	// tree answers a truncated share instead of walking for minutes.
	maxSearchVisits = 200_000
	// maxSearchQuery bounds the query, in characters.
	maxSearchQuery = 256
	// searchTimeout bounds one search's walk.
	searchTimeout = 3 * time.Second
	// maxConcurrentSearches bounds the walks every tab runs at once.
	maxConcurrentSearches = 2
)

// workspaceMatch is one entry a search matched: its slash-separated path
// relative to the working directory, and its type.
type workspaceMatch struct {
	Path string `json:"path"`
	Type string `json:"type"`
}

// workspaceSearch is a search answer, matches in walk order.
type workspaceSearch struct {
	Query     string           `json:"query"`
	Matches   []workspaceMatch `json:"matches"`
	Truncated bool             `json:"truncated"`
}

func (g *Gateway) handleWorkspaceSearch(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if strings.ContainsRune(q, 0) || utf8.RuneCountInString(q) > maxSearchQuery {
		writeError(w, http.StatusBadRequest, "bad_query", "the search is not a file name")
		return
	}
	out := workspaceSearch{Query: q, Matches: []workspaceMatch{}}
	if q == "" {
		writeJSON(w, http.StatusOK, out)
		return
	}
	realRoot, err := filepath.EvalSymlinks(g.ws.WorkingDir())
	if err != nil {
		writeInternal(w, "workspace_root", err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), searchTimeout)
	defer cancel()
	release, err := g.searches.acquire(ctx)
	if err != nil {
		if r.Context().Err() != nil {
			return
		}
		// Every slot stayed busy past the deadline: the answer is empty
		// and says so.
		out.Truncated = true
		writeJSON(w, http.StatusOK, out)
		return
	}
	defer release()
	out.Matches, out.Truncated = searchWorkspace(ctx, realRoot, q, maxSearchResults, maxSearchVisits)
	writeJSON(w, http.StatusOK, out)
}

// searchWorkspace walks root in lexical order and collects the entries
// whose name, or relative path when the query holds a slash, contains the
// query without regard to case. The walk never follows a symlink and
// skips what the agent's glob skips. It stops at limit matches, at visits
// entries, or when ctx is done; any of those makes the answer truncated.
func searchWorkspace(ctx context.Context, root, query string, limit, visits int) ([]workspaceMatch, bool) {
	walker := fsext.NewFastGlobWalker(root)
	needle := strings.ToLower(query)
	byPath := strings.Contains(query, "/")
	matches := []workspaceMatch{}
	truncated := false
	seen := 0
	_ = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if ctx.Err() != nil {
			truncated = true
			return filepath.SkipAll
		}
		if err != nil {
			// An unreadable directory is skipped, not the whole search.
			if d != nil && d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if path == root {
			return nil
		}
		seen++
		if seen > visits {
			truncated = true
			return filepath.SkipAll
		}
		if d.IsDir() {
			if walker.ShouldSkipDir(path) {
				return filepath.SkipDir
			}
		} else if walker.ShouldSkip(path) {
			return nil
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return nil
		}
		rel = filepath.ToSlash(rel)
		hay := d.Name()
		if byPath {
			hay = rel
		}
		if !strings.Contains(strings.ToLower(hay), needle) {
			return nil
		}
		if len(matches) >= limit {
			truncated = true
			return filepath.SkipAll
		}
		typ, _ := classifyEntry(root, filepath.Dir(path), d)
		matches = append(matches, workspaceMatch{Path: rel, Type: typ})
		return nil
	})
	return matches, truncated
}
```

In `internal/web/workspace_files.go`, `registerWorkspaceRoutes` gains:

```go
	g.route(api, "GET /api/workspace/search", g.handleWorkspaceSearch)
```

In `internal/web/gateway.go`, add to the `Gateway` struct after
`fileReads`:

```go
	// searches bounds the workspace walks every tab shares.
	searches *diffSlots
```

and in `Start`, after `fileReads: newDiffSlots(maxConcurrentFileReads),`:

```go
		searches:  newDiffSlots(maxConcurrentSearches),
```

- [ ] **Step 4: Run the new tests and verify they pass**

Run: `go test ./internal/web -run 'TestWorkspaceSearch|TestSearchWorkspace|TestEveryRouteRequiresTheToken' -count=1 -race`
Expected: `ok  github.com/charmbracelet/crush/internal/web`.

- [ ] **Step 5: Run the whole Go package and format**

Run: `gofumpt -w internal/web && go vet ./internal/web/... && go test -race ./internal/web/... -count=1`
Expected: `ok` for `internal/web` and `internal/web/webtest`.

- [ ] **Step 6: Commit**

```bash
git add internal/web/workspace_search.go internal/web/workspace_search_test.go internal/web/workspace_files.go internal/web/gateway.go internal/web/auth_test.go
git commit -m "feat(web): search the working directory by file name"
```

---
## Task 4: The workspace API client and the files revision in the store

The tab talks to the three new routes and the two existing review
routes through one typed client, `createRightApi`, with zod at the
boundary. The preview route answers bytes, not JSON, so `ApiClient`
gains `getBlob`, which keeps the bearer header and the gateway's JSON
refusals; the client turns a 200 into a `FileBody` by the type the
gateway set, never by the file name. `readProblem` words every refusal
code as a fixed sentence. `paths.ts` maps the absolute paths tools and
the history use to the working-directory-relative paths the routes take,
and refuses anything outside. The store learns the `file` frame it has
ignored so far: `SessionData.filesRevision` moves on every snapshot,
every `file` frame and every `run_complete` of the session, which is
what Task 12's review tab re-reads its list on (a subagent's edits reach
the parent's list through the run's end, since a child's `file` frames
go to the child's subscription).

**Files:**
- Modify: `web/src/api/http.ts` (`ApiClient.getBlob`)
- Modify: `web/src/api/http.test.ts`
- Create: `web/src/right/api.ts`, `web/src/right/api.test.ts`
- Create: `web/src/right/paths.ts`, `web/src/right/paths.test.ts`
- Modify: `web/src/store/app.ts` (`SessionData.filesRevision`,
  `emptySessionData`, `reduceFrame` cases `session_snapshot`, `file`,
  `run_complete`)
- Modify: `web/src/store/app.test.ts`

**Interfaces:**
- Consumes: `ApiClient.get`, `HttpError`, `RequestOptions`,
  `timeoutCode`, `timeoutText` (`api/http.ts`); `reduceFrame`,
  `SessionData` (`store/app.ts`); the wire of Tasks 1 to 3 and of
  `GET /api/sessions/{sid}/files` and `/files/diff`.
- Produces:
  - `ApiClient.getBlob(path: string, options?: RequestOptions): Promise<{ type: string; blob: Blob }>`
  - `right/api.ts`: `type EntryType = 'file' | 'directory' | 'other'`;
    `type DirEntry = { name: string; type: EntryType; size: number; ignored: boolean }`;
    `type DirListing = { path: string; entries: DirEntry[]; truncated: boolean }`;
    `type SearchMatch = { path: string; type: EntryType }`;
    `type SearchResult = { query: string; matches: SearchMatch[]; truncated: boolean }`;
    `type FileSummary = { path: string; versions: number; additions: number; removals: number; updated_at: number; stats_unknown?: boolean }`;
    `type FileDiff = { path: string; from: number; to: number; old: string; new: string; unified: string; language: string; truncated: boolean }`;
    `type FileBody = { kind: 'image'; type: string; blob: Blob; size: number } | { kind: 'text'; text: string; size: number }`;
    `interface RightApi { listDirectory(path, signal?): Promise<DirListing>; searchFiles(query, signal?): Promise<SearchResult>; readFile(path, signal?): Promise<FileBody>; sessionFiles(sessionId, signal?): Promise<FileSummary[]>; fileDiff(sessionId, path, signal?): Promise<FileDiff> }`;
    `function createRightApi(client: ApiClient): RightApi`;
    `function fileBody(type: string, blob: Blob): Promise<FileBody>`;
    `function readProblem(cause: unknown): string`;
    `const rightRequestMs = 30_000`, `const fileReadMs = 60_000`.
  - `right/paths.ts`: `function workspaceRelative(path: string, workingDir: string): string | null`;
    `function absolutePath(rel: string, workingDir: string): string`;
    `function baseName(path: string): string`;
    `function parentPath(rel: string): string`;
    `function joinPath(dir: string, name: string): string`.
  - `SessionData.filesRevision: number`.

- [ ] **Step 1: Install the web dependencies**

Run: `cd web && npm ci && cd ..`
Expected: `added … packages`; `web/node_modules` exists.

- [ ] **Step 2: Write the failing tests**

Add to `web/src/api/http.test.ts`, inside `describe('ApiClient', …)`:

```ts
  it('reads a raw answer with its type and the bearer header', async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response('# Guide\n', { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }),
    )
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl })
    const { type, blob } = await client.getBlob('/api/workspace/file?path=a.md')
    expect(type).toBe('text/plain; charset=utf-8')
    expect(await blob.text()).toBe('# Guide\n')
    const init = fetchImpl.mock.calls[0][1]
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer t')
    expect(init?.method).toBe('GET')
  })

  it('throws the gateway refusal of a raw read', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ error: 'the path is outside the working directory', code: 'outside_workspace' }), {
        status: 403,
      }),
    )
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl })
    await expect(client.getBlob('/api/workspace/file?path=..')).rejects.toMatchObject({
      status: 403,
      code: 'outside_workspace',
    })
  })

```

and inside `describe('request deadlines', …)`, which already restores
real timers after each case and defines `hanging()`:

```ts
  it('puts a deadline on a raw read too', async () => {
    vi.useFakeTimers()
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl: hanging() })
    const read = client.getBlob('/api/workspace/file?path=a', { timeoutMs: 1000 })
    const settled = expect(read).rejects.toMatchObject({ status: 0, code: timeoutCode, message: timeoutText })
    await vi.advanceTimersByTimeAsync(1000)
    await settled
  })
```

`web/src/right/api.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest'

import { ApiClient, HttpError } from '../api/http'
import { memoryStorage } from '../app/storage'
import { createRightApi, fileBody, readProblem } from './api'

// fake answers each GET from a table keyed by path, and records the paths
// asked for. A Response answer is returned as it is.
function fake(answers: Record<string, unknown>) {
  const paths: string[] = []
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input)
    paths.push(path)
    const answer = answers[path]
    if (answer instanceof Response) {
      return answer
    }
    return answer === undefined
      ? new Response(JSON.stringify({ error: 'no', code: 'not_found' }), { status: 404 })
      : new Response(JSON.stringify(answer), { status: 200 })
  })
  const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl })
  return { api: createRightApi(client), paths }
}

describe('createRightApi', () => {
  it('lists a directory with its path escaped', async () => {
    const listing = { path: 'docs/a b', entries: [{ name: 'x.md', type: 'file', size: 3, ignored: false }], truncated: false }
    const { api, paths } = fake({ '/api/workspace/files?path=docs%2Fa%20b': listing })
    expect(await api.listDirectory('docs/a b')).toEqual(listing)
    expect(paths).toEqual(['/api/workspace/files?path=docs%2Fa%20b'])
  })

  it('refuses an answer that is not a listing', async () => {
    const { api } = fake({ '/api/workspace/files?path=': { path: '', entries: [{ name: 'x', type: 'socket' }] } })
    await expect(api.listDirectory('')).rejects.toThrow()
  })

  it('searches by name', async () => {
    const result = { query: 'pa', matches: [{ path: 'internal/parser', type: 'directory' }], truncated: true }
    const { api } = fake({ '/api/workspace/search?q=pa': result })
    expect(await api.searchFiles('pa')).toEqual(result)
  })

  it('reads the review list and one diff', async () => {
    const summary = { path: '/repo/a.go', versions: 2, additions: 1, removals: 0, updated_at: 5 }
    const diff = { path: '/repo/a.go', from: 0, to: 1, old: 'a\n', new: 'a\nb\n', unified: '+b', language: 'go', truncated: false }
    const { api } = fake({
      '/api/sessions/s%201/files': [summary],
      '/api/sessions/s%201/files/diff?path=%2Frepo%2Fa.go': diff,
    })
    expect(await api.sessionFiles('s 1')).toEqual([summary])
    expect(await api.fileDiff('s 1', '/repo/a.go')).toEqual(diff)
  })

  it('reads text and images by the type the gateway set', async () => {
    const { api } = fake({
      '/api/workspace/file?path=a.md': new Response('# A\n', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } }),
      '/api/workspace/file?path=logo.svg': new Response('<svg/>', { headers: { 'Content-Type': 'image/svg+xml' } }),
    })
    expect(await api.readFile('a.md')).toEqual({ kind: 'text', text: '# A\n', size: 4 })
    const image = await api.readFile('logo.svg')
    expect(image.kind).toBe('image')
    expect(image.kind === 'image' ? image.type : '').toBe('image/svg+xml')
    expect(image.size).toBe(6)
  })
})

describe('fileBody', () => {
  it('refuses a type the gateway never vouches for', async () => {
    await expect(fileBody('text/html', new Blob(['<p>'], { type: 'text/html' }))).rejects.toMatchObject({
      code: 'unsupported_type',
    })
    await expect(fileBody('application/octet-stream', new Blob(['x']))).rejects.toBeInstanceOf(HttpError)
  })
})

describe('readProblem', () => {
  it('words every refusal as a fixed sentence', () => {
    const cases: [string, string][] = [
      ['outside_workspace', 'This file is outside the working directory.'],
      ['not_found', 'This file no longer exists.'],
      ['not_a_file', 'This is not a file.'],
      ['not_a_directory', 'This is not a folder.'],
      ['file_too_large', 'This file is over 32 MiB, too large to preview.'],
      ['unsupported_type', 'This file is binary and has no preview.'],
      ['timeout', 'Crush did not answer in time. Try again.'],
    ]
    for (const [code, sentence] of cases) {
      expect(readProblem(new HttpError(400, code, 'the server text'))).toBe(sentence)
    }
    expect(readProblem(new Error('boom'))).toBe('The file could not be read. Try again.')
  })
})
```

`web/src/right/paths.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import { absolutePath, baseName, joinPath, parentPath, workspaceRelative } from './paths'

describe('workspaceRelative', () => {
  it('maps a path under the working directory', () => {
    expect(workspaceRelative('/repo/internal/parser.go', '/repo')).toBe('internal/parser.go')
    expect(workspaceRelative('/repo/a/../b.go', '/repo/')).toBe('b.go')
    expect(workspaceRelative('/repo', '/repo')).toBe('')
  })

  it('takes a relative path as relative to the working directory', () => {
    expect(workspaceRelative('internal/./parser.go', '/repo')).toBe('internal/parser.go')
  })

  it('refuses a path outside', () => {
    expect(workspaceRelative('/repository/a.go', '/repo')).toBeNull()
    expect(workspaceRelative('/etc/passwd', '/repo')).toBeNull()
    expect(workspaceRelative('../a.go', '/repo')).toBeNull()
    expect(workspaceRelative('/repo/../etc/passwd', '/repo')).toBeNull()
    expect(workspaceRelative('', '/repo')).toBeNull()
  })
})

describe('path helpers', () => {
  it('joins, splits and names', () => {
    expect(absolutePath('internal/a.go', '/repo')).toBe('/repo/internal/a.go')
    expect(absolutePath('a.go', '/repo/')).toBe('/repo/a.go')
    expect(baseName('internal/parser/parser.go')).toBe('parser.go')
    expect(baseName('README.md')).toBe('README.md')
    expect(parentPath('internal/parser/parser.go')).toBe('internal/parser')
    expect(parentPath('README.md')).toBe('')
    expect(joinPath('', 'docs')).toBe('docs')
    expect(joinPath('docs', 'a.md')).toBe('docs/a.md')
  })
})
```

Add to `web/src/store/app.test.ts`, a new `describe` after the
`reduceBootstrap` block:

```ts
describe('the files revision', () => {
  function fileFrame(sessionID: string, path: string): ParsedFrame {
    return frame('file', { type: 'created', payload: { session_id: sessionID, path } }, 3, sessionID)
  }

  it('moves on a snapshot, a file event and a run end', () => {
    const start = snapshotOf(reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap), 's1')
    expect(start.sessionData.s1.filesRevision).toBe(1)

    const edited = reduceFrame(start, fileFrame('s1', '/repo/a.go'))
    expect(edited.sessionData.s1.filesRevision).toBe(2)
    expect(edited.sessionData.s1.files).toEqual([{ path: '/repo/a.go' }])

    const again = reduceFrame(edited, fileFrame('s1', '/repo/a.go'))
    expect(again.sessionData.s1.files, 'a path is listed once').toEqual([{ path: '/repo/a.go' }])
    expect(again.sessionData.s1.filesRevision).toBe(3)

    const ended = reduceFrame(again, frame('run_complete', { type: 'created', payload: { session_id: 's1', message_id: 'm' } }))
    expect(ended.sessionData.s1.filesRevision).toBe(4)
    expect(ended.permissions, 'an unchanged list keeps its identity').toBe(again.permissions)
  })

  it('ignores a file event for a session the tab holds no data for', () => {
    const start = reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap)
    expect(reduceFrame(start, fileFrame('s9', '/repo/a.go'))).toBe(start)
  })
})
```

- [ ] **Step 3: Run them to verify they fail**

Run: `cd web && npx vitest run src/api/http.test.ts src/right/api.test.ts src/right/paths.test.ts src/store/app.test.ts; cd ..`
Expected: FAIL: `client.getBlob is not a function`, `Failed to resolve
import "./api"`, `Failed to resolve import "./paths"`, and
`expected undefined to be 1` for `filesRevision`.

- [ ] **Step 4: Add `getBlob`**

In `web/src/api/http.ts`, add to `ApiClient` after `sendForm`:

```ts
  // getBlob reads a raw answer: the preview route answers a file's bytes,
  // not JSON. The type is the gateway's Content-Type, which says how the
  // bytes may be shown. A refusal still throws the gateway's JSON error,
  // and the deadline covers the body as it does for JSON.
  async getBlob(path: string, options: RequestOptions = {}): Promise<{ type: string; blob: Blob }> {
    if (this.token === null) {
      throw new HttpError(401, 'unauthorized', 'the tab has no token')
    }
    const limit = deadline(options)
    try {
      const response = await this.fetchImpl(path, {
        method: 'GET',
        headers: { Authorization: `Bearer ${this.token}` },
        signal: limit.signal,
      })
      if (!response.ok) {
        throw await toHttpError(response)
      }
      const blob = await response.blob()
      return { type: response.headers.get('Content-Type') ?? '', blob }
    } catch (cause) {
      if (limit.expired()) {
        throw new HttpError(0, timeoutCode, options.timeoutMessage ?? timeoutText)
      }
      throw cause
    } finally {
      limit.dispose()
    }
  }
```

- [ ] **Step 5: Write the right-sidebar API client**

`web/src/right/api.ts`:

```ts
import { z } from 'zod'

import { HttpError, type ApiClient } from '../api/http'
// The wire module turns zod's jitless mode on for the whole tab; importing
// it here keeps that true for a test that loads this module alone.
import '../api/wire'

const entryTypeSchema = z.enum(['file', 'directory', 'other'])
export type EntryType = z.infer<typeof entryTypeSchema>

const dirEntrySchema = z
  .object({ name: z.string(), type: entryTypeSchema, size: z.number(), ignored: z.boolean() })
  .passthrough()
export type DirEntry = z.infer<typeof dirEntrySchema>

const listingSchema = z
  .object({ path: z.string(), entries: z.array(dirEntrySchema), truncated: z.boolean() })
  .passthrough()
export type DirListing = z.infer<typeof listingSchema>

const searchMatchSchema = z.object({ path: z.string(), type: entryTypeSchema }).passthrough()
export type SearchMatch = z.infer<typeof searchMatchSchema>

const searchSchema = z
  .object({ query: z.string(), matches: z.array(searchMatchSchema), truncated: z.boolean() })
  .passthrough()
export type SearchResult = z.infer<typeof searchSchema>

const fileSummarySchema = z
  .object({
    path: z.string(),
    versions: z.number(),
    additions: z.number(),
    removals: z.number(),
    updated_at: z.number(),
    stats_unknown: z.boolean().optional(),
  })
  .passthrough()
export type FileSummary = z.infer<typeof fileSummarySchema>

const fileDiffSchema = z
  .object({
    path: z.string(),
    from: z.number(),
    to: z.number(),
    old: z.string(),
    new: z.string(),
    unified: z.string(),
    language: z.string(),
    truncated: z.boolean(),
  })
  .passthrough()
export type FileDiff = z.infer<typeof fileDiffSchema>

// FileBody is what the preview route answered for one file: an image the
// gateway vouched for by its bytes, or text. Size is the byte count.
export type FileBody =
  | { kind: 'image'; type: string; blob: Blob; size: number }
  | { kind: 'text'; text: string; size: number }

export interface RightApi {
  listDirectory(path: string, signal?: AbortSignal): Promise<DirListing>
  searchFiles(query: string, signal?: AbortSignal): Promise<SearchResult>
  readFile(path: string, signal?: AbortSignal): Promise<FileBody>
  sessionFiles(sessionId: string, signal?: AbortSignal): Promise<FileSummary[]>
  fileDiff(sessionId: string, path: string, signal?: AbortSignal): Promise<FileDiff>
}

// rightRequestMs bounds a list, a search or a diff; fileReadMs bounds a
// preview, which can carry 32 MiB.
export const rightRequestMs = 30_000
export const fileReadMs = 60_000

// imageTypes are the image types the gateway serves. Every other 200 it
// answers is text; anything else is refused here, so a gateway that
// answered something new could never have it drawn.
const imageTypes = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/x-icon',
  'image/svg+xml',
])

// fileBody reads a preview answer by the type the gateway set, never by
// the file's name. Text is decoded as UTF-8; the gateway only answers
// UTF-8 text.
export async function fileBody(type: string, blob: Blob): Promise<FileBody> {
  const base = type.split(';')[0].trim().toLowerCase()
  if (imageTypes.has(base)) {
    return { kind: 'image', type: base, blob, size: blob.size }
  }
  if (base === 'text/plain') {
    return { kind: 'text', text: await blob.text(), size: blob.size }
  }
  throw new HttpError(415, 'unsupported_type', 'the file has no preview')
}

export function createRightApi(client: ApiClient): RightApi {
  const quick = (signal?: AbortSignal) => ({ signal, timeoutMs: rightRequestMs })
  const session = (sessionId: string) => `/api/sessions/${encodeURIComponent(sessionId)}`
  return {
    listDirectory: async (path, signal) =>
      listingSchema.parse(await client.get(`/api/workspace/files?path=${encodeURIComponent(path)}`, quick(signal))),
    searchFiles: async (query, signal) =>
      searchSchema.parse(await client.get(`/api/workspace/search?q=${encodeURIComponent(query)}`, quick(signal))),
    readFile: async (path, signal) => {
      const { type, blob } = await client.getBlob(`/api/workspace/file?path=${encodeURIComponent(path)}`, {
        signal,
        timeoutMs: fileReadMs,
      })
      return fileBody(type, blob)
    },
    sessionFiles: async (sessionId, signal) =>
      z.array(fileSummarySchema).parse(await client.get(`${session(sessionId)}/files`, quick(signal))),
    fileDiff: async (sessionId, path, signal) =>
      fileDiffSchema.parse(
        await client.get(`${session(sessionId)}/files/diff?path=${encodeURIComponent(path)}`, quick(signal)),
      ),
  }
}

// readProblem is the sentence a tab shows for a refused read. The
// gateway's code decides it; the server's own text never reaches the page.
export function readProblem(cause: unknown): string {
  if (cause instanceof HttpError) {
    switch (cause.code) {
      case 'outside_workspace':
        return 'This file is outside the working directory.'
      case 'not_found':
        return 'This file no longer exists.'
      case 'not_a_file':
        return 'This is not a file.'
      case 'not_a_directory':
        return 'This is not a folder.'
      case 'file_too_large':
        return 'This file is over 32 MiB, too large to preview.'
      case 'unsupported_type':
        return 'This file is binary and has no preview.'
      case 'timeout':
        return 'Crush did not answer in time. Try again.'
    }
  }
  return 'The file could not be read. Try again.'
}
```

`web/src/right/paths.ts`:

```ts
// paths.ts maps the paths tools and the history name (absolute, under the
// working directory) to the slash-separated relative paths the workspace
// routes take. The gateway checks every path again; these only decide
// what the tab offers to open.

// normalize drops empty and "." segments and resolves "..". It answers
// null for a ".." that climbs past the start.
function normalize(parts: string[]): string[] | null {
  const out: string[] = []
  for (const part of parts) {
    if (part === '' || part === '.') {
      continue
    }
    if (part === '..') {
      if (out.length === 0) {
        return null
      }
      out.pop()
      continue
    }
    out.push(part)
  }
  return out
}

// workspaceRelative answers path relative to workingDir, '' for the
// working directory itself, or null for a path outside it. A relative
// path is taken as relative to the working directory already.
export function workspaceRelative(path: string, workingDir: string): string | null {
  if (path === '') {
    return null
  }
  if (!path.startsWith('/')) {
    const parts = normalize(path.split('/'))
    return parts === null ? null : parts.join('/')
  }
  const root = normalize(workingDir.split('/'))
  const target = normalize(path.split('/'))
  if (root === null || target === null) {
    return null
  }
  if (target.length < root.length || root.some((part, index) => target[index] !== part)) {
    return null
  }
  return target.slice(root.length).join('/')
}

// absolutePath is rel under workingDir, the form the history keys use.
export function absolutePath(rel: string, workingDir: string): string {
  const root = workingDir.endsWith('/') ? workingDir.slice(0, -1) : workingDir
  return rel === '' ? root : `${root}/${rel}`
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

export function parentPath(rel: string): string {
  const slash = rel.lastIndexOf('/')
  return slash === -1 ? '' : rel.slice(0, slash)
}

export function joinPath(dir: string, name: string): string {
  return dir === '' ? name : `${dir}/${name}`
}
```

- [ ] **Step 6: Teach the store the files revision**

In `web/src/store/app.ts`, add to `SessionData` after `files`:

```ts
  // filesRevision moves whenever the session's edited files may have
  // changed: each snapshot, each file event and each run end. The review
  // tab reads the list again when it moves.
  filesRevision: number
```

In `emptySessionData`, add `filesRevision: 0,` after `files: [],`. In
`reduceFrame`, `case 'session_snapshot'`, add to the new entry after
`files: snapshot.files,`:

```ts
            filesRevision: (previous?.filesRevision ?? 0) + 1,
```

Add a case before `case 'run_complete'`:

```ts
    case 'file': {
      // A file event says one of the session's files has a new version.
      // The gateway drops the content, so the frame names the path only.
      const event = frame.payload as { payload: { session_id: string; path: string } }
      const sessionId = frame.sessionId ?? event.payload.session_id
      const data = state.sessionData[sessionId]
      if (data === undefined) {
        return state
      }
      const path = event.payload.path
      const files = data.files.some((entry) => entry.path === path) ? data.files : [...data.files, { path }]
      return {
        ...state,
        sessionData: { ...state.sessionData, [sessionId]: { ...data, files, filesRevision: data.filesRevision + 1 } },
      }
    }
```

and replace the body of `case 'run_complete'` with:

```ts
    case 'run_complete': {
      // The run that asked is over, so nothing it asked can be answered.
      // The match is on the asking session alone: a subagent keeps working
      // after its parent's turn ends, so the top-level session only decides
      // where its request shows (Ruling M1).
      const sessionId = (frame.payload as { payload: { session_id: string } }).payload.session_id
      const permissions = state.permissions.filter((entry) => entry.session_id !== sessionId)
      const questions = state.questions.filter((entry) => entry.session_id !== sessionId)
      // A run's end settles what it edited, a subagent's edits included:
      // their file events went to the child's subscription, not this one.
      const data = state.sessionData[sessionId]
      if (data === undefined && permissions.length === state.permissions.length && questions.length === state.questions.length) {
        return state
      }
      return {
        ...state,
        permissions: permissions.length === state.permissions.length ? state.permissions : permissions,
        questions: questions.length === state.questions.length ? state.questions : questions,
        sessionData:
          data === undefined
            ? state.sessionData
            : { ...state.sessionData, [sessionId]: { ...data, filesRevision: data.filesRevision + 1 } },
      }
    }
```

- [ ] **Step 7: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/api src/right src/store && npm run typecheck; cd ..`
Expected: every test passes; typecheck is quiet.

- [ ] **Step 8: Run the whole web suite, build and check the budget**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: every test passes; the build writes `internal/web/dist`; the
budget prints the four lazy markers and first paint under 600 KiB
(nothing mounts the new client yet, so the figure stays at the M4 merge's
244.9 KiB give or take the store change).

- [ ] **Step 9: Commit**

```bash
git add web/src/api/http.ts web/src/api/http.test.ts web/src/right/api.ts web/src/right/api.test.ts web/src/right/paths.ts web/src/right/paths.test.ts web/src/store/app.ts web/src/store/app.test.ts internal/web/dist
git commit -m "feat(web): add the workspace client and the files revision"
```

---
## Task 5: The dock model and its per-session persistence

The dock is a small value, not an engine: one or two panes side by side,
each an ordered list of tab ids with one active, a split share, a
focused pane (where a new tab opens), a tab table and a mint counter so
a closed tab's id never comes back. Every change is a pure function in
`dock.ts`. The rules, from DSH's seat and guide: the guide is a doorway
(a tab picked from it takes its place); a lone guide gives way to the
first real tab; `files` and `review` have one tab per layout, and opening
one again shows it, retargeted; a preview is one tab per path; a second
pane left empty goes; the last pane never empties (its last tab gives
way to a guide); the lone guide of a lone pane is the quiet tab that
cannot close; at most 20 tabs, opening one more closes the leftmost
inactive tab of the pane it opens in. `persist.ts` stores every
session's layout under `crush.right` (`{v: 1, bySession}`), and reads it
back through a zod schema plus a reference check, dropping any entry
that fails, so a hand-edited or stale entry costs that session its
layout and nothing else. `layouts.ts` is the store the panel and the
toggle read, newest-written last, at most 64 sessions.

**Files:**
- Create: `web/src/right/tabs.ts`
- Create: `web/src/right/dock.ts`, `web/src/right/dock.test.ts`
- Create: `web/src/right/persist.ts`, `web/src/right/persist.test.ts`
- Create: `web/src/right/layouts.ts`, `web/src/right/layouts.test.ts`

**Interfaces:**
- Consumes: `createStore`, `Store` (`store/store.ts`);
  `memoryStorage` (`app/storage.ts`); `baseName` (Task 4).
- Produces:
  - `tabs.ts`: `type TabKind = 'guide' | 'files' | 'review' | 'preview'`;
    `interface TabRecord { id: string; kind: TabKind; target: string }`;
    `const tabKinds: readonly TabKind[]`;
    `function isSingleton(kind: TabKind): boolean`;
    `function tabTitle(tab: Pick<TabRecord, 'kind' | 'target'>): string`;
    `function tabDomId(id: string): string`; `function panelDomId(id: string): string`.
  - `dock.ts`: `const maxTabs = 20`, `const minSplit = 0.25`,
    `const maxSplit = 0.75`; `interface Pane { tabs: string[]; active: string }`;
    `interface DockLayout { open: boolean; panes: Pane[]; focused: number; split: number; tabs: Record<string, TabRecord>; minted: number }`;
    `interface OpenOptions { pane?: number; replace?: string }`;
    `function initialLayout(): DockLayout`;
    `function paneOf(layout, id): number`;
    `function findTab(layout, kind, target): TabRecord | null`;
    `function openTab(layout, kind, target, options?): DockLayout`;
    `function activateTab(layout, id): DockLayout`;
    `function closeTab(layout, id): DockLayout`;
    `function retargetTab(layout, id, target): DockLayout`;
    `function splitPane(layout): DockLayout`;
    `function moveToOtherPane(layout, id): DockLayout`;
    `function closePane(layout, index): DockLayout`;
    `function resizeSplit(layout, share): DockLayout`;
    `function setOpen(layout, open): DockLayout`;
    `function focusPane(layout, index): DockLayout`;
    `function isQuiet(layout, id): boolean`.
  - `persist.ts`: `const rightLayoutsKey = 'crush.right'`;
    `const maxSavedLayouts = 64`;
    `function parseLayout(value: unknown): DockLayout | null`;
    `function readLayouts(storage: Storage): Record<string, DockLayout>`;
    `function writeLayouts(storage: Storage, bySession: Record<string, DockLayout>): void`.
  - `layouts.ts`: `interface RightLayoutsState { bySession: Record<string, DockLayout> }`;
    `interface RightLayouts extends Store<RightLayoutsState> { layoutFor(sessionId: string): DockLayout; update(sessionId: string, change: (layout: DockLayout) => DockLayout): void; prune(liveIds: readonly string[]): void }`;
    `function createRightLayouts(storage: Storage): RightLayouts`;
    `function layoutOf(state: RightLayoutsState, sessionId: string): DockLayout`.

- [ ] **Step 1: Write the failing tests**

`web/src/right/dock.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import {
  activateTab,
  closePane,
  closeTab,
  findTab,
  focusPane,
  initialLayout,
  isQuiet,
  maxTabs,
  moveToOtherPane,
  openTab,
  paneOf,
  resizeSplit,
  retargetTab,
  setOpen,
  splitPane,
  type DockLayout,
} from './dock'
import { tabTitle } from './tabs'

// kinds lists each pane's tab kinds, so a test reads the shape at a glance.
function kinds(layout: DockLayout): string[][] {
  return layout.panes.map((pane) => pane.tabs.map((id) => `${layout.tabs[id].kind}:${layout.tabs[id].target}`))
}

function active(layout: DockLayout, pane = layout.focused): string {
  const id = layout.panes[pane].active
  return `${layout.tabs[id].kind}:${layout.tabs[id].target}`
}

describe('the dock model', () => {
  it('starts closed with one quiet guide', () => {
    const layout = initialLayout()
    expect(layout.open).toBe(false)
    expect(kinds(layout)).toEqual([['guide:']])
    expect(isQuiet(layout, layout.panes[0].active)).toBe(true)
    expect(closeTab(layout, layout.panes[0].active)).toBe(layout)
  })

  it('lets the first real tab take a lone guide’s place, and opens the panel', () => {
    const layout = openTab(initialLayout(), 'files', '')
    expect(layout.open).toBe(true)
    expect(kinds(layout)).toEqual([['files:']])
  })

  it('opens a picked kind in the guide’s place', () => {
    const start = openTab(initialLayout(), 'files', '')
    const withGuide = splitPane(start)
    const guide = withGuide.panes[1].active
    const picked = openTab(withGuide, 'review', '', { replace: guide })
    expect(kinds(picked)).toEqual([['files:'], ['review:']])
    expect(picked.tabs[guide]).toBeUndefined()
  })

  it('shows an open singleton again, retargeted, and closes the guide that asked', () => {
    const start = openTab(openTab(initialLayout(), 'review', '/repo/a.go'), 'preview', 'a.go')
    const again = openTab(start, 'review', '/repo/b.go')
    expect(kinds(again)).toEqual([['review:/repo/b.go', 'preview:a.go']])
    expect(active(again)).toBe('review:/repo/b.go')

    const split = splitPane(again)
    const guide = split.panes[1].active
    const fromGuide = openTab(split, 'review', '', { replace: guide })
    expect(kinds(fromGuide), 'the empty pane goes with its guide').toEqual([['review:', 'preview:a.go']])
  })

  it('opens one preview per path, after the active tab', () => {
    let layout = openTab(initialLayout(), 'files', '')
    layout = openTab(layout, 'preview', 'a.md')
    layout = activateTab(layout, layout.panes[0].tabs[0])
    layout = openTab(layout, 'preview', 'b.md')
    expect(kinds(layout)).toEqual([['files:', 'preview:b.md', 'preview:a.md']])
    const same = openTab(layout, 'preview', 'a.md')
    expect(kinds(same)).toEqual(kinds(layout))
    expect(active(same)).toBe('preview:a.md')
  })

  it('activates the right neighbour of a closed active tab, else the left one', () => {
    let layout = openTab(openTab(openTab(initialLayout(), 'files', ''), 'preview', 'a'), 'preview', 'b')
    layout = activateTab(layout, findTab(layout, 'preview', 'a')?.id ?? '')
    const closed = closeTab(layout, findTab(layout, 'preview', 'a')?.id ?? '')
    expect(active(closed)).toBe('preview:b')
    const last = closeTab(closed, findTab(closed, 'preview', 'b')?.id ?? '')
    expect(active(last)).toBe('files:')
  })

  it('leaves a guide when the last tab of the last pane closes', () => {
    const layout = openTab(initialLayout(), 'files', '')
    const closed = closeTab(layout, layout.panes[0].active)
    expect(kinds(closed)).toEqual([['guide:']])
    expect(closed.minted).toBeGreaterThan(layout.minted)
  })

  it('drops a second pane left empty and keeps the other whole', () => {
    const start = openTab(openTab(initialLayout(), 'files', ''), 'preview', 'a')
    const layout = moveToOtherPane(start, findTab(start, 'preview', 'a')?.id ?? '')
    expect(kinds(layout)).toEqual([['files:'], ['preview:a']])
    const closed = closeTab(layout, layout.panes[1].active)
    expect(kinds(closed)).toEqual([['files:']])
    expect(closed.focused).toBe(0)
  })

  it('moves a tab between panes, and back', () => {
    const start = openTab(openTab(initialLayout(), 'files', ''), 'preview', 'a')
    const id = findTab(start, 'preview', 'a')?.id ?? ''
    const moved = moveToOtherPane(start, id)
    expect(kinds(moved)).toEqual([['files:'], ['preview:a']])
    expect(moved.focused).toBe(1)
    const back = moveToOtherPane(moved, id)
    expect(kinds(back)).toEqual([['files:', 'preview:a']])
    const lone = openTab(initialLayout(), 'files', '')
    expect(moveToOtherPane(lone, lone.panes[0].active)).toBe(lone)
  })

  it('splits into a guide pane and merges a closed pane’s tabs into the other', () => {
    const start = openTab(initialLayout(), 'files', '')
    const split = splitPane(start)
    expect(kinds(split)).toEqual([['files:'], ['guide:']])
    expect(split.focused).toBe(1)
    expect(splitPane(split)).toBe(split)
    const withPreview = openTab(split, 'preview', 'a')
    expect(kinds(withPreview)).toEqual([['files:'], ['preview:a']])
    const merged = closePane(withPreview, 1)
    expect(kinds(merged)).toEqual([['files:', 'preview:a']])
    expect(closePane(merged, 0)).toBe(merged)
  })

  it('opens in the pane it is asked to', () => {
    const split = openTab(splitPane(openTab(initialLayout(), 'files', '')), 'preview', 'a')
    const left = openTab(focusPane(split, 1), 'preview', 'b', { pane: 0 })
    expect(kinds(left)).toEqual([['files:', 'preview:b'], ['preview:a']])
    expect(left.focused).toBe(0)
  })

  it('closes the leftmost inactive tab past the cap', () => {
    let layout = openTab(initialLayout(), 'files', '')
    for (let i = 0; i < maxTabs; i++) {
      layout = openTab(layout, 'preview', `f${i}`)
    }
    expect(Object.keys(layout.tabs)).toHaveLength(maxTabs)
    expect(findTab(layout, 'files', '')).toBeNull()
    expect(active(layout)).toBe(`preview:f${maxTabs - 1}`)
  })

  it('clamps the split share, retargets in place and opens and closes', () => {
    const layout = splitPane(openTab(initialLayout(), 'files', ''))
    expect(resizeSplit(layout, 0.05).split).toBe(0.25)
    expect(resizeSplit(layout, 0.9).split).toBe(0.75)
    expect(resizeSplit(layout, 0.4321).split).toBe(0.432)
    const review = openTab(layout, 'review', '')
    const id = findTab(review, 'review', '')?.id ?? ''
    expect(retargetTab(review, id, '/repo/a.go').tabs[id].target).toBe('/repo/a.go')
    expect(paneOf(review, id)).toBe(1)
    expect(setOpen(review, false).open).toBe(false)
    expect(setOpen(review, true)).toBe(review)
  })

  it('titles each kind', () => {
    expect(tabTitle({ kind: 'guide', target: '' })).toBe('New tab')
    expect(tabTitle({ kind: 'files', target: '' })).toBe('Files')
    expect(tabTitle({ kind: 'review', target: '/repo/a.go' })).toBe('Review')
    expect(tabTitle({ kind: 'preview', target: 'docs/guide.md' })).toBe('guide.md')
  })
})
```

`web/src/right/persist.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import { memoryStorage } from '../app/storage'
import { initialLayout, openTab, splitPane } from './dock'
import { parseLayout, readLayouts, rightLayoutsKey, writeLayouts } from './persist'

describe('layout persistence', () => {
  it('round-trips a layout', () => {
    const storage = memoryStorage()
    const layout = openTab(splitPane(openTab(initialLayout(), 'files', '')), 'preview', 'docs/a.md')
    writeLayouts(storage, { s1: layout })
    expect(readLayouts(storage)).toEqual({ s1: layout })
  })

  it('reads nothing from an empty, foreign or broken value', () => {
    expect(readLayouts(memoryStorage())).toEqual({})
    expect(readLayouts(memoryStorage({ [rightLayoutsKey]: 'not json' }))).toEqual({})
    expect(readLayouts(memoryStorage({ [rightLayoutsKey]: '{"v":2,"bySession":{}}' }))).toEqual({})
    expect(readLayouts(memoryStorage({ [rightLayoutsKey]: '[]' }))).toEqual({})
  })

  it('drops only the entry that fails its checks', () => {
    const good = openTab(initialLayout(), 'files', '')
    const raw = JSON.stringify({
      v: 1,
      bySession: {
        good,
        unknownKind: { ...good, tabs: { t2: { id: 't2', kind: 'browser', target: '' } } },
        missingTab: { ...good, panes: [{ tabs: ['t9'], active: 't9' }] },
        activeElsewhere: { ...good, panes: [{ tabs: ['t2'], active: 't1' }] },
        twoFiles: {
          ...good,
          tabs: { t2: { id: 't2', kind: 'files', target: '' }, t3: { id: 't3', kind: 'files', target: '' } },
          panes: [{ tabs: ['t2', 't3'], active: 't2' }],
          minted: 3,
        },
        futureId: { ...good, minted: 1 },
        badSplit: { ...good, split: 2 },
        threePanes: { ...good, panes: [good.panes[0], good.panes[0], good.panes[0]] },
        orphan: { ...good, tabs: { ...good.tabs, t7: { id: 't7', kind: 'preview', target: 'a' } }, minted: 7 },
      },
    })
    expect(readLayouts(memoryStorage({ [rightLayoutsKey]: raw }))).toEqual({ good })
  })

  it('refuses a layout that is not an object', () => {
    expect(parseLayout(null)).toBeNull()
    expect(parseLayout('layout')).toBeNull()
    expect(parseLayout(initialLayout())).toEqual(initialLayout())
  })

  it('survives a storage that refuses to write', () => {
    const storage = memoryStorage()
    storage.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError')
    }
    expect(() => writeLayouts(storage, { s1: initialLayout() })).not.toThrow()
  })
})
```

`web/src/right/layouts.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import { memoryStorage } from '../app/storage'
import { initialLayout, openTab, setOpen } from './dock'
import { createRightLayouts, layoutOf } from './layouts'
import { maxSavedLayouts, readLayouts } from './persist'

describe('createRightLayouts', () => {
  it('answers one stable default for a session with no layout', () => {
    const layouts = createRightLayouts(memoryStorage())
    expect(layouts.layoutFor('s1')).toEqual(initialLayout())
    expect(layouts.layoutFor('s1')).toBe(layouts.layoutFor('s2'))
    expect(layoutOf(layouts.get(), 's1')).toBe(layouts.layoutFor('s1'))
  })

  it('saves a change for its session only', () => {
    const storage = memoryStorage()
    const layouts = createRightLayouts(storage)
    layouts.update('s1', (layout) => openTab(layout, 'files', ''))
    expect(layouts.layoutFor('s1').open).toBe(true)
    expect(layouts.layoutFor('s2').open).toBe(false)
    expect(Object.keys(readLayouts(storage))).toEqual(['s1'])
    expect(createRightLayouts(storage).layoutFor('s1')).toEqual(layouts.layoutFor('s1'))
  })

  it('writes nothing for a change that changes nothing', () => {
    const storage = memoryStorage()
    const layouts = createRightLayouts(storage)
    layouts.update('s1', (layout) => setOpen(layout, false))
    expect(readLayouts(storage)).toEqual({})
  })

  it('keeps the newest layouts past the cap', () => {
    const storage = memoryStorage()
    const layouts = createRightLayouts(storage)
    for (let i = 0; i <= maxSavedLayouts; i++) {
      layouts.update(`s${i}`, (layout) => setOpen(layout, true))
    }
    const saved = Object.keys(readLayouts(storage))
    expect(saved).toHaveLength(maxSavedLayouts)
    expect(saved).not.toContain('s0')
    expect(saved).toContain(`s${maxSavedLayouts}`)
  })

  it('prunes the layouts of sessions that are gone', () => {
    const storage = memoryStorage()
    const layouts = createRightLayouts(storage)
    layouts.update('s1', (layout) => setOpen(layout, true))
    layouts.update('s2', (layout) => setOpen(layout, true))
    layouts.prune(['s2'])
    expect(Object.keys(readLayouts(storage))).toEqual(['s2'])
    expect(layouts.layoutFor('s1').open).toBe(false)
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/right/dock.test.ts src/right/persist.test.ts src/right/layouts.test.ts; cd ..`
Expected: FAIL with `Failed to resolve import "./dock"`.

- [ ] **Step 3: Write the tab kinds**

`web/src/right/tabs.ts`:

```ts
import { baseName } from './paths'

// The tab kinds this milestone draws. The registry is open: a follow-up
// spec adds its kind here and its body in bodies.ts.
export type TabKind = 'guide' | 'files' | 'review' | 'preview'

export const tabKinds: readonly TabKind[] = ['guide', 'files', 'review', 'preview']

export interface TabRecord {
  id: string
  kind: TabKind
  // target is what the tab shows: '' for the guide and the file tree, the
  // edited path a review tab has selected ('' for its first file), the
  // workspace-relative path of a preview.
  target: string
}

// singletons have at most one tab per layout: opening one again shows
// the open tab, retargeted.
const singletons: ReadonlySet<TabKind> = new Set(['files', 'review'])

export function isSingleton(kind: TabKind): boolean {
  return singletons.has(kind)
}

export function tabTitle(tab: Pick<TabRecord, 'kind' | 'target'>): string {
  switch (tab.kind) {
    case 'guide':
      return 'New tab'
    case 'files':
      return 'Files'
    case 'review':
      return 'Review'
    case 'preview':
      return baseName(tab.target) || 'Preview'
  }
}

// tabDomId and panelDomId tie a tab to its panel. Ids are unique in a
// layout, and the tab shows one layout at a time.
export function tabDomId(id: string): string {
  return `crush-tab-${id}`
}

export function panelDomId(id: string): string {
  return `crush-tabpanel-${id}`
}
```

- [ ] **Step 4: Write the dock reducer**

`web/src/right/dock.ts`:

```ts
import { isSingleton, type TabKind, type TabRecord } from './tabs'

// maxTabs bounds one layout; opening one more closes the leftmost
// inactive tab of the pane it opens in.
export const maxTabs = 20
// minSplit and maxSplit bound the first pane's share of the width.
export const minSplit = 0.25
export const maxSplit = 0.75

export interface Pane {
  tabs: string[]
  active: string
}

// DockLayout is one session's side panel. There are one or two panes,
// side by side; focused is the pane a new tab opens in; split is the
// first pane's share of the width when there are two; minted counts the
// ids handed out, so a closed tab's id never comes back.
export interface DockLayout {
  open: boolean
  panes: Pane[]
  focused: number
  split: number
  tabs: Record<string, TabRecord>
  minted: number
}

export interface OpenOptions {
  // pane is where a new tab opens; the focused pane by default.
  pane?: number
  // replace names the guide the tab was picked from: the tab takes its
  // place.
  replace?: string
}

export function initialLayout(): DockLayout {
  return {
    open: false,
    panes: [{ tabs: ['t1'], active: 't1' }],
    focused: 0,
    split: 0.5,
    tabs: { t1: { id: 't1', kind: 'guide', target: '' } },
    minted: 1,
  }
}

export function paneOf(layout: DockLayout, id: string): number {
  return layout.panes.findIndex((pane) => pane.tabs.includes(id))
}

// findTab answers the open tab that already shows kind and target: the
// one tab of a singleton kind, or a preview of the same path. A guide is
// never found: each pane may hold its own.
export function findTab(layout: DockLayout, kind: TabKind, target: string): TabRecord | null {
  if (kind === 'guide') {
    return null
  }
  for (const tab of Object.values(layout.tabs)) {
    if (tab.kind === kind && (isSingleton(kind) || tab.target === target)) {
      return tab
    }
  }
  return null
}

// isQuiet reports the lone guide of a lone pane: a label, not a choice,
// that cannot close.
export function isQuiet(layout: DockLayout, id: string): boolean {
  return layout.panes.length === 1 && layout.panes[0].tabs.length === 1 && layout.tabs[id]?.kind === 'guide'
}

function withPane(layout: DockLayout, index: number, pane: Pane): Pane[] {
  return layout.panes.map((entry, at) => (at === index ? pane : entry))
}

function without(tabs: Record<string, TabRecord>, ...ids: string[]): Record<string, TabRecord> {
  const out = { ...tabs }
  for (const id of ids) {
    delete out[id]
  }
  return out
}

export function activateTab(layout: DockLayout, id: string): DockLayout {
  const pane = paneOf(layout, id)
  if (pane === -1 || (layout.panes[pane].active === id && layout.focused === pane)) {
    return layout
  }
  return { ...layout, focused: pane, panes: withPane(layout, pane, { ...layout.panes[pane], active: id }) }
}

// openTab shows kind/target and opens the panel. An open tab that shows
// it already is activated, retargeted; a new one opens after the active
// tab of its pane, or in the place of the guide it was picked from.
export function openTab(layout: DockLayout, kind: TabKind, target: string, options: OpenOptions = {}): DockLayout {
  const existing = findTab(layout, kind, target)
  if (existing !== null) {
    // A guide that asked for a tab already open goes; the open tab is
    // shown in its own pane.
    let next = options.replace !== undefined && options.replace !== existing.id ? closeTab(layout, options.replace) : layout
    if (existing.target !== target) {
      next = { ...next, tabs: { ...next.tabs, [existing.id]: { ...existing, target } } }
    }
    return activateTab(next.open ? next : { ...next, open: true }, existing.id)
  }
  const minted = layout.minted + 1
  const id = `t${minted}`
  const record: TabRecord = { id, kind, target }
  const replaced = options.replace === undefined ? undefined : layout.tabs[options.replace]
  if (replaced !== undefined) {
    const pane = paneOf(layout, replaced.id)
    const host = layout.panes[pane]
    return {
      ...layout,
      open: true,
      minted,
      focused: pane,
      tabs: { ...without(layout.tabs, replaced.id), [id]: record },
      panes: withPane(layout, pane, { tabs: host.tabs.map((tab) => (tab === replaced.id ? id : tab)), active: id }),
    }
  }
  const pane = Math.min(Math.max(options.pane ?? layout.focused, 0), layout.panes.length - 1)
  const host = layout.panes[pane]
  // A lone guide gives way to the first real tab of its pane.
  const lonelyGuide =
    kind !== 'guide' && host.tabs.length === 1 && layout.tabs[host.tabs[0]]?.kind === 'guide' ? host.tabs[0] : null
  const kept = lonelyGuide === null ? host.tabs : []
  const at = lonelyGuide === null ? host.tabs.indexOf(host.active) + 1 : 0
  const next: DockLayout = {
    ...layout,
    open: true,
    minted,
    focused: pane,
    tabs: { ...(lonelyGuide === null ? layout.tabs : without(layout.tabs, lonelyGuide)), [id]: record },
    panes: withPane(layout, pane, { tabs: [...kept.slice(0, at), id, ...kept.slice(at)], active: id }),
  }
  return evict(next, pane, id)
}

// evict closes the leftmost inactive tabs of pane, then of the other
// pane, until the layout is back under the cap.
function evict(layout: DockLayout, pane: number, keep: string): DockLayout {
  let next = layout
  while (Object.keys(next.tabs).length > maxTabs) {
    const order = [pane, 1 - pane].filter((index) => index >= 0 && index < next.panes.length)
    const victim = order
      .map((index) => next.panes[index].tabs.find((id) => id !== keep && id !== next.panes[index].active))
      .find((id) => id !== undefined)
    if (victim === undefined) {
      return next
    }
    next = closeTab(next, victim)
  }
  return next
}

// closeTab closes one tab. The pane's next tab to the right, else the
// one to its left, becomes active. A second pane left empty goes, and the
// other takes the whole width; the last pane never empties: its last tab
// gives way to a guide. The quiet guide stays.
export function closeTab(layout: DockLayout, id: string): DockLayout {
  const pane = paneOf(layout, id)
  if (pane === -1 || isQuiet(layout, id)) {
    return layout
  }
  const host = layout.panes[pane]
  const index = host.tabs.indexOf(id)
  const rest = host.tabs.filter((tab) => tab !== id)
  const tabs = without(layout.tabs, id)
  if (rest.length === 0 && layout.panes.length === 2) {
    return { ...layout, tabs, panes: layout.panes.filter((_, at) => at !== pane), focused: 0 }
  }
  if (rest.length === 0) {
    const minted = layout.minted + 1
    const guide = `t${minted}`
    return {
      ...layout,
      minted,
      focused: 0,
      tabs: { ...tabs, [guide]: { id: guide, kind: 'guide', target: '' } },
      panes: [{ tabs: [guide], active: guide }],
    }
  }
  const active = host.active !== id ? host.active : (rest[index] ?? rest[index - 1])
  return { ...layout, tabs, panes: withPane(layout, pane, { tabs: rest, active }) }
}

export function retargetTab(layout: DockLayout, id: string, target: string): DockLayout {
  const tab = layout.tabs[id]
  if (tab === undefined || tab.target === target) {
    return layout
  }
  return { ...layout, tabs: { ...layout.tabs, [id]: { ...tab, target } } }
}

// splitPane adds a second pane holding a guide, focused.
export function splitPane(layout: DockLayout): DockLayout {
  if (layout.panes.length === 2) {
    return layout
  }
  const minted = layout.minted + 1
  const guide = `t${minted}`
  return {
    ...layout,
    minted,
    focused: 1,
    split: 0.5,
    tabs: { ...layout.tabs, [guide]: { id: guide, kind: 'guide', target: '' } },
    panes: [...layout.panes, { tabs: [guide], active: guide }],
  }
}

// moveToOtherPane moves a tab to the other pane, opening that pane when
// there is one only and the tab is not its pane's last.
export function moveToOtherPane(layout: DockLayout, id: string): DockLayout {
  const from = paneOf(layout, id)
  if (from === -1) {
    return layout
  }
  const source = layout.panes[from]
  const rest = source.tabs.filter((tab) => tab !== id)
  if (rest.length === 0 && layout.panes.length === 1) {
    return layout
  }
  const index = source.tabs.indexOf(id)
  const sourceActive = source.active !== id ? source.active : (rest[index] ?? rest[index - 1])
  if (layout.panes.length === 1) {
    return { ...layout, focused: 1, split: 0.5, panes: [{ tabs: rest, active: sourceActive }, { tabs: [id], active: id }] }
  }
  const to = 1 - from
  const target = layout.panes[to]
  const at = target.tabs.indexOf(target.active) + 1
  const arrived: Pane = { tabs: [...target.tabs.slice(0, at), id, ...target.tabs.slice(at)], active: id }
  if (rest.length === 0) {
    return { ...layout, focused: 0, panes: [arrived] }
  }
  const panes = layout.panes.map((_, position) => (position === to ? arrived : { tabs: rest, active: sourceActive }))
  return { ...layout, focused: to, panes }
}

// closePane closes one of two panes: its tabs join the other pane, its
// guides go, and a lone guide in the other pane gives way to them.
export function closePane(layout: DockLayout, index: number): DockLayout {
  if (layout.panes.length < 2 || index < 0 || index > 1) {
    return layout
  }
  const closing = layout.panes[index]
  const keep = layout.panes[1 - index]
  const guides = closing.tabs.filter((id) => layout.tabs[id]?.kind === 'guide')
  const moved = closing.tabs.filter((id) => layout.tabs[id]?.kind !== 'guide')
  const keepIsGuide = keep.tabs.length === 1 && layout.tabs[keep.tabs[0]]?.kind === 'guide' && moved.length > 0
  const dropped = keepIsGuide ? [...guides, keep.tabs[0]] : guides
  const tabs = keepIsGuide ? moved : [...keep.tabs, ...moved]
  const active = keepIsGuide ? moved[0] : keep.active
  return { ...layout, focused: 0, tabs: without(layout.tabs, ...dropped), panes: [{ tabs, active }] }
}

export function resizeSplit(layout: DockLayout, share: number): DockLayout {
  const split = Math.round(Math.min(maxSplit, Math.max(minSplit, share)) * 1000) / 1000
  return split === layout.split ? layout : { ...layout, split }
}

export function setOpen(layout: DockLayout, open: boolean): DockLayout {
  return layout.open === open ? layout : { ...layout, open }
}

export function focusPane(layout: DockLayout, index: number): DockLayout {
  return index === layout.focused || index < 0 || index >= layout.panes.length ? layout : { ...layout, focused: index }
}
```

- [ ] **Step 5: Write the persistence and the store**

`web/src/right/persist.ts`:

```ts
import { z } from 'zod'

// The wire module turns zod's jitless mode on; see right/api.ts.
import '../api/wire'
import { maxSplit, maxTabs, minSplit, type DockLayout } from './dock'
import { isSingleton } from './tabs'

// rightLayoutsKey holds every session's side panel layout, the spec's
// "right-sidebar layout per session".
export const rightLayoutsKey = 'crush.right'
// maxSavedLayouts bounds the sessions kept; the newest written win.
export const maxSavedLayouts = 64

const tabSchema = z.object({
  id: z.string().regex(/^t[1-9][0-9]*$/),
  kind: z.enum(['guide', 'files', 'review', 'preview']),
  target: z.string().max(4096),
})
const layoutSchema = z.object({
  open: z.boolean(),
  panes: z
    .array(z.object({ tabs: z.array(z.string()).min(1), active: z.string() }))
    .min(1)
    .max(2),
  focused: z.number().int().min(0).max(1),
  split: z.number().min(minSplit).max(maxSplit),
  tabs: z.record(z.string(), tabSchema),
  minted: z.number().int().nonnegative(),
})
const envelopeSchema = z.object({ v: z.literal(1), bySession: z.record(z.string(), z.unknown()) })

// referencesHold checks what a schema cannot: every pane's tabs exist,
// each sits in one pane, each pane's active tab is its own, no id is
// past the mint, no tab is unplaced, and a singleton kind is open once.
function referencesHold(layout: DockLayout): boolean {
  if (layout.focused >= layout.panes.length) {
    return false
  }
  const placed = new Set<string>()
  for (const pane of layout.panes) {
    if (!pane.tabs.includes(pane.active)) {
      return false
    }
    for (const id of pane.tabs) {
      const tab = layout.tabs[id]
      if (tab === undefined || tab.id !== id || placed.has(id) || Number(id.slice(1)) > layout.minted) {
        return false
      }
      placed.add(id)
    }
  }
  if (placed.size !== Object.keys(layout.tabs).length || placed.size > maxTabs) {
    return false
  }
  const kinds = Object.values(layout.tabs).map((tab) => tab.kind)
  return kinds.every((kind, index) => !isSingleton(kind) || kinds.indexOf(kind) === index)
}

// parseLayout answers a saved layout that passes every check, or null.
export function parseLayout(value: unknown): DockLayout | null {
  const parsed = layoutSchema.safeParse(value)
  if (!parsed.success) {
    return null
  }
  const layout = parsed.data as DockLayout
  return referencesHold(layout) ? layout : null
}

// readLayouts reads every saved layout that passes its checks. A blocked
// storage, a broken value or a foreign version reads as nothing saved.
export function readLayouts(storage: Storage): Record<string, DockLayout> {
  let raw: string | null
  try {
    raw = storage.getItem(rightLayoutsKey)
  } catch {
    return {}
  }
  if (!raw) {
    return {}
  }
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return {}
  }
  const envelope = envelopeSchema.safeParse(value)
  if (!envelope.success) {
    return {}
  }
  const out: Record<string, DockLayout> = {}
  for (const [sessionId, entry] of Object.entries(envelope.data.bySession)) {
    const layout = parseLayout(entry)
    if (layout !== null) {
      out[sessionId] = layout
    }
  }
  return out
}

// writeLayouts saves every layout. A full or blocked storage keeps the
// layouts for the page only.
export function writeLayouts(storage: Storage, bySession: Record<string, DockLayout>): void {
  try {
    storage.setItem(rightLayoutsKey, JSON.stringify({ v: 1, bySession }))
  } catch {
    // The page keeps its layouts; the next write tries again.
  }
}
```

`web/src/right/layouts.ts`:

```ts
import { createStore, type Store } from '../store/store'
import { initialLayout, type DockLayout } from './dock'
import { maxSavedLayouts, readLayouts, writeLayouts } from './persist'

export interface RightLayoutsState {
  bySession: Record<string, DockLayout>
}

export interface RightLayouts extends Store<RightLayoutsState> {
  layoutFor(sessionId: string): DockLayout
  update(sessionId: string, change: (layout: DockLayout) => DockLayout): void
  prune(liveIds: readonly string[]): void
}

// fallback is the one default every session without a layout reads, so a
// selector that answers it keeps its identity.
const fallback = initialLayout()

export function layoutOf(state: RightLayoutsState, sessionId: string): DockLayout {
  return state.bySession[sessionId] ?? fallback
}

// createRightLayouts is the side panel's store: every session's layout,
// read from storage once and written back on every change. A changed
// session moves to the end, so the cap drops the least recently changed.
export function createRightLayouts(storage: Storage): RightLayouts {
  const store = createStore<RightLayoutsState>({ bySession: readLayouts(storage) })
  return {
    ...store,
    layoutFor: (sessionId) => layoutOf(store.get(), sessionId),
    update: (sessionId, change) => {
      const current = layoutOf(store.get(), sessionId)
      const next = change(current)
      if (next === current) {
        return
      }
      const bySession = { ...store.get().bySession }
      delete bySession[sessionId]
      bySession[sessionId] = next
      const keys = Object.keys(bySession)
      for (const old of keys.slice(0, Math.max(0, keys.length - maxSavedLayouts))) {
        delete bySession[old]
      }
      store.set({ bySession })
      writeLayouts(storage, bySession)
    },
    prune: (liveIds) => {
      const live = new Set(liveIds)
      const current = store.get().bySession
      const kept = Object.fromEntries(Object.entries(current).filter(([sessionId]) => live.has(sessionId)))
      if (Object.keys(kept).length === Object.keys(current).length) {
        return
      }
      store.set({ bySession: kept })
      writeLayouts(storage, kept)
    },
  }
}
```

- [ ] **Step 6: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/right && npm run typecheck; cd ..`
Expected: every test passes; typecheck is quiet.

- [ ] **Step 7: Run the whole web suite, build and check the budget**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: every test passes; the budget is unchanged (nothing imports
these modules yet).

- [ ] **Step 8: Commit**

```bash
git add web/src/right/tabs.ts web/src/right/dock.ts web/src/right/dock.test.ts web/src/right/persist.ts web/src/right/persist.test.ts web/src/right/layouts.ts web/src/right/layouts.test.ts internal/web/dist
git commit -m "feat(web): add the side panel dock model and its storage"
```

---
## Task 6: The right column in the frame

`AppFrame` has drawn an `<aside>` for a `right` prop since M1, sized by
CSS alone. This task gives it the DSH behaviour: a 1 px resizer between
the conversation and the panel that drags the width between 320 px and
the smaller of 70% of the viewport and what leaves the conversation its
400 px (the left sidebar's width counted); the default stays the CSS
`clamp(320px, 45vw, 70vw)` until the first drag. The width rides
`--crush-right-width` on the frame, set from an effect like
`--crush-sidebar-width`, and lives in memory like the left width. Below
768 px the panel lays over the conversation (fixed, under the banner),
the conversation goes `inert`, and Escape asks the caller to close it
(`onRightDismiss`); the left drawer stays above it. The aside carries
`id="crush-right"` and the name "Side panel", which the header toggle
points at in Task 7. The left resizer's drag code is folded into one
`track` helper both resizers use.

**Files:**
- Create: `web/src/layout/rightWidth.ts`, `web/src/layout/rightWidth.test.ts`
- Modify: `web/src/layout/AppFrame.tsx` (`AppFrameProps`, `AppFrame`)
- Modify: `web/src/layout/AppFrame.module.css`
- Modify: `web/src/layout/AppFrame.test.tsx`
- Modify: `web/src/theme/app.css` (`--crush-layout-right-min`)

**Interfaces:**
- Consumes: `clampSidebarWidth`, `sidebarDefaultWidth`,
  `sidebarRailWidth` (`layout/sidebarWidth.ts`); `setMediaQueryMatches`
  (`test/mediaQueries.ts`).
- Produces:
  - `rightWidth.ts`: `const rightMinWidth = 320`,
    `const centerMinWidth = 400`, `const rightMaxShare = 0.7`,
    `function clampRightWidth(px: number, viewport: number, leftWidth: number): number`.
  - `AppFrameProps.onRightDismiss?: () => void` (Escape in the narrow
    overlay); the aside `id="crush-right"`, `aria-label="Side panel"`,
    `data-overlay="true|false"`; the separator "Resize side panel".
    Task 7 passes `right` and `onRightDismiss`.

- [ ] **Step 1: Write the failing tests**

`web/src/layout/rightWidth.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import { clampRightWidth, rightMinWidth } from './rightWidth'

describe('clampRightWidth', () => {
  it('keeps a drag inside its bounds and whole pixels', () => {
    expect(clampRightWidth(600.4, 1440, 280)).toBe(600)
    // 70% of 1440 is 1008, but the conversation keeps 400 px beside a
    // 280 px sidebar and two 1 px rules: 758.
    expect(clampRightWidth(2000, 1440, 280)).toBe(758)
    expect(clampRightWidth(100, 1440, 280)).toBe(rightMinWidth)
  })

  it('answers the floor when the window has no room for more', () => {
    expect(clampRightWidth(500, 900, 280)).toBe(rightMinWidth)
  })
})
```

Add to `web/src/layout/AppFrame.test.tsx`, a new `describe` at the end
of the file:

```tsx
describe('the right column', () => {
  it('draws the side panel and its resizer only when given one', () => {
    const { rerender } = render(
      <AppFrame sidebar={<p>sidebar</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    expect(screen.queryByRole('complementary', { name: 'Side panel' })).toBeNull()
    rerender(
      <AppFrame sidebar={<p>sidebar</p>} right={<p>panel</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    const aside = screen.getByRole('complementary', { name: 'Side panel' })
    expect(aside.id).toBe('crush-right')
    expect(aside).toHaveTextContent('panel')
    expect(aside.dataset.overlay).toBe('false')
    expect(screen.getByRole('separator', { name: 'Resize side panel' })).toBeInTheDocument()
  })

  it('drags the side panel between its bounds', () => {
    const { container } = render(
      <AppFrame sidebar={<p>sidebar</p>} right={<p>panel</p>}>
        <p>conversation</p>
      </AppFrame>,
    )
    const frame = container.querySelector<HTMLElement>('[data-testid="app-frame"]')
    const aside = screen.getByRole('complementary', { name: 'Side panel' })
    vi.spyOn(aside, 'getBoundingClientRect').mockReturnValue({ width: 600 } as DOMRect)
    const innerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 })
    try {
      const separator = screen.getByRole('separator', { name: 'Resize side panel' })
      fireEvent(separator, new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 800 }))
      fireEvent(window, new MouseEvent('pointermove', { clientX: 700 }))
      expect(frame?.style.getPropertyValue('--crush-right-width')).toBe('700px')
      fireEvent(window, new MouseEvent('pointermove', { clientX: 0 }))
      expect(frame?.style.getPropertyValue('--crush-right-width')).toBe('758px')
      fireEvent(window, new MouseEvent('pointermove', { clientX: 2000 }))
      expect(frame?.style.getPropertyValue('--crush-right-width')).toBe('320px')
      fireEvent(window, new MouseEvent('pointerup'))
      fireEvent(window, new MouseEvent('pointermove', { clientX: 700 }))
      expect(frame?.style.getPropertyValue('--crush-right-width'), 'the drag ended').toBe('320px')
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth })
    }
  })

  it('lays the side panel over a narrow window and closes it on Escape', () => {
    setMediaQueryMatches(narrowQuery, true)
    const onRightDismiss = vi.fn()
    const { container } = render(
      <AppFrame sidebar={<p>sidebar</p>} right={<p>panel</p>} onRightDismiss={onRightDismiss}>
        <p>conversation</p>
      </AppFrame>,
    )
    expect(container.querySelector('main')?.hasAttribute('inert')).toBe(true)
    expect(screen.getByRole('complementary', { name: 'Side panel' }).dataset.overlay).toBe('true')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onRightDismiss).toHaveBeenCalledTimes(1)
  })

  it('leaves Escape to a control that handled it', () => {
    setMediaQueryMatches(narrowQuery, true)
    const onRightDismiss = vi.fn()
    render(
      <AppFrame sidebar={<p>sidebar</p>} right={<input aria-label="Search files" />} onRightDismiss={onRightDismiss}>
        <p>conversation</p>
      </AppFrame>,
    )
    const field = screen.getByRole('textbox', { name: 'Search files' })
    field.addEventListener('keydown', (event) => event.preventDefault())
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(onRightDismiss).not.toHaveBeenCalled()
  })

  it('keeps the conversation live beside the panel in a wide window', () => {
    const onRightDismiss = vi.fn()
    const { container } = render(
      <AppFrame sidebar={<p>sidebar</p>} right={<p>panel</p>} onRightDismiss={onRightDismiss}>
        <p>conversation</p>
      </AppFrame>,
    )
    expect(container.querySelector('main')?.hasAttribute('inert')).toBe(false)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onRightDismiss).not.toHaveBeenCalled()
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/layout; cd ..`
Expected: FAIL: `Failed to resolve import "./rightWidth"`, and the
right-column cases fail on the missing `Side panel` name and separator.

- [ ] **Step 3: Write the width rule**

`web/src/layout/rightWidth.ts`:

```ts
// The right column's DSH sizing: it opens at the CSS default (45% of the
// viewport between 320 px and 70%), and a drag keeps it between
// rightMinWidth and the smaller of 70% of the viewport and what leaves
// the conversation its 400 px beside the left sidebar and two 1 px rules.
export const rightMinWidth = 320
export const centerMinWidth = 400
export const rightMaxShare = 0.7

export function clampRightWidth(px: number, viewport: number, leftWidth: number): number {
  const max = Math.min(Math.floor(viewport * rightMaxShare), viewport - leftWidth - centerMinWidth - 2)
  return Math.round(Math.max(rightMinWidth, Math.min(max, px)))
}
```

- [ ] **Step 4: Give the frame its right column**

In `web/src/layout/AppFrame.tsx`, import the width rule beside the
sidebar one:

```tsx
import { clampRightWidth } from './rightWidth'
import { clampSidebarWidth, sidebarDefaultWidth, sidebarRailWidth } from './sidebarWidth'
```

Add to `AppFrameProps` after `right?: ReactNode`:

```tsx
  // onRightDismiss closes the side panel. Below the breakpoint the panel
  // lays over the conversation, and Escape asks for it the way it closes
  // the drawer.
  onRightDismiss?: () => void
```

Add the constant beside `panelId`:

```tsx
const rightId = 'crush-right'
```

and destructure `onRightDismiss` in the signature:

```tsx
export default function AppFrame({
  sidebar,
  right,
  status,
  children,
  covered = false,
  storage,
  onRightDismiss,
}: AppFrameProps) {
```

Add beside the `width` state:

```tsx
  // rightWidth is null until the first drag: the CSS default sizes the
  // panel until the person chooses a width.
  const [rightWidth, setRightWidth] = useState<number | null>(null)
  const aside = useRef<HTMLElement>(null)
```

and beside the sidebar width effect:

```tsx
  useEffect(() => {
    if (rightWidth === null) {
      frame.current?.style.removeProperty('--crush-right-width')
    } else {
      frame.current?.style.setProperty('--crush-right-width', `${rightWidth}px`)
    }
  }, [rightWidth])
```

Replace `startResize` (the whole function, keep `stopDrag` and its
unmount effect above it) with the shared tracker and the two resizers:

```tsx
  // track installs a drag's four window listeners; releasing, cancelling
  // or unmounting takes them off, so a drag that ends outside the window
  // still cleans up.
  const track = (event: ReactPointerEvent<HTMLDivElement>, move: (moveEvent: PointerEvent) => void) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      window.removeEventListener('lostpointercapture', stop)
      stopDrag.current = null
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
    window.addEventListener('lostpointercapture', stop)
    stopDrag.current = stop
  }

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return
    }
    event.preventDefault()
    const originX = event.clientX
    const originWidth = width
    track(event, (moveEvent) => setWidth(clampSidebarWidth(originWidth + (moveEvent.clientX - originX))))
  }

  // The right edge drags the other way: moving left widens the panel.
  const startRightResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return
    }
    event.preventDefault()
    const originX = event.clientX
    const originWidth = aside.current?.getBoundingClientRect().width ?? 0
    const leftWidth = collapsed ? sidebarRailWidth : width
    track(event, (moveEvent) =>
      setRightWidth(clampRightWidth(originWidth - (moveEvent.clientX - originX), window.innerWidth, leftWidth)),
    )
  }
```

After `const drawerModal = narrow && drawerOpen`, add:

```tsx
  // Below the breakpoint the side panel lays over the conversation, which
  // goes inert behind it the way it does behind the drawer.
  const hasRight = right !== undefined && right !== null
  const rightOverlay = narrow && hasRight
```

After the drawer's keyboard effect, add:

```tsx
  // Escape closes the overlay, unless a control inside it handled the key
  // first or the drawer stands over it.
  useEffect(() => {
    if (!rightOverlay || onRightDismiss === undefined) {
      return
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== 'Escape' || drawerModal) {
        return
      }
      onRightDismiss()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawerModal, onRightDismiss, rightOverlay])
```

Change the `inert` line to cover both:

```tsx
  const inert = drawerModal || rightOverlay ? { inert: '' } : {}
```

and replace the last child of the frame,
`{right ? <aside className={styles.right}>{right}</aside> : null}`, with:

```tsx
          {hasRight ? (
            <>
              <div
                className={styles.rightResizer}
                role="separator"
                aria-label="Resize side panel"
                aria-orientation="vertical"
                onPointerDown={startRightResize}
              />
              <aside
                ref={aside}
                id={rightId}
                className={styles.right}
                aria-label="Side panel"
                data-overlay={rightOverlay ? 'true' : 'false'}
              >
                {right}
              </aside>
            </>
          ) : null}
```

In `web/src/layout/AppFrame.module.css`, replace the two
`:has(> .right)` rules and the `.right` rule with:

```css
/* The right column takes a track, with its 1px resizer, only when a
 * caller passes a panel; closed, the conversation keeps the whole width.
 * The panel opens at 45% of the viewport between 320px and 70%, and a
 * drag sets --crush-right-width on the frame. */
.frame:has(> .right) {
  grid-template-columns:
    var(--crush-sidebar-width, var(--crush-layout-sidebar-default))
    1px
    minmax(var(--crush-layout-center-min), 1fr)
    1px
    var(
      --crush-right-width,
      clamp(var(--crush-layout-right-min), var(--crush-layout-right-default), var(--crush-layout-right-max))
    );
}

.frame[data-collapsed='true']:has(> .right) {
  grid-template-columns:
    var(--crush-layout-sidebar-rail)
    0
    minmax(var(--crush-layout-center-min), 1fr)
    1px
    var(
      --crush-right-width,
      clamp(var(--crush-layout-right-min), var(--crush-layout-right-default), var(--crush-layout-right-max))
    );
}

/* The visible rule is the 1px track; ::after widens the pointer target
 * to 9px over the neighbours, the way the dock's divider does. */
.rightResizer {
  position: relative;
  z-index: 1;
  background: var(--dsw-alias-border-l2);
  cursor: col-resize;
  touch-action: none;
}

.rightResizer::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: -4px;
  right: -4px;
}

.right {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--dsw-alias-bg-base);
}
```

and inside the `@media (max-width: 767px)` block, after `.resizer {
display: none; }`, add:

```css
  /* The panel lays over the conversation, under the banner and under
   * the drawer, which stays the topmost layer. */
  .right {
    position: fixed;
    inset: var(--crush-layout-banner-height) 0 0 0;
    z-index: 9;
  }

  .rightResizer {
    display: none;
  }
```

In `web/src/theme/app.css`, add after `--crush-layout-right-default: 45vw;`:

```css
  --crush-layout-right-min: 320px;
```

- [ ] **Step 5: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/layout && npm run typecheck; cd ..`
Expected: every layout test passes, the M1 drawer and drag cases
included; typecheck is quiet.

- [ ] **Step 6: Run the whole web suite, build and check the budget**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: every test passes; the budget prints the four lazy markers
and first paint under 600 KiB.

- [ ] **Step 7: Commit**

```bash
git add web/src/layout web/src/theme/app.css internal/web/dist
git commit -m "feat(web): give the frame a resizable right column"
```

---
## Task 7: The dock UI, the guide tab, the header toggle and the lazy chunk

This task puts the dock on screen. `RightPanel` (the lazy chunk, marker
`crush-lazy:right-panel`) draws one or two panes from the session's
layout: each pane has the DSH tab strip (a `tablist` of chips, the active
one filled; an end group with Move, Split or Close pane, and Collapse on
the last pane) and a `tabpanel` holding the active tab's body. The tab
chip's close mark is a pointer-only `aria-hidden` span beside the tab's
own button, never inside it, so the `tablist` owns tabs only and axe's
`nested-interactive` and `aria-required-children` rules hold; the
keyboard closes a tab with Delete (or Backspace), announced through
`aria-keyshortcuts`, and Arrow keys, Home and End move between tabs with
automatic activation. The guide is the panel's own body: one capsule per
kind that has a body, each opening that kind in the guide's place. Every
other kind is drawn from `tabBodies`, which Tasks 8, 10 and 12 fill; a
saved tab of a kind with no body says it cannot be shown. The two panes
share the width through `--dock-split`, set from an effect, dragged on a
divider. `RightColumn` (first paint) loads the chunk behind a boundary and
a fallback line and hands the focus to the header toggle when the panel
goes while holding it. `RightToggle` sits in the conversation header,
always present while a session is open, with `aria-expanded`. The shell
owns the layouts store, the workspace client and the control context
the toggle and (Task 13) the chat use.

**Files:**
- Create: `web/src/right/services.ts`, `web/src/right/control.ts`,
  `web/src/right/bodies.ts`
- Create: `web/src/right/RightColumn.tsx`, `web/src/right/RightColumn.module.css`
- Create: `web/src/right/RightToggle.tsx`, `web/src/right/RightToggle.module.css`
- Create: `web/src/right/RightPanel.tsx`, `web/src/right/Pane.tsx`,
  `web/src/right/Dock.module.css` (lifted)
- Create: `web/src/right/GuideTab.tsx`, `web/src/right/GuideTab.module.css` (lifted)
- Create: `web/src/right/testing.ts`
- Create: `web/src/right/RightPanel.test.tsx`, `web/src/right/GuideTab.test.tsx`,
  `web/src/right/RightToggle.test.tsx`
- Create: `web/src/theme/sheetContrast.ts`, `web/src/theme/rightColors.test.ts`
- Modify: `web/src/theme/interactionColors.test.ts` (imports `below`,
  `themes` from `sheetContrast.ts`)
- Modify: `web/src/App.tsx` (`Shell`)
- Modify: `web/src/conversation/Conversation.tsx` (the header),
  `web/src/conversation/Conversation.module.css` (`.headerEnd`)
- Modify: `web/scripts/budget.mjs` (`lazyMarkers`)
- Modify: `web/THIRD_PARTY_NOTICES.md`

**Interfaces:**
- Consumes: `RightApi`, `createRightApi` (Task 4); `DockLayout`,
  `openTab`, `closeTab`, `activateTab`, `retargetTab`, `splitPane`,
  `moveToOtherPane`, `closePane`, `resizeSplit`, `setOpen`, `focusPane`,
  `isQuiet`, `paneOf`, `initialLayout` (Task 5); `TabKind`, `TabRecord`,
  `tabTitle`, `tabDomId`, `panelDomId` (Task 5); `createRightLayouts`,
  `layoutOf`, `RightLayouts` (Task 5); `AppFrame`'s `right` and
  `onRightDismiss` (Task 6); `land`, `useFocusLeave`
  (`interactions/focus.ts`); `useStore`; `createAppStore`, `AppState`,
  `AppStore`.
- Produces:
  - `services.ts`: `interface RightServices { api: RightApi; store: Store<AppState> & AppStore }`
    (Task 8 adds `files`).
  - `control.ts`: `interface RightPanelControl { isOpen: boolean; workingDir: string; toggle(): void; open(kind: TabKind, target: string): void }`;
    `const RightPanelContext`; `function useRightPanel(): RightPanelControl | null`;
    `function rightToggle(): HTMLElement | null`.
  - `bodies.ts`: `interface TabBodyProps { tab: TabRecord; sessionId: string; services: RightServices; open(kind: TabKind, target: string): void; retarget(target: string): void }`;
    `type TabBodies = Partial<Record<Exclude<TabKind, 'guide'>, ComponentType<TabBodyProps>>>`;
    `const tabBodies: TabBodies` (empty here; Tasks 8, 10, 12 add
    `files`, `preview`, `review`).
  - `RightPanel.tsx`: `const rightPanelMarker = 'crush-lazy:right-panel'`;
    `interface RightPanelProps { sessionId: string; layouts: RightLayouts; services: RightServices; focusPending: boolean; onFocused(): void; onCollapse(): void; bodies?: TabBodies }`;
    default export `RightPanel`.
  - `RightColumn.tsx`: default export `RightColumn(props: RightPanelProps)`.
  - `RightToggle.tsx`: default export `RightToggle()` (button named
    "Side panel", `data-right-toggle`).
  - `testing.ts`: `const testBootstrap: Bootstrap`;
    `function fakeRightApi(overrides?: Partial<RightApi>): RightApi`;
    `function rightServices(api?: RightApi): RightServices`.
  - `theme/sheetContrast.ts`: `function below(sheet, local, pairs)`,
    `function themes(css)`, `const lightSheet`, `const darkSheet`.
  - Accessible names: the strip chrome buttons "Move the tab to the
    other pane", "Split the side panel", "Close this pane", "Collapse
    the side panel"; tablists "Tabs" (one pane) or "Left pane tabs" /
    "Right pane tabs"; the divider "Resize panes"; the guide list
    "Open a tab".

- [ ] **Step 1: Move the sheet helpers out of the test file**

`web/src/theme/sheetContrast.ts`:

```ts
// sheetContrast.ts is a test helper, like contrast.ts: it measures the
// local inks a CSS module declares against the token sheets, so a colour
// test pins a component's palette. Only tests import it.
import { contrast, rgbOf, vars } from './contrast'
import app from './app.css?raw'
import design from './design-platform.css?raw'

export const lightSheet = new Map([...vars(design, 'light'), ...vars(app, 'light')])
export const darkSheet = new Map([...vars(design, 'dark'), ...vars(app, 'dark')])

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
```

In `web/src/theme/interactionColors.test.ts`, delete the exported
`below` and `themes` functions (and their comments) and import them
instead, beside the existing `contrast` import:

```ts
import { below, themes } from './sheetContrast'
```

Run: `cd web && npx vitest run src/theme && cd ..`
Expected: PASS, the same case count as before the move.

- [ ] **Step 2: Write the failing tests**

`web/src/right/testing.ts`:

```ts
// testing.ts is the side panel's test fixture: a gateway-free workspace
// client and an app store with a bootstrap. Only tests import it.
import { vi } from 'vitest'

import type { Bootstrap } from '../api/wire'
import { memoryStorage } from '../app/storage'
import { createAppStore } from '../store/app'
import type { FileBody, RightApi } from './api'
import type { RightServices } from './services'

export const testBootstrap = {
  version: 'test',
  working_dir: '/repo',
  current_session_id: 's1',
  sessions: [{ id: 's1', parent_session_id: '', title: 'Parser refactor', message_count: 0, updated_at: 1, status: 'idle' }],
  model: {
    id: 'm',
    name: 'M',
    provider: 'p',
    context_window: 1,
    agent_ready: true,
    can_reason: false,
    effort_levels: [],
    reasoning_effort: '',
    think: false,
  },
  agent_ready: true,
  permission_mode: 'normal',
  input_mode: 'code',
  plan_ready_session_id: '',
  lsp: {},
  mcp: {},
  agent_runs: [],
  permissions: [],
  questions: [],
  secure_prompts: [],
} as Bootstrap

// fakeRightApi answers every route with an empty result unless a test
// overrides it.
export function fakeRightApi(overrides: Partial<RightApi> = {}): RightApi {
  return {
    listDirectory: vi.fn(async (path: string) => ({ path, entries: [], truncated: false })),
    searchFiles: vi.fn(async (query: string) => ({ query, matches: [], truncated: false })),
    readFile: vi.fn(async (): Promise<FileBody> => ({ kind: 'text', text: '', size: 0 })),
    sessionFiles: vi.fn(async () => []),
    fileDiff: vi.fn(async (_sessionId: string, path: string) => ({
      path,
      from: 0,
      to: 0,
      old: '',
      new: '',
      unified: '',
      language: 'text',
      truncated: false,
    })),
    ...overrides,
  }
}

export function rightServices(api: RightApi = fakeRightApi()): RightServices {
  const store = createAppStore(memoryStorage())
  store.applyBootstrap(testBootstrap)
  return { api, store }
}
```

`web/src/right/RightPanel.test.tsx`:

```tsx
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { memoryStorage } from '../app/storage'
import type { TabBodies, TabBodyProps } from './bodies'
import { initialLayout, openTab, setOpen, splitPane, type DockLayout } from './dock'
import { createRightLayouts } from './layouts'
import RightPanel, { rightPanelMarker } from './RightPanel'
import { rightServices } from './testing'

function FakeBody({ tab, open, retarget }: TabBodyProps) {
  return (
    <div>
      <p>
        Body of {tab.kind}:{tab.target}
      </p>
      <button type="button" onClick={() => open('preview', 'docs/a.md')}>
        Open a.md
      </button>
      <button type="button" onClick={() => retarget('picked')}>
        Retarget
      </button>
    </div>
  )
}

const bodies: TabBodies = { files: FakeBody, review: FakeBody, preview: FakeBody }

function renderPanel(layout: DockLayout = setOpen(initialLayout(), true), options: { focusPending?: boolean; only?: TabBodies } = {}) {
  const layouts = createRightLayouts(memoryStorage())
  layouts.update('s1', () => layout)
  const onCollapse = vi.fn()
  const onFocused = vi.fn()
  const view = render(
    <RightPanel
      sessionId="s1"
      layouts={layouts}
      services={rightServices()}
      focusPending={options.focusPending ?? false}
      onFocused={onFocused}
      onCollapse={onCollapse}
      bodies={options.only ?? bodies}
    />,
  )
  return { ...view, layouts, onCollapse, onFocused }
}

// three is a layout with the file tree and two previews, b.md active.
function three(): DockLayout {
  return openTab(openTab(openTab(initialLayout(), 'files', ''), 'preview', 'a.md'), 'preview', 'b.md')
}

describe('RightPanel', () => {
  it('carries the lazy chunk marker', () => {
    const { container } = renderPanel()
    expect(container.querySelector(`[data-lazy="${rightPanelMarker}"]`)).not.toBeNull()
  })

  it('opens a kind from the guide in the guide’s place and focuses its tab', async () => {
    renderPanel()
    await userEvent.click(screen.getByRole('button', { name: /^Files/ }))
    const tab = screen.getByRole('tab', { name: 'Files' })
    expect(tab).toHaveAttribute('aria-selected', 'true')
    expect(document.activeElement).toBe(tab)
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Body of files:')
    expect(screen.queryByRole('tab', { name: 'New tab' })).toBeNull()
  })

  it('moves between tabs with the arrow keys, Home and End', () => {
    renderPanel(three())
    const b = screen.getByRole('tab', { name: 'b.md' })
    b.focus()
    fireEvent.keyDown(b, { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'a.md' }))
    expect(screen.getByRole('tab', { name: 'a.md' })).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(document.activeElement as Element, { key: 'Home' })
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Files' }))
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowLeft' })
    expect(document.activeElement, 'the arrows wrap').toBe(screen.getByRole('tab', { name: 'b.md' }))
    fireEvent.keyDown(document.activeElement as Element, { key: 'End' })
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'b.md' }))
  })

  it('closes a tab with Delete and hands the focus on', () => {
    renderPanel(three())
    const a = screen.getByRole('tab', { name: 'a.md' })
    a.focus()
    fireEvent.keyDown(a, { key: 'ArrowRight' })
    fireEvent.keyDown(screen.getByRole('tab', { name: 'b.md' }), { key: 'Delete' })
    expect(screen.queryByRole('tab', { name: 'b.md' })).toBeNull()
    expect(document.activeElement, 'the left neighbour takes the focus').toBe(screen.getByRole('tab', { name: 'a.md' }))
    expect(screen.getByRole('tab', { name: 'a.md' })).toHaveAttribute('aria-keyshortcuts', 'Delete')
  })

  it('closes a tab from its mark with the pointer', () => {
    const { container } = renderPanel(three())
    const marks = container.querySelectorAll<HTMLElement>('[data-close]')
    expect(marks).toHaveLength(3)
    expect(marks[1].getAttribute('aria-hidden')).toBe('true')
    fireEvent.click(marks[1])
    expect(screen.queryByRole('tab', { name: 'a.md' })).toBeNull()
  })

  it('never closes the quiet guide', () => {
    const { container } = renderPanel()
    const guide = screen.getByRole('tab', { name: 'New tab' })
    fireEvent.keyDown(guide, { key: 'Delete' })
    expect(screen.getByRole('tab', { name: 'New tab' })).toBeInTheDocument()
    expect(container.querySelector('[data-close]')).toBeNull()
    expect(guide.hasAttribute('aria-keyshortcuts')).toBe(false)
  })

  it('splits, moves a tab across and closes the other pane, handing the focus on', async () => {
    renderPanel(openTab(openTab(initialLayout(), 'files', ''), 'preview', 'a.md'))
    await userEvent.click(screen.getByRole('button', { name: 'Split the side panel' }))
    expect(screen.getByRole('tablist', { name: 'Left pane tabs' })).toBeInTheDocument()
    const right = screen.getByRole('tablist', { name: 'Right pane tabs' })
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'New tab' }))
    expect(right).toContainElement(screen.getByRole('tab', { name: 'New tab' }))

    await userEvent.click(screen.getByRole('tab', { name: 'a.md' }))
    await userEvent.click(screen.getAllByRole('button', { name: 'Move the tab to the other pane' })[0])
    expect(screen.getByRole('tablist', { name: 'Right pane tabs' })).toContainElement(screen.getByRole('tab', { name: 'a.md' }))
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'a.md' }))

    await userEvent.click(screen.getAllByRole('button', { name: 'Close this pane' })[1])
    expect(screen.getByRole('tablist', { name: 'Tabs' })).toContainElement(screen.getByRole('tab', { name: 'a.md' }))
    expect(screen.queryByRole('tab', { name: 'New tab' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Files' }))
  })

  it('opens from a body in the other pane when there are two', async () => {
    renderPanel(splitPane(openTab(initialLayout(), 'files', '')))
    await userEvent.click(screen.getByRole('tab', { name: 'Files' }))
    await userEvent.click(screen.getByRole('button', { name: 'Open a.md' }))
    expect(screen.getByRole('tablist', { name: 'Right pane tabs' })).toContainElement(screen.getByRole('tab', { name: 'a.md' }))
    expect(screen.getByRole('tablist', { name: 'Left pane tabs' })).toContainElement(screen.getByRole('tab', { name: 'Files' }))
  })

  it('retargets a tab in place', async () => {
    const { layouts } = renderPanel(openTab(initialLayout(), 'review', ''))
    await userEvent.click(screen.getByRole('button', { name: 'Retarget' }))
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Body of review:picked')
    expect(Object.values(layouts.layoutFor('s1').tabs).map((tab) => tab.target)).toEqual(['picked'])
  })

  it('collapses from the last pane only', async () => {
    const { onCollapse } = renderPanel(splitPane(openTab(initialLayout(), 'files', '')))
    expect(screen.getAllByRole('button', { name: 'Collapse the side panel' })).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'Collapse the side panel' }))
    expect(onCollapse).toHaveBeenCalledTimes(1)
  })

  it('focuses the active tab when asked, once', () => {
    const { onFocused } = renderPanel(three(), { focusPending: true })
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'b.md' }))
    expect(onFocused).toHaveBeenCalled()
  })

  it('drags the split between its bounds', () => {
    const { container, layouts } = renderPanel(splitPane(openTab(initialLayout(), 'files', '')))
    const panes = container.querySelector<HTMLElement>('[data-split="true"]')
    if (panes === null) {
      throw new Error('no split panes')
    }
    vi.spyOn(panes, 'getBoundingClientRect').mockReturnValue({ left: 100, width: 400 } as DOMRect)
    const divider = screen.getByRole('separator', { name: 'Resize panes' })
    fireEvent(divider, new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 300 }))
    act(() => {
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 260 }))
    })
    expect(layouts.layoutFor('s1').split).toBe(0.4)
    expect(panes.style.getPropertyValue('--dock-split')).toBe('40%')
    act(() => {
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 120 }))
    })
    expect(layouts.layoutFor('s1').split).toBe(0.25)
    fireEvent(window, new MouseEvent('pointerup'))
  })

  it('says a saved tab of a kind with no body cannot be shown', () => {
    renderPanel(openTab(initialLayout(), 'review', ''), { only: { files: FakeBody } })
    expect(screen.getByRole('tabpanel')).toHaveTextContent('This tab cannot be shown.')
  })
})
```

`web/src/right/GuideTab.test.tsx`:

```tsx
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import GuideTab from './GuideTab'

describe('GuideTab', () => {
  it('offers one capsule per kind that has a body', async () => {
    const onPick = vi.fn()
    render(<GuideTab available={['files', 'review']} onPick={onPick} />)
    const list = screen.getByRole('list', { name: 'Open a tab' })
    expect(list.querySelectorAll('button')).toHaveLength(2)
    await userEvent.click(screen.getByRole('button', { name: /^Review/ }))
    expect(onPick).toHaveBeenCalledWith('review')
  })

  it('says so when there is nothing to open', () => {
    render(<GuideTab available={[]} onPick={vi.fn()} />)
    expect(screen.getByText('Nothing to open here yet.')).toBeInTheDocument()
  })
})
```

`web/src/right/RightToggle.test.tsx`:

```tsx
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { RightPanelContext, type RightPanelControl } from './control'
import RightToggle from './RightToggle'

function control(isOpen: boolean): RightPanelControl {
  return { isOpen, workingDir: '/repo', toggle: vi.fn(), open: vi.fn() }
}

describe('RightToggle', () => {
  it('shows nothing without a control', () => {
    const { container } = render(<RightToggle />)
    expect(container).toBeEmptyDOMElement()
  })

  it('says whether the panel is open and points at it only then', async () => {
    const closed = control(false)
    const { rerender } = render(
      <RightPanelContext.Provider value={closed}>
        <RightToggle />
      </RightPanelContext.Provider>,
    )
    const button = screen.getByRole('button', { name: 'Side panel' })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(button.hasAttribute('aria-controls')).toBe(false)
    await userEvent.click(button)
    expect(closed.toggle).toHaveBeenCalledTimes(1)

    rerender(
      <RightPanelContext.Provider value={control(true)}>
        <RightToggle />
      </RightPanelContext.Provider>,
    )
    expect(screen.getByRole('button', { name: 'Side panel' })).toHaveAttribute('aria-controls', 'crush-right')
  })
})
```

`web/src/theme/rightColors.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import dockCss from '../right/Dock.module.css?raw'
import guideCss from '../right/GuideTab.module.css?raw'
import columnCss from '../right/RightColumn.module.css?raw'
import toggleCss from '../right/RightToggle.module.css?raw'
import { rgbOf } from './contrast'
import { below, darkSheet, lightSheet, themes } from './sheetContrast'

// pinned measures one sheet's ink and surface pairs in both themes, and
// checks every surface it names is opaque: an alpha colour composites over
// whatever is behind it, which no test can measure.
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

pinned('the dock', dockCss, [
  ['dock-tab-fg', 'dock-surface'],
  ['dock-tab-fg', 'dock-tab-hover-bg'],
  ['dock-tab-active-fg', 'dock-tab-active-bg'],
  ['dock-control-fg', 'dock-surface'],
  ['dock-control-fg', 'dock-tab-hover-bg'],
  ['dock-empty-fg', 'dock-surface'],
])

pinned('the guide', guideCss, [
  ['guide-entry-fg', 'guide-entry-bg'],
  ['guide-description-fg', 'guide-entry-bg'],
  ['guide-empty-fg', 'guide-surface'],
])

pinned('the column', columnCss, [['column-fg', 'column-surface']])

pinned('the header toggle', toggleCss, [
  ['toggle-fg', 'toggle-surface'],
  ['toggle-fg', 'toggle-hover-bg'],
])
```

`rgbOf` throws on an `rgba(…)` it cannot read, which is how "opaque
surfaces only" fails: `--dsw-alias-interactive-bg-hover` is
`rgba(38, 49, …)` in the light sheet.

- [ ] **Step 3: Run them to verify they fail**

Run: `cd web && npx vitest run src/right src/theme/rightColors.test.ts; cd ..`
Expected: FAIL with `Failed to resolve import "./RightPanel"`,
`"./GuideTab"`, `"./RightToggle"` and `"../right/Dock.module.css?raw"`.

- [ ] **Step 4: Write the services, the control and the body registry**

`web/src/right/services.ts`:

```ts
import type { AppState, AppStore } from '../store/app'
import type { Store } from '../store/store'
import type { RightApi } from './api'

// RightServices is what every tab body reads: the workspace client and
// the app store. They live as long as the tab, so a body never makes its
// own.
export interface RightServices {
  api: RightApi
  store: Store<AppState> & AppStore
}
```

`web/src/right/control.ts`:

```ts
import { createContext, useContext } from 'react'

import type { TabKind } from './tabs'

// RightPanelControl is how the rest of the page reaches the side panel of
// the session on screen: the header toggle and the chat's file actions.
export interface RightPanelControl {
  isOpen: boolean
  // workingDir is the gateway's working directory, which tool paths are
  // measured against before the chat offers to open one.
  workingDir: string
  toggle(): void
  // open shows kind/target in the focused pane, opens the panel and moves
  // the focus to the tab.
  open(kind: TabKind, target: string): void
}

export const RightPanelContext = createContext<RightPanelControl | null>(null)

export function useRightPanel(): RightPanelControl | null {
  return useContext(RightPanelContext)
}

// rightToggle is the header button the focus goes back to when the panel
// goes while holding it.
export function rightToggle(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-right-toggle]')
}
```

`web/src/right/bodies.ts`:

```ts
import type { ComponentType } from 'react'

import type { RightServices } from './services'
import type { TabKind, TabRecord } from './tabs'

export interface TabBodyProps {
  tab: TabRecord
  sessionId: string
  services: RightServices
  // open shows another tab: in the other pane when there are two, beside
  // this one otherwise.
  open(kind: TabKind, target: string): void
  // retarget changes what this tab shows, in place.
  retarget(target: string): void
}

export type TabBodies = Partial<Record<Exclude<TabKind, 'guide'>, ComponentType<TabBodyProps>>>

// tabBodies draws every kind but the guide, which the panel draws itself.
// The guide offers only the kinds listed here, and a saved tab of a kind
// with no body says it cannot be shown.
export const tabBodies: TabBodies = {}
```

- [ ] **Step 5: Write the dock UI and the guide**

`web/src/right/Dock.module.css`:

```css
/* Adapted from DeepSeek Harness
 * packages/client/ui-dockkit/src/components/dockkit.module.css at
 * 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT; see
 * web/THIRD_PARTY_NOTICES.md). Kept: the 38px strip whose 28px band sits
 * at its bottom, the chip geometry with its close mark over the title's
 * last pixels, the title fade, the 28px icon buttons, the pane body and
 * the 0.5px-wide divider with a widened pointer target. Changed: no
 * float, drag, drop-hint, menu, slot or macOS chrome rules (the dock has
 * two docked panes and no drag); the close mark is a pointer-only span
 * beside the tab's own button; the panes share the width through
 * --dock-split; every ink is a local property on an opaque surface,
 * pinned by theme/rightColors.test.ts, and the hover fill is the opaque
 * tag fill instead of a translucent wash a contrast test cannot measure. */
.panel {
  --dock-surface: var(--dsw-alias-bg-base);
  --dock-tab-fg: var(--dsw-alias-label-secondary);
  --dock-tab-active-fg: var(--dsw-alias-label-primary);
  --dock-tab-active-bg: var(--dsw-alias-markdown-tag);
  --dock-tab-hover-bg: var(--dsw-alias-markdown-tag);
  --dock-control-fg: var(--dsw-alias-label-secondary);
  --dock-empty-fg: var(--dsw-alias-label-tertiary);
  --dock-rule: var(--dsw-alias-border-l2);
  --dock-focus: var(--dsw-alias-state-business-primary);
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: var(--dock-surface);
  color: var(--dock-tab-active-fg);
}

.panes {
  display: grid;
  flex: 1 1 auto;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  min-height: 0;
}

.panes[data-split='true'] {
  grid-template-columns: minmax(0, var(--dock-split, 50%)) 1px minmax(0, 1fr);
}

.divider {
  position: relative;
  z-index: 1;
  background: var(--dock-rule);
  cursor: col-resize;
  touch-action: none;
}

.divider::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: -4px;
  right: -4px;
}

.pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.tabStrip {
  display: flex;
  flex: none;
  gap: 4px;
  align-items: center;
  height: 28px;
  padding: 10px 6px 0 10px;
}

.stripTabs {
  display: flex;
  flex: 0 1 auto;
  gap: 2px;
  align-items: center;
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}

.stripTabs::-webkit-scrollbar {
  display: none;
}

.stripFill {
  flex: 1 1 0;
  min-width: 0;
}

.stripChrome {
  display: flex;
  flex: none;
  gap: 4px;
  align-items: center;
  height: 28px;
}

.tab {
  position: relative;
  display: flex;
  flex: 0 1 auto;
  align-items: center;
  min-width: 80px;
  max-width: 170px;
  height: 28px;
  border-radius: var(--dsw-radius-sm);
  color: var(--dock-tab-fg);
}

.tabButton {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  min-width: 0;
  height: 100%;
  padding: 0 10px;
  border: 0;
  border-radius: inherit;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13px;
  line-height: 1.4;
  white-space: nowrap;
  cursor: pointer;
}

.tabButton:focus-visible {
  outline: 2px solid var(--dock-focus);
  outline-offset: -2px;
}

.tabTitle {
  display: block;
  min-width: 0;
  overflow: hidden;
  mask-image: linear-gradient(to right, black calc(100% - 16px), transparent);
}

/* While the close mark shows, the title fades out before it. */
.tabActive .tabTitle,
.tab:focus-within .tabTitle {
  mask-image: linear-gradient(to right, black calc(100% - 30px), transparent calc(100% - 14px));
}

.tabClose {
  position: absolute;
  top: 4px;
  right: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: var(--dsw-radius-sm);
  color: var(--dock-tab-fg);
  line-height: 1;
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
}

.tabActive .tabClose,
.tab:focus-within .tabClose {
  opacity: 1;
  pointer-events: auto;
}

@media (hover: hover) {
  .tab:hover {
    background: var(--dock-tab-hover-bg);
  }

  .tab:hover .tabClose {
    opacity: 1;
    pointer-events: auto;
  }

  .tab:hover .tabTitle {
    mask-image: linear-gradient(to right, black calc(100% - 30px), transparent calc(100% - 14px));
  }

  .iconButton:hover {
    background: var(--dock-tab-hover-bg);
  }
}

.tabActive {
  background: var(--dock-tab-active-bg);
  color: var(--dock-tab-active-fg);
}

/* A lone pane's lone guide is a label, not a choice. */
.tab.tabQuiet,
.tab.tabQuiet:hover {
  background: transparent;
  color: var(--dock-tab-active-fg);
}

.tab.tabQuiet .tabButton {
  cursor: default;
}

.tab.tabQuiet .tabTitle {
  mask-image: none;
}

.iconButton {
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
  color: var(--dock-control-fg);
  font: inherit;
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}

.iconButton:focus-visible {
  outline: 2px solid var(--dock-focus);
  outline-offset: -2px;
}

.paneBody {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: auto;
}

.paneBody:focus {
  outline: none;
}

.empty {
  margin: 0;
  padding: 12px;
  color: var(--dock-empty-fg);
  font-size: 13px;
}
```

`web/src/right/GuideTab.module.css`:

```css
/* Adapted from DeepSeek Harness
 * packages/client/ui-sidebar-right/src/client/tabs/guide/GuideBody.module.css
 * at 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT; see
 * web/THIRD_PARTY_NOTICES.md). Kept: one centred column at a 14px gap,
 * lifted above the middle by a spacer, starting at the top when taller
 * than the pane. Changed: no compass glyph, no More card and no pins
 * (the guide offers the kinds this milestone has); a capsule is a plain
 * button on the opaque tag fill; the inks are local properties pinned
 * by theme/rightColors.test.ts. */
.guide {
  --guide-surface: var(--dsw-alias-bg-base);
  --guide-entry-bg: var(--dsw-alias-markdown-tag);
  --guide-entry-fg: var(--dsw-alias-label-primary);
  --guide-description-fg: var(--dsw-alias-label-secondary);
  --guide-empty-fg: var(--dsw-alias-label-tertiary);
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 14px;
  align-items: center;
  justify-content: safe center;
  box-sizing: border-box;
  padding: 14px 24px;
  overflow-y: auto;
  background: var(--guide-surface);
}

.guide::after {
  content: '';
  flex: 0 1 10%;
}

.entries {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: min(100%, 320px);
  margin: 0;
  padding: 0;
  list-style: none;
}

.entry {
  display: flex;
  flex-direction: column;
  gap: 2px;
  box-sizing: border-box;
  width: 100%;
  padding: 12px 16px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-xl);
  background: var(--guide-entry-bg);
  color: var(--guide-entry-fg);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.entry:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 2px;
}

.entryTitle {
  font-size: 14px;
  font-weight: 500;
}

.entryDescription {
  color: var(--guide-description-fg);
  font-size: 12px;
}

.empty {
  margin: 0;
  color: var(--guide-empty-fg);
  font-size: 13px;
}
```

`web/src/right/GuideTab.tsx`:

```tsx
import type { TabKind } from './tabs'
import styles from './GuideTab.module.css'

export interface GuideTabProps {
  // available are the kinds that have a body; the guide offers those.
  available: readonly TabKind[]
  onPick(kind: TabKind): void
}

// entries are the doors the guide shows, in order. A preview opens from a
// file, never from the guide.
const entries: { kind: TabKind; title: string; description: string }[] = [
  { kind: 'files', title: 'Files', description: 'Browse and search the working directory.' },
  { kind: 'review', title: 'Review', description: 'Read the diffs of the files this session changed.' },
]

// GuideTab is the panel's home: DSH's start page of doors. Picking one
// opens that kind in the guide's place.
export default function GuideTab({ available, onPick }: GuideTabProps) {
  const shown = entries.filter((entry) => available.includes(entry.kind))
  return (
    <div className={styles.guide}>
      {shown.length === 0 ? (
        <p className={styles.empty}>Nothing to open here yet.</p>
      ) : (
        <ul className={styles.entries} aria-label="Open a tab">
          {shown.map((entry) => (
            <li key={entry.kind}>
              <button type="button" className={styles.entry} onClick={() => onPick(entry.kind)}>
                <span className={styles.entryTitle}>{entry.title}</span>
                <span className={styles.entryDescription}>{entry.description}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
```

`web/src/right/Pane.tsx`:

```tsx
import { clsx } from 'clsx'
import type { KeyboardEvent, ReactNode } from 'react'

import { isQuiet, type DockLayout } from './dock'
import { panelDomId, tabDomId, tabTitle } from './tabs'
import styles from './Dock.module.css'

export interface PaneProps {
  layout: DockLayout
  index: number
  onActivate(id: string): void
  // onClose closes a tab; keyboard says the focus must follow.
  onClose(id: string, keyboard: boolean): void
  onMove(id: string): void
  onSplit(): void
  onClosePane(): void
  onCollapse(): void
  onFocusPane(): void
  children: ReactNode
}

// Pane draws one pane: its tab strip and the active tab's panel. The tab
// list owns tabs only: a chip's close mark is a pointer-only span beside
// the tab's button, and the keyboard closes with Delete.
export default function Pane({
  layout,
  index,
  onActivate,
  onClose,
  onMove,
  onSplit,
  onClosePane,
  onCollapse,
  onFocusPane,
  children,
}: PaneProps) {
  const pane = layout.panes[index]
  const count = layout.panes.length
  const active = pane.active
  const label = count === 1 ? 'Tabs' : index === 0 ? 'Left pane tabs' : 'Right pane tabs'
  const canMove = !isQuiet(layout, active) && (count === 2 || pane.tabs.length > 1)

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-tab]')
    const id = target?.dataset.tab
    if (id === undefined) {
      return
    }
    const at = pane.tabs.indexOf(id)
    let next: string | undefined
    switch (event.key) {
      case 'ArrowRight':
        next = pane.tabs[(at + 1) % pane.tabs.length]
        break
      case 'ArrowLeft':
        next = pane.tabs[(at - 1 + pane.tabs.length) % pane.tabs.length]
        break
      case 'Home':
        next = pane.tabs[0]
        break
      case 'End':
        next = pane.tabs[pane.tabs.length - 1]
        break
      case 'Delete':
      case 'Backspace':
        if (!isQuiet(layout, id)) {
          event.preventDefault()
          onClose(id, true)
        }
        return
      default:
        return
    }
    event.preventDefault()
    if (next !== undefined) {
      onActivate(next)
      document.getElementById(tabDomId(next))?.focus()
    }
  }

  return (
    <div className={styles.pane} data-pane={index} onFocusCapture={onFocusPane} onPointerDownCapture={onFocusPane}>
      <div className={styles.tabStrip}>
        <div role="tablist" aria-label={label} className={styles.stripTabs} onKeyDown={onKeyDown}>
          {pane.tabs.map((id) => {
            const tab = layout.tabs[id]
            const selected = id === active
            const quiet = isQuiet(layout, id)
            const title = tabTitle(tab)
            return (
              <div
                key={id}
                role="presentation"
                className={clsx(styles.tab, selected && styles.tabActive, quiet && styles.tabQuiet)}
              >
                <button
                  type="button"
                  role="tab"
                  id={tabDomId(id)}
                  data-tab={id}
                  className={styles.tabButton}
                  aria-selected={selected}
                  aria-controls={selected ? panelDomId(id) : undefined}
                  aria-keyshortcuts={quiet ? undefined : 'Delete'}
                  tabIndex={selected ? 0 : -1}
                  title={tab.kind === 'preview' ? tab.target : title}
                  onClick={() => onActivate(id)}
                >
                  <span className={styles.tabTitle}>{title}</span>
                </button>
                {quiet ? null : (
                  <span aria-hidden="true" className={styles.tabClose} data-close={id} onClick={() => onClose(id, false)}>
                    ×
                  </span>
                )}
              </div>
            )
          })}
        </div>
        <div className={styles.stripFill} />
        <div className={styles.stripChrome}>
          {canMove ? (
            <button
              type="button"
              className={styles.iconButton}
              aria-label="Move the tab to the other pane"
              title="Move the tab to the other pane"
              onClick={() => onMove(active)}
            >
              <span aria-hidden="true">⇄</span>
            </button>
          ) : null}
          {count === 1 ? (
            <button
              type="button"
              className={styles.iconButton}
              aria-label="Split the side panel"
              title="Split the side panel"
              onClick={onSplit}
            >
              <span aria-hidden="true">◫</span>
            </button>
          ) : (
            <button
              type="button"
              className={styles.iconButton}
              aria-label="Close this pane"
              title="Close this pane"
              onClick={onClosePane}
            >
              <span aria-hidden="true">⊟</span>
            </button>
          )}
          {index === count - 1 ? (
            <button
              type="button"
              className={styles.iconButton}
              aria-label="Collapse the side panel"
              title="Collapse the side panel"
              onClick={onCollapse}
            >
              <span aria-hidden="true">»</span>
            </button>
          ) : null}
        </div>
      </div>
      <div
        role="tabpanel"
        id={panelDomId(active)}
        aria-labelledby={tabDomId(active)}
        className={styles.paneBody}
        tabIndex={-1}
      >
        {children}
      </div>
    </div>
  )
}
```

`web/src/right/RightPanel.tsx`:

```tsx
import { Fragment, useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'

import { useStore } from '../store/store'
import { tabBodies, type TabBodies } from './bodies'
import {
  activateTab,
  closePane,
  closeTab,
  focusPane,
  moveToOtherPane,
  openTab,
  paneOf,
  resizeSplit,
  retargetTab,
  splitPane,
  type DockLayout,
} from './dock'
import GuideTab from './GuideTab'
import { layoutOf, type RightLayouts } from './layouts'
import Pane from './Pane'
import type { RightServices } from './services'
import { tabDomId, type TabKind, type TabRecord } from './tabs'
import styles from './Dock.module.css'

// rightPanelMarker is the budget check's marker for this lazy chunk.
export const rightPanelMarker = 'crush-lazy:right-panel'

export interface RightPanelProps {
  sessionId: string
  layouts: RightLayouts
  services: RightServices
  // focusPending asks for the focused pane's active tab to take the focus;
  // onFocused says it has.
  focusPending: boolean
  onFocused(): void
  onCollapse(): void
  // bodies is the body registry; a test passes its own.
  bodies?: TabBodies
}

// RightPanel is the dock: one or two panes of tabs from the session's
// layout. Every change goes through the layouts store, which saves it.
export default function RightPanel({
  sessionId,
  layouts,
  services,
  focusPending,
  onFocused,
  onCollapse,
  bodies = tabBodies,
}: RightPanelProps) {
  const layout = useStore(layouts, (state) => layoutOf(state, sessionId))
  const panes = useRef<HTMLDivElement>(null)
  // focusTab names the tab the next commit hands the focus to: a close or
  // a move by keyboard, a split or a guide pick leaves it on a control
  // that is gone otherwise.
  const focusTab = useRef<string | null>(null)
  const stopDrag = useRef<(() => void) | null>(null)

  // apply runs one change against the current layout and answers it, so
  // a handler can read where the focus belongs next.
  const apply = useCallback(
    (change: (current: DockLayout) => DockLayout): DockLayout => {
      const next = change(layouts.layoutFor(sessionId))
      layouts.update(sessionId, () => next)
      return next
    },
    [layouts, sessionId],
  )

  useEffect(() => {
    panes.current?.style.setProperty('--dock-split', `${Math.round(layout.split * 1000) / 10}%`)
  }, [layout.split])

  useEffect(() => {
    if (!focusPending) {
      return
    }
    const current = layouts.layoutFor(sessionId)
    const pane = current.panes[current.focused] ?? current.panes[0]
    document.getElementById(tabDomId(pane.active))?.focus()
    onFocused()
  }, [focusPending, layouts, onFocused, sessionId])

  // Runs after every commit, and acts once per request.
  useEffect(() => {
    const id = focusTab.current
    if (id === null) {
      return
    }
    focusTab.current = null
    document.getElementById(tabDomId(id))?.focus()
  })

  useEffect(() => () => stopDrag.current?.(), [])

  const close = (id: string, keyboard: boolean) => {
    const pane = paneOf(layouts.layoutFor(sessionId), id)
    const next = apply((current) => closeTab(current, id))
    if (keyboard) {
      focusTab.current = (next.panes[pane] ?? next.panes[0]).active
    }
  }

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const element = panes.current
    if (event.button !== 0 || element === null) {
      return
    }
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const box = element.getBoundingClientRect()
    const move = (moveEvent: PointerEvent) => {
      if (box.width > 0) {
        apply((current) => resizeSplit(current, (moveEvent.clientX - box.left) / box.width))
      }
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      window.removeEventListener('lostpointercapture', stop)
      stopDrag.current = null
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
    window.addEventListener('lostpointercapture', stop)
    stopDrag.current = stop
  }

  const available = (Object.keys(bodies) as TabKind[]).filter((kind) => kind !== 'preview')

  const body = (tab: TabRecord, paneIndex: number) => {
    if (tab.kind === 'guide') {
      return (
        <GuideTab
          available={available}
          onPick={(kind) => {
            const next = apply((current) => openTab(current, kind, '', { replace: tab.id }))
            focusTab.current = next.panes[next.focused].active
          }}
        />
      )
    }
    const Body = bodies[tab.kind]
    if (Body === undefined) {
      return <p className={styles.empty}>This tab cannot be shown.</p>
    }
    return (
      <Body
        key={tab.id}
        tab={tab}
        sessionId={sessionId}
        services={services}
        open={(kind, target) =>
          apply((current) =>
            openTab(current, kind, target, { pane: current.panes.length === 2 ? 1 - paneIndex : paneIndex }),
          )
        }
        retarget={(target) => apply((current) => retargetTab(current, tab.id, target))}
      />
    )
  }

  return (
    <div className={styles.panel} data-lazy={rightPanelMarker}>
      <div ref={panes} className={styles.panes} data-split={layout.panes.length === 2 ? 'true' : 'false'}>
        {layout.panes.map((pane, index) => (
          <Fragment key={index}>
            {index === 1 ? (
              <div
                className={styles.divider}
                role="separator"
                aria-label="Resize panes"
                aria-orientation="vertical"
                onPointerDown={startResize}
              />
            ) : null}
            <Pane
              layout={layout}
              index={index}
              onActivate={(id) => apply((current) => activateTab(current, id))}
              onClose={close}
              onMove={(id) => {
                apply((current) => moveToOtherPane(current, id))
                focusTab.current = id
              }}
              onSplit={() => {
                const next = apply(splitPane)
                focusTab.current = next.panes[next.panes.length - 1].active
              }}
              onClosePane={() => {
                const next = apply((current) => closePane(current, index))
                focusTab.current = next.panes[0].active
              }}
              onCollapse={onCollapse}
              onFocusPane={() => apply((current) => focusPane(current, index))}
            >
              {body(layout.tabs[pane.active], index)}
            </Pane>
          </Fragment>
        ))}
      </div>
    </div>
  )
}
```

`web/src/right/RightColumn.module.css`:

```css
.column {
  --column-surface: var(--dsw-alias-bg-base);
  --column-fg: var(--dsw-alias-label-secondary);
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--column-surface);
}

.note {
  margin: 0;
  padding: 12px;
  color: var(--column-fg);
  font-size: 13px;
}
```

`web/src/right/RightColumn.tsx`:

```tsx
import { Component, Suspense, lazy, useRef, type ReactNode } from 'react'

import { land, useFocusLeave } from '../interactions/focus'
import { rightToggle } from './control'
import type { RightPanelProps } from './RightPanel'
import styles from './RightColumn.module.css'

// The dock and every tab body are one chunk of their own: a tab that
// never opens the side panel never loads them.
const RightPanel = lazy(() => import('./RightPanel'))

interface BoundaryState {
  failed: boolean
}

// PanelBoundary keeps a chunk that failed to load inside the column: the
// rest of the page goes on.
class PanelBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  state: BoundaryState = { failed: false }

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true }
  }

  render() {
    if (this.state.failed) {
      return <p className={styles.note}>The side panel could not load. Reload the page to try again.</p>
    }
    return this.props.children
  }
}

// RightColumn is the first-paint half of the side panel. When it goes
// while it holds the focus, the focus goes to the header toggle; the
// hand-back waits a microtask because, below the breakpoint, the
// conversation the toggle sits in stops being inert in the same commit.
export default function RightColumn(props: RightPanelProps) {
  const node = useRef<HTMLDivElement>(null)
  useFocusLeave(node, (held) => {
    if (held) {
      queueMicrotask(() => land(rightToggle()))
    }
  })
  return (
    <div ref={node} className={styles.column}>
      <PanelBoundary>
        <Suspense fallback={<p className={styles.note}>Loading the side panel…</p>}>
          <RightPanel {...props} />
        </Suspense>
      </PanelBoundary>
    </div>
  )
}
```

`web/src/right/RightToggle.module.css`:

```css
.toggle {
  --toggle-surface: var(--dsw-alias-bg-base);
  --toggle-fg: var(--dsw-alias-label-secondary);
  --toggle-hover-bg: var(--dsw-alias-markdown-tag);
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
  background: var(--toggle-hover-bg);
}

.toggle:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 1px;
}

@media (hover: hover) {
  .toggle:hover {
    background: var(--toggle-hover-bg);
  }
}
```

`web/src/right/RightToggle.tsx`:

```tsx
import { useRightPanel } from './control'
import styles from './RightToggle.module.css'

// RightToggle opens and closes the side panel from the conversation
// header. Unlike DSH's expand button it stays while the panel shows, so
// the focus always has a home when the panel goes.
export default function RightToggle() {
  const control = useRightPanel()
  if (control === null) {
    return null
  }
  return (
    <button
      type="button"
      className={styles.toggle}
      data-right-toggle=""
      aria-label="Side panel"
      aria-expanded={control.isOpen}
      aria-controls={control.isOpen ? 'crush-right' : undefined}
      title={control.isOpen ? 'Hide the side panel' : 'Show the side panel'}
      onClick={control.toggle}
    >
      <span aria-hidden="true">◨</span>
    </button>
  )
}
```

- [ ] **Step 6: Wire it into the shell and the header**

In `web/src/conversation/Conversation.tsx`, import the toggle:

```tsx
import RightToggle from '../right/RightToggle'
```

and replace the header with:

```tsx
      <header className={styles.header}>
        <h1 className={styles.title}>{title === '' ? untitled : title}</h1>
        <div className={styles.headerEnd}>
          {usage !== null ? <UsageSummary usage={usage} /> : null}
          <RightToggle />
        </div>
      </header>
```

In `web/src/conversation/Conversation.module.css`, add after `.title`:

```css
.headerEnd {
  display: flex;
  flex: none;
  gap: 8px;
  align-items: center;
}
```

In `web/src/App.tsx`, add the imports:

```tsx
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'

import { createRightApi } from './right/api'
import { RightPanelContext, type RightPanelControl } from './right/control'
import { openTab, setOpen } from './right/dock'
import { createRightLayouts, layoutOf } from './right/layouts'
import RightColumn from './right/RightColumn'
import type { RightServices } from './right/services'
```

(the first line replaces the existing `react` import). In `Shell`, after
`const signInRequest = …`, add:

```tsx
  // The side panel: every session's layout, saved in storage; the
  // workspace client its tabs read through; and the control the header
  // toggle and the chat reach it by.
  const [layouts] = useState(() => createRightLayouts(storage))
  const rightApi = useMemo(() => createRightApi(client), [client])
  const services = useMemo<RightServices>(() => ({ api: rightApi, store }), [rightApi, store])
  const sessionId = useStore(store, (state) => state.selectedSessionId)
  const workingDir = useStore(store, (state) => state.bootstrap?.working_dir ?? '')
  const rightOpen = useStore(layouts, (state) => sessionId !== null && layoutOf(state, sessionId).open)
  // focusPending moves the keyboard to what a button just opened; the
  // panel clears it once it has.
  const [focusPending, setFocusPending] = useState(false)
  const onFocused = useCallback(() => setFocusPending(false), [])
  const collapse = useCallback(() => {
    if (sessionId !== null) {
      layouts.update(sessionId, (layout) => setOpen(layout, false))
    }
  }, [layouts, sessionId])
  const control = useMemo<RightPanelControl | null>(() => {
    if (sessionId === null) {
      return null
    }
    return {
      isOpen: rightOpen,
      workingDir,
      toggle: () => {
        layouts.update(sessionId, (layout) => setOpen(layout, !layout.open))
        setFocusPending(!rightOpen)
      },
      open: (kind, target) => {
        layouts.update(sessionId, (layout) => openTab(layout, kind, target))
        setFocusPending(true)
      },
    }
  }, [layouts, rightOpen, sessionId, workingDir])
  // An empty list means the session list failed to load, not that every
  // session is gone (the M3 draft rule): nothing is pruned then.
  const sessionIds = useStore(store, (state) => state.sessions.map((row) => row.id).join('\n'))
  useEffect(() => {
    if (sessionIds === '') {
      return
    }
    const live = sessionIds.split('\n')
    if (sessionId !== null && !live.includes(sessionId)) {
      live.push(sessionId)
    }
    layouts.prune(live)
  }, [layouts, sessionId, sessionIds])
```

and replace the returned tree's `<div data-shell="" {...inert}>…</div>`
with:

```tsx
      <RightPanelContext.Provider value={control}>
        <div data-shell="" {...inert}>
          <AppFrame
            covered={modal}
            sidebar={<SidebarContainer client={client} store={store} />}
            status={<ConnectionStatus store={store} />}
            right={
              sessionId !== null && rightOpen ? (
                <RightColumn
                  key={sessionId}
                  sessionId={sessionId}
                  layouts={layouts}
                  services={services}
                  focusPending={focusPending}
                  onFocused={onFocused}
                  onCollapse={collapse}
                />
              ) : undefined
            }
            onRightDismiss={collapse}
          >
            <ConversationContainer client={client} store={store} storage={storage} />
          </AppFrame>
        </div>
      </RightPanelContext.Provider>
```

In `web/scripts/budget.mjs`, add to `lazyMarkers` after the trigger
menu's entry:

```js
  { name: 'Right panel', text: 'crush-lazy:right-panel' },
```

In `web/THIRD_PARTY_NOTICES.md`, add after the `QuestionCard.module.css`
entry:

```markdown
- `web/src/right/Dock.module.css`
  (`packages/client/ui-dockkit/src/components/dockkit.module.css`).
- `web/src/right/GuideTab.module.css`
  (`packages/client/ui-sidebar-right/src/client/tabs/guide/GuideBody.module.css`).
```

- [ ] **Step 7: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/right src/theme src/conversation src/App.test.tsx && npm run typecheck; cd ..`
Expected: every test passes, including the conversation and App tests
(the toggle renders nothing outside a control, and the shell's toggle
only shows with a selected session); typecheck is quiet.

- [ ] **Step 8: Run the whole web suite, build and check the budget**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: every test passes; the budget prints `Right panel: lazy (…)`
beside the four other markers and first paint under 600 KiB (record
the figure; the first-paint additions are the dock reducer, the
layouts store, the client, the column and the toggle).

- [ ] **Step 9: Commit**

```bash
git add web/src/right web/src/theme web/src/App.tsx web/src/conversation/Conversation.tsx web/src/conversation/Conversation.module.css web/scripts/budget.mjs web/THIRD_PARTY_NOTICES.md internal/web/dist
git commit -m "feat(web): add the side panel dock, guide and toggle"
```

---
## Task 8: The Files tab tree

The Files tab is DSH's file tree, rebuilt on the WAI-ARIA tree pattern:
one `role="tree"` whose rows are `treeitem`s carrying `aria-level`,
`aria-setsize`, `aria-posinset` and, for a directory, `aria-expanded`,
with one row in the tab order (roving `tabIndex`). Up and Down move,
Right opens a closed directory or moves to its first child, Left closes
an open directory or moves to the parent, Home and End jump, Enter and
Space open a file (a preview tab, in the other pane when there are two)
or toggle a directory, and on a refused level retry it. The rows are
flat, each indented by a level class (`level0` to `level15`), because an
inline indent would break the CSP. A directory still loading, refused,
empty or cut at 2,000 entries shows a note row; an `other` entry (a link
that leads out or nowhere, a special file) is greyed, `aria-disabled`
and never opened; an ignored entry is subdued. The tree's state (levels
read, directories open) lives in a store the shell owns, so it survives
the tab closing and the session changing: there is one working
directory. A file event or a run's end of the session on screen re-reads
the levels on screen.

**Files:**
- Create: `web/src/right/files/tree.ts`, `web/src/right/files/tree.test.ts`
- Create: `web/src/right/files/rows.ts`, `web/src/right/files/rows.test.ts`
- Create: `web/src/right/files/FileTree.tsx`, `web/src/right/files/FileTree.module.css` (lifted),
  `web/src/right/files/FileTree.test.tsx`
- Create: `web/src/right/files/FilesTab.tsx`, `web/src/right/files/FilesTab.module.css` (lifted),
  `web/src/right/files/FilesTab.test.tsx`
- Modify: `web/src/right/services.ts` (`files`), `web/src/right/testing.ts`
  (`rightServices`), `web/src/right/bodies.ts` (`files`)
- Modify: `web/src/App.tsx` (`Shell`: the tree store)
- Modify: `web/src/theme/rightColors.test.ts`
- Modify: `web/THIRD_PARTY_NOTICES.md`

**Interfaces:**
- Consumes: `RightApi.listDirectory`, `DirEntry`, `EntryType`, `HttpError`
  (Task 4); `joinPath`, `baseName` (Task 4); `TabBodyProps` (Task 7);
  `createStore`, `useStore`.
- Produces:
  - `files/tree.ts`: `type Level = { state: 'loading' } | { state: 'ready'; entries: DirEntry[]; truncated: boolean } | { state: 'error'; message: string }`;
    `interface FileTreeState { levels: Record<string, Level>; expanded: string[] }`;
    `interface FileTreeStore extends Store<FileTreeState> { load(path: string): Promise<void>; toggle(path: string): void; refresh(): Promise<void> }`
    (Task 9 adds `reveal`);
    `function createFileTree(api: Pick<RightApi, 'listDirectory'>): FileTreeStore`;
    `function listProblem(cause: unknown): string`.
  - `files/rows.ts`: `type RowKind = EntryType | 'loading' | 'error' | 'empty' | 'truncated'`;
    `interface TreeRow { key: string; path: string; name: string; kind: RowKind; level: number; ignored: boolean; expanded: boolean; setSize: number; position: number }`;
    `function visibleRows(state: Pick<FileTreeState, 'levels' | 'expanded'>): TreeRow[]`.
  - `files/FileTree.tsx`: `interface FileTreeProps { rows: TreeRow[]; label: string; selectedPath: string | null; onToggle(path: string): void; onOpen(path: string): void; onRetry(path: string): void }`
    (Task 9 adds `query` and `focusRequest`); default export `FileTree`.
  - `files/FilesTab.tsx`: default export `FilesTab(props: TabBodyProps)`.
  - `RightServices.files: FileTreeStore`.

- [ ] **Step 1: Write the failing tests**

`web/src/right/files/tree.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest'

import { HttpError } from '../../api/http'
import type { DirListing } from '../api'
import { createFileTree } from './tree'

function listing(path: string, names: string[]): DirListing {
  return {
    path,
    entries: names.map((name) => ({ name, type: name.includes('.') ? 'file' : 'directory', size: 1, ignored: false })),
    truncated: false,
  }
}

describe('createFileTree', () => {
  it('loads a level once while a read is in flight, and keeps a read level on screen while it is read again', async () => {
    let answer: (value: DirListing) => void = () => undefined
    const listDirectory = vi.fn(
      () =>
        new Promise<DirListing>((resolve) => {
          answer = resolve
        }),
    )
    const tree = createFileTree({ listDirectory })
    const first = tree.load('')
    const second = tree.load('')
    expect(listDirectory).toHaveBeenCalledTimes(1)
    expect(tree.get().levels['']).toEqual({ state: 'loading' })
    answer(listing('', ['docs', 'README.md']))
    await Promise.all([first, second])
    expect(tree.get().levels[''].state).toBe('ready')

    const again = tree.load('')
    expect(tree.get().levels[''].state).toBe('ready')
    answer(listing('', ['docs']))
    await again
    const level = tree.get().levels['']
    expect(level.state === 'ready' ? level.entries.map((entry) => entry.name) : []).toEqual(['docs'])
  })

  it('opens a directory once and keeps its level when it closes', async () => {
    const listDirectory = vi.fn(async (path: string) => listing(path, ['a.go']))
    const tree = createFileTree({ listDirectory })
    tree.toggle('internal')
    await vi.waitFor(() => expect(tree.get().levels.internal?.state).toBe('ready'))
    expect(tree.get().expanded).toEqual(['internal'])
    tree.toggle('internal')
    expect(tree.get().expanded).toEqual([])
    tree.toggle('internal')
    expect(listDirectory).toHaveBeenCalledTimes(1)
  })

  it('words a refusal and retries it on the next open', async () => {
    const listDirectory = vi
      .fn()
      .mockRejectedValueOnce(new HttpError(404, 'not_found', 'server text'))
      .mockResolvedValueOnce(listing('gone', []))
    const tree = createFileTree({ listDirectory })
    tree.toggle('gone')
    await vi.waitFor(() => expect(tree.get().levels.gone).toEqual({ state: 'error', message: 'This folder no longer exists.' }))
    tree.toggle('gone')
    tree.toggle('gone')
    await vi.waitFor(() => expect(tree.get().levels.gone?.state).toBe('ready'))
    expect(listDirectory).toHaveBeenCalledTimes(2)
  })

  it('reads the root and every open directory again on refresh', async () => {
    const listDirectory = vi.fn(async (path: string) => listing(path, []))
    const tree = createFileTree({ listDirectory })
    tree.toggle('docs')
    tree.toggle('internal')
    await vi.waitFor(() => expect(listDirectory).toHaveBeenCalledTimes(2))
    await tree.refresh()
    expect(listDirectory.mock.calls.slice(2).map(([path]) => path)).toEqual(['', 'docs', 'internal'])
  })
})
```

`web/src/right/files/rows.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import type { DirEntry } from '../api'
import { visibleRows } from './rows'
import type { Level } from './tree'

function ready(entries: [string, DirEntry['type'], boolean?][], truncated = false): Level {
  return {
    state: 'ready',
    entries: entries.map(([name, type, ignored]) => ({ name, type, size: 0, ignored: ignored ?? false })),
    truncated,
  }
}

describe('visibleRows', () => {
  it('flattens the open directories with their levels and positions', () => {
    const rows = visibleRows({
      levels: {
        '': ready([
          ['internal', 'directory'],
          ['build', 'directory', true],
          ['README.md', 'file'],
        ]),
        internal: ready([['parser.go', 'file']]),
      },
      expanded: ['internal'],
    })
    expect(rows.map((row) => [row.key, row.level, row.position, row.setSize, row.expanded, row.ignored])).toEqual([
      ['internal', 0, 1, 3, true, false],
      ['internal/parser.go', 1, 1, 1, false, false],
      ['build', 0, 2, 3, false, true],
      ['README.md', 0, 3, 3, false, false],
    ])
  })

  it('shows a note for a level loading, refused, empty or cut', () => {
    const rows = visibleRows({
      levels: {
        '': ready(
          [
            ['a', 'directory'],
            ['b', 'directory'],
            ['c', 'directory'],
          ],
          true,
        ),
        a: { state: 'loading' },
        b: { state: 'error', message: 'This folder no longer exists.' },
        c: ready([]),
      },
      expanded: ['a', 'b', 'c'],
    })
    expect(rows.map((row) => [row.kind, row.path, row.name, row.level])).toEqual([
      ['directory', 'a', 'a', 0],
      ['loading', 'a', 'Loading…', 1],
      ['directory', 'b', 'b', 0],
      ['error', 'b', 'This folder no longer exists. Select to try again.', 1],
      ['directory', 'c', 'c', 0],
      ['empty', 'c', 'This folder is empty.', 1],
      ['truncated', '', 'Only the first 3 entries are shown.', 0],
    ])
    expect(rows[6].position).toBe(4)
    expect(rows[6].setSize).toBe(4)
  })

  it('shows the root loading before its first answer', () => {
    expect(visibleRows({ levels: {}, expanded: [] }).map((row) => row.kind)).toEqual(['loading'])
  })
})
```

`web/src/right/files/FileTree.test.tsx`:

```tsx
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import FileTree from './FileTree'
import { visibleRows } from './rows'
import type { Level } from './tree'

const levels: Record<string, Level> = {
  '': {
    state: 'ready',
    entries: [
      { name: 'internal', type: 'directory', size: 0, ignored: false },
      { name: 'docs', type: 'directory', size: 0, ignored: false },
      { name: 'elsewhere', type: 'other', size: 0, ignored: false },
      { name: 'README.md', type: 'file', size: 9, ignored: false },
    ],
    truncated: false,
  },
  internal: { state: 'ready', entries: [{ name: 'parser.go', type: 'file', size: 15, ignored: false }], truncated: false },
  docs: { state: 'error', message: 'This folder no longer exists.' },
}

function renderTree(expanded: string[] = ['internal', 'docs']) {
  const props = { onToggle: vi.fn(), onOpen: vi.fn(), onRetry: vi.fn() }
  render(<FileTree rows={visibleRows({ levels, expanded })} label="Workspace files" selectedPath="README.md" {...props} />)
  return props
}

function item(name: string) {
  return screen.getByRole('treeitem', { name: new RegExp(`^${name}`) })
}

describe('FileTree', () => {
  it('draws an ARIA tree with one row in the tab order', () => {
    renderTree()
    expect(screen.getByRole('tree', { name: 'Workspace files' })).toBeInTheDocument()
    const rows = screen.getAllByRole('treeitem')
    expect(rows.filter((row) => row.tabIndex === 0)).toHaveLength(1)
    expect(item('internal')).toHaveAttribute('aria-expanded', 'true')
    expect(item('internal')).toHaveAttribute('aria-level', '1')
    expect(item('parser.go')).toHaveAttribute('aria-level', '2')
    expect(item('parser.go').hasAttribute('aria-expanded')).toBe(false)
    expect(item('elsewhere')).toHaveAttribute('aria-disabled', 'true')
    expect(item('README.md')).toHaveAttribute('aria-current', 'true')
    expect(item('README.md')).toHaveAttribute('aria-posinset', '4')
    expect(item('README.md')).toHaveAttribute('aria-setsize', '4')
  })

  it('moves with the arrows, Home and End', () => {
    renderTree()
    const first = item('internal')
    first.focus()
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(item('parser.go'))
    expect(item('parser.go').tabIndex).toBe(0)
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowLeft' })
    expect(document.activeElement, 'Left on a child goes to its parent').toBe(item('internal'))
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowRight' })
    expect(document.activeElement, 'Right on an open directory goes to its first child').toBe(item('parser.go'))
    fireEvent.keyDown(document.activeElement as Element, { key: 'End' })
    expect(document.activeElement).toBe(item('README.md'))
    fireEvent.keyDown(document.activeElement as Element, { key: 'Home' })
    expect(document.activeElement).toBe(item('internal'))
  })

  it('toggles a directory with the arrows and Enter', () => {
    const { onToggle } = renderTree([])
    const internal = item('internal')
    internal.focus()
    fireEvent.keyDown(internal, { key: 'ArrowRight' })
    expect(onToggle).toHaveBeenLastCalledWith('internal')
    fireEvent.keyDown(internal, { key: 'Enter' })
    expect(onToggle).toHaveBeenCalledTimes(2)
  })

  it('closes an open directory with Left', () => {
    const { onToggle } = renderTree()
    fireEvent.keyDown(item('internal'), { key: 'ArrowLeft' })
    expect(onToggle).toHaveBeenCalledWith('internal')
  })

  it('opens a file, retries a refused level, and never opens an other entry', async () => {
    const { onOpen, onRetry } = renderTree()
    fireEvent.keyDown(item('parser.go'), { key: 'Enter' })
    expect(onOpen).toHaveBeenCalledWith('internal/parser.go')
    await userEvent.click(item('This folder no longer exists.'))
    expect(onRetry).toHaveBeenCalledWith('docs')
    fireEvent.keyDown(item('elsewhere'), { key: 'Enter' })
    await userEvent.click(item('elsewhere'))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })
})
```

`web/src/right/files/FilesTab.test.tsx`:

```tsx
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import type { DirListing } from '../api'
import { fakeRightApi, rightServices } from '../testing'
import FilesTab from './FilesTab'

const answers: Record<string, DirListing> = {
  '': {
    path: '',
    entries: [
      { name: 'internal', type: 'directory', size: 0, ignored: false },
      { name: 'README.md', type: 'file', size: 9, ignored: false },
    ],
    truncated: false,
  },
  internal: { path: 'internal', entries: [{ name: 'parser.go', type: 'file', size: 15, ignored: false }], truncated: false },
}

function renderTab() {
  const listDirectory = vi.fn(async (path: string) => answers[path])
  const services = rightServices(fakeRightApi({ listDirectory }))
  const open = vi.fn()
  render(
    <FilesTab
      tab={{ id: 't1', kind: 'files', target: '' }}
      sessionId="s1"
      services={services}
      open={open}
      retarget={vi.fn()}
    />,
  )
  return { listDirectory, services, open }
}

describe('FilesTab', () => {
  it('names the working directory and lists its root', async () => {
    renderTab()
    expect(screen.getByText('repo')).toHaveAttribute('title', '/repo')
    expect(await screen.findByRole('treeitem', { name: /^README\.md/ })).toBeInTheDocument()
  })

  it('opens a directory and previews a file', async () => {
    const { listDirectory, open } = renderTab()
    await userEvent.click(await screen.findByRole('treeitem', { name: /^internal/ }))
    expect(listDirectory).toHaveBeenCalledWith('internal')
    await userEvent.click(await screen.findByRole('treeitem', { name: /^parser\.go/ }))
    expect(open).toHaveBeenCalledWith('preview', 'internal/parser.go')
    expect(screen.getByRole('treeitem', { name: /^parser\.go/ })).toHaveAttribute('aria-current', 'true')
  })

  it('reads the tree again on Refresh and when the session’s files change', async () => {
    const { listDirectory, services } = renderTab()
    await screen.findByRole('treeitem', { name: /^README\.md/ })
    const before = listDirectory.mock.calls.length
    await userEvent.click(screen.getByRole('button', { name: 'Refresh the file tree' }))
    expect(listDirectory.mock.calls.length).toBe(before + 1)
    act(() => {
      services.store.applyFrame({
        seq: 1,
        type: 'session_snapshot',
        sessionId: 's1',
        payload: { session_id: 's1', messages: [], has_more: false, files: [], busy: false, queued: [] },
      })
    })
    await vi.waitFor(() => expect(listDirectory.mock.calls.length).toBe(before + 2))
  })
})
```

In `web/src/theme/rightColors.test.ts`, add the imports and the two
sheets:

```ts
import filesCss from '../right/files/FilesTab.module.css?raw'
import treeCss from '../right/files/FileTree.module.css?raw'
```

```ts
pinned('the file tree', treeCss, [
  ['tree-fg', 'tree-surface'],
  ['tree-hidden-fg', 'tree-surface'],
  ['tree-other-fg', 'tree-surface'],
  ['tree-error-fg', 'tree-surface'],
  ['tree-fg', 'tree-current-bg'],
  ['tree-hidden-fg', 'tree-current-bg'],
  ['tree-other-fg', 'tree-current-bg'],
])

pinned('the files header', filesCss, [
  ['files-path-fg', 'files-surface'],
  ['files-tool-fg', 'files-surface'],
  ['files-tool-fg', 'files-tool-hover-bg'],
])

describe('the file tree error ink', () => {
  // The light error token is 4.50:1 on white, below AA once rounded down,
  // so the row ink is DiffView's mix toward red-900; the dark token mixes
  // toward red-100.
  it('pins the mixes', () => {
    const { lightLocal, darkLocal } = themes(treeCss)
    expect(lightLocal.get('tree-error-fg')).toBe(
      'color-mix(in srgb, var(--dsw-static-red-600) 85%, var(--dsw-static-red-900))',
    )
    expect(darkLocal.get('tree-error-fg')).toBe(
      'color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-100))',
    )
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/right/files src/theme/rightColors.test.ts; cd ..`
Expected: FAIL with `Failed to resolve import "./tree"`, `"./rows"`,
`"./FileTree"`, `"./FilesTab"` and the two `?raw` sheets.

- [ ] **Step 3: Write the tree store and the rows**

`web/src/right/files/tree.ts`:

```ts
import { HttpError } from '../../api/http'
import { createStore, type Store } from '../../store/store'
import type { DirEntry, RightApi } from '../api'

export type Level =
  | { state: 'loading' }
  | { state: 'ready'; entries: DirEntry[]; truncated: boolean }
  | { state: 'error'; message: string }

export interface FileTreeState {
  // levels holds each directory read so far, by its workspace-relative
  // path, '' for the root.
  levels: Record<string, Level>
  // expanded lists the open directories, in the order they opened.
  expanded: string[]
}

export interface FileTreeStore extends Store<FileTreeState> {
  load(path: string): Promise<void>
  toggle(path: string): void
  refresh(): Promise<void>
}

// listProblem is the sentence a refused level shows.
export function listProblem(cause: unknown): string {
  if (cause instanceof HttpError) {
    switch (cause.code) {
      case 'outside_workspace':
        return 'This folder is outside the working directory.'
      case 'not_found':
        return 'This folder no longer exists.'
      case 'not_a_directory':
        return 'This is not a folder.'
      case 'timeout':
        return 'Crush did not answer in time.'
    }
  }
  return 'The folder could not be listed.'
}

// createFileTree is the one file tree of the working directory. A level
// is read once per request in flight; a level already read stays on
// screen while it is read again, so a refresh never flashes.
export function createFileTree(api: Pick<RightApi, 'listDirectory'>): FileTreeStore {
  const store = createStore<FileTreeState>({ levels: {}, expanded: [] })
  const inflight = new Map<string, Promise<void>>()
  const setLevel = (path: string, level: Level) =>
    store.set((state) => ({ levels: { ...state.levels, [path]: level } }))
  const load = (path: string): Promise<void> => {
    const running = inflight.get(path)
    if (running !== undefined) {
      return running
    }
    if (store.get().levels[path]?.state !== 'ready') {
      setLevel(path, { state: 'loading' })
    }
    const task = api
      .listDirectory(path)
      .then(
        (listing) => setLevel(path, { state: 'ready', entries: listing.entries, truncated: listing.truncated }),
        (cause: unknown) => setLevel(path, { state: 'error', message: listProblem(cause) }),
      )
      .finally(() => {
        inflight.delete(path)
      })
    inflight.set(path, task)
    return task
  }
  return {
    ...store,
    load,
    toggle: (path) => {
      const { expanded, levels } = store.get()
      if (expanded.includes(path)) {
        store.set({ expanded: expanded.filter((entry) => entry !== path) })
        return
      }
      store.set({ expanded: [...expanded, path] })
      const level = levels[path]
      if (level === undefined || level.state === 'error') {
        void load(path)
      }
    },
    refresh: async () => {
      await Promise.all(['', ...store.get().expanded].map(load))
    },
  }
}
```

`web/src/right/files/rows.ts`:

```ts
import type { EntryType } from '../api'
import { joinPath } from '../paths'
import type { FileTreeState } from './tree'

export type RowKind = EntryType | 'loading' | 'error' | 'empty' | 'truncated'

// TreeRow is one row a person can see. key is unique among the rows:
// an entry's path, or a note's directory with the note's kind. path is
// the entry's path, or the directory a note belongs to.
export interface TreeRow {
  key: string
  path: string
  name: string
  kind: RowKind
  level: number
  ignored: boolean
  expanded: boolean
  setSize: number
  position: number
}

function note(dir: string, kind: 'loading' | 'error' | 'empty' | 'truncated', level: number, name: string): TreeRow {
  return { key: `${dir}\u0000${kind}`, path: dir, name, kind, level, ignored: false, expanded: false, setSize: 1, position: 1 }
}

// visibleRows flattens the tree a person can see: the root's entries, and
// under each open directory its own, with a note for a level still
// loading, refused, empty or cut short.
export function visibleRows(state: Pick<FileTreeState, 'levels' | 'expanded'>): TreeRow[] {
  const expanded = new Set(state.expanded)
  const out: TreeRow[] = []
  const walk = (dir: string, level: number) => {
    const read = state.levels[dir]
    if (read === undefined || read.state === 'loading') {
      out.push(note(dir, 'loading', level, 'Loading…'))
      return
    }
    if (read.state === 'error') {
      out.push(note(dir, 'error', level, `${read.message} Select to try again.`))
      return
    }
    if (read.entries.length === 0) {
      out.push(note(dir, 'empty', level, 'This folder is empty.'))
      return
    }
    const size = read.entries.length + (read.truncated ? 1 : 0)
    read.entries.forEach((entry, index) => {
      const path = joinPath(dir, entry.name)
      const open = entry.type === 'directory' && expanded.has(path)
      out.push({
        key: path,
        path,
        name: entry.name,
        kind: entry.type,
        level,
        ignored: entry.ignored,
        expanded: open,
        setSize: size,
        position: index + 1,
      })
      if (open) {
        walk(path, level + 1)
      }
    })
    if (read.truncated) {
      const shown = read.entries.length.toLocaleString('en-US')
      out.push({ ...note(dir, 'truncated', level, `Only the first ${shown} entries are shown.`), setSize: size, position: size })
    }
  }
  walk('', 0)
  return out
}
```

- [ ] **Step 4: Write the tree view and the tab**

`web/src/right/files/FileTree.module.css`:

```css
/* Adapted from DeepSeek Harness
 * packages/client/ui-sidebar-files/src/client/FileTree.module.css at
 * 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT; see
 * web/THIRD_PARTY_NOTICES.md). Kept: the row geometry (a 5px 10px inset,
 * the md radius, a 6px gap between glyph and name), the 22px indent per
 * level, the ellipsis, the subdued hidden row, the greyed other row, the
 * current row's fill. Changed: the tree is one flat ARIA tree whose rows
 * carry their level in a class (level0 to level15: an inline indent would
 * break the CSP); the glyphs are text; the hover fill is the opaque tag
 * fill; the inks are local properties pinned by
 * theme/rightColors.test.ts, and a refused level's ink is DiffView's
 * error mix. */
.tree {
  --tree-surface: var(--dsw-alias-bg-base);
  --tree-fg: var(--dsw-alias-label-primary);
  --tree-hidden-fg: var(--dsw-alias-label-secondary);
  --tree-other-fg: var(--dsw-alias-label-tertiary);
  --tree-current-bg: var(--dsw-alias-markdown-tag);
  --tree-error-fg: color-mix(in srgb, var(--dsw-static-red-600) 85%, var(--dsw-static-red-900));
  display: flex;
  flex-direction: column;
  padding: 4px 6px 12px;
  background: var(--tree-surface);
  color: var(--tree-fg);
  font-size: 13px;
}

[data-ds-theme='dark'] .tree {
  --tree-error-fg: color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-100));
}

.row {
  display: flex;
  gap: 6px;
  align-items: center;
  min-width: 0;
  padding: 5px 10px;
  border-radius: var(--dsw-radius-md);
  cursor: pointer;
  user-select: none;
}

.row:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: -2px;
}

@media (hover: hover) {
  .row:hover {
    background: var(--tree-current-bg);
  }

  .other:hover {
    background: transparent;
  }
}

.current {
  background: var(--tree-current-bg);
}

.level0 { padding-left: 10px; }
.level1 { padding-left: 32px; }
.level2 { padding-left: 54px; }
.level3 { padding-left: 76px; }
.level4 { padding-left: 98px; }
.level5 { padding-left: 120px; }
.level6 { padding-left: 142px; }
.level7 { padding-left: 164px; }
.level8 { padding-left: 186px; }
.level9 { padding-left: 208px; }
.level10 { padding-left: 230px; }
.level11 { padding-left: 252px; }
.level12 { padding-left: 274px; }
.level13 { padding-left: 296px; }
.level14 { padding-left: 318px; }
.level15 { padding-left: 340px; }

.icon {
  flex: 0 0 auto;
  width: 12px;
  color: var(--tree-other-fg);
  text-align: center;
}

.name {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.hidden {
  color: var(--tree-hidden-fg);
}

.other {
  color: var(--tree-other-fg);
  cursor: default;
}

.error {
  color: var(--tree-error-fg);
}
```

`web/src/right/files/FileTree.tsx`:

```tsx
import { clsx } from 'clsx'
import { useRef, useState, type KeyboardEvent } from 'react'

import type { TreeRow } from './rows'
import styles from './FileTree.module.css'

export interface FileTreeProps {
  rows: TreeRow[]
  label: string
  // selectedPath is the file the tab last opened, marked current.
  selectedPath: string | null
  onToggle(path: string): void
  onOpen(path: string): void
  onRetry(path: string): void
}

const levels = [
  styles.level0,
  styles.level1,
  styles.level2,
  styles.level3,
  styles.level4,
  styles.level5,
  styles.level6,
  styles.level7,
  styles.level8,
  styles.level9,
  styles.level10,
  styles.level11,
  styles.level12,
  styles.level13,
  styles.level14,
  styles.level15,
]

// inertKinds never act: notes, and entries that cannot be opened.
const inertKinds = new Set(['loading', 'empty', 'truncated', 'other'])

// parentRow is the nearest row above at one level up.
function parentRow(rows: TreeRow[], at: number): TreeRow | undefined {
  const level = rows[at].level
  for (let index = at - 1; index >= 0; index--) {
    if (rows[index].level === level - 1) {
      return rows[index]
    }
  }
  return undefined
}

// FileTree draws rows as one ARIA tree with a roving tab stop.
export default function FileTree({ rows, label, selectedPath, onToggle, onOpen, onRetry }: FileTreeProps) {
  // current is the row in the tab order: the last one the person reached,
  // else the first row.
  const [current, setCurrent] = useState<string | null>(null)
  const nodes = useRef(new Map<string, HTMLDivElement>())
  const found = rows.findIndex((row) => row.key === current)
  const stop = found === -1 ? 0 : found

  const reach = (row: TreeRow | undefined) => {
    if (row === undefined) {
      return
    }
    setCurrent(row.key)
    nodes.current.get(row.key)?.focus()
  }

  const act = (row: TreeRow) => {
    if (row.kind === 'directory') {
      onToggle(row.path)
    } else if (row.kind === 'file') {
      onOpen(row.path)
    } else if (row.kind === 'error') {
      onRetry(row.path)
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>, row: TreeRow, at: number) => {
    switch (event.key) {
      case 'ArrowDown':
        reach(rows[at + 1])
        break
      case 'ArrowUp':
        reach(rows[at - 1])
        break
      case 'Home':
        reach(rows[0])
        break
      case 'End':
        reach(rows[rows.length - 1])
        break
      case 'ArrowRight':
        if (row.kind === 'directory' && !row.expanded) {
          onToggle(row.path)
        } else if (row.kind === 'directory' && rows[at + 1]?.level === row.level + 1) {
          reach(rows[at + 1])
        }
        break
      case 'ArrowLeft':
        if (row.kind === 'directory' && row.expanded) {
          onToggle(row.path)
        } else {
          reach(parentRow(rows, at))
        }
        break
      case 'Enter':
      case ' ':
        act(row)
        break
      default:
        return
    }
    event.preventDefault()
  }

  return (
    <div role="tree" aria-label={label} className={styles.tree}>
      {rows.map((row, at) => {
        const directory = row.kind === 'directory'
        const inert = inertKinds.has(row.kind)
        const selected = row.kind === 'file' && row.path === selectedPath
        return (
          <div
            key={row.key}
            ref={(node) => {
              if (node === null) {
                nodes.current.delete(row.key)
              } else {
                nodes.current.set(row.key, node)
              }
            }}
            role="treeitem"
            tabIndex={at === stop ? 0 : -1}
            aria-level={row.level + 1}
            aria-setsize={row.setSize}
            aria-posinset={row.position}
            aria-expanded={directory ? row.expanded : undefined}
            aria-disabled={inert ? true : undefined}
            aria-current={selected ? 'true' : undefined}
            data-kind={row.kind}
            className={clsx(
              styles.row,
              levels[Math.min(row.level, levels.length - 1)],
              row.ignored && styles.hidden,
              inert && styles.other,
              row.kind === 'error' && styles.error,
              selected && styles.current,
            )}
            onClick={() => {
              setCurrent(row.key)
              act(row)
            }}
            onKeyDown={(event) => onKeyDown(event, row, at)}
          >
            <span className={styles.icon} aria-hidden="true">
              {directory ? (row.expanded ? '▾' : '▸') : ''}
            </span>
            <span className={styles.name}>{row.name}</span>
          </div>
        )
      })}
    </div>
  )
}
```

`web/src/right/files/FilesTab.module.css`:

```css
/* Adapted from DeepSeek Harness
 * packages/client/ui-sidebar-files/src/client/FilesBody.module.css at
 * 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT; see
 * web/THIRD_PARTY_NOTICES.md). Kept: the page's 38px header flush under
 * the strip with the root's name and a 28px tool button, and the body
 * that scrolls under it. Changed: no navigator column, resize edge,
 * fullscreen or handoff rules; the inks are local properties pinned by
 * theme/rightColors.test.ts. */
.page {
  --files-surface: var(--dsw-alias-bg-base);
  --files-path-fg: var(--dsw-alias-label-secondary);
  --files-tool-fg: var(--dsw-alias-label-secondary);
  --files-tool-hover-bg: var(--dsw-alias-markdown-tag);
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  background: var(--files-surface);
}

.header {
  display: flex;
  flex: none;
  gap: 6px;
  align-items: center;
  box-sizing: border-box;
  height: 38px;
  padding: 0 6px 0 16px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l3);
}

.path {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--files-path-fg);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tool {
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
  color: var(--files-tool-fg);
  font: inherit;
  font-size: 15px;
  cursor: pointer;
}

.tool:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: -2px;
}

@media (hover: hover) {
  .tool:hover {
    background: var(--files-tool-hover-bg);
  }
}

.body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
}
```

`web/src/right/files/FilesTab.tsx`:

```tsx
import { useEffect, useMemo, useRef, useState } from 'react'

import { useStore } from '../../store/store'
import type { TabBodyProps } from '../bodies'
import { baseName } from '../paths'
import FileTree from './FileTree'
import { visibleRows } from './rows'
import styles from './FilesTab.module.css'

// FilesTab is the file tree of the working directory. Its state lives in
// the shell's tree store: there is one working directory, so the tree
// survives the tab closing and the session changing.
export default function FilesTab({ sessionId, services, open }: TabBodyProps) {
  const tree = services.files
  const state = useStore(tree, (current) => current)
  const workingDir = useStore(services.store, (current) => current.bootstrap?.working_dir ?? '')
  const revision = useStore(services.store, (current) => current.sessionData[sessionId]?.filesRevision ?? 0)
  const [opened, setOpened] = useState<string | null>(null)
  const seen = useRef(revision)

  useEffect(() => {
    void tree.load('')
  }, [tree])

  // A file event or a run's end can add, rename or delete files, so the
  // levels on screen are read again. The value the tab opened with is
  // covered by the load above.
  useEffect(() => {
    if (seen.current === revision) {
      return
    }
    seen.current = revision
    void tree.refresh()
  }, [revision, tree])

  const rows = useMemo(() => visibleRows(state), [state])
  const openFile = (path: string) => {
    setOpened(path)
    open('preview', path)
  }

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <span className={styles.path} title={workingDir}>
          {baseName(workingDir) || workingDir}
        </span>
        <button
          type="button"
          className={styles.tool}
          aria-label="Refresh the file tree"
          title="Refresh the file tree"
          onClick={() => void tree.refresh()}
        >
          <span aria-hidden="true">↻</span>
        </button>
      </div>
      <div className={styles.body}>
        <FileTree
          rows={rows}
          label="Workspace files"
          selectedPath={opened}
          onToggle={tree.toggle}
          onOpen={openFile}
          onRetry={(path) => void tree.load(path)}
        />
      </div>
    </div>
  )
}
```

- [ ] **Step 5: Wire the tree store in**

In `web/src/right/services.ts`, add the import and the field:

```ts
import type { FileTreeStore } from './files/tree'
```

```ts
  // files is the one file tree of the working directory.
  files: FileTreeStore
```

In `web/src/right/testing.ts`, import `createFileTree` from
`./files/tree` and change `rightServices` to:

```ts
export function rightServices(api: RightApi = fakeRightApi()): RightServices {
  const store = createAppStore(memoryStorage())
  store.applyBootstrap(testBootstrap)
  return { api, store, files: createFileTree(api) }
}
```

In `web/src/right/bodies.ts`, import the tab and register it:

```ts
import FilesTab from './files/FilesTab'
```

```ts
export const tabBodies: TabBodies = { files: FilesTab }
```

In `web/src/App.tsx`, import `createFileTree` from `./right/files/tree`
and change the services line in `Shell` to:

```tsx
  const files = useMemo(() => createFileTree(rightApi), [rightApi])
  const services = useMemo<RightServices>(() => ({ api: rightApi, store, files }), [files, rightApi, store])
```

In `web/THIRD_PARTY_NOTICES.md`, add after the `GuideTab.module.css`
entry:

```markdown
- `web/src/right/files/FileTree.module.css`
  (`packages/client/ui-sidebar-files/src/client/FileTree.module.css`).
- `web/src/right/files/FilesTab.module.css`
  (`packages/client/ui-sidebar-files/src/client/FilesBody.module.css`).
```

`right/files/tree.ts` is on the global constraints' first-paint list
(the shell builds the store); `FileTree`, `rows` and `FilesTab` stay in
the lazy chunk through `bodies.ts`.

- [ ] **Step 6: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/right src/theme && npm run typecheck; cd ..`
Expected: every test passes, the Task 7 panel tests included (the
guide now offers Files from the real registry); typecheck is quiet.

- [ ] **Step 7: Run the whole web suite, build and check the budget**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: every test passes; the five markers are lazy; first paint
under 600 KiB.

- [ ] **Step 8: Commit**

```bash
git add web/src/right web/src/theme/rightColors.test.ts web/src/App.tsx web/THIRD_PARTY_NOTICES.md internal/web/dist
git commit -m "feat(web): add the side panel file tree"
```

---
## Task 9: File search in the Files tab

A search field above the tree asks `GET /api/workspace/search` 200 ms
after the last keystroke (each new query aborts the one before) and
draws the answer as a tree: `buildSearchTree`, lifted from DSH, makes a
level for every directory a match passes through and opens the
directories that hold matches, so a match shows under its folders; the
part of each name that matched is marked with weight and underline (the
business blue is 4.23:1 on white, so colour cannot carry it). The status
line under the field says "Searching…", "No matches", "3 matches" or
"First 200 matches"; it is plain text, not a live region (the four-region
rule). A file in the results opens its preview and the results stay; a
directory in the results clears the search and reveals that directory
in the tree, with the focus on its row. Escape in a non-empty field
clears it, and is marked handled so the narrow overlay stays open.

**Files:**
- Create: `web/src/right/files/searchTree.ts` (lifted), `web/src/right/files/searchTree.test.ts`
- Modify: `web/src/right/files/tree.ts` (`FileTreeStore.reveal`),
  `web/src/right/files/tree.test.ts`
- Modify: `web/src/right/files/FileTree.tsx` (`query`, `focusRequest`),
  `web/src/right/files/FileTree.module.css` (`.match`),
  `web/src/right/files/FileTree.test.tsx`
- Modify: `web/src/right/files/FilesTab.tsx`, `web/src/right/files/FilesTab.module.css`,
  `web/src/right/files/FilesTab.test.tsx`
- Modify: `web/src/theme/rightColors.test.ts`
- Modify: `web/THIRD_PARTY_NOTICES.md`

**Interfaces:**
- Consumes: `RightApi.searchFiles`, `SearchMatch`, `SearchResult`,
  `DirEntry`, `EntryType`, `HttpError` (Task 4); `FileTreeState`,
  `Level`, `FileTreeStore`, `visibleRows`, `FileTree`, `FilesTab`
  (Task 8); `joinPath`.
- Produces:
  - `files/searchTree.ts`: `function buildSearchTree(matches: readonly SearchMatch[]): Pick<FileTreeState, 'levels' | 'expanded'>`;
    `function matchRanges(name: string, query: string): readonly (readonly [number, number])[]`.
  - `FileTreeStore.reveal(path: string): void`.
  - `FileTreeProps.query?: string`;
    `FileTreeProps.focusRequest?: { path: string; id: number } | null`.
  - `files/FilesTab.tsx`: `const searchDelayMs = 200`;
    `function searchStatus(result: SearchResult): string`.

- [ ] **Step 1: Write the failing tests**

`web/src/right/files/searchTree.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import { visibleRows } from './rows'
import { buildSearchTree, matchRanges } from './searchTree'

describe('buildSearchTree', () => {
  it('makes a level for every folder a match passes through', () => {
    const tree = buildSearchTree([
      { path: 'docs/parser notes.md', type: 'file' },
      { path: 'internal/parser', type: 'directory' },
      { path: 'internal/parser/parser.go', type: 'file' },
    ])
    expect(tree.expanded).toEqual(['docs', 'internal', 'internal/parser'])
    expect(visibleRows(tree).map((row) => [row.path, row.level])).toEqual([
      ['docs', 0],
      ['docs/parser notes.md', 1],
      ['internal', 0],
      ['internal/parser', 1],
      ['internal/parser/parser.go', 2],
    ])
  })

  it('leaves a matched folder with no matched content closed', () => {
    const tree = buildSearchTree([{ path: 'build', type: 'directory' }])
    expect(tree.expanded).toEqual([])
    expect(visibleRows(tree).map((row) => [row.path, row.kind, row.expanded])).toEqual([['build', 'directory', false]])
  })
})

describe('matchRanges', () => {
  it('finds every occurrence without regard to case', () => {
    expect(matchRanges('Parser_parser.go', 'PARSER')).toEqual([
      [0, 6],
      [7, 13],
    ])
    expect(matchRanges('a.b', '.')).toEqual([[1, 2]])
    expect(matchRanges('name', '')).toEqual([])
  })
})
```

Add to `web/src/right/files/tree.test.ts`:

```ts
  it('reveals a directory: every folder on its way opens and is read', async () => {
    const listDirectory = vi.fn(async (path: string) => listing(path, []))
    const tree = createFileTree({ listDirectory })
    tree.reveal('internal/parser')
    expect(tree.get().expanded).toEqual(['internal', 'internal/parser'])
    await vi.waitFor(() => expect(listDirectory).toHaveBeenCalledTimes(3))
    expect(listDirectory.mock.calls.map(([path]) => path)).toEqual(['', 'internal', 'internal/parser'])
    tree.reveal('internal')
    expect(tree.get().expanded).toEqual(['internal', 'internal/parser'])
  })
```

Add to `web/src/right/files/FileTree.test.tsx`:

```tsx
  it('marks the part of a name that matched', () => {
    const { container } = render(
      <FileTree
        rows={visibleRows({ levels, expanded: [] })}
        label="Search results"
        selectedPath={null}
        query="read"
        onToggle={vi.fn()}
        onOpen={vi.fn()}
        onRetry={vi.fn()}
      />,
    )
    expect([...container.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual(['READ'])
    expect(item('README.md')).toHaveTextContent('README.md')
  })

  it('moves the focus to a requested row once it is drawn', () => {
    const props = { onToggle: vi.fn(), onOpen: vi.fn(), onRetry: vi.fn() }
    const request = { path: 'internal/parser.go', id: 1 }
    const { rerender } = render(
      <FileTree rows={visibleRows({ levels, expanded: [] })} label="Workspace files" selectedPath={null} focusRequest={request} {...props} />,
    )
    expect(document.activeElement).toBe(document.body)
    rerender(
      <FileTree rows={visibleRows({ levels, expanded: ['internal'] })} label="Workspace files" selectedPath={null} focusRequest={request} {...props} />,
    )
    expect(document.activeElement).toBe(item('parser.go'))
    item('README.md').focus()
    rerender(
      <FileTree rows={visibleRows({ levels, expanded: ['internal'] })} label="Workspace files" selectedPath={null} focusRequest={request} {...props} />,
    )
    expect(document.activeElement, 'a request is served once').toBe(item('README.md'))
  })
```

Add to `web/src/right/files/FilesTab.test.tsx` (the `searchFiles`
answer is a parameter of `renderTab`, so change its signature and its
api line to):

```tsx
function renderTab(searchFiles = vi.fn(async (query: string) => ({ query, matches: [], truncated: false }))) {
  const listDirectory = vi.fn(async (path: string) => answers[path])
  const services = rightServices(fakeRightApi({ listDirectory, searchFiles }))
```

and return `searchFiles` beside the rest; then add:

```tsx
  it('searches after a pause and draws the matches as a tree', async () => {
    const searchFiles = vi.fn(async (query: string) => ({
      query,
      matches: [
        { path: 'internal/parser', type: 'directory' as const },
        { path: 'internal/parser/parser.go', type: 'file' as const },
      ],
      truncated: false,
    }))
    const { open } = renderTab(searchFiles)
    const field = screen.getByRole('searchbox', { name: 'Search files' })
    await userEvent.type(field, 'pars')
    expect(await screen.findByRole('tree', { name: 'Search results' })).toBeInTheDocument()
    expect(searchFiles).toHaveBeenCalledTimes(1)
    expect(searchFiles).toHaveBeenCalledWith('pars', expect.any(AbortSignal))
    expect(screen.getByText('2 matches')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('treeitem', { name: /^parser\.go/ }))
    expect(open).toHaveBeenCalledWith('preview', 'internal/parser/parser.go')
    expect(screen.getByRole('tree', { name: 'Search results' })).toBeInTheDocument()
  })

  it('says when nothing matched and when the answer was cut', async () => {
    const searchFiles = vi
      .fn()
      .mockResolvedValueOnce({ query: 'zz', matches: [], truncated: false })
      .mockResolvedValueOnce({ query: 'zzz', matches: [{ path: 'zzz', type: 'file' }], truncated: true })
    renderTab(searchFiles)
    const field = screen.getByRole('searchbox', { name: 'Search files' })
    await userEvent.type(field, 'zz')
    expect(await screen.findByText('No matches')).toBeInTheDocument()
    await userEvent.type(field, 'z')
    expect(await screen.findByText('First 1 matches')).toBeInTheDocument()
  })

  it('reveals a directory from the results and clears the search', async () => {
    const searchFiles = vi.fn(async (query: string) => ({
      query,
      matches: [{ path: 'internal', type: 'directory' as const }],
      truncated: false,
    }))
    renderTab(searchFiles)
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search files' }), 'inter')
    await userEvent.click(await screen.findByRole('treeitem', { name: /^internal/ }))
    expect(screen.getByRole('searchbox', { name: 'Search files' })).toHaveValue('')
    expect(screen.getByRole('tree', { name: 'Workspace files' })).toBeInTheDocument()
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('treeitem', { name: /^internal/ })))
    expect(screen.getByRole('treeitem', { name: /^internal/ })).toHaveAttribute('aria-expanded', 'true')
  })

  it('clears the search on Escape and marks the key handled', async () => {
    renderTab()
    const field = screen.getByRole('searchbox', { name: 'Search files' })
    await userEvent.type(field, 'pa')
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    act(() => {
      field.dispatchEvent(escape)
    })
    expect(escape.defaultPrevented).toBe(true)
    expect(field).toHaveValue('')
  })
```

In `web/src/theme/rightColors.test.ts`, extend the files header pairs
with the field and the status:

```ts
pinned('the files header', filesCss, [
  ['files-path-fg', 'files-surface'],
  ['files-tool-fg', 'files-surface'],
  ['files-tool-fg', 'files-tool-hover-bg'],
  ['files-field-fg', 'files-field-bg'],
  ['files-placeholder-fg', 'files-field-bg'],
  ['files-status-fg', 'files-surface'],
])
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/right/files src/theme/rightColors.test.ts; cd ..`
Expected: FAIL with `Failed to resolve import "./searchTree"`,
`tree.reveal is not a function`, no `searchbox` named "Search files",
and the field inks missing from the sheet.

- [ ] **Step 3: Lift the search tree**

`web/src/right/files/searchTree.ts`:

```ts
// Adapted from DeepSeek Harness
// packages/client/ui-sidebar-files/src/client/search-tree.ts at
// 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT; see
// web/THIRD_PARTY_NOTICES.md). Kept: the levels synthesized for every
// directory a match passes through, one entry per name in first-seen
// order, a name that is an ancestor anywhere being a directory, and
// matchRanges. Changed: levels are keyed by the workspace-relative path
// the tree uses ('' for the root) and answered as the levels and the
// open list visibleRows reads; a matched directory with no matched
// content stays closed instead of drawing an empty level; no
// autoRefresh.
import type { DirEntry, EntryType, SearchMatch } from '../api'
import { joinPath } from '../paths'
import type { FileTreeState, Level } from './tree'

export function buildSearchTree(matches: readonly SearchMatch[]): Pick<FileTreeState, 'levels' | 'expanded'> {
  const children = new Map<string, Map<string, EntryType>>([['', new Map()]])
  const directory = (path: string): Map<string, EntryType> => {
    const names = children.get(path) ?? new Map<string, EntryType>()
    children.set(path, names)
    return names
  }
  for (const match of matches) {
    const parts = match.path.split('/')
    let parent = ''
    for (const [index, name] of parts.entries()) {
      const type: EntryType = index === parts.length - 1 ? match.type : 'directory'
      const names = directory(parent)
      if (type === 'directory' || !names.has(name)) {
        names.set(name, type)
      }
      parent = joinPath(parent, name)
      if (type === 'directory' && index < parts.length - 1) {
        directory(parent)
      }
    }
  }
  const levels: Record<string, Level> = {}
  for (const [path, names] of children) {
    const entries: DirEntry[] = [...names].map(([name, type]) => ({ name, type, size: 0, ignored: false }))
    levels[path] = { state: 'ready', entries, truncated: false }
  }
  return { levels, expanded: [...children.keys()].filter((path) => path !== '') }
}

// matchRanges answers where the query occurs in one name, for the mark:
// non-overlapping [start, end) ranges, left to right, ignoring case. An
// empty query has none.
export function matchRanges(name: string, query: string): readonly (readonly [number, number])[] {
  if (query === '') {
    return []
  }
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
  return [...name.matchAll(pattern)].map((match) => [match.index, match.index + match[0].length] as const)
}
```

A matched directory that is also a parent of another match gets its
level from the parent walk (`index < parts.length - 1`), so
`internal/parser` above opens; a directory matched alone (`build`) gets
no level and stays closed.

- [ ] **Step 4: Teach the tree to reveal, the view to mark and focus**

In `web/src/right/files/tree.ts`, add to `FileTreeStore`:

```ts
  // reveal opens every folder on the way to path, and path itself, and
  // reads the ones not read yet.
  reveal(path: string): void
```

and to the returned object after `toggle`:

```ts
    reveal: (path) => {
      const parts = path.split('/')
      const chain = parts.map((_, index) => parts.slice(0, index + 1).join('/'))
      const { expanded } = store.get()
      const opened = chain.filter((entry) => !expanded.includes(entry))
      if (opened.length > 0) {
        store.set({ expanded: [...expanded, ...opened] })
      }
      for (const dir of ['', ...chain]) {
        const level = store.get().levels[dir]
        if (level === undefined || level.state === 'error') {
          void load(dir)
        }
      }
    },
```

In `web/src/right/files/FileTree.tsx`, change the imports and the props:

```tsx
import { clsx } from 'clsx'
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

import type { TreeRow } from './rows'
import { matchRanges } from './searchTree'
import styles from './FileTree.module.css'
```

```tsx
  // query marks the part of each name a search matched.
  query?: string
  // focusRequest asks for the row of path to take the focus as soon as it
  // is drawn; each id is served once.
  focusRequest?: { path: string; id: number } | null
```

add before `export default function FileTree`:

```tsx
// marked splits a name around the query's occurrences.
function marked(name: string, query: string): ReactNode {
  const ranges = matchRanges(name, query)
  if (ranges.length === 0) {
    return name
  }
  const out: ReactNode[] = []
  let at = 0
  ranges.forEach(([start, end], index) => {
    if (start > at) {
      out.push(name.slice(at, start))
    }
    out.push(
      <mark key={index} className={styles.match}>
        {name.slice(start, end)}
      </mark>,
    )
    at = end
  })
  if (at < name.length) {
    out.push(name.slice(at))
  }
  return out
}
```

destructure the two props (`query = ''`, `focusRequest = null`), and add
after the `nodes` ref:

```tsx
  // served is the last focus request handled, so a re-render with the
  // same request never pulls the focus back.
  const served = useRef<number | null>(null)
  useEffect(() => {
    if (focusRequest === null || served.current === focusRequest.id) {
      return
    }
    const row = rows.find((entry) => entry.path === focusRequest.path && entry.kind !== 'loading')
    const node = row === undefined ? undefined : nodes.current.get(row.key)
    if (row === undefined || node === undefined) {
      return
    }
    served.current = focusRequest.id
    setCurrent(row.key)
    node.focus()
  }, [focusRequest, rows])
```

and draw the name with the mark (inert rows keep plain text):

```tsx
            <span className={styles.name}>{inert || row.kind === 'error' ? row.name : marked(row.name, query)}</span>
```

In `web/src/right/files/FileTree.module.css`, add at the end:

```css
/* The part of a name a search matched: weight and underline, since the
 * business blue DSH uses is 4.23:1 on white. */
.match {
  background: transparent;
  color: inherit;
  font-weight: 600;
  text-decoration: underline;
}
```

- [ ] **Step 5: Give the tab its search**

In `web/src/right/files/FilesTab.module.css`, add to the `.page` block
after `--files-tool-hover-bg`:

```css
  --files-field-bg: var(--dsw-specific-input-major);
  --files-field-fg: var(--dsw-alias-label-primary);
  --files-placeholder-fg: var(--dsw-alias-label-tertiary);
  --files-status-fg: var(--dsw-alias-label-secondary);
```

and at the end:

```css
/* The search bar above the tree: one field on the input surface, and the
 * results status under it in the tree's note style. */
.searchBar {
  display: flex;
  flex: none;
  padding: 8px 10px 4px;
}

.searchInput {
  box-sizing: border-box;
  width: 100%;
  height: 30px;
  padding: 0 10px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md);
  background: var(--files-field-bg);
  color: var(--files-field-fg);
  font: inherit;
  font-size: 13px;
}

.searchInput::placeholder {
  color: var(--files-placeholder-fg);
}

.searchInput:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: -1px;
}

.searchStatus {
  flex: none;
  margin: 0;
  padding: 2px 20px 4px;
  color: var(--files-status-fg);
  font-size: 12px;
}
```

In `web/THIRD_PARTY_NOTICES.md`, add after the `FilesTab.module.css`
entry:

```markdown
- `web/src/right/files/searchTree.ts`
  (`packages/client/ui-sidebar-files/src/client/search-tree.ts`).
```

Replace `web/src/right/files/FilesTab.tsx` with:

```tsx
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'

import { useStore } from '../../store/store'
import type { SearchResult } from '../api'
import type { TabBodyProps } from '../bodies'
import { baseName } from '../paths'
import FileTree from './FileTree'
import { visibleRows } from './rows'
import { buildSearchTree } from './searchTree'
import styles from './FilesTab.module.css'

// searchDelayMs is the pause after the last keystroke before a search.
export const searchDelayMs = 200

type SearchState =
  | { state: 'idle' }
  | { state: 'searching' }
  | { state: 'done'; result: SearchResult }
  | { state: 'error' }

// searchStatus is the line under the field once an answer is in.
export function searchStatus(result: SearchResult): string {
  const count = result.matches.length
  if (count === 0) {
    return 'No matches'
  }
  if (result.truncated) {
    return `First ${count} matches`
  }
  return count === 1 ? '1 match' : `${count} matches`
}

// FilesTab is the file tree of the working directory, and a name search
// over it. The tree's state lives in the shell's tree store: there is one
// working directory, so it survives the tab closing and the session
// changing.
export default function FilesTab({ sessionId, services, open }: TabBodyProps) {
  const tree = services.files
  const state = useStore(tree, (current) => current)
  const workingDir = useStore(services.store, (current) => current.bootstrap?.working_dir ?? '')
  const revision = useStore(services.store, (current) => current.sessionData[sessionId]?.filesRevision ?? 0)
  const [opened, setOpened] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState<SearchState>({ state: 'idle' })
  const [focusRequest, setFocusRequest] = useState<{ path: string; id: number } | null>(null)
  const seen = useRef(revision)

  useEffect(() => {
    void tree.load('')
  }, [tree])

  // A file event or a run's end can add, rename or delete files, so the
  // levels on screen are read again. The value the tab opened with is
  // covered by the load above.
  useEffect(() => {
    if (seen.current === revision) {
      return
    }
    seen.current = revision
    void tree.refresh()
  }, [revision, tree])

  // Each query waits for a pause, and a newer one aborts it. The cleanup
  // drops both the timer and the request, so StrictMode's second run and
  // a fast typist leave one search in flight.
  const trimmed = query.trim()
  useEffect(() => {
    if (trimmed === '') {
      setSearch({ state: 'idle' })
      return
    }
    setSearch({ state: 'searching' })
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      services.api.searchFiles(trimmed, controller.signal).then(
        (result) => {
          if (!controller.signal.aborted) {
            setSearch({ state: 'done', result })
          }
        },
        () => {
          if (!controller.signal.aborted) {
            setSearch({ state: 'error' })
          }
        },
      )
    }, searchDelayMs)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [services.api, trimmed])

  // The field decides the mode: a cleared field shows the tree at once,
  // before the effect above sets the search back to idle.
  const searching = trimmed !== ''
  const rows = useMemo(
    () =>
      searching && search.state === 'done'
        ? visibleRows(buildSearchTree(search.result.matches))
        : visibleRows(state),
    [search, searching, state],
  )

  const openFile = (path: string) => {
    setOpened(path)
    open('preview', path)
  }

  // A folder in the results is shown where it lives: the search clears and
  // the tree opens down to it, with the focus on its row.
  const revealFolder = (path: string) => {
    setQuery('')
    tree.reveal(path)
    setFocusRequest((current) => ({ path, id: (current?.id ?? 0) + 1 }))
  }

  const onFieldKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && query !== '') {
      event.preventDefault()
      setQuery('')
    }
  }

  const status =
    search.state === 'done'
      ? searchStatus(search.result)
      : search.state === 'error'
        ? 'The search failed. Try again.'
        : 'Searching…'

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <span className={styles.path} title={workingDir}>
          {baseName(workingDir) || workingDir}
        </span>
        <button
          type="button"
          className={styles.tool}
          aria-label="Refresh the file tree"
          title="Refresh the file tree"
          onClick={() => void tree.refresh()}
        >
          <span aria-hidden="true">↻</span>
        </button>
      </div>
      <div className={styles.searchBar}>
        <input
          type="search"
          className={styles.searchInput}
          aria-label="Search files"
          placeholder="Search files"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onFieldKey}
        />
      </div>
      {searching ? <p className={styles.searchStatus}>{status}</p> : null}
      <div className={styles.body}>
        {searching && search.state !== 'done' ? null : (
          <FileTree
            rows={rows}
            label={searching ? 'Search results' : 'Workspace files'}
            selectedPath={opened}
            query={searching ? trimmed : ''}
            focusRequest={focusRequest}
            onToggle={searching ? revealFolder : tree.toggle}
            onOpen={openFile}
            onRetry={(path) => void tree.load(path)}
          />
        )}
      </div>
    </div>
  )
}
```

- [ ] **Step 6: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/right src/theme && npm run typecheck; cd ..`
Expected: every test passes; typecheck is quiet.

- [ ] **Step 7: Run the whole web suite, build and check the budget**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: every test passes; the five markers are lazy; first paint
under 600 KiB.

- [ ] **Step 8: Commit**

```bash
git add web/src/right/files web/src/theme/rightColors.test.ts web/THIRD_PARTY_NOTICES.md internal/web/dist
git commit -m "feat(web): search the working directory from the file tree"
```

---
## Task 10: The preview tab for Markdown, code and images

A preview tab reads its file through `readFile` and draws it by the
type the gateway set: an image through `ImagePreview` (an object URL of
the fetched blob as an `<img src>`, revoked when the blob changes or the
tab goes; an SVG is never markup), Markdown through the chat's own
`Markdown` renderer with a "Show source" toggle, and every other text
through `CodeBlock` with line numbers, Shiki highlighting under its
16 KiB cap (the existing lazy chunk) and a "Wrap lines" toggle. Text is
cut before it reaches a renderer: the first 512 KiB at a line break,
then the first 5,000 lines, with a note saying how much shows. The
header names the path, the size and a Reload button; a refusal shows its
fixed sentence (`readProblem`) with Try again. The scroll regions take
the focus (axe's `scrollable-region-focusable`); `CodeBlock`'s own `pre`
stops scrolling on its own inside them, so there is one region.

**Files:**
- Create: `web/src/right/preview/suffix.ts` (lifted)
- Create: `web/src/right/preview/kind.ts`, `web/src/right/preview/kind.test.ts`
- Create: `web/src/right/preview/PreviewTab.tsx`, `web/src/right/preview/PreviewTab.test.tsx`
- Create: `web/src/right/preview/CodePreview.tsx`, `web/src/right/preview/MarkdownPreview.tsx`
- Create: `web/src/right/preview/Preview.module.css` (lifted)
- Create: `web/src/right/preview/ImagePreview.tsx`, `web/src/right/preview/ImagePreview.module.css` (lifted),
  `web/src/right/preview/ImagePreview.test.tsx`
- Modify: `web/src/right/bodies.ts` (`preview`)
- Modify: `web/src/theme/rightColors.test.ts`
- Modify: `web/THIRD_PARTY_NOTICES.md`

**Interfaces:**
- Consumes: `RightApi.readFile`, `FileBody`, `readProblem`, `HttpError`
  (Task 4); `baseName` (Task 4); `TabBodyProps` (Task 7);
  `rightServices`, `fakeRightApi` (Tasks 7, 8); `Markdown`
  (`chat/markdown/Markdown.tsx`), `CodeBlock`
  (`chat/markdown/CodeBlock.tsx`), `languageForPath`
  (`chat/markdown/languages.ts`).
- Produces:
  - `preview/suffix.ts`: `function normalizeSuffix(extension: string): string`;
    `function documentFileName(path: string): string`;
    `function matchedSuffixLength(name: string, extensions: readonly string[]): number`.
  - `preview/kind.ts`: `const maxPreviewChars = 512 * 1024`,
    `const maxPreviewLines = 5000`; `type TextView = 'markdown' | 'code'`;
    `function textViewFor(path: string): TextView`;
    `interface ClippedText { text: string; clipped: 'size' | 'lines' | null }`;
    `function clipPreview(text: string): ClippedText`;
    `function formatSize(bytes: number): string`;
    `function clipNote(clipped: 'size' | 'lines', size: number): string`.
  - `preview/PreviewTab.tsx`: default export `PreviewTab(props: TabBodyProps)`.
  - `preview/CodePreview.tsx`: default export `CodePreview({ path, text, size })`.
  - `preview/MarkdownPreview.tsx`: default export `MarkdownPreview({ path, text, size })`.
  - `preview/ImagePreview.tsx`: `interface ImagePreviewProps { path: string; blob: Blob }`;
    default export `ImagePreview` (Task 11 grows it).

- [ ] **Step 1: Write the failing tests**

`web/src/right/preview/kind.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

import { clipNote, clipPreview, formatSize, maxPreviewChars, maxPreviewLines, textViewFor } from './kind'

describe('textViewFor', () => {
  it('renders Markdown by its suffix, without regard to case', () => {
    expect(textViewFor('docs/guide.md')).toBe('markdown')
    expect(textViewFor('NOTES.MARKDOWN')).toBe('markdown')
    expect(textViewFor('internal/parser.go')).toBe('code')
    expect(textViewFor('md')).toBe('code')
    expect(textViewFor('Makefile')).toBe('code')
  })
})

describe('clipPreview', () => {
  it('keeps a short text whole', () => {
    expect(clipPreview('a\nb\n')).toEqual({ text: 'a\nb\n', clipped: null })
    const exact = 'x\n'.repeat(maxPreviewLines)
    expect(clipPreview(exact)).toEqual({ text: exact, clipped: null })
  })

  it('cuts at the line cap', () => {
    const long = 'x\n'.repeat(maxPreviewLines + 10)
    const out = clipPreview(long)
    expect(out.clipped).toBe('lines')
    expect(out.text).toBe('x\n'.repeat(maxPreviewLines))
  })

  it('cuts at the size cap on a line break', () => {
    const line = `${'y'.repeat(1023)}\n`
    const big = line.repeat(maxPreviewChars / 1024 + 100)
    const out = clipPreview(big)
    expect(out.clipped).toBe('size')
    expect(out.text.length).toBeLessThanOrEqual(maxPreviewChars)
    expect(out.text.endsWith('\n')).toBe(true)
  })

  it('never splits a surrogate pair on a text with no line break', () => {
    // The leading letter puts every pair's first half on an odd index, so
    // the cap falls between the halves of one.
    const out = clipPreview(`a${'😀'.repeat(maxPreviewChars)}`)
    expect(out.clipped).toBe('size')
    expect(out.text.length).toBe(maxPreviewChars - 1)
    const last = out.text.charCodeAt(out.text.length - 1)
    expect(last >= 0xd800 && last <= 0xdbff).toBe(false)
  })
})

describe('sizes and notes', () => {
  it('words a size', () => {
    expect(formatSize(12)).toBe('12 B')
    expect(formatSize(3 * 1024 + 512)).toBe('3.5 KiB')
    expect(formatSize(2 * 1024 * 1024)).toBe('2.0 MiB')
  })

  it('says how much a cut preview shows', () => {
    expect(clipNote('lines', 10)).toBe('Showing the first 5,000 lines.')
    expect(clipNote('size', 2 * 1024 * 1024)).toBe('Showing the first 512 KiB of 2.0 MiB.')
  })
})
```

`web/src/right/preview/PreviewTab.test.tsx`:

```tsx
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../../api/http'
import type { FileBody } from '../api'
import { fakeRightApi, rightServices } from '../testing'
import PreviewTab from './PreviewTab'

function renderPreview(path: string, readFile: (path: string, signal?: AbortSignal) => Promise<FileBody>) {
  const services = rightServices(fakeRightApi({ readFile: vi.fn(readFile) }))
  const view = render(
    <PreviewTab tab={{ id: 't2', kind: 'preview', target: path }} sessionId="s1" services={services} open={vi.fn()} retarget={vi.fn()} />,
  )
  return { ...view, readFile: services.api.readFile as ReturnType<typeof vi.fn> }
}

const text = (value: string): FileBody => ({ kind: 'text', text: value, size: value.length })

describe('PreviewTab', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:preview')
    URL.revokeObjectURL = vi.fn()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('draws code with line numbers under a header naming the file', async () => {
    const { container } = renderPreview('internal/parser.go', async () => text('package parser\n\nfunc Parse() {}\n'))
    expect(screen.getByText('internal/parser.go')).toBeInTheDocument()
    expect(await screen.findByRole('group', { name: 'Contents of parser.go' })).toHaveTextContent('func Parse() {}')
    expect(screen.getByText('32 B')).toBeInTheDocument()
    // CodeBlock's gutter numbers are aria-hidden spans, counted from 1.
    const numbers = [...container.querySelectorAll('pre [aria-hidden="true"]')].map((node) => node.textContent)
    expect(numbers.slice(0, 3)).toEqual(['1', '2', '3'])
  })

  it('renders Markdown and shows its source on request', async () => {
    renderPreview('docs/guide.md', async () => text('# Guide\n\nOne **token** stream.\n'))
    expect(await screen.findByRole('heading', { name: 'Guide' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show source' }))
    expect(screen.getByRole('button', { name: 'Show source' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('group', { name: 'Source of guide.md' })).toHaveTextContent('# Guide')
  })

  it('draws HTML as text, never as markup', async () => {
    const page = '<img src="x" onerror="alert(1)"><script>alert(2)</script>\n'
    const { container } = renderPreview('page.html', async () => text(page))
    expect(await screen.findByRole('group', { name: 'Contents of page.html' })).toHaveTextContent('<script>alert(2)</script>')
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('img')).toBeNull()
  })

  it('wraps lines on request', async () => {
    const { container } = renderPreview('a.go', async () => text('package a\n'))
    await screen.findByRole('group', { name: 'Contents of a.go' })
    await userEvent.click(screen.getByRole('button', { name: 'Wrap lines' }))
    expect(screen.getByRole('button', { name: 'Wrap lines' })).toHaveAttribute('aria-pressed', 'true')
    expect(container.querySelector('[data-wrap="true"]')).not.toBeNull()
  })

  it('says how much of a long file shows', async () => {
    renderPreview('big.log', async () => text('line\n'.repeat(6000)))
    expect(await screen.findByText('Showing the first 5,000 lines.')).toBeInTheDocument()
  })

  it('words a refusal and tries again', async () => {
    const reads = vi
      .fn()
      .mockRejectedValueOnce(new HttpError(415, 'unsupported_type', 'server text'))
      .mockResolvedValueOnce(text('now text\n'))
    renderPreview('data.bin', reads)
    expect(await screen.findByText('This file is binary and has no preview.')).toBeInTheDocument()
    expect(screen.queryByText('server text')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('group', { name: 'Contents of data.bin' })).toHaveTextContent('now text')
  })

  it('reads the file again on Reload', async () => {
    const { readFile } = renderPreview('a.go', async () => text('package a\n'))
    await screen.findByRole('group', { name: 'Contents of a.go' })
    await userEvent.click(screen.getByRole('button', { name: 'Reload the file' }))
    expect(readFile).toHaveBeenCalledTimes(2)
  })

  it('aborts its read when it goes', () => {
    let signal: AbortSignal | undefined
    const { unmount } = renderPreview('a.go', (_path, given) => {
      signal = given
      return new Promise(() => undefined)
    })
    unmount()
    expect(signal?.aborted).toBe(true)
  })

  it('draws an image from its blob', async () => {
    const blob = new Blob(['<svg/>'], { type: 'image/svg+xml' })
    renderPreview('assets/logo.svg', async () => ({ kind: 'image', type: 'image/svg+xml', blob, size: 6 }))
    expect(await screen.findByRole('img', { name: 'logo.svg' })).toHaveAttribute('src', 'blob:preview')
  })
})
```

`web/src/right/preview/ImagePreview.test.tsx`:

```tsx
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ImagePreview from './ImagePreview'

describe('ImagePreview', () => {
  let created: string[]
  let revoked: string[]

  beforeEach(() => {
    created = []
    revoked = []
    let count = 0
    URL.createObjectURL = vi.fn(() => {
      count++
      const url = `blob:image-${count}`
      created.push(url)
      return url
    })
    URL.revokeObjectURL = vi.fn((url: string) => {
      revoked.push(url)
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('draws the blob through an object URL it revokes when it goes', () => {
    const blob = new Blob(['png'], { type: 'image/png' })
    const { unmount } = render(<ImagePreview path="assets/logo.png" blob={blob} />)
    const image = screen.getByRole('img', { name: 'logo.png' })
    expect(image).toHaveAttribute('src', created[0])
    expect(screen.getByRole('group', { name: 'Image logo.png' })).toHaveAttribute('tabindex', '0')
    unmount()
    expect(revoked).toEqual(created)
  })

  it('revokes the old URL when the blob changes', () => {
    const { rerender } = render(<ImagePreview path="a.png" blob={new Blob(['1'], { type: 'image/png' })} />)
    rerender(<ImagePreview path="a.png" blob={new Blob(['2'], { type: 'image/png' })} />)
    expect(revoked).toEqual([created[0]])
    expect(screen.getByRole('img', { name: 'a.png' })).toHaveAttribute('src', created[1])
  })

  it('never puts an SVG into the page as markup', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>document.title="pwned"</script></svg>'
    const title = document.title
    const { container } = render(<ImagePreview path="logo.svg" blob={new Blob([svg], { type: 'image/svg+xml' })} />)
    expect(container.querySelector('svg')).toBeNull()
    expect(container.querySelector('script')).toBeNull()
    expect(container.textContent).not.toContain('pwned')
    expect(document.title).toBe(title)
    expect(screen.getByRole('img', { name: 'logo.svg' }).tagName).toBe('IMG')
  })

  it('says so when the image cannot be drawn', () => {
    render(<ImagePreview path="broken.png" blob={new Blob(['x'], { type: 'image/png' })} />)
    fireEvent.error(screen.getByRole('img', { name: 'broken.png' }))
    expect(screen.getByText('The image could not be drawn.')).toBeInTheDocument()
  })
})
```

In `web/src/theme/rightColors.test.ts`, add the imports and the two
sheets:

```ts
import imageCss from '../right/preview/ImagePreview.module.css?raw'
import previewCss from '../right/preview/Preview.module.css?raw'
```

```ts
pinned('the preview', previewCss, [
  ['preview-path-fg', 'preview-surface'],
  ['preview-meta-fg', 'preview-surface'],
  ['preview-status-fg', 'preview-surface'],
  ['preview-tool-fg', 'preview-surface'],
  ['preview-tool-fg', 'preview-tool-hover-bg'],
  ['preview-toggle-fg', 'preview-surface'],
  ['preview-toggle-fg', 'preview-toggle-on-bg'],
])

pinned('the image preview', imageCss, [['image-status-fg', 'image-surface']])
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/right/preview src/theme/rightColors.test.ts; cd ..`
Expected: FAIL with `Failed to resolve import "./kind"`,
`"./PreviewTab"`, `"./ImagePreview"` and the two `?raw` sheets.

- [ ] **Step 3: Lift the suffix rules and write the text rules**

`web/src/right/preview/suffix.ts`:

```ts
// Adapted from DeepSeek Harness
// packages/client/ui-sidebar-documentpreview/src/client/document/suffix.ts
// at 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT; see
// web/THIRD_PARTY_NOTICES.md). Kept as it was: the suffix normalization,
// the lowercased last path segment, and the longest declared suffix.
// Changed: the JSDoc became line comments.

// normalizeSuffix lowercases a declared suffix and drops a leading dot.
export function normalizeSuffix(extension: string): string {
  return extension.toLowerCase().replace(/^\./u, '')
}

// documentFileName is the lowercased last segment of a path; `\` counts
// as a separator.
export function documentFileName(path: string): string {
  const normalized = path.replaceAll('\\', '/').toLowerCase()
  return normalized.slice(normalized.lastIndexOf('/') + 1)
}

// matchedSuffixLength is the length of the longest declared suffix that
// ends name, or 0 when none does; compound suffixes such as tar.gz work.
export function matchedSuffixLength(name: string, extensions: readonly string[]): number {
  return Math.max(
    0,
    ...extensions
      .map(normalizeSuffix)
      .filter((extension) => name.endsWith(`.${extension}`))
      .map((extension) => extension.length),
  )
}
```

`web/src/right/preview/kind.ts`:

```ts
import { documentFileName, matchedSuffixLength } from './suffix'

// maxPreviewChars and maxPreviewLines bound what a preview hands a
// renderer: a 32 MiB log would stall the tab, and a reader needs the head.
export const maxPreviewChars = 512 * 1024
export const maxPreviewLines = 5000

export type TextView = 'markdown' | 'code'

const markdownSuffixes = ['md', 'markdown', 'mdown', 'mkd']

export function textViewFor(path: string): TextView {
  return matchedSuffixLength(documentFileName(path), markdownSuffixes) > 0 ? 'markdown' : 'code'
}

export interface ClippedText {
  text: string
  clipped: 'size' | 'lines' | null
}

// clipPreview keeps the first maxPreviewChars, cut at the last line break
// before them (or before a surrogate pair's second half when there is no
// break), then the first maxPreviewLines lines.
export function clipPreview(text: string): ClippedText {
  let out = text
  let clipped: ClippedText['clipped'] = null
  if (out.length > maxPreviewChars) {
    const lastBreak = out.lastIndexOf('\n', maxPreviewChars - 1)
    let cut = lastBreak > 0 ? lastBreak + 1 : maxPreviewChars
    const code = out.charCodeAt(cut - 1)
    if (lastBreak <= 0 && code >= 0xd800 && code <= 0xdbff) {
      cut--
    }
    out = out.slice(0, cut)
    clipped = 'size'
  }
  let breaks = 0
  for (let index = out.indexOf('\n'); index !== -1; index = out.indexOf('\n', index + 1)) {
    breaks++
    if (breaks === maxPreviewLines) {
      if (index + 1 < out.length) {
        out = out.slice(0, index + 1)
        clipped = 'lines'
      }
      break
    }
  }
  return { text: out, clipped }
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

// clipNote says how much of a cut preview shows. The cap is spelled as a
// whole number: formatSize would read it as 512.0 KiB.
export function clipNote(clipped: 'size' | 'lines', size: number): string {
  if (clipped === 'lines') {
    return `Showing the first ${maxPreviewLines.toLocaleString('en-US')} lines.`
  }
  return `Showing the first ${maxPreviewChars / 1024} KiB of ${formatSize(size)}.`
}
```

- [ ] **Step 4: Write the views**

`web/src/right/preview/Preview.module.css`:

```css
/* Adapted from DeepSeek Harness
 * packages/client/ui-sidebar-documentpreview/src/client/code/CodeBody.module.css
 * at 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT; see
 * web/THIRD_PARTY_NOTICES.md). Kept: a renderer that fills the pane, the
 * code on the pane's own ground with 16px around it, one scrollport whose
 * scrollbar starts below the banner, pre by default and pre-wrap with
 * anywhere breaks when wrapping. Changed: Crush's CodeBlock draws the code
 * (its card, gutter and copy button), so the rules reach into it through
 * element selectors; a header with the path, the size and Reload, a
 * status line and a toolbar were added; the inks are local properties
 * pinned by theme/rightColors.test.ts. */
.preview {
  --preview-surface: var(--dsw-alias-bg-base);
  --preview-path-fg: var(--dsw-alias-label-secondary);
  --preview-meta-fg: var(--dsw-alias-label-tertiary);
  --preview-status-fg: var(--dsw-alias-label-secondary);
  --preview-tool-fg: var(--dsw-alias-label-secondary);
  --preview-tool-hover-bg: var(--dsw-alias-markdown-tag);
  --preview-toggle-fg: var(--dsw-alias-label-primary);
  --preview-toggle-on-bg: var(--dsw-alias-markdown-tag);
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  background: var(--preview-surface);
}

.header {
  display: flex;
  flex: none;
  gap: 8px;
  align-items: center;
  box-sizing: border-box;
  height: 38px;
  padding: 0 6px 0 16px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l3);
}

.path {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--preview-path-fg);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.meta {
  flex: none;
  color: var(--preview-meta-fg);
  font-family: var(--ds-font-family-code);
  font-size: 12px;
}

.tool {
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
  color: var(--preview-tool-fg);
  font: inherit;
  font-size: 15px;
  cursor: pointer;
}

@media (hover: hover) {
  .tool:hover {
    background: var(--preview-tool-hover-bg);
  }
}

.status {
  display: flex;
  gap: 12px;
  align-items: center;
  margin: 0;
  padding: 16px;
  color: var(--preview-status-fg);
  font-size: 13px;
}

.statusText {
  margin: 0;
}

.retry,
.toggle {
  padding: 2px 8px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--preview-toggle-fg);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.toggle[aria-pressed='true'] {
  background: var(--preview-toggle-on-bg);
}

.tool:focus-visible,
.retry:focus-visible,
.toggle:focus-visible,
.scroll:focus-visible,
.document:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: -2px;
}

.code {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
}

.toolbar {
  display: flex;
  flex: none;
  gap: 6px;
  padding: 6px 10px 0;
}

.note {
  margin: 0;
  padding: 6px 16px 0;
  color: var(--preview-meta-fg);
  font-size: 12px;
}

/* One scroll region: CodeBlock's card grows to its content and its own
 * pre stops scrolling, so the region that scrolls is this focusable one. */
.scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 0 10px 16px;
}

.scroll > div {
  box-sizing: border-box;
  width: max-content;
  min-width: 100%;
  overflow: visible;
}

.scroll pre {
  overflow: visible;
}

.code[data-wrap='true'] .scroll > div {
  width: auto;
}

.code[data-wrap='true'] .scroll pre > code > span {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.document {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 4px 16px 16px;
}
```

`web/src/right/preview/CodePreview.tsx`:

```tsx
import { useMemo, useState } from 'react'

import CodeBlock from '../../chat/markdown/CodeBlock'
import { languageForPath } from '../../chat/markdown/languages'
import { baseName } from '../paths'
import { clipNote, clipPreview } from './kind'
import styles from './Preview.module.css'

export interface CodePreviewProps {
  path: string
  text: string
  size: number
}

// CodePreview draws text as code: line numbers, the lazy highlighter
// under its own cap, and a wrap toggle.
export default function CodePreview({ path, text, size }: CodePreviewProps) {
  const clipped = useMemo(() => clipPreview(text), [text])
  const [wrap, setWrap] = useState(false)
  return (
    <div className={styles.code} data-wrap={wrap ? 'true' : 'false'}>
      <div className={styles.toolbar}>
        <button type="button" className={styles.toggle} aria-pressed={wrap} onClick={() => setWrap((value) => !value)}>
          Wrap lines
        </button>
      </div>
      {clipped.clipped !== null ? <p className={styles.note}>{clipNote(clipped.clipped, size)}</p> : null}
      <div className={styles.scroll} role="group" aria-label={`Contents of ${baseName(path)}`} tabIndex={0}>
        <CodeBlock code={clipped.text} language={languageForPath(path)} lineNumbers />
      </div>
    </div>
  )
}
```

`web/src/right/preview/MarkdownPreview.tsx`:

```tsx
import { useMemo, useState } from 'react'

import CodeBlock from '../../chat/markdown/CodeBlock'
import Markdown from '../../chat/markdown/Markdown'
import { baseName } from '../paths'
import { clipNote, clipPreview } from './kind'
import styles from './Preview.module.css'

export interface MarkdownPreviewProps {
  path: string
  text: string
  size: number
}

// MarkdownPreview renders a document with the chat's own renderer, which
// draws no HTML string and turns remote images into links, and shows the
// source on request.
export default function MarkdownPreview({ path, text, size }: MarkdownPreviewProps) {
  const clipped = useMemo(() => clipPreview(text), [text])
  const [source, setSource] = useState(false)
  const name = baseName(path)
  return (
    <div className={styles.code} data-wrap="false">
      <div className={styles.toolbar}>
        <button type="button" className={styles.toggle} aria-pressed={source} onClick={() => setSource((value) => !value)}>
          Show source
        </button>
      </div>
      {clipped.clipped !== null ? <p className={styles.note}>{clipNote(clipped.clipped, size)}</p> : null}
      {source ? (
        <div className={styles.scroll} role="group" aria-label={`Source of ${name}`} tabIndex={0}>
          <CodeBlock code={clipped.text} language="markdown" lineNumbers />
        </div>
      ) : (
        <div className={styles.document} role="group" aria-label={`Rendered ${name}`} tabIndex={0}>
          <Markdown source={clipped.text} />
        </div>
      )}
    </div>
  )
}
```

`web/src/right/preview/ImagePreview.module.css`:

```css
/* Adapted from DeepSeek Harness
 * packages/client/ui-sidebar-documentpreview/src/client/image/ImageBody.module.css
 * at 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT; see
 * web/THIRD_PARTY_NOTICES.md). Kept: a frame that follows the
 * scroller's width with 12px around the image, the image centred by auto
 * margins, shrunk to the pane at its aspect ratio when wider and kept at
 * its own size when smaller, the md radius, and the status line.
 * Changed: the scrollport is this sheet's own focusable region; the
 * status ink is a local property pinned by theme/rightColors.test.ts. */
.scrollport {
  --image-surface: var(--dsw-alias-bg-base);
  --image-status-fg: var(--dsw-alias-label-secondary);
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  background: var(--image-surface);
}

.scrollport:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: -2px;
}

.frame {
  display: flex;
  box-sizing: border-box;
  width: 100%;
  min-width: 100%;
  height: max-content;
  min-height: 100%;
  padding: 12px;
}

.image {
  display: block;
  flex: none;
  max-width: 100%;
  height: auto;
  margin: auto;
  border-radius: var(--dsw-radius-md);
  user-select: none;
}

.status {
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: 100%;
  margin: 0;
  padding: 10px;
  color: var(--image-status-fg);
  font-size: 13px;
  line-height: 1.5;
}
```

`web/src/right/preview/ImagePreview.tsx`:

```tsx
import { useEffect, useState } from 'react'

import { baseName } from '../paths'
import styles from './ImagePreview.module.css'

export interface ImagePreviewProps {
  path: string
  blob: Blob
}

// ImagePreview draws an image the gateway vouched for from its fetched
// bytes: an <img src> cannot send the bearer token, so the bytes arrive
// first and an object URL points at them. The URL is revoked when the
// blob changes or the preview goes. An SVG is only ever an image source,
// where no script of it runs.
export default function ImagePreview({ path, blob }: ImagePreviewProps) {
  const [url, setUrl] = useState<string | null>(null)
  const [broken, setBroken] = useState(false)
  const name = baseName(path)

  useEffect(() => {
    const next = URL.createObjectURL(blob)
    setUrl(next)
    setBroken(false)
    return () => URL.revokeObjectURL(next)
  }, [blob])

  return (
    <div
      className={styles.scrollport}
      role="group"
      aria-label={`Image ${name}`}
      tabIndex={0}
      data-document-zoom-scrollport=""
    >
      <div className={styles.frame}>
        {broken ? (
          <p className={styles.status}>The image could not be drawn.</p>
        ) : url === null ? null : (
          <img className={styles.image} src={url} alt={name} draggable={false} onError={() => setBroken(true)} />
        )}
      </div>
    </div>
  )
}
```

`web/src/right/preview/PreviewTab.tsx`:

```tsx
import { useEffect, useState } from 'react'

import { readProblem, type FileBody } from '../api'
import type { TabBodyProps } from '../bodies'
import CodePreview from './CodePreview'
import ImagePreview from './ImagePreview'
import { formatSize, textViewFor } from './kind'
import MarkdownPreview from './MarkdownPreview'
import styles from './Preview.module.css'

type ReadState = { state: 'loading' } | { state: 'ready'; body: FileBody } | { state: 'error'; message: string }

function PreviewBody({ path, body }: { path: string; body: FileBody }) {
  if (body.kind === 'image') {
    return <ImagePreview path={path} blob={body.blob} />
  }
  if (textViewFor(path) === 'markdown') {
    return <MarkdownPreview path={path} text={body.text} size={body.size} />
  }
  return <CodePreview path={path} text={body.text} size={body.size} />
}

// PreviewTab reads one file of the working directory and draws it by the
// type the gateway set. The read is aborted when the tab goes or reads
// again.
export default function PreviewTab({ tab, services }: TabBodyProps) {
  const path = tab.target
  const [attempt, setAttempt] = useState(0)
  const [read, setRead] = useState<ReadState>({ state: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    setRead({ state: 'loading' })
    services.api.readFile(path, controller.signal).then(
      (body) => {
        if (!controller.signal.aborted) {
          setRead({ state: 'ready', body })
        }
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) {
          setRead({ state: 'error', message: readProblem(cause) })
        }
      },
    )
    return () => controller.abort()
  }, [attempt, path, services.api])

  const again = () => setAttempt((count) => count + 1)
  return (
    <div className={styles.preview}>
      <div className={styles.header}>
        <span className={styles.path} title={path}>
          {path}
        </span>
        {read.state === 'ready' ? <span className={styles.meta}>{formatSize(read.body.size)}</span> : null}
        <button type="button" className={styles.tool} aria-label="Reload the file" title="Reload the file" onClick={again}>
          <span aria-hidden="true">↻</span>
        </button>
      </div>
      {read.state === 'loading' ? <p className={styles.status}>Loading…</p> : null}
      {read.state === 'error' ? (
        <div className={styles.status}>
          <p className={styles.statusText}>{read.message}</p>
          <button type="button" className={styles.retry} onClick={again}>
            Try again
          </button>
        </div>
      ) : null}
      {read.state === 'ready' ? <PreviewBody path={path} body={read.body} /> : null}
    </div>
  )
}
```

- [ ] **Step 5: Register the body and the notices**

In `web/src/right/bodies.ts`:

```ts
import FilesTab from './files/FilesTab'
import PreviewTab from './preview/PreviewTab'
```

```ts
export const tabBodies: TabBodies = { files: FilesTab, preview: PreviewTab }
```

In `web/THIRD_PARTY_NOTICES.md`, add after the `searchTree.ts` entry:

```markdown
- `web/src/right/preview/suffix.ts`
  (`packages/client/ui-sidebar-documentpreview/src/client/document/suffix.ts`).
- `web/src/right/preview/Preview.module.css`
  (`packages/client/ui-sidebar-documentpreview/src/client/code/CodeBody.module.css`).
- `web/src/right/preview/ImagePreview.module.css`
  (`packages/client/ui-sidebar-documentpreview/src/client/image/ImageBody.module.css`).
```

- [ ] **Step 6: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/right src/theme && npm run typecheck; cd ..`
Expected: every test passes; typecheck is quiet.

- [ ] **Step 7: Run the whole web suite, build and check the budget**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: every test passes; `Shiki: lazy` and `Right panel: lazy`
still print (the preview reaches Shiki only through `useHighlight`'s
dynamic import); first paint under 600 KiB.

- [ ] **Step 8: Commit**

```bash
git add web/src/right web/src/theme/rightColors.test.ts web/THIRD_PARTY_NOTICES.md internal/web/dist
git commit -m "feat(web): preview Markdown, code and images in the side panel"
```

---
## Task 11: Image zoom and pan

DSH's image body fits a wide image to the pane and lets a person see it
at its own size and drag it around. The preview gains an "Actual size"
toggle (`aria-pressed`): fitted by default, at its natural size when
pressed, where DSH's `bindImagePan` (lifted as is, apart from comments)
binds mouse panning to the scrollport while the image overflows it and
leaves a contained image draggable. The scrollport stays the focusable
region, so a keyboard user scrolls it with the arrow keys.

**Files:**
- Create: `web/src/right/preview/pan.ts` (lifted), `web/src/right/preview/pan.test.ts`
- Modify: `web/src/right/preview/ImagePreview.tsx`,
  `web/src/right/preview/ImagePreview.module.css`,
  `web/src/right/preview/ImagePreview.test.tsx`
- Modify: `web/THIRD_PARTY_NOTICES.md`

**Interfaces:**
- Consumes: `ImagePreview`, `ImagePreviewProps` (Task 10); the
  `setPointerCapture` stubs in `web/src/test/setup.ts`.
- Produces: `preview/pan.ts`: `function bindImagePan(image: HTMLImageElement): () => void`;
  the toggle button named "Actual size".

- [ ] **Step 1: Write the failing tests**

`web/src/right/preview/pan.test.ts`:

```ts
import { afterEach, describe, expect, it } from 'vitest'

import { bindImagePan } from './pan'

// pointer builds a mouse pointer event: jsdom's MouseEvent carries no
// pointerType or pointerId, which the pan reads.
function pointer(type: string, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init })
  Object.defineProperties(event, { pointerType: { value: 'mouse' }, pointerId: { value: 1 } })
  return event
}

// scrollport builds a scroller of the given content and box sizes, with
// writable scroll offsets.
function scrollport(content: [number, number], box: [number, number]): { port: HTMLElement; image: HTMLImageElement } {
  const port = document.createElement('div')
  port.setAttribute('data-document-zoom-scrollport', '')
  const image = document.createElement('img')
  port.append(image)
  document.body.append(port)
  Object.defineProperties(port, {
    scrollWidth: { configurable: true, value: content[0] },
    scrollHeight: { configurable: true, value: content[1] },
    clientWidth: { configurable: true, value: box[0] },
    clientHeight: { configurable: true, value: box[1] },
    scrollLeft: { configurable: true, writable: true, value: 0 },
    scrollTop: { configurable: true, writable: true, value: 0 },
  })
  return { port, image }
}

describe('bindImagePan', () => {
  afterEach(() => {
    document.body.replaceChildren()
  })

  it('pans an overflowing image with the mouse and settles after', () => {
    const { port, image } = scrollport([1000, 800], [400, 300])
    const release = bindImagePan(image)
    expect(image.dataset.pan).toBe('available')
    expect(image.draggable).toBe(false)
    image.dispatchEvent(pointer('pointerdown', { button: 0, buttons: 1, clientX: 300, clientY: 200 }))
    expect(image.dataset.pan).toBe('active')
    image.dispatchEvent(pointer('pointermove', { buttons: 1, clientX: 250, clientY: 150 }))
    expect(port.scrollLeft).toBe(50)
    expect(port.scrollTop).toBe(50)
    image.dispatchEvent(pointer('pointerup'))
    expect(image.dataset.pan).toBe('available')
    release()
  })

  it('leaves a contained image draggable', () => {
    const { image } = scrollport([400, 300], [400, 300])
    const release = bindImagePan(image)
    expect(image.dataset.pan).toBe('none')
    expect(image.draggable).toBe(true)
    release()
  })

  it('needs a scrollport', () => {
    expect(() => bindImagePan(document.createElement('img'))).toThrow('Image panning requires a document zoom scrollport')
  })
})
```

Add to `web/src/right/preview/ImagePreview.test.tsx` (import `userEvent`
from `@testing-library/user-event` at the top):

```tsx
  it('fits the image by default and shows it at its own size on request', async () => {
    render(<ImagePreview path="wide.png" blob={new Blob(['x'], { type: 'image/png' })} />)
    const toggle = screen.getByRole('button', { name: 'Actual size' })
    const image = screen.getByRole('img', { name: 'wide.png' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(image.dataset.fit).toBe('true')
    expect(image.hasAttribute('data-pan')).toBe(false)
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(image.dataset.fit).toBe('false')
    expect(image.dataset.pan, 'the pan is bound at actual size').toBe('none')
  })
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/right/preview; cd ..`
Expected: FAIL with `Failed to resolve import "./pan"` and no button
named "Actual size".

- [ ] **Step 3: Lift the pan**

`web/src/right/preview/pan.ts`:

```ts
// Adapted from DeepSeek Harness
// packages/client/ui-sidebar-documentpreview/src/client/image/pan.ts at
// 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT; see
// web/THIRD_PARTY_NOTICES.md). Kept as it was: mouse panning of an
// image that overflows its scrollport, pointer capture for the drag, a
// contained image left draggable, and the cleanup. Changed: the JSDoc
// became line comments.

// bindImagePan binds panning to the image's existing scrollport without
// changing zoom or replacing the image, and answers the cleanup that
// releases observation, pointer capture and the window listeners.
export function bindImagePan(image: HTMLImageElement): () => void {
  const scrollport = image.closest<HTMLElement>('[data-document-zoom-scrollport]')
  if (scrollport === null) {
    throw new Error('Image panning requires a document zoom scrollport')
  }
  let pointer: { id: number; x: number; y: number; pan: boolean } | undefined
  const overflowing = (): boolean =>
    scrollport.scrollWidth > scrollport.clientWidth || scrollport.scrollHeight > scrollport.clientHeight
  const measure = (): void => {
    if (pointer !== undefined) {
      return
    }
    const pan = overflowing()
    image.dataset.pan = pan ? 'available' : 'none'
    image.draggable = !pan
  }
  const finish = (): void => {
    const previous = pointer
    pointer = undefined
    if (previous !== undefined && image.hasPointerCapture(previous.id)) {
      image.releasePointerCapture(previous.id)
    }
    measure()
  }
  const down = (event: PointerEvent): void => {
    if (event.button !== 0 || event.pointerType !== 'mouse') {
      return
    }
    measure()
    const pan = overflowing()
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, pan }
    if (!pan) {
      return
    }
    event.preventDefault()
    image.dataset.pan = 'active'
    image.setPointerCapture(event.pointerId)
  }
  const move = (event: PointerEvent): void => {
    if (pointer === undefined || !pointer.pan || event.pointerId !== pointer.id) {
      return
    }
    if (event.buttons !== 1) {
      finish()
      return
    }
    event.preventDefault()
    scrollport.scrollLeft = Math.max(
      0,
      Math.min(scrollport.scrollWidth - scrollport.clientWidth, scrollport.scrollLeft + pointer.x - event.clientX),
    )
    scrollport.scrollTop = Math.max(
      0,
      Math.min(scrollport.scrollHeight - scrollport.clientHeight, scrollport.scrollTop + pointer.y - event.clientY),
    )
    pointer.x = event.clientX
    pointer.y = event.clientY
  }
  const up = (event: PointerEvent): void => {
    if (event.pointerId === pointer?.id) {
      finish()
    }
  }
  const drag = (event: DragEvent): void => {
    if (pointer?.pan ?? overflowing()) {
      event.preventDefault()
    } else {
      finish()
    }
  }
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
  observer?.observe(image)
  observer?.observe(scrollport)
  image.addEventListener('load', measure)
  image.addEventListener('pointerenter', measure)
  image.addEventListener('pointerdown', down)
  image.addEventListener('pointermove', move)
  image.addEventListener('pointerup', up)
  image.addEventListener('pointercancel', up)
  image.addEventListener('lostpointercapture', finish)
  image.addEventListener('dragstart', drag)
  image.addEventListener('dragend', finish)
  window.addEventListener('pointerup', up)
  window.addEventListener('blur', finish)
  measure()
  return () => {
    observer?.disconnect()
    image.removeEventListener('load', measure)
    image.removeEventListener('pointerenter', measure)
    image.removeEventListener('pointerdown', down)
    image.removeEventListener('pointermove', move)
    image.removeEventListener('pointerup', up)
    image.removeEventListener('pointercancel', up)
    image.removeEventListener('lostpointercapture', finish)
    image.removeEventListener('dragstart', drag)
    image.removeEventListener('dragend', finish)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('blur', finish)
    finish()
  }
}
```

- [ ] **Step 4: Give the preview its zoom**

In `web/src/right/preview/ImagePreview.module.css`, add after `.image`:

```css
/* At its own size the image keeps its intrinsic width and the scrollport
 * scrolls; the pan marks whether a drag moves it. */
.image[data-fit='false'] {
  max-width: none;
}

.image[data-pan='available'] {
  cursor: grab;
}

.image[data-pan='active'] {
  cursor: grabbing;
}

.toolbar {
  display: flex;
  flex: none;
  padding: 6px 10px 0;
  background: var(--dsw-alias-bg-base);
}

.toggle {
  --image-toggle-fg: var(--dsw-alias-label-primary);
  --image-toggle-on-bg: var(--dsw-alias-markdown-tag);
  padding: 2px 8px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--image-toggle-fg);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.toggle[aria-pressed='true'] {
  background: var(--image-toggle-on-bg);
}

.toggle:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: -2px;
}

.view {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
}
```

and in `web/src/theme/rightColors.test.ts` extend the image pairs:

```ts
pinned('the image preview', imageCss, [
  ['image-status-fg', 'image-surface'],
  ['image-toggle-fg', 'image-surface'],
  ['image-toggle-fg', 'image-toggle-on-bg'],
])
```

(`vars` reads every block's custom properties into the one light map,
so the toggle's locals sit beside the scrollport's.)

Replace `web/src/right/preview/ImagePreview.tsx` with:

```tsx
import { useEffect, useRef, useState } from 'react'

import { baseName } from '../paths'
import { bindImagePan } from './pan'
import styles from './ImagePreview.module.css'

export interface ImagePreviewProps {
  path: string
  blob: Blob
}

// ImagePreview draws an image the gateway vouched for from its fetched
// bytes: an <img src> cannot send the bearer token, so the bytes arrive
// first and an object URL points at them. The URL is revoked when the
// blob changes or the preview goes. An SVG is only ever an image source,
// where no script of it runs. The image fits the pane until the person
// asks for its own size, where a mouse drag pans it.
export default function ImagePreview({ path, blob }: ImagePreviewProps) {
  const [url, setUrl] = useState<string | null>(null)
  const [broken, setBroken] = useState(false)
  const [actual, setActual] = useState(false)
  const image = useRef<HTMLImageElement>(null)
  const name = baseName(path)

  useEffect(() => {
    const next = URL.createObjectURL(blob)
    setUrl(next)
    setBroken(false)
    return () => URL.revokeObjectURL(next)
  }, [blob])

  useEffect(() => {
    const element = image.current
    if (!actual || element === null) {
      return
    }
    return bindImagePan(element)
  }, [actual, url, broken])

  return (
    <div className={styles.view}>
      <div className={styles.toolbar}>
        <button type="button" className={styles.toggle} aria-pressed={actual} onClick={() => setActual((value) => !value)}>
          Actual size
        </button>
      </div>
      <div
        className={styles.scrollport}
        role="group"
        aria-label={`Image ${name}`}
        tabIndex={0}
        data-document-zoom-scrollport=""
      >
        <div className={styles.frame}>
          {broken ? (
            <p className={styles.status}>The image could not be drawn.</p>
          ) : url === null ? null : (
            <img
              ref={image}
              className={styles.image}
              src={url}
              alt={name}
              draggable={false}
              data-fit={actual ? 'false' : 'true'}
              onError={() => setBroken(true)}
            />
          )}
        </div>
      </div>
    </div>
  )
}
```

The fitted image never binds the pan, so `data-pan` stays off it; the
pan's cleanup leaves the last mark it set, which the fitted rule
ignores (it only styles the cursor).

In `web/THIRD_PARTY_NOTICES.md`, add after the `ImagePreview.module.css`
entry:

```markdown
- `web/src/right/preview/pan.ts`
  (`packages/client/ui-sidebar-documentpreview/src/client/image/pan.ts`).
```

- [ ] **Step 5: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/right src/theme && npm run typecheck; cd ..`
Expected: every test passes; typecheck is quiet.

- [ ] **Step 6: Run the whole web suite, build and check the budget**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: every test passes; the five markers are lazy.

- [ ] **Step 7: Commit**

```bash
git add web/src/right/preview web/src/theme/rightColors.test.ts web/THIRD_PARTY_NOTICES.md internal/web/dist
git commit -m "feat(web): zoom and pan image previews"
```

---
## Task 12: The review tab

The review tab is DSH's `ReviewTab` mapped onto Crush's history: one
tab per layout listing the files the session and its subagents changed
(`GET /api/sessions/{sid}/files`, newest first, the counts the TUI
sidebar shows), a native `<select>` choosing the file (the tab's target
is its history path), and the diff from the file's first version to its
latest (`/files/diff`) drawn by the chat's `DiffView` in a new whole
mode: no 40-line clip, no 480 px cap, at most 5,000 lines with a note,
and a Wrap toggle. The list is read again whenever the store's
`filesRevision` for the session moves (Task 4), and the diff whenever
the selected file's version count or time does. "Open" previews the
file when it is inside the working directory and is `aria-disabled`
with the reason otherwise. The counts reuse `DiffView`'s AA mixes,
because the light success and error tokens are below AA on white.

**Files:**
- Create: `web/src/right/review/ReviewTab.tsx`, `web/src/right/review/ReviewTab.module.css` (lifted),
  `web/src/right/review/ReviewTab.test.tsx`
- Modify: `web/src/tools/DiffView.tsx` (`whole`, `wrap`),
  `web/src/tools/DiffView.module.css`, `web/src/tools/DiffView.test.tsx`
- Modify: `web/src/right/bodies.ts` (`review`)
- Modify: `web/src/theme/rightColors.test.ts`
- Modify: `web/THIRD_PARTY_NOTICES.md`

**Interfaces:**
- Consumes: `RightApi.sessionFiles`, `RightApi.fileDiff`, `FileSummary`,
  `FileDiff` (Task 4); `workspaceRelative`, `baseName` (Task 4);
  `SessionData.filesRevision` (Task 4); `TabBodyProps` (Task 7);
  `DiffView`, `DiffLine`, `diffFromPatch` (`tools/`).
- Produces:
  - `DiffViewProps.whole?: boolean`, `DiffViewProps.wrap?: boolean`
    (the `pre` carries `data-wrap="true"` when wrapping).
  - `review/ReviewTab.tsx`: `const maxReviewLines = 5000`;
    `function fileLabel(file: FileSummary, workingDir: string): string`;
    default export `ReviewTab(props: TabBodyProps)`.
  - Accessible names: the select "Changed file", the buttons "Wrap
    lines" (`aria-pressed`) and "Open <name>".

- [ ] **Step 1: Write the failing tests**

Add to `web/src/tools/DiffView.test.tsx`:

```tsx
  it('draws every line it is given in whole mode, and wraps on request', () => {
    const lines = Array.from({ length: 60 }, (_, index) => ({
      kind: 'add' as const,
      text: `line ${index}`,
      oldNumber: null,
      newNumber: index + 1,
    }))
    const { container, rerender } = render(<DiffView lines={lines} whole />)
    expect(container.querySelectorAll('[data-kind="add"]')).toHaveLength(60)
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull()
    expect(container.querySelector('pre')?.hasAttribute('data-wrap')).toBe(false)
    rerender(<DiffView lines={lines} whole wrap />)
    expect(container.querySelector('pre')?.getAttribute('data-wrap')).toBe('true')
  })
```

(import `screen` beside `render` if the file does not already).

`web/src/right/review/ReviewTab.test.tsx`:

```tsx
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import type { FileDiff, FileSummary, RightApi } from '../api'
import { fakeRightApi, rightServices } from '../testing'
import ReviewTab, { fileLabel } from './ReviewTab'

const summaries: FileSummary[] = [
  { path: '/repo/internal/parser.go', versions: 2, additions: 1, removals: 1, updated_at: 20 },
  { path: '/repo/docs/guide.md', versions: 2, additions: 3, removals: 0, updated_at: 10 },
  { path: '/elsewhere/notes.md', versions: 1, additions: 0, removals: 0, updated_at: 5, stats_unknown: true },
]

const unified = [
  '--- a/internal/parser.go',
  '+++ b/internal/parser.go',
  '@@ -1,3 +1,3 @@',
  ' package parser',
  ' ',
  '-func Parse() {}',
  '+func Parse() error { return nil }',
  '',
].join('\n')

function diffOf(path: string, overrides: Partial<FileDiff> = {}): FileDiff {
  return { path, from: 0, to: 1, old: '', new: '', unified, language: 'go', truncated: false, ...overrides }
}

function renderReview(target = '', overrides: Partial<RightApi> = {}) {
  const api = fakeRightApi({
    sessionFiles: vi.fn(async () => summaries),
    fileDiff: vi.fn(async (_sessionId: string, path: string) => diffOf(path)),
    ...overrides,
  })
  const services = rightServices(api)
  const retarget = vi.fn()
  const open = vi.fn()
  const view = render(
    <ReviewTab tab={{ id: 't3', kind: 'review', target }} sessionId="s1" services={services} open={open} retarget={retarget} />,
  )
  return { ...view, api, services, retarget, open }
}

describe('fileLabel', () => {
  it('names a file by its working-directory path and its counts', () => {
    expect(fileLabel(summaries[0], '/repo')).toBe('internal/parser.go  +1 −1')
    expect(fileLabel(summaries[2], '/repo')).toBe('/elsewhere/notes.md  (not counted)')
  })
})

describe('ReviewTab', () => {
  it('lists the changed files and shows the first one’s diff', async () => {
    const { api, container } = renderReview()
    const select = await screen.findByRole('combobox', { name: 'Changed file' })
    expect([...select.querySelectorAll('option')].map((option) => option.textContent)).toEqual([
      'internal/parser.go  +1 −1',
      'docs/guide.md  +3 −0',
      '/elsewhere/notes.md  (not counted)',
    ])
    expect(select).toHaveValue('/repo/internal/parser.go')
    await vi.waitFor(() => expect(container.querySelector('[data-kind="add"]')).not.toBeNull())
    expect(container.querySelector('[data-kind="del"]')).toHaveTextContent('func Parse() {}')
    expect(api.fileDiff).toHaveBeenCalledWith('s1', '/repo/internal/parser.go', expect.any(AbortSignal))
    expect(screen.getByText('+1')).toBeInTheDocument()
    expect(screen.getByText('−1')).toBeInTheDocument()
  })

  it('shows its target and retargets from the selector', async () => {
    const { api, retarget } = renderReview('/repo/docs/guide.md')
    const select = await screen.findByRole('combobox', { name: 'Changed file' })
    expect(select).toHaveValue('/repo/docs/guide.md')
    await vi.waitFor(() => expect(api.fileDiff).toHaveBeenCalledWith('s1', '/repo/docs/guide.md', expect.any(AbortSignal)))
    await userEvent.selectOptions(select, '/elsewhere/notes.md')
    expect(retarget).toHaveBeenCalledWith('/elsewhere/notes.md')
  })

  it('opens a file inside the working directory, and says why not outside it', async () => {
    const { open, rerender, services } = renderReview()
    await userEvent.click(await screen.findByRole('button', { name: 'Open parser.go' }))
    expect(open).toHaveBeenCalledWith('preview', 'internal/parser.go')
    rerender(
      <ReviewTab
        tab={{ id: 't3', kind: 'review', target: '/elsewhere/notes.md' }}
        sessionId="s1"
        services={services}
        open={open}
        retarget={vi.fn()}
      />,
    )
    const outside = await screen.findByRole('button', { name: 'Open notes.md' })
    expect(outside).toHaveAttribute('aria-disabled', 'true')
    expect(outside).toHaveAttribute('title', 'This file is outside the working directory.')
    await userEvent.click(outside)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('reads the list again when the session’s files change', async () => {
    const { api, services } = renderReview()
    await screen.findByRole('combobox', { name: 'Changed file' })
    expect(api.sessionFiles).toHaveBeenCalledTimes(1)
    act(() => {
      services.store.applyFrame({
        seq: 1,
        type: 'session_snapshot',
        sessionId: 's1',
        payload: { session_id: 's1', messages: [], has_more: false, files: [], busy: false, queued: [] },
      })
    })
    await vi.waitFor(() => expect(api.sessionFiles).toHaveBeenCalledTimes(2))
  })

  it('says when the session has changed nothing', async () => {
    renderReview('', { sessionFiles: vi.fn(async () => []) })
    expect(await screen.findByText('This session has not changed any files yet.')).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it('says when a file is too large to diff, and when a diff is cut', async () => {
    const fileDiff = vi
      .fn()
      .mockResolvedValueOnce(diffOf('/repo/internal/parser.go', { truncated: true, unified: '' }))
      .mockResolvedValueOnce(diffOf('/repo/docs/guide.md', { truncated: true }))
    const { rerender, services } = renderReview('', { fileDiff })
    expect(await screen.findByText('This file is too large to diff.')).toBeInTheDocument()
    rerender(
      <ReviewTab
        tab={{ id: 't3', kind: 'review', target: '/repo/docs/guide.md' }}
        sessionId="s1"
        services={services}
        open={vi.fn()}
        retarget={vi.fn()}
      />,
    )
    expect(await screen.findByText('The diff is cut at 1 MiB.')).toBeInTheDocument()
  })

  it('wraps on request', async () => {
    const { container } = renderReview()
    await vi.waitFor(() => expect(container.querySelector('pre')).not.toBeNull())
    await userEvent.click(screen.getByRole('button', { name: 'Wrap lines' }))
    expect(screen.getByRole('button', { name: 'Wrap lines' })).toHaveAttribute('aria-pressed', 'true')
    expect(container.querySelector('pre')?.getAttribute('data-wrap')).toBe('true')
  })

  it('words a refused list and tries again', async () => {
    const sessionFiles = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(summaries)
    renderReview('', { sessionFiles })
    expect(await screen.findByText('The changed files could not be listed.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('combobox', { name: 'Changed file' })).toBeInTheDocument()
  })
})
```

In `web/src/theme/rightColors.test.ts`, add the import and the sheet:

```ts
import reviewCss from '../right/review/ReviewTab.module.css?raw'
```

```ts
pinned('the review tab', reviewCss, [
  ['review-fg', 'review-surface'],
  ['review-secondary-fg', 'review-surface'],
  ['review-meta-fg', 'review-surface'],
  ['review-add-fg', 'review-surface'],
  ['review-del-fg', 'review-surface'],
  ['review-fg', 'review-tool-on-bg'],
  ['review-secondary-fg', 'review-tool-on-bg'],
  ['review-fg', 'review-field-bg'],
])

describe('the review counts', () => {
  // The light success and error tokens are 2.28:1 and 4.50:1 on white, so
  // the counts take DiffView's mixes toward the deep end of each ramp; the
  // dark success token is legible as it is and the dark error token mixes
  // toward red-100.
  it('pins the mixes', () => {
    const { lightLocal, darkLocal } = themes(reviewCss)
    expect(lightLocal.get('review-add-fg')).toBe(
      'color-mix(in srgb, var(--dsw-static-green-500) 45%, var(--dsw-static-green-900))',
    )
    expect(lightLocal.get('review-del-fg')).toBe(
      'color-mix(in srgb, var(--dsw-static-red-600) 85%, var(--dsw-static-red-900))',
    )
    expect(darkLocal.get('review-add-fg')).toBe('var(--dsw-alias-state-success-primary)')
    expect(darkLocal.get('review-del-fg')).toBe(
      'color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-100))',
    )
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/tools/DiffView.test.tsx src/right/review src/theme/rightColors.test.ts; cd ..`
Expected: FAIL: the whole-mode case draws 40 lines and a "Show all"
button, and `Failed to resolve import "./ReviewTab"` and
`"../right/review/ReviewTab.module.css?raw"`.

- [ ] **Step 3: Give DiffView a whole mode**

In `web/src/tools/DiffView.tsx`, add to `DiffViewProps`:

```tsx
  // whole draws every line it is given, with no clip and no height cap:
  // the review tab is the reader's own pane, and it bounds the lines
  // itself.
  whole?: boolean
  // wrap breaks long lines instead of scrolling them sideways.
  wrap?: boolean
```

change the signature and the clip:

```tsx
export default function DiffView({ lines, revealKey, whole = false, wrap = false }: DiffViewProps) {
  const { all, reveal } = useReveal(revealKey)
  const shown = useMemo(
    () => (all || whole ? { rows: lines, clipped: false, byChars: false } : clipDiffLines(lines)),
    [all, whole, lines],
  )
```

and the `view` and `pre` lines:

```tsx
    <div className={clsx(styles.view, whole && styles.wholeView)}>
```

```tsx
      <pre
        className={clsx(styles.diff, whole && styles.whole, wrap && styles.wrapped)}
        role="group"
        tabIndex={0}
        aria-label="Diff"
        data-wrap={wrap ? 'true' : undefined}
      >
```

In `web/src/tools/DiffView.module.css`, add after `.view`:

```css
/* The review tab's diff fills its pane and scrolls there: no height cap
 * of its own. */
.wholeView {
  flex: 1 1 auto;
  min-height: 0;
}

.whole {
  flex: 1 1 auto;
  max-height: none;
  min-height: 0;
}

/* Wrapping lines break inside the card instead of scrolling it. */
.wrapped .line {
  width: auto;
  white-space: pre-wrap;
}

.wrapped .text {
  flex: 1 1 auto;
  min-width: 0;
  overflow-wrap: anywhere;
}
```

- [ ] **Step 4: Write the review tab**

`web/src/right/review/ReviewTab.module.css`:

```css
/* Adapted from DeepSeek Harness
 * packages/client/ui-deliverables/src/client/ReviewTab.module.css and the
 * header and status rules of FileDiff.module.css at
 * 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT; see
 * web/THIRD_PARTY_NOTICES.md). Kept: the 38px header under the strip
 * with the file selector, the counts in the code font pushing the 28px
 * tools to the end, and the status line. Changed: the selector is a
 * native select (DSH's is a menu); no split view, no compare rotation,
 * no native-open actions; the counts reuse DiffView's AA mixes (the light
 * success and error tokens are below AA on white); the inks are local
 * properties pinned by theme/rightColors.test.ts. */
.review {
  --review-surface: var(--dsw-alias-bg-base);
  --review-fg: var(--dsw-alias-label-primary);
  --review-secondary-fg: var(--dsw-alias-label-secondary);
  --review-meta-fg: var(--dsw-alias-label-tertiary);
  --review-add-fg: color-mix(in srgb, var(--dsw-static-green-500) 45%, var(--dsw-static-green-900));
  --review-del-fg: color-mix(in srgb, var(--dsw-static-red-600) 85%, var(--dsw-static-red-900));
  --review-tool-on-bg: var(--dsw-alias-markdown-tag);
  --review-field-bg: var(--dsw-specific-input-major);
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  background: var(--review-surface);
  color: var(--review-fg);
}

[data-ds-theme='dark'] .review {
  --review-add-fg: var(--dsw-alias-state-success-primary);
  --review-del-fg: color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-100));
}

.header {
  display: flex;
  flex: 0 0 auto;
  gap: 6px;
  align-items: center;
  box-sizing: border-box;
  height: 38px;
  padding: 0 6px 0 8px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l3);
}

.selector {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 60%;
  height: 28px;
  padding: 0 6px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-sm);
  background: var(--review-field-bg);
  color: var(--review-fg);
  font: inherit;
  font-size: 12px;
}

.selectorLabel {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.counts {
  display: inline-flex;
  flex: none;
  gap: 6px;
  align-items: center;
  min-width: 0;
  margin-right: auto;
  color: var(--review-meta-fg);
  font-family: var(--ds-font-family-code);
  font-size: 12px;
  line-height: 20px;
}

.added {
  color: var(--review-add-fg);
}

.deleted {
  color: var(--review-del-fg);
}

.tools {
  display: inline-flex;
  flex: none;
  gap: 2px;
  align-items: center;
  margin-left: auto;
}

.tool {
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
  color: var(--review-secondary-fg);
  font: inherit;
  font-size: 15px;
  cursor: pointer;
}

.tool[aria-pressed='true'] {
  background: var(--review-tool-on-bg);
  color: var(--review-fg);
}

.tool[aria-disabled='true'] {
  cursor: default;
}

@media (hover: hover) {
  .tool:hover:not([aria-disabled='true']) {
    background: var(--review-tool-on-bg);
    color: var(--review-fg);
  }
}

.tool:focus-visible,
.selector:focus-visible,
.retry:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: -2px;
}

.status {
  display: flex;
  gap: 12px;
  align-items: center;
  margin: 0;
  padding: 16px;
  color: var(--review-secondary-fg);
  font-size: 13px;
}

.statusText {
  margin: 0;
}

.retry {
  padding: 2px 8px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--review-fg);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.note {
  margin: 0;
  padding: 6px 16px 0;
  color: var(--review-meta-fg);
  font-size: 12px;
}

.body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  padding: 8px 10px 12px;
}
```

`web/src/right/review/ReviewTab.tsx`:

```tsx
import { useEffect, useMemo, useState } from 'react'

import { useStore } from '../../store/store'
import { diffFromPatch } from '../../tools/diff'
import DiffView from '../../tools/DiffView'
import type { FileDiff, FileSummary } from '../api'
import type { TabBodyProps } from '../bodies'
import { baseName, workspaceRelative } from '../paths'
import styles from './ReviewTab.module.css'

// maxReviewLines bounds the diff the tab draws; the gateway already cuts
// an answer at 1 MiB.
export const maxReviewLines = 5000

type ListState = { state: 'loading' } | { state: 'ready'; files: FileSummary[] } | { state: 'error' }
type DiffState = { state: 'loading' } | { state: 'ready'; diff: FileDiff } | { state: 'error' }

// fileLabel names a file in the selector: its path in the working
// directory (the whole path when it is outside), and its counts.
export function fileLabel(file: FileSummary, workingDir: string): string {
  const name = workspaceRelative(file.path, workingDir) ?? file.path
  const counts = file.stats_unknown ? '(not counted)' : `+${file.additions} −${file.removals}`
  return `${name}  ${counts}`
}

// ReviewTab is the session's changed files, one at a time, as the diff
// from its first version to its latest.
export default function ReviewTab({ tab, sessionId, services, open, retarget }: TabBodyProps) {
  const revision = useStore(services.store, (state) => state.sessionData[sessionId]?.filesRevision ?? 0)
  const workingDir = useStore(services.store, (state) => state.bootstrap?.working_dir ?? '')
  const [attempt, setAttempt] = useState(0)
  const [list, setList] = useState<ListState>({ state: 'loading' })
  const [diff, setDiff] = useState<DiffState>({ state: 'loading' })
  const [wrap, setWrap] = useState(false)

  // The list is read again whenever the session's files may have changed.
  // A read that fails after one succeeded keeps the list on screen.
  useEffect(() => {
    const controller = new AbortController()
    services.api.sessionFiles(sessionId, controller.signal).then(
      (files) => {
        if (!controller.signal.aborted) {
          setList({ state: 'ready', files })
        }
      },
      () => {
        if (!controller.signal.aborted) {
          setList((current) => (current.state === 'ready' ? current : { state: 'error' }))
        }
      },
    )
    return () => controller.abort()
  }, [attempt, revision, services.api, sessionId])

  const files = list.state === 'ready' ? list.files : []
  const selected = files.find((file) => file.path === tab.target) ?? files[0]
  const selectedPath = selected?.path ?? ''
  // The diff is read again when the selected file gains a version.
  const selectedVersion = selected === undefined ? '' : `${selected.versions}:${selected.updated_at}`

  useEffect(() => {
    if (selectedPath === '') {
      return
    }
    const controller = new AbortController()
    setDiff({ state: 'loading' })
    services.api.fileDiff(sessionId, selectedPath, controller.signal).then(
      (answer) => {
        if (!controller.signal.aborted) {
          setDiff({ state: 'ready', diff: answer })
        }
      },
      () => {
        if (!controller.signal.aborted) {
          setDiff({ state: 'error' })
        }
      },
    )
    return () => controller.abort()
  }, [attempt, selectedPath, selectedVersion, services.api, sessionId])

  const lines = useMemo(() => (diff.state === 'ready' ? diffFromPatch(diff.diff.unified) : []), [diff])
  const shown = lines.length > maxReviewLines ? lines.slice(0, maxReviewLines) : lines
  const again = () => setAttempt((count) => count + 1)
  const relative = selected === undefined ? null : workspaceRelative(selected.path, workingDir)

  return (
    <div className={styles.review}>
      <div className={styles.header}>
        {selected === undefined ? (
          <span className={styles.selectorLabel}>Review</span>
        ) : (
          <select
            className={styles.selector}
            aria-label="Changed file"
            value={selected.path}
            onChange={(event) => retarget(event.target.value)}
          >
            {files.map((file) => (
              <option key={file.path} value={file.path}>
                {fileLabel(file, workingDir)}
              </option>
            ))}
          </select>
        )}
        {selected === undefined ? null : (
          <span className={styles.counts}>
            {selected.stats_unknown ? (
              <span>Not counted</span>
            ) : (
              <>
                <span className={styles.added}>+{selected.additions}</span>
                <span className={styles.deleted}>−{selected.removals}</span>
              </>
            )}
          </span>
        )}
        <span className={styles.tools}>
          <button
            type="button"
            className={styles.tool}
            aria-label="Wrap lines"
            title="Wrap lines"
            aria-pressed={wrap}
            onClick={() => setWrap((value) => !value)}
          >
            <span aria-hidden="true">↩</span>
          </button>
          {selected === undefined ? null : (
            <button
              type="button"
              className={styles.tool}
              aria-label={`Open ${baseName(selected.path)}`}
              title={relative === null || relative === '' ? 'This file is outside the working directory.' : 'Open the file'}
              aria-disabled={relative === null || relative === '' ? true : undefined}
              onClick={() => {
                if (relative !== null && relative !== '') {
                  open('preview', relative)
                }
              }}
            >
              <span aria-hidden="true">↗</span>
            </button>
          )}
        </span>
      </div>
      {list.state === 'loading' ? <p className={styles.status}>Loading the changed files…</p> : null}
      {list.state === 'error' ? (
        <div className={styles.status}>
          <p className={styles.statusText}>The changed files could not be listed.</p>
          <button type="button" className={styles.retry} onClick={again}>
            Try again
          </button>
        </div>
      ) : null}
      {list.state === 'ready' && files.length === 0 ? (
        <p className={styles.status}>This session has not changed any files yet.</p>
      ) : null}
      {selected !== undefined && diff.state === 'loading' ? <p className={styles.status}>Loading the diff…</p> : null}
      {selected !== undefined && diff.state === 'error' ? (
        <div className={styles.status}>
          <p className={styles.statusText}>The diff could not be read.</p>
          <button type="button" className={styles.retry} onClick={again}>
            Try again
          </button>
        </div>
      ) : null}
      {selected !== undefined && diff.state === 'ready' ? (
        diff.diff.truncated && diff.diff.unified === '' ? (
          <p className={styles.status}>This file is too large to diff.</p>
        ) : (
          <>
            {diff.diff.truncated ? <p className={styles.note}>The diff is cut at 1 MiB.</p> : null}
            {lines.length > maxReviewLines ? (
              <p className={styles.note}>Showing the first {maxReviewLines.toLocaleString('en-US')} lines of the diff.</p>
            ) : null}
            <div className={styles.body}>
              <DiffView lines={shown} whole wrap={wrap} />
            </div>
          </>
        )
      ) : null}
    </div>
  )
}
```

- [ ] **Step 5: Register the body and the notice**

In `web/src/right/bodies.ts`:

```ts
import FilesTab from './files/FilesTab'
import PreviewTab from './preview/PreviewTab'
import ReviewTab from './review/ReviewTab'
```

```ts
export const tabBodies: TabBodies = { files: FilesTab, preview: PreviewTab, review: ReviewTab }
```

In `web/THIRD_PARTY_NOTICES.md`, add after the `pan.ts` entry:

```markdown
- `web/src/right/review/ReviewTab.module.css`
  (`packages/client/ui-deliverables/src/client/ReviewTab.module.css` and
  `packages/client/ui-deliverables/src/client/FileDiff.module.css`).
```

- [ ] **Step 6: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/right src/tools src/theme && npm run typecheck; cd ..`
Expected: every test passes, the chat's diff cases included (whole and
wrap default off); typecheck is quiet.

- [ ] **Step 7: Run the whole web suite, build and check the budget**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: every test passes; the five markers are lazy.

- [ ] **Step 8: Commit**

```bash
git add web/src/right web/src/tools/DiffView.tsx web/src/tools/DiffView.module.css web/src/tools/DiffView.test.tsx web/src/theme/rightColors.test.ts web/THIRD_PARTY_NOTICES.md internal/web/dist
git commit -m "feat(web): review the session's changed files in the side panel"
```

---
## Task 13: Open files and reviews from the chat

DSH's changed-files card opens the turn's review in the right sidebar;
Crush's equivalent is the file tool row. A finished read, edit or write
row whose path is inside the working directory gains "Open in the side
panel" (a preview of the file) and, for an edit or a write, "Review the
changes" (the review tab with that file selected, by its history path).
Both go through `RightPanelControl.open`, which opens the panel if
needed and moves the focus to the tab. A path outside the working
directory offers neither: the gateway would refuse it. The buttons reuse
the row's existing "Show all" style (`Tools.module.css` `.more`), whose
colours are already pinned, and their names carry the file name after
the visible text, so twenty rows do not read as twenty identical
buttons.

**Files:**
- Create: `web/src/tools/views/PanelActions.tsx`, `web/src/tools/views/PanelActions.test.tsx`
- Modify: `web/src/tools/views/FileViews.tsx` (`ReadBody`, `EditBody`, `WriteBody`)
- Modify: `web/src/tools/Tools.module.css` (`.panelActions`)

**Interfaces:**
- Consumes: `useRightPanel`, `RightPanelContext`, `RightPanelControl`
  (Task 7); `workspaceRelative`, `absolutePath`, `baseName` (Task 4);
  `stringField`, `parseInput` (`tools/input.ts`).
- Produces: `PanelActions({ path, review }: { path: string; review?: boolean })`,
  buttons named "Open in the side panel: <name>" and "Review the
  changes: <name>".

- [ ] **Step 1: Write the failing tests**

`web/src/tools/views/PanelActions.test.tsx`:

```tsx
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { RightPanelContext, type RightPanelControl } from '../../right/control'
import PanelActions from './PanelActions'

function withPanel(children: ReactNode) {
  const control: RightPanelControl = { isOpen: false, workingDir: '/repo', toggle: vi.fn(), open: vi.fn() }
  render(<RightPanelContext.Provider value={control}>{children}</RightPanelContext.Provider>)
  return control
}

describe('PanelActions', () => {
  it('offers nothing without a side panel', () => {
    const { container } = render(<PanelActions path="/repo/a.go" review />)
    expect(container).toBeEmptyDOMElement()
  })

  it('offers nothing for a path outside the working directory', () => {
    withPanel(<PanelActions path="/etc/passwd" review />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('opens the file and its review', async () => {
    const control = withPanel(<PanelActions path="/repo/internal/parser.go" review />)
    await userEvent.click(screen.getByRole('button', { name: 'Open in the side panel: parser.go' }))
    expect(control.open).toHaveBeenCalledWith('preview', 'internal/parser.go')
    await userEvent.click(screen.getByRole('button', { name: 'Review the changes: parser.go' }))
    expect(control.open).toHaveBeenCalledWith('review', '/repo/internal/parser.go')
  })

  it('takes a relative path as relative to the working directory, and offers no review for a read', async () => {
    const control = withPanel(<PanelActions path="docs/guide.md" />)
    expect(screen.queryByRole('button', { name: /^Review/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Open in the side panel: guide.md' }))
    expect(control.open).toHaveBeenCalledWith('preview', 'docs/guide.md')
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd web && npx vitest run src/tools/views/PanelActions.test.tsx; cd ..`
Expected: FAIL with `Failed to resolve import "./PanelActions"`.

- [ ] **Step 3: Write the actions and put them on the file rows**

`web/src/tools/views/PanelActions.tsx`:

```tsx
import { useRightPanel } from '../../right/control'
import { absolutePath, baseName, workspaceRelative } from '../../right/paths'
import styles from '../Tools.module.css'

export interface PanelActionsProps {
  // path is the tool's file_path: absolute, or relative to the working
  // directory.
  path: string
  // review says the call changed the file, so its review is offered too.
  review?: boolean
}

// PanelActions offers the side panel from a file tool's row. A path
// outside the working directory offers nothing: the workspace routes
// refuse it.
export default function PanelActions({ path, review = false }: PanelActionsProps) {
  const panel = useRightPanel()
  if (panel === null || path === '') {
    return null
  }
  const relative = workspaceRelative(path, panel.workingDir)
  if (relative === null || relative === '') {
    return null
  }
  const name = baseName(relative)
  return (
    <div className={styles.panelActions}>
      <button
        type="button"
        className={styles.more}
        aria-label={`Open in the side panel: ${name}`}
        onClick={() => panel.open('preview', relative)}
      >
        Open in the side panel
      </button>
      {review ? (
        <button
          type="button"
          className={styles.more}
          aria-label={`Review the changes: ${name}`}
          onClick={() => panel.open('review', absolutePath(relative, panel.workingDir))}
        >
          Review the changes
        </button>
      ) : null}
    </div>
  )
}
```

In `web/src/tools/Tools.module.css`, add after `.more`:

```css
/* The side panel actions under a file row's body. */
.panelActions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}
```

In `web/src/tools/views/FileViews.tsx`, import the actions:

```tsx
import PanelActions from './PanelActions'
```

In `ReadBody`, replace the final `return (<CodeFile … />)` with:

```tsx
  return (
    <>
      <CodeFile
        code={content}
        language={languageForPath(path)}
        lineStart={(numberField(input, 'offset') ?? 0) + 1}
        revealKey={`${call.id}:code`}
      />
      <PanelActions path={path} />
    </>
  )
```

In `EditBody`, add after `const newText = …`:

```tsx
  const path = stringField(input, 'file_path')
```

then replace the `diffed.gaveUp` branch with:

```tsx
  if (diffed.gaveUp) {
    return (
      <>
        <p className={styles.note}>Diff too large: showing the new text instead.</p>
        {newText === '' ? null : (
          <ToolSection label="New content">
            <OutputBlock text={newText} revealKey={`${call.id}:new`} />
          </ToolSection>
        )}
        <PanelActions path={path} review />
      </>
    )
  }
```

and the final `return <DiffView lines={diffed.lines} revealKey={`${call.id}:diff`} />`
with:

```tsx
  return (
    <>
      <DiffView lines={diffed.lines} revealKey={`${call.id}:diff`} />
      <PanelActions path={path} review />
    </>
  )
```

In `WriteBody`, move `const path = stringField(input, 'file_path')` to
the top of the function (after `const lines = …`), replace
`return <DiffView lines={lines} revealKey={`${call.id}:diff`} />` with:

```tsx
    return (
      <>
        <DiffView lines={lines} revealKey={`${call.id}:diff`} />
        <PanelActions path={path} review />
      </>
    )
```

and the final `return (<CodeFile … />)` with:

```tsx
  return (
    <>
      <CodeFile code={stringField(input, 'content')} language={languageForPath(path)} revealKey={`${call.id}:code`} />
      <PanelActions path={path} review />
    </>
  )
```

The error and in-progress branches stay as they are: a failed or
half-written call has nothing to open.

- [ ] **Step 4: Run the tests and verify they pass**

Run: `cd web && npx vitest run src/tools && npm run typecheck; cd ..`
Expected: every tool test passes, the file view cases included (no
control is provided there, so no action renders); typecheck is quiet.

- [ ] **Step 5: Run the whole web suite, build and check the budget**

Run: `cd web && npm test && npm run build && npm run budget; cd ..`
Expected: every test passes; the five markers are lazy (the actions
import only `right/control.ts` and `right/paths.ts`, both first paint).

- [ ] **Step 6: Commit**

```bash
git add web/src/tools internal/web/dist
git commit -m "feat(web): open files and reviews from the chat's file rows"
```

---
## Task 14: The webfake `m5` right-sidebar scenario

The browser specs need a workspace with something to browse and a
session with something to review. `m5` is the `m3` composer scenario
(which already writes `composerFiles` into a fresh project directory)
plus `SeedM5`: a Markdown guide, a 1x1 PNG, an SVG whose `<script>` sets
the page title (it must never run), a small binary, a 2.2 MB log, a
sparse 33 MiB log over the preview cap, a `.gitignore`d `build/`, and a
link named `elsewhere` that points at `/`; and the session "Review the
parser edit", whose history edits `internal/parser/parser.go` (+1 −1,
newest), `docs/guide.md` (+6 −0) and one file outside the working
directory, with the edit's tool row in the log. `WEBFAKE_M5_EDIT_ON_FILE`
names a file the spec writes to make `PlayM5Edit` edit the parser again
(+3 −1 against the first version), so the review's live refresh is
tested without a timer. Fixtures are written only when absent, like
`SeedComposer`'s, now through one shared `writeFixture`.

**Files:**
- Create: `internal/web/webtest/seed_m5.go`, `internal/web/webtest/seed_m5_test.go`
- Modify: `internal/web/webtest/seed_composer.go` (`SeedComposer` uses `writeFixture`)
- Modify: `internal/web/cmd/webfake/main.go`

**Interfaces:**
- Consumes: `Fake.AddSession`, `AddMessage`, `AddHistory`, `Emit`,
  `nextHistory`, `nextID`, `WorkDir`, `ListSessionHistory`
  (`webtest/fake.go`, `seed.go`); `composerFiles` (`seed_composer.go`);
  `metadata` (`seed_m2.go`); `waitForFile` (`cmd/webfake/main.go`).
- Produces (Go): `const ReviewSession = "s-m5-review"`;
  `func writeFixture(root, rel string, data []byte) error`;
  `func SeedM5(f *Fake, clock time.Time) error`; `func PlayM5Edit(f *Fake)`.
- Produces (webfake): `WEBFAKE_SCENARIO=m5`; `WEBFAKE_M5_EDIT_ON_FILE`.

- [ ] **Step 1: Write the failing Go test**

`internal/web/webtest/seed_m5_test.go`:

```go
package webtest

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestSeedM5WritesTheFixturesAndTheReview(t *testing.T) {
	t.Parallel()
	f := NewFake()
	f.WorkDir = t.TempDir()
	clock := time.Unix(1_800_000_000, 0)
	require.NoError(t, SeedComposer(f, clock))
	require.NoError(t, SeedM5(f, clock))

	png, err := os.ReadFile(filepath.Join(f.WorkDir, "assets", "logo.png"))
	require.NoError(t, err)
	require.True(t, bytes.HasPrefix(png, []byte("\x89PNG")))
	svg, err := os.ReadFile(filepath.Join(f.WorkDir, "assets", "logo.svg"))
	require.NoError(t, err)
	require.Contains(t, string(svg), "<script>")
	big, err := os.Stat(filepath.Join(f.WorkDir, "logs", "big.log"))
	require.NoError(t, err)
	require.Greater(t, big.Size(), int64(2<<20))
	huge, err := os.Stat(filepath.Join(f.WorkDir, "logs", "huge.log"))
	require.NoError(t, err)
	require.Greater(t, huge.Size(), int64(32<<20))
	target, err := os.Readlink(filepath.Join(f.WorkDir, "elsewhere"))
	require.NoError(t, err)
	require.Equal(t, string(filepath.Separator), target)

	history, err := f.ListSessionHistory(t.Context(), ReviewSession)
	require.NoError(t, err)
	require.Len(t, history, 5)
	session, err := f.GetSession(t.Context(), ReviewSession)
	require.NoError(t, err)
	require.Equal(t, "Review the parser edit", session.Title)
}

func TestSeedM5LeavesExistingFilesAlone(t *testing.T) {
	t.Parallel()
	f := NewFake()
	f.WorkDir = t.TempDir()
	require.NoError(t, os.MkdirAll(filepath.Join(f.WorkDir, "docs"), 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(f.WorkDir, "docs", "guide.md"), []byte("mine\n"), 0o644))
	clock := time.Unix(1_800_000_000, 0)
	require.NoError(t, SeedM5(f, clock))
	again := NewFake()
	again.WorkDir = f.WorkDir
	require.NoError(t, SeedM5(again, clock), "a second run finds every fixture and the link in place")
	data, err := os.ReadFile(filepath.Join(f.WorkDir, "docs", "guide.md"))
	require.NoError(t, err)
	require.Equal(t, "mine\n", string(data))
}

func TestPlayM5EditAddsAVersion(t *testing.T) {
	t.Parallel()
	f := NewFake()
	f.WorkDir = t.TempDir()
	require.NoError(t, SeedM5(f, time.Unix(1_800_000_000, 0)))
	PlayM5Edit(f)
	history, err := f.ListSessionHistory(t.Context(), ReviewSession)
	require.NoError(t, err)
	require.Len(t, history, 6)
	last := history[len(history)-1]
	require.Equal(t, filepath.Join(f.WorkDir, "internal", "parser", "parser.go"), last.Path)
	require.Equal(t, int64(2), last.Version)
	require.Contains(t, last.Content, "func tokenize")
}
```

- [ ] **Step 2: Run it to verify it fails**

Run: `go test ./internal/web/webtest -run 'TestSeedM5|TestPlayM5' -count=1`
Expected: FAIL to compile with `undefined: SeedM5`, `undefined:
ReviewSession` and `undefined: PlayM5Edit`.

- [ ] **Step 3: Write the seed**

`internal/web/webtest/seed_m5.go`:

```go
package webtest

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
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
	// m5PNG is a 1x1 PNG the image preview draws.
	m5PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
	// m5SVG carries a script that must never run: the preview draws an
	// SVG only as an image source.
	m5SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">` +
		`<script>document.title='pwned'</script>` +
		`<rect width="64" height="64" fill="#4d6bfe"/></svg>` + "\n"
	m5Guide    = "# Guide\n\nThe parser reads **one** token stream.\n\n```go\nfunc Parse() {}\n```\n"
	m5ParserV1 = "package parser\n\n// Parse reads one token stream.\nfunc Parse() error { return nil }\n"
	// m5ParserV2 is the edit PlayM5Edit makes while a spec watches.
	m5ParserV2 = m5ParserV1 + "\nfunc tokenize(src string) []string { return nil }\n"
	// m5HugeBytes is over the preview route's 32 MiB cap. The file is
	// sparse, so it costs no disk.
	m5HugeBytes = 33 << 20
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

// SeedM5 adds what the M5 browser surfaces show: the side panel's
// fixtures under f.WorkDir and the review session. Call it after
// SeedComposer, whose files the tree shows too.
func SeedM5(f *Fake, clock time.Time) error {
	png, err := base64.StdEncoding.DecodeString(m5PNG)
	if err != nil {
		return err
	}
	fixtures := map[string][]byte{
		"docs/guide.md":   []byte(m5Guide),
		"assets/logo.png": png,
		"assets/logo.svg": []byte(m5SVG),
		"assets/data.bin": {0, 1, 2, 3, 0xff},
		"logs/big.log":    []byte(strings.Repeat("a log line\n", 200_000)),
		".gitignore":      []byte("build/\n"),
		"build/out.txt":   []byte("ignored output\n"),
	}
	for rel, data := range fixtures {
		if err := writeFixture(f.WorkDir, rel, data); err != nil {
			return err
		}
	}
	if err := writeSparse(f.WorkDir, "logs/huge.log", m5HugeBytes); err != nil {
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
// tool row, and history for the parser (newest), the guide and a file
// outside the working directory.
func (f *Fake) seedReview(clock time.Time) {
	at := clock.Unix()
	parser := filepath.Join(f.WorkDir, "internal", "parser", "parser.go")
	guide := filepath.Join(f.WorkDir, "docs", "guide.md")
	outside := filepath.Join(filepath.Dir(f.WorkDir), "m5-outside", "notes.md")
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
	} {
		f.AddHistory(h)
	}
}

// PlayM5Edit edits the parser again in the review session, the way a
// running turn would: a new version and the file event the tab follows.
func PlayM5Edit(f *Fake) {
	parser := filepath.Join(f.WorkDir, "internal", "parser", "parser.go")
	version, at := f.nextHistory(parser)
	h := history.File{
		ID: f.nextID("m5-h"), SessionID: ReviewSession, Path: parser, Content: m5ParserV2,
		Version: version, CreatedAt: at, UpdatedAt: at,
	}
	f.AddHistory(h)
	f.Emit(pubsub.Event[history.File]{Type: pubsub.CreatedEvent, Payload: h})
}
```

In `internal/web/webtest/seed_composer.go`, `SeedComposer`, replace the
fixture loop with:

```go
	for rel, content := range composerFiles {
		if err := writeFixture(f.WorkDir, rel, []byte(content)); err != nil {
			return err
		}
	}
```

and drop the `"os"` and `"path/filepath"` imports, which only the loop
used (`errors` stays: the `/loop cancel` usage error needs it).

- [ ] **Step 4: Wire the scenario into webfake**

In `internal/web/cmd/webfake/main.go`, after
`interactions := scenario == "m4"`, add:

```go
	// m5 is the right-sidebar scenario: the m3 composer seeds plus the
	// side panel's workspace fixtures and the review session.
	m5 := scenario == "m5"
```

change the `m3` line to:

```go
	m3 := scenario == "m3" || interactions || m5
```

inside the `if m3 {…}` block, after the `SeedComposer` call's error
check, add:

```go
		if m5 {
			if err := webtest.SeedM5(fake, clock); err != nil {
				fmt.Fprintln(os.Stderr, "webfake:", err)
				cleanup()
				os.Exit(1)
			}
		}
```

and after the `if m2 {…}` block that follows `web.Start`, add:

```go
	if m5 {
		// The second edit lands when the spec writes the file, so the
		// review's refresh cannot race a page that boots slowly.
		if file := os.Getenv("WEBFAKE_M5_EDIT_ON_FILE"); file != "" {
			go func() {
				if waitForFile(runCtx, file) {
					webtest.PlayM5Edit(fake)
				}
			}()
		}
	}
```

- [ ] **Step 5: Run the tests and verify they pass**

Run: `gofumpt -w internal/web && go vet ./internal/web/... && go test -race ./internal/web/... -count=1`
Expected: `ok` for `internal/web` and `internal/web/webtest`, the M3
composer seed tests included.

Run: `go build ./internal/web/cmd/webfake && WEBFAKE_SCENARIO=m5 timeout 5 ./webfake; rm -f webfake`
Expected: the launch URL on stdout, then the timeout ends it (exit 124).

- [ ] **Step 6: Commit**

```bash
git add internal/web/webtest internal/web/cmd/webfake/main.go
git commit -m "test(web): add the webfake right-sidebar scenario"
```

---
## Task 15: The Playwright right-sidebar spec, the axe scans and the spec's M5 notes

The browser proves what jsdom cannot: real layout, real focus, real
images, the CSP and the gateway. `web/e2e/right.spec.ts` drives the
`m5` fake through the guide, the tree and its keyboard, the search, the
three previews, the refusals, the review and its live refresh, the
chat's file actions, the per-session layout across a reload, the narrow
overlay and a direct probe of the routes with the tab's own token.
`web/e2e/accessibility.spec.ts` scans the side panel in both themes with
no exclusions, and a CSP listener fails any scan that broke the policy.
The spec gains its M5 known limitations and the workspace routes' error
codes.

**Files:**
- Modify: `web/e2e/support/webfake.ts` (`StartOptions`, `startWebfake`,
  `RightWebfake`, the `rightApp` fixture)
- Create: `web/e2e/right.spec.ts`
- Modify: `web/e2e/accessibility.spec.ts`
- Modify: `docs/superpowers/specs/2026-11-27-web-ui-dsh-design.md`
  ("Error handling", a new "Known limitations (M5)")

**Interfaces:**
- Consumes: the `m5` scenario and `WEBFAKE_M5_EDIT_ON_FILE` (Task 14);
  every accessible name of Tasks 6 to 13; `seriousViolations`,
  `darkTheme`, `watchCsp` (already in `accessibility.spec.ts`).
- Produces: `RightWebfake { origin; launchUrl; editFile }` and the
  per-test `rightApp` fixture.

- [ ] **Step 1: Give the fixture an `m5` gateway**

In `web/e2e/support/webfake.ts`, add after `InteractionsWebfake`:

```ts
// RightWebfake is an m5 fake; editFile is the file that makes it edit
// the review session's parser again.
export interface RightWebfake extends Webfake {
  editFile: string
}
```

in `StartOptions`, change the scenario line and add the option:

```ts
  scenario?: 'm1' | 'm2' | 'm3' | 'm4' | 'm5'
  // editOnFile holds the m5 second edit until the spec writes the file.
  editOnFile?: boolean
```

in `startWebfake`, change `waits` and the env mapping:

```ts
  const waits =
    options.pendingOnFile === true ||
    options.streamOnFile === true ||
    options.laterOnFile === true ||
    options.editOnFile === true
```

```ts
  if (pendingFile !== null) {
    if (options.editOnFile) {
      env.WEBFAKE_M5_EDIT_ON_FILE = pendingFile
    } else if (options.laterOnFile) {
      env.WEBFAKE_M4_PERMISSION_ON_FILE = pendingFile
    } else if (options.streamOnFile) {
      env.WEBFAKE_M2_STREAM_ON_FILE = pendingFile
    } else {
      env.WEBFAKE_M1_PENDING_ON_FILE = pendingFile
    }
  }
```

add `rightApp: RightWebfake` to the first type argument of
`base.extend`, and the fixture after `launchInteractions`:

```ts
  // rightApp is a fresh m5 gateway per test: a layout, a search or an
  // edit changes what the next test would see.
  rightApp: async ({}, use) => {
    const running = await startWebfake({ scenario: 'm5', editOnFile: true })
    const editFile = running.pendingFile
    if (editFile === null) {
      await running.stop()
      throw new Error('webfake did not get an edit file')
    }
    await use({ ...running.app, editFile })
    await running.stop()
  },
```

- [ ] **Step 2: Write the browser spec**

`web/e2e/right.spec.ts`:

```ts
import type { Page } from '@playwright/test'
import { writeFileSync } from 'node:fs'

import { expect, test } from './support/webfake'

const reviewTitle = 'Review the parser edit'

// openSession opens a session by its sidebar row.
async function openSession(page: Page, title: string) {
  await page.getByRole('navigation', { name: 'Sessions' }).getByText(title, { exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
}

async function openPanel(page: Page) {
  await page.getByRole('button', { name: 'Side panel' }).click()
  await expect(page.getByRole('complementary', { name: 'Side panel' })).toBeVisible()
}

// showFiles brings the Files tab forward, from the guide or its own tab.
async function showFiles(page: Page) {
  const tab = page.getByRole('tab', { name: 'Files' })
  if ((await tab.count()) === 0) {
    await page.getByRole('list', { name: 'Open a tab' }).getByRole('button', { name: /^Files/ }).click()
  } else {
    await tab.click()
  }
  await expect(page.getByRole('tree', { name: 'Workspace files' })).toBeVisible()
}

// openFromTree walks the tree by row names and opens the last one.
async function openFromTree(page: Page, ...names: string[]) {
  await showFiles(page)
  const tree = page.getByRole('tree', { name: 'Workspace files' })
  for (const name of names) {
    const row = tree.getByRole('treeitem', { name: new RegExp(`^${name.replace(/\./g, '\\.')}`) })
    const expanded = await row.getAttribute('aria-expanded')
    if (expanded !== 'true') {
      await row.click()
    }
  }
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

test('opens the file tree from the guide and previews code', async ({ page, rightApp }) => {
  await page.goto(rightApp.launchUrl)
  await openSession(page, reviewTitle)
  await openPanel(page)
  await expect(page.getByRole('tab', { name: 'New tab' })).toBeFocused()
  await showFiles(page)
  const tree = page.getByRole('tree', { name: 'Workspace files' })
  await expect(tree.getByRole('treeitem', { name: /^elsewhere/ })).toHaveAttribute('aria-disabled', 'true')
  await expect(tree.getByRole('treeitem', { name: /^build/ })).toBeVisible()

  // The keyboard walks and opens the tree.
  const internal = tree.getByRole('treeitem', { name: /^internal/ })
  await internal.focus()
  await page.keyboard.press('ArrowRight')
  await expect(internal).toHaveAttribute('aria-expanded', 'true')
  // Right moves into a level only once it is read, not onto its
  // loading note.
  await expect(tree.getByRole('treeitem', { name: /^parser$/ })).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(tree.getByRole('treeitem', { name: /^parser$/ })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(tree.getByRole('treeitem', { name: /^parser\.go/ })).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await expect(tree.getByRole('treeitem', { name: /^parser\.go/ })).toBeFocused()
  await page.keyboard.press('Enter')

  await expect(page.getByRole('tab', { name: 'parser.go' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('group', { name: 'Contents of parser.go' })).toContainText('package parser')
})

test('searches by name and renders Markdown', async ({ page, rightApp }) => {
  await page.goto(rightApp.launchUrl)
  await openSession(page, reviewTitle)
  await openPanel(page)
  await showFiles(page)
  await page.getByRole('searchbox', { name: 'Search files' }).fill('guide')
  const results = page.getByRole('tree', { name: 'Search results' })
  await expect(results.getByRole('treeitem', { name: /^guide\.md/ }).locator('mark')).toHaveText('guide')
  await expect(page.getByText(/^\d+ match(es)?$/)).toBeVisible()
  await results.getByRole('treeitem', { name: /^guide\.md/ }).click()
  await expect(page.getByRole('group', { name: 'Rendered guide.md' }).getByRole('heading', { name: 'Guide' })).toBeVisible()
  await page.getByRole('button', { name: 'Show source' }).click()
  await expect(page.getByRole('group', { name: 'Source of guide.md' })).toContainText('# Guide')
})

test('previews images and keeps an SVG inert', async ({ page, rightApp }) => {
  const violations = await watchCsp(page)
  await page.goto(rightApp.launchUrl)
  await openSession(page, reviewTitle)
  const title = await page.title()
  await openPanel(page)
  await openFromTree(page, 'assets', 'logo.png')
  const png = page.getByRole('img', { name: 'logo.png' })
  await expect.poll(() => png.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1)
  await expect(png).toHaveAttribute('src', /^blob:/)

  await openFromTree(page, 'assets', 'logo.svg')
  const svg = page.getByRole('img', { name: 'logo.svg' })
  await expect.poll(() => svg.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(64)
  await page.getByRole('button', { name: 'Actual size' }).click()
  await expect(page.getByRole('button', { name: 'Actual size' })).toHaveAttribute('aria-pressed', 'true')
  expect(await page.title()).toBe(title)
  expect(await page.locator('svg script').count()).toBe(0)
  expect(violations).toEqual([])
})

test('refuses big, huge and binary files the way it says', async ({ page, rightApp }) => {
  await page.goto(rightApp.launchUrl)
  await openSession(page, reviewTitle)
  await openPanel(page)
  await openFromTree(page, 'logs', 'big.log')
  await expect(page.getByText('Showing the first 5,000 lines.')).toBeVisible()
  await openFromTree(page, 'logs', 'huge.log')
  await expect(page.getByText('This file is over 32 MiB, too large to preview.')).toBeVisible()
  await openFromTree(page, 'assets', 'data.bin')
  await expect(page.getByText('This file is binary and has no preview.')).toBeVisible()
})

test('the gateway refuses paths outside the working directory', async ({ page, rightApp }) => {
  await page.goto(rightApp.launchUrl)
  await expect(page.getByRole('navigation', { name: 'Sessions' })).toBeVisible()
  const statuses = await page.evaluate(async () => {
    const token = sessionStorage.getItem('crush.token')
    const ask = async (url: string) => (await fetch(url, { headers: { Authorization: `Bearer ${token}` } })).status
    const file = (path: string) => `/api/workspace/file?path=${encodeURIComponent(path)}`
    const search = await fetch('/api/workspace/search?q=passwd', { headers: { Authorization: `Bearer ${token}` } })
    return {
      climb: await ask(file('../../etc/passwd')),
      absolute: await ask(file('/etc/passwd')),
      throughLink: await ask(file('elsewhere/etc')),
      listLink: await ask('/api/workspace/files?path=elsewhere'),
      searchMatches: ((await search.json()) as { matches: unknown[] }).matches.length,
      noToken: (await fetch(file('docs/guide.md'))).status,
    }
  })
  expect(statuses).toEqual({ climb: 403, absolute: 403, throughLink: 403, listLink: 403, searchMatches: 0, noToken: 401 })
})

test('reviews the session’s changes from the chat and follows a new edit', async ({ page, rightApp }) => {
  await page.goto(rightApp.launchUrl)
  await openSession(page, reviewTitle)
  const log = page.getByTestId('conversation-log')
  await log.locator('[data-tool="edit"]').getByRole('button').first().click()
  await log.getByRole('button', { name: 'Review the changes: parser.go' }).click()
  await expect(page.getByRole('tab', { name: 'Review' })).toBeFocused()
  const select = page.getByRole('combobox', { name: 'Changed file' })
  await expect(select).toHaveValue(/internal\/parser\/parser\.go$/)
  await expect(select.locator('option:checked')).toHaveText(/\+1 −1$/)
  const panel = page.getByRole('complementary', { name: 'Side panel' })
  await expect(panel.locator('[data-kind="add"]').first()).toContainText('func Parse() error')

  writeFileSync(rightApp.editFile, '')
  await expect(select.locator('option:checked')).toHaveText(/\+3 −1$/)
  await expect(panel.locator('[data-kind="add"]', { hasText: 'func tokenize' })).toBeVisible()

  await select.selectOption({ index: 2 })
  await expect(page.getByRole('button', { name: 'Open notes.md' })).toHaveAttribute('aria-disabled', 'true')
  await select.selectOption({ index: 0 })
  await page.getByRole('button', { name: 'Open parser.go' }).click()
  // The preview reads the file on disk; the fake's edit is history only.
  await expect(page.getByRole('group', { name: 'Contents of parser.go' })).toContainText('package parser')
})

test('the layout survives a reload, per session', async ({ page, rightApp }) => {
  await page.goto(rightApp.launchUrl)
  await openSession(page, reviewTitle)
  await openPanel(page)
  await showFiles(page)
  await page.getByRole('button', { name: 'Split the side panel' }).click()
  await expect(page.getByRole('tablist', { name: 'Right pane tabs' })).toBeVisible()

  await page.reload()
  await openSession(page, reviewTitle)
  await expect(page.getByRole('tablist', { name: 'Left pane tabs' })).toContainText('Files')
  await expect(page.getByRole('tablist', { name: 'Right pane tabs' })).toContainText('New tab')

  await openSession(page, 'Compose a prompt')
  await expect(page.getByRole('button', { name: 'Side panel' })).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByRole('complementary', { name: 'Side panel' })).toHaveCount(0)
  await openSession(page, reviewTitle)
  await expect(page.getByRole('tablist', { name: 'Left pane tabs' })).toBeVisible()
})

test('closing a tab with Delete hands the focus to the next tab', async ({ page, rightApp }) => {
  await page.goto(rightApp.launchUrl)
  await openSession(page, reviewTitle)
  await openPanel(page)
  await openFromTree(page, 'docs', 'guide.md')
  await page.getByRole('tab', { name: 'guide.md' }).focus()
  await page.keyboard.press('Delete')
  await expect(page.getByRole('tab', { name: 'guide.md' })).toHaveCount(0)
  await expect(page.getByRole('tab', { name: 'Files' })).toBeFocused()
})

test('a narrow window lays the panel over the conversation, and Escape hands the focus back', async ({ page, rightApp }) => {
  await page.setViewportSize({ width: 700, height: 900 })
  await page.goto(rightApp.launchUrl)
  await page.getByRole('button', { name: 'Open sidebar' }).click()
  await openSession(page, reviewTitle)
  await openPanel(page)
  await expect(page.locator('main')).toHaveAttribute('inert', '')
  await expect(page.getByRole('tab', { name: 'New tab' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('complementary', { name: 'Side panel' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Side panel' })).toBeFocused()
})
```

- [ ] **Step 3: Scan the side panel with axe in both themes**

Add to `web/e2e/accessibility.spec.ts`, at the end:

```ts
// openRightSession opens the m5 review session.
async function openRightSession(page: Page, launchUrl: string) {
  await page.goto(launchUrl)
  await page.getByRole('navigation', { name: 'Sessions' }).getByText('Review the parser edit', { exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Review the parser edit' })).toBeVisible()
}

for (const theme of ['light', 'dark'] as const) {
  test(`the side panel's tree, search and previews have no serious violations (${theme})`, async ({
    page,
    rightApp,
  }) => {
    const violations = await watchCsp(page)
    await openRightSession(page, rightApp.launchUrl)
    if (theme === 'dark') {
      await darkTheme(page)
    }
    await page.getByRole('button', { name: 'Side panel' }).click()
    await expect(page.getByRole('list', { name: 'Open a tab' })).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])

    await page.getByRole('list', { name: 'Open a tab' }).getByRole('button', { name: /^Files/ }).click()
    const tree = page.getByRole('tree', { name: 'Workspace files' })
    await tree.getByRole('treeitem', { name: /^internal/ }).click()
    await tree.getByRole('treeitem', { name: /^parser$/ }).click()
    await expect(tree.getByRole('treeitem', { name: /^parser\.go/ })).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])

    await page.getByRole('searchbox', { name: 'Search files' }).fill('guide')
    const results = page.getByRole('tree', { name: 'Search results' })
    await expect(results.getByRole('treeitem', { name: /^guide\.md/ })).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])

    await page.getByRole('button', { name: 'Split the side panel' }).click()
    await page.getByRole('tab', { name: 'Files' }).click()
    await results.getByRole('treeitem', { name: /^guide\.md/ }).click()
    await expect(page.getByRole('group', { name: 'Rendered guide.md' })).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])

    await page.getByRole('searchbox', { name: 'Search files' }).fill('')
    await tree.getByRole('treeitem', { name: /^parser\.go/ }).click()
    await expect(page.getByRole('group', { name: 'Contents of parser.go' })).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])

    await tree.getByRole('treeitem', { name: /^assets/ }).click()
    await tree.getByRole('treeitem', { name: /^logo\.png/ }).click()
    await expect(page.getByRole('img', { name: 'logo.png' })).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])
    expect(violations, `the ${theme} side panel broke the content security policy`).toEqual([])
  })

  test(`the review tab has no serious violations (${theme})`, async ({ page, rightApp }) => {
    const violations = await watchCsp(page)
    await openRightSession(page, rightApp.launchUrl)
    if (theme === 'dark') {
      await darkTheme(page)
    }
    await page.getByRole('button', { name: 'Side panel' }).click()
    await page.getByRole('list', { name: 'Open a tab' }).getByRole('button', { name: /^Review/ }).click()
    await expect(page.getByRole('combobox', { name: 'Changed file' })).toBeVisible()
    await expect(page.locator('[data-kind="del"]').first()).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])
    await page.getByRole('button', { name: 'Wrap lines' }).click()
    expect(await seriousViolations(page)).toEqual([])
    expect(violations, `the ${theme} review tab broke the content security policy`).toEqual([])
  })
}
```

- [ ] **Step 4: Run the browser suite**

Run: `cd web && npm run build && LD_LIBRARY_PATH=/tmp/alsa-stub npx playwright test e2e/right.spec.ts e2e/accessibility.spec.ts; cd ..`
Expected: every case passes. An axe violation is fixed in the sheet or
the markup that owns it (never by an exclusion) and the colour pair
pinned in `rightColors.test.ts`; a failed focus case is fixed in the
component, not by a wait.

- [ ] **Step 5: Write the spec's M5 notes**

In `docs/superpowers/specs/2026-11-27-web-ui-dsh-design.md`, "Error
handling", replace the `GET /api/workspace/file` bullet with:

```markdown
- The workspace routes refuse with explicit codes: 400 `bad_path` (a NUL
  byte), 403 `outside_workspace` (an absolute path, a `..` escape or a
  symlink that resolves outside), 404 `not_found`, 400 `not_a_file` or
  `not_a_directory`, 413 `file_too_large` (over 32 MiB, refused from the
  file's stat before any read) and 415 `unsupported_type` (anything but
  UTF-8 text, an SVG that is text, or a PNG, JPEG, GIF, WebP, BMP or ICO
  whose bytes match its name). A file answer carries its own
  `default-src 'none'; sandbox` policy and `Content-Disposition:
  attachment`.
```

and add after "Known limitations (M4)":

```markdown
### Known limitations (M5)

- The file tree has no file watch: it reads its levels again on Refresh,
  on the open session's file events and at its runs' ends, so a file
  changed outside Crush shows after a refresh.
- The review tab shows each file from its first version to its latest
  in the session and its subagents, unified only (no split view, no
  version range); a diff over 5,000 lines shows its head, a diff over
  the 1 MiB answer cap shows the cut unified text, and a side over 8 MiB
  has no diff.
- A preview draws the first 512 KiB or 5,000 lines of a text, highlights
  only under the chat's 16 KiB cap, and does not follow its file until
  Reload. Text must be UTF-8: a UTF-16 file reads as binary.
- Tabs do not drag and panes do not float; a tab moves with "Move the
  tab to the other pane". A tab's close mark is pointer-only; the
  keyboard closes a tab with Delete.
- The side panel belongs to a session: with none open there is no
  panel. Its width is not saved; its layout is, per session, in the
  browser.
- The search matches names, or paths when the query holds a slash, by
  substring: at most 200 matches, within 3 s and 200,000 entries.
  Ignored folders are not searched, while the tree lists them greyed.
- Tool and history paths are matched against the working directory with
  `/` separators, so on Windows the chat's file rows offer no side panel
  actions.
```

- [ ] **Step 6: Run the whole web suite and the e2e suite**

Run: `cd web && npm test && npm run build && npm run budget && LD_LIBRARY_PATH=/tmp/alsa-stub npm run e2e; cd ..`
Expected: every unit test and every browser spec passes (shell, chat,
composer, interactions, right and accessibility).

- [ ] **Step 7: Commit**

```bash
git add web/e2e docs/superpowers/specs/2026-11-27-web-ui-dsh-design.md internal/web/dist
git commit -m "test(web): cover the right sidebar in the browser"
```

---
## Task 16: Whole-branch verification

No commit: this task either passes or sends the work back to the task
that broke it. Run it on `crush/web-ui-m5` after Task 15, from a clean
tree (`git status --porcelain` prints nothing).

**Files:** none.

**Interfaces:**
- Consumes: every task above.
- Produces: a verified M5, the baseline M6 builds on.

- [ ] **Step 1: Run the Go side**

```bash
export PATH="$HOME/.local/bin:$PATH"
go build ./...
go test ./internal/web/... ./internal/wire/... -count=1 -race
go test ./internal/web -run 'TestEveryRouteRequiresTheToken|TestStateChangingRequestsNeedAnOrigin|TestStaticServedWithoutAuthAndHeaders|TestGoldenCoversEveryFrameType|TestFrameGolden|TestWorkspaceFilesRefusesPathsOutside|TestWorkspaceFileRefusesOutsideAndSpecialPaths|TestOpenWorkspaceRefusesALinkSwappedInAfterTheCheck|TestWorkspaceFileAnswersCarryTheirOwnPolicy|TestWorkspaceFileRefusesAFileOverTheCap|TestWorkspaceFileRefusesAFIFOWithoutBlocking|TestWorkspaceSearchNeverFollowsSymlinks' -count=1 -v
go test ./internal/web/... -count=5
go vet ./...
gofumpt -l . | tee /tmp/gofumpt-m5.txt
test ! -s /tmp/gofumpt-m5.txt
task lint
./scripts/check_log_capitalization.sh
```

Expected: the build prints nothing; every package reports `ok`, five
times over for the repeated run; each named test prints `--- PASS`,
and `TestEveryRouteRequiresTheToken` now walks the three workspace
routes; `TestFrameGolden` passes with the golden unchanged (no frame was
added); `go vet` and `gofumpt -l` are quiet; `task lint` and the log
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
`Shiki: lazy`, `KaTeX: lazy`, `Composer extras: lazy`, `Trigger menu:
lazy` and `Right panel: lazy` with first paint under 600 KiB (record the
figure against M4's 244.9 KiB in the PR description); the committed
build matching a fresh one byte for byte.

- [ ] **Step 3: Run the browser suite twice**

```bash
cd web && LD_LIBRARY_PATH=/tmp/alsa-stub npm run e2e && LD_LIBRARY_PATH=/tmp/alsa-stub npm run e2e && cd ..
```

Expected: the shell, chat, composer, interactions, right and
accessibility specs pass both times.

- [ ] **Step 4: Check the global rules hold in the source**

```bash
grep -rnE 'dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML' web/src --include=*.ts --include=*.tsx | grep -v '\.test\.' || echo "no HTML injection"
grep -rnE "new Function|\beval\(" web/src || echo "no eval"
grep -rnE "style=\{\{" web/src --include=*.tsx | grep -v 'conversation/Conversation.tsx' || echo "inline style only for virtualizer geometry"
grep -rnE "localStorage|sessionStorage" web/src/right --include=*.ts --include=*.tsx | grep -v '\.test\.' || echo "the side panel reaches storage only through the Storage it is given"
grep -rnE 'role="(alert|status)"|aria-live' web/src --include=*.tsx | grep -v '\.test\.'
grep -rln "4b399c39a6d1479cd84ca591b4d7c88e24d38a96" web/src | sort
grep -n "right/" web/THIRD_PARTY_NOTICES.md
grep -rn "from './RightPanel'\|from \"./RightPanel\"" web/src --include=*.ts --include=*.tsx | grep -v "import type" | grep -v '\.test\.' || echo "RightPanel is reached only through its dynamic import"
grep -rnE "right/(files/(FileTree|FilesTab|rows|searchTree)|preview/|review/|RightPanel'|Pane'|GuideTab'|bodies')" web/src --include=*.ts --include=*.tsx | grep -v '\.test\.' | grep -v '^web/src/right/' || echo "nothing outside right/ imports the lazy side panel"
```

Expected: the six echoes; the live-region list names exactly the files
it named at the M4 merge (`app/Toaster.tsx`,
`conversation/ReplyStatus.tsx`, `chat/CopyButton.tsx`,
`conversation/EndOfTurn.tsx`, plus the pre-M3 alerts in
`sidebar/Sidebar.tsx` and `conversation/Conversation.tsx`) and nothing
under `web/src/right`; the DSH-pinned list now also names the ten files
of this plan's lift table, each listed in `web/THIRD_PARTY_NOTICES.md`.

- [ ] **Step 5: Check the milestone by hand**

Run `go run . --web` in a real repository and confirm, in the tab:

1. The header's Side panel button opens the panel at about 45% of the
   window with the guide focused; Files and Review open from it; the
   panel drags between 320 px and the point where the conversation
   keeps 400 px; collapsing returns the focus to the button.
2. The tree lists the repository with `.git` and ignored folders greyed;
   a link out of the repository is greyed and does nothing; the arrow
   keys, Home, End and Enter work with a screen reader announcing level
   and position.
3. A search for part of a file name finds it under its folders with the
   match underlined; Escape clears the field; a folder in the results
   opens in the tree.
4. A Go file previews highlighted with line numbers, a README renders,
   a PNG and an SVG draw (the SVG's scripts, if any, never run), a
   binary says it has no preview, and a 40 MB log says it is too large.
5. After the agent edits files, the Review tab lists them with the same
   counts the TUI sidebar shows; a new edit during a run updates the
   list; a subagent's edit shows when its parent's run ends; "Review the
   changes" on a chat edit row opens that file.
6. Split, move a tab, close a pane, reload: each session keeps its own
   layout; another session's panel is closed until opened.
7. Below 768 px the panel covers the conversation and Escape closes it
   with the focus on the header button.
8. Light and dark themes keep every tab legible; the console shows no
   CSP report.

---

### M4 carries: disposition

The M4 ledger names no deferred item for M5. The ones this plan touches:

- **`aria-label` on a generic element is prohibited** (Task 17 of M4,
  fixed in the final wave with `role="group"`): every scroll region this
  plan adds is a `role="group"` with its label (previews, image, diff).
- **The manual checks M4 still owes** (headed Chrome's password save
  prompt, the IME and screen reader passes): untouched by M5 and still
  owed; Step 5 above adds the side panel's own screen reader check.

### Decisions this plan made that the brief did not

- **Images reach the page as `blob:` URLs fetched with the token**, not
  as `<img src="/api/…">`, because the gateway authenticates with a
  bearer header no image request can send. Cost if wrong: a 32 MiB image
  is held twice (blob and decode) while shown.
- **A binary other than a vouched image is refused (415), not served.**
  Cost if wrong: no "download" of a binary from the tab.
- **SVG is drawn as an image** (an `<img>` never runs an SVG's script,
  and a `blob:` document inherits the page's CSP), with a `sandbox`
  policy on the file answer. Cost if wrong: a crafted SVG could still be
  opened as a document from the image's context menu, where the page's
  CSP blocks its inline script.
- **The search is substring on names (a slash switches to paths), not
  fuzzy, and skips ignored folders.** Cost if wrong: `prsr` finds no
  `parser`.
- **The tree lists ignored entries greyed instead of hiding them**, DSH's
  "hidden" treatment. Cost if wrong: a `node_modules` folder sits in the
  tree.
- **The review tab is one per layout with a file selector, first version
  to latest**, mapping DSH's per-turn review onto per-session history.
  Cost if wrong: no turn-by-turn review.
- **The dock is two panes side by side, no drag, no float**; a tab moves
  with a button. Cost if wrong: less than DSH's dock.
- **The tab close mark is a pointer-only span**, Delete for the
  keyboard, so the tablist owns tabs only and axe passes without
  exclusions. Cost if wrong: a keyboard user must know Delete (announced
  through `aria-keyshortcuts`).
- **The header toggle stays while the panel shows** (DSH hides it), so
  collapse always has a focus target. Cost if wrong: one more button in
  the header.
- **No panel without a selected session**; the layout key is the session
  id. Cost if wrong: browsing files needs a session open.
- **The panel width lives in memory**, like the left sidebar's. Cost if
  wrong: a reload restores the default width.
- **Preview caps of 512 KiB and 5,000 lines; highlighting keeps the
  chat's 16 KiB cap.** Cost if wrong: a 20 KiB source file previews
  plain.
- **20 tabs per layout, 64 saved layouts.** Cost if wrong: the leftmost
  inactive tab closes when a 21st opens.
- **The file tree is one store for the tab**, shared across sessions,
  since there is one working directory. Cost if wrong: none visible.

### Open questions that need a ruling

1. SVG previews: draw as an `<img>` from a `blob:` URL (this plan), or
   show SVG as code only?
2. Highlighting in previews: keep the chat's 16 KiB Shiki cap (this
   plan), or raise it for the side panel (a separate `useHighlight` cap
   costs one more prop)?
3. Binary files: refuse with 415 (this plan), or serve the bytes with an
   explicit download action?
4. Ignored entries: list greyed (this plan, DSH parity), or hide behind
   a toggle?
5. The review tab's range: first version to latest (this plan, the TUI
   sidebar's numbers), or also a per-turn or last-edit view?
6. A panel with no session open: none (this plan), or a session-less
   layout for browsing files?
7. The header toggle: always visible (this plan), or hidden while the
   panel shows as in DSH?

### Notes for whoever executes this

- The Go tests must keep working at every intermediate commit; only
  Tasks 1, 2, 3 and 14 touch Go.
- `web/node_modules` is absent in a fresh worktree: Task 4's Step 1 runs
  `npm ci` once; later tasks assume it.
- Tasks 4 and 5 add modules nothing mounts yet; Task 7 is the first to
  move the budget, and the lazy chunk keeps the move small.
- The guide offers only the kinds `tabBodies` holds, so after Task 7 it
  says "Nothing to open here yet." until Task 8 registers Files; the
  Task 7 tests inject their own bodies.
- `docs/web-mode.md` keeps its "being rebuilt" note and the preview
  banner stays until M6.
- The fsext common ignore list covers `build`, `out`, `bin`, `dist` and
  `*.log` without any `.gitignore`: a test entry with one of those names
  is ignored, so the Go tests avoid them unless the case is about it.
