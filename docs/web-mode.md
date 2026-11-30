# Web mode

Web mode serves a running Crush to a browser tab. The terminal stays open
next to the tab, and either side can drive the work: prompts, permission
requests, questions, the input mode and the files are shared. The tab has a
sessions sidebar on the left, the conversation in the middle and a side
panel on the right.

The tab cannot fork a session or search the sessions yet; do both in the
terminal.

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
empty and shows a page headed "Crush web mode":

> This tab has no valid token. Run `/web` in the terminal to open a new link.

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
  session** act on one row; the tab refuses to delete a running session,
  or the one the terminal shows, and says why. **Settings** sits at the
  bottom of the sidebar. **Collapse sidebar** folds it to a rail; below
  768 px it opens as a drawer from **Open sidebar** at the top left.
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
- Previews of Markdown, code and images, each tab titled after its file,
  opened from the tree, the search, the review, or a tool row's **Open in
  the side panel**.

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
  mode they run in the server, so the section is not shown at all.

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
close it. While another dialog stands over the tab, only Settings lets
the keys through, and the list opens over it.

## Signing in to providers

Open the dialog with **Sign in to a provider…** at the bottom of the model
picker, or with **Sign in** beside a provider in Settings > Models and
providers; a provider already signed in reads **Sign in again**. When a provider login expires, a toast says so and carries a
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
provider's refresh command, such as `aws sso login`. The tab shows a card
titled **Refreshing AWS credentials** that names the command it runs, and an
info toast arrives with it: "AWS needs you to sign in: open the link in the
AWS card."

Until the command prints a URL the card says "Waiting for the sign-in
address…"; afterwards it carries a link, **Open the AWS sign-in page**, and
the address's host. **Hide** puts the card away for that refresh only: the
next refresh shows a card of its own.

A refresh that succeeds clears the card and toasts "AWS credentials
refreshed." A refresh that fails shows an error toast, "The AWS sign-in
failed: …", with the start of the command's output.

The command runs where Crush runs, next to the model calls. In client/server
mode that is the machine with the server. The terminal shows its own dialog
for the same refresh, and the tab's card follows it.

## GPG and SSH prompts

When a GPG operation or an SSH connection needs typed input or a
confirmation, Crush shows the prompt in the terminal and in the tab at the
same time, with the same title, message and details. A prompt that asks for a
secret has a field labelled **Passphrase**, **PIN** or **Password**;
**Unlock** sends it and **Cancel** dismisses it. A prompt that asks for a
confirmation has no field and offers **Yes** and **No**.

The first answer wins. When the terminal answers first, the prompt goes away
and the tab's dialog closes with it, with no notice. When the tab answers
first, the terminal dialog closes. A late answer from the tab is refused with
"The prompt was already answered or has expired.", as an info toast.

A security key touch works differently: the touch on the key is the approval,
so the tab offers no dialog and no buttons. It shows a notice card with the
prompt's own title, message and details, and an info toast, "Touch your
security key to continue." The terminal answers the prompt by itself, and an
answer or cancel from the tab is refused.

The tab sends the secret in the request body, clears the field when you
submit, and keeps no copy.

## Stopping web mode

Settings > Config > **Stop web mode** (press twice) disconnects every tab of
this gateway, and the settings dialog closes once the gateway takes it.
Each tab then shows "Crush has stopped. Run /web in Crush to reconnect."
The terminal keeps running and the session is untouched. The terminal's
command palette (`Ctrl+P`) lists **Stop Web Mode** while a gateway runs,
which does the same. Run `/web` to start a new gateway; the new link works
in the same tab. If the terminal exits instead, the tab says the session
ended and points at the same `/web` command.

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

- **The tab says "This tab has no valid token".** The tab has no valid
  token. Run `/web` in the terminal and open the link it shows. A tab left
  over from an earlier run cannot sign back in; close it.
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
