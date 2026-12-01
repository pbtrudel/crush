# Discord Remote Control (`/rc`)

`/rc` binds a Discord thread to the live session running in your terminal.
Everything the agent does is mirrored into the thread, and anything typed
in the thread is injected back into the same session — from the prompt, to
tool calls, to permission prompts, to slash commands. The terminal and
Discord stay in sync the whole time: prompts typed remotely appear in the
TUI as normal user messages, and prompts typed locally are echoed to the
thread.

This feature only exists in this fork.

## Setup

1. Create a Discord application and bot at
   <https://discord.com/developers/applications>.
2. Under **Bot**, enable the **MESSAGE CONTENT INTENT** (without it the
   bot cannot read message text; the bridge will report the gateway
   error if it is missing).
3. Invite the bot to your server with the **Create Public Threads**,
   **Send Messages**, **Add Reactions**, and **Read Message History**
   permissions.
4. Export three environment variables, all required:

   ```bash
   export DISCORD_BOT_TOKEN="..."      # bot token
   export DISCORD_CHANNEL_IDS="..."    # comma-separated channel ids; the first is used
   export DISCORD_ALLOWED_USER_IDS="..."  # comma-separated user ids allowed to drive the session
   ```

   The allow-list is mandatory: the bridge refuses to start without it,
   because any member of the server who can post in the thread (and any
   other bot, through reactions) could otherwise drive your session and
   approve permission prompts. Copy a user id from Discord with
   **Right click a user → Copy User ID** (Developer Mode must be on).

5. Start Crush, type `/rc` (or `/remote_control`, `/discord`) in the
   command palette and pick **Toggle Remote Control (Discord)**.

A thread named after the session appears in the configured channel with a
banner showing the model, mode, and YOLO state. Run `/rc` again — or
`/rc off` in the thread — to end remote control; the session itself keeps
running in the terminal.

## What gets mirrored

- A single **status footer** lives at the bottom of the thread. It
  animates while the agent works (spinner, current state — thinking,
  writing, editing, searching, running a command — and an elapsed
  timer) and carries the per-turn tool summary, e.g.
  `🔧 bash ×4 · read ×2 · edit ×1 · (1 failed)`, plus usage metrics,
  e.g. `📊 context 43% · cache 89%` (same formulas as the TUI sidebar).
- Assistant text streams into the transcript as it is written, above the
  footer. A long answer is split across several messages so none of it is
  cut short; it stays in place when the step finishes. Thinking blocks
  appear as a one-line summary (`🧠 thought for 12s`).
- Tool calls and their results are never posted: tool activity appears
  only as counts in the footer, and failures only as a `(N failed)`
  tally — command output stays in the terminal session.
- Prompts typed in the terminal are echoed with a `💻 (terminal)` marker.
- The session title renames the thread once it is generated.
- Token usage details remain available via `/status` and `/tokens`.

## Commands

Type these in the thread:

| Command | Action |
| --- | --- |
| `/help` | Command list, including custom commands |
| `/status` | Session title, model, effort, mode, YOLO, queue, tokens |
| `/model <query>` | Switch the main model (fuzzy match, exact `provider/model` wins) |
| `/models [query]` | List available models for configured providers |
| `/effort [level\|auto]` | Show or set the reasoning effort for the current model; `auto` restores the model default |
| `/btw <question>` | Ask a side question about the session without adding it to the conversation; bare `/btw` repeats the last answer |
| `/plan`, `/code` | Switch input mode |
| `/yolo [on\|off]` | Toggle permission prompts |
| `/stop` | Cancel the running turn |
| `/compact` (alias `/summarize`) | Compact the session; the thread reports tokens before/after and messages kept |
| `/clear` (alias `/new`) | Start a fresh session with an empty context; the thread stays, the previous session stays on disk |
| `/queue` | List queued prompts |
| `/tokens`, `/title` | Usage and session title |
| `/allow`, `/allow-session`, `/deny [tool]` | Resolve a pending permission |
| `/answer <text\|#n>` | Answer a pending question |
| `/rc off` | End remote control |
| `/<custom-command> [args]` | Run a custom command from `~/.config/crush/commands` |

Agent questions are posted as one card per question, with that question's
choice buttons and a **Something else** button directly beneath it. The
card carries the full question and choice descriptions; a card too long
for one Discord message is split, with the buttons on the last part.
Pressing **Something else** opens a modal for a typed answer;
multi-question batches finish with a **Submit** row on the last
question's card. Buttons are answered through a dedicated interaction
path so they stay responsive while a prompt is running.

If the bot's application has native slash commands registered, invoking
one in the thread works too: it is acknowledged immediately and its output
is posted in the thread. Remote control registers the commands above
(including custom commands) in the control thread's guild at startup,
creating only the ones that are not already registered there, so typing
`/` in Discord lists them once. `/compact` and `/summarize` run the same
compaction, and `/clear` (or `/new`) clears the context exactly like the
typed command. Registered commands with no remote-control equivalent
reply with a hint pointing at `/help`. Native commands invoked outside
the control thread are ignored.

Reloading configuration in the terminal (`/reload`) applies the change in
place: the control thread stays connected to the same session, and the next
turn runs with the reloaded model and tools.

Anything else is sent to the agent as a prompt. A prompt that starts with
a literal `/` can be escaped with a backslash: `\/hello`.

## Permission prompts

Tool permission requests are posted as cards with ✅ (allow), 🔁 (allow
for the session), and ❌ (deny) reactions — or resolve them with
`/allow`, `/allow-session`, and `/deny`. The card updates once either
side resolves it, and the terminal dialog closes when Discord answers
first (and vice versa).

## Notes and limits

- The footer is kept as the last message in the thread. When content
  must appear above it (a response, a prompt, a permission card), the
  footer message is recycled to the bottom; bots can delete and
  re-create their own messages, so no extra Discord permission is
  needed for this.
- Remote control requires local mode: it does not work when
  `CRUSH_CLIENT_SERVER` is set.
- The bridge lives inside the running Crush process. Quitting Crush (or
  `/rc` again) posts a farewell in the thread and disconnects the bot;
  the thread itself is kept for history.
- Messages from bots are ignored, and only the users named in
  `DISCORD_ALLOWED_USER_IDS` may drive the session. The list is required;
  there is no "allow everyone" mode.
- Images attached in Discord are forwarded to the agent as attachments
  (up to 8 MiB each).
