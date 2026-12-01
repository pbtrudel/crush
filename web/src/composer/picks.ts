import { errorText, type Toasts } from '../app/toasts'
import { actionSpecs } from './actions'
import type { CommandArgument, ComposerApi } from './api'
import type { ActionId, ComposerPick, PickEditor, SystemCommandId } from './triggers/types'

// ArgsRequest asks the argument form for a command's values, and runs it
// with them.
export interface ArgsRequest {
  title: string
  args: CommandArgument[]
  // initial holds what a refused run already typed, so its form comes back
  // filled in ready to run again.
  initial?: Record<string, string>
  run(values: Record<string, string>): Promise<void>
}

export interface PickDeps {
  api: ComposerApi
  // ensureSession answers the open session, creating one when none is.
  ensureSession(): Promise<string>
  toasts: Toasts
  askArgs(request: ArgsRequest): void
  // opened reports a run that went through. A session a first run had to
  // create is opened only now, never before: a refused run leaves the
  // person where they were.
  opened(sessionId: string): void
  // runPending says a run from this pick's session is still in flight. A
  // second run pick waits for it instead of starting another.
  runPending(): boolean
  // runStarted, runSucceeded and runSettled bracket the run a pick starts,
  // so the composer can refuse a prompt and close the menu while it is in
  // flight, and count a turn only once its request went through.
  runStarted(): void
  runSucceeded(sessionId: string): void
  runSettled(): void
  // runAction runs a Crush action that takes no text, on the pick. True
  // says it went through; the trigger is removed only then, so a refused
  // action leaves the draft as the person wrote it.
  runAction(id: ActionId, text: string): Promise<boolean>
  // runSystem runs a System command, which takes no text.
  runSystem(id: SystemCommandId): void
  // settle removes a run's typed trigger from the draft it was picked in.
  // The editor is the live one: a pick that finishes after a session
  // switch settles in the pick's own session instead.
  settle(editor: PickEditor, token: string): void
}

// runOrAsk runs a command at once, or asks for its arguments first. A
// refusal is a toast: the gateway's sentence names the missing argument or
// the reason it could not start. A form comes back with what was typed, so
// the reason can be fixed and the command run again.
function runOrAsk(
  deps: PickDeps,
  editor: PickEditor,
  title: string,
  args: CommandArgument[],
  run: (sessionId: string, values: Record<string, string>) => Promise<void>,
) {
  if (deps.runPending()) {
    return
  }
  // The typed trigger, captured before any await: after a switch the editor
  // shows another session's draft.
  const token = editor.token()
  const go = async (values: Record<string, string>) => {
    // A form can be submitted while another run of the session still owns
    // it. Nothing is started, and the form comes back with what was typed
    // rather than dropping it silently.
    if (deps.runPending()) {
      if (args.length > 0) {
        deps.askArgs({ title, args, initial: values, run: go })
      }
      return
    }
    deps.runStarted()
    try {
      const sessionId = await deps.ensureSession()
      await run(sessionId, values)
      // The request went through: only now does the run count as started.
      deps.runSucceeded(sessionId)
      // The trigger leaves the draft only once the run went through, so a
      // refused run leaves the person's draft as they wrote it. settle
      // chooses the session the pick came from, not the one on screen.
      deps.settle(editor, token)
      deps.opened(sessionId)
    } catch (cause) {
      deps.toasts.push('error', errorText(cause))
      if (args.length > 0) {
        deps.askArgs({ title, args, initial: values, run: go })
      }
    } finally {
      deps.runSettled()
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
      runOrAsk(deps, editor, `/${pick.command.title}`, pick.command.args, (sessionId, values) =>
        deps.api.runCommand(sessionId, pick.command.id, values),
      )
      return
    case 'mcp':
      runOrAsk(
        deps,
        editor,
        `/${pick.prompt.client_id}:${pick.prompt.prompt_id}`,
        pick.prompt.args,
        (sessionId, values) => deps.api.runMcpPrompt(sessionId, pick.prompt, values),
      )
      return
    case 'system':
      // A System command opens a dialog or flips a setting; nothing of it
      // belongs in the draft, so its trigger goes at once.
      editor.replace(null)
      deps.runSystem(pick.command)
      return
    case 'action': {
      // A text-taking action leaves a leading chip; Enter dispatches the
      // text after it. The others run on the pick, with nothing to type.
      const spec = actionSpecs.find((entry) => entry.id === pick.action)
      if (spec === undefined) {
        editor.replace(null)
        return
      }
      if (spec.takesText) {
        editor.replace({ kind: 'command', id: spec.id, label: spec.label })
        return
      }
      // The trigger stays in the draft until the action went through, and
      // settle removes it in the session the pick came from. A pick cannot
      // tell whether its span is still there without editing, so it runs
      // anyway and a stale span's false answer leaves the draft alone.
      const token = editor.token()
      void (async () => {
        if (await deps.runAction(spec.id, '')) {
          deps.settle(editor, token)
        }
      })()
      return
    }
  }
}

// skillFiles reads each skill chip as the Markdown file the agent gets, the
// same content the TUI attaches. A failure rejects the whole send: a prompt
// must not leave without the skill the person attached.
export async function skillFiles(api: ComposerApi, names: string[]): Promise<File[]> {
  return Promise.all(
    names.map(async (name) => {
      const attachment = await api.attachSkill(name)
      const fileName = attachment.name.endsWith('.md') ? attachment.name : `${attachment.name}.md`
      return new File([attachment.content], fileName, { type: attachment.mime_type })
    }),
  )
}
