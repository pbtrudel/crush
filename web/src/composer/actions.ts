import type { ComposerApi } from './api'
import { matches } from './sources/slash'
import type { ActionId, MenuItem, TriggerSource } from './triggers/types'

export interface ActionSpec {
  id: ActionId
  label: string
  detail: string
  // TakesText puts a leading chip in the editor; the text after it is the
  // action's argument. One that takes none runs on the pick.
  takesText: boolean
  // NeedsSession marks an action that acts on a session. As in the TUI's
  // palette, one is not offered until a session exists, and a stored chip
  // of one is refused. Goals and loops create a session on demand, and a
  // note is added to the session a first attempt makes.
  needsSession: boolean
}

export const actionSpecs: readonly ActionSpec[] = [
  { id: 'compact', label: '/compact', detail: 'Summarize the session to free its context', takesText: false, needsSession: true },
  { id: 'export', label: '/export', detail: 'Write the session to a Markdown file', takesText: false, needsSession: true },
  { id: 'goal', label: '/goal', detail: 'Set a goal for the session; status or clear', takesText: true, needsSession: false },
  { id: 'loop', label: '/loop', detail: 'Repeat a prompt on a schedule; status or clear', takesText: true, needsSession: false },
  { id: 'note', label: '/note', detail: 'Add a note to the session', takesText: true, needsSession: false },
  { id: 'ask', label: '/ask', detail: 'Ask a side question; nothing joins the conversation', takesText: true, needsSession: true },
]

// startsTurn reports whether a run of the action with this argument starts
// a turn the agent delivers. It follows the TUI's /goal and /loop
// subcommands (internal/ui/model/automation.go): a goal or loop that only
// reports, clears or cancels works without the agent, while /compact
// starts a turn. A bare or flag-only /goal counts as turn-starting on
// purpose: the terminal is the only side that classifies its flags, and a
// goal run may merely report its status, so the tab cannot rule a turn
// out. A bare /loop is turn-starting too. /export, /note and /ask never
// are.
export function startsTurn(id: ActionId, text: string): boolean {
  const argument = text.trim()
  switch (id) {
    case 'goal':
      return argument !== 'status' && argument !== 'clear'
    case 'loop':
      return argument !== 'status' && argument !== 'clear' && !argument.startsWith('cancel ')
    case 'compact':
      return true
    default:
      return false
  }
}

// actionSource is the Crush group of the / menu. It is the one source that
// needs nothing from the gateway: the six actions are the tab's own. With
// no session open it lists only the actions that can work without one.
export function actionSource(hasSession: boolean): TriggerSource {
  return {
    name: 'actions',
    title: 'Crush',
    trigger: '/',
    fetch: async (query) =>
      actionSpecs
        .filter((spec) => (hasSession || !spec.needsSession) && matches(query, spec.id, spec.label))
        .map(
          (spec): MenuItem => ({
            id: `action:${spec.id}`,
            label: spec.label,
            detail: spec.detail,
            pick: { kind: 'action', action: spec.id },
          }),
        ),
  }
}

// ActionRefusal is a refusal the action raises itself, before any request;
// its message says what to write.
export class ActionRefusal extends Error {}

// refusal answers why an action cannot start with this text, or null when
// it can. A note or a side question with no text says what to write; the
// check runs before any session is created or any request is sent.
export function refusal(id: ActionId, text: string): string | null {
  const argument = text.trim()
  if (id === 'note' && argument === '') {
    return 'Write the note after /note.'
  }
  if (id === 'ask' && argument === '') {
    return 'Write the question after /ask.'
  }
  return null
}

export type ActionResult =
  | { kind: 'toast'; text: string }
  | { kind: 'answer'; question: string; answer: string }
  | { kind: 'goal'; reply: string }

// runAction calls the route an action stands for and answers where its
// result belongs. A note or a side question with no text is refused here,
// with a sentence that says what to do, before any request.
export async function runAction(
  api: ComposerApi,
  sessionId: string,
  id: ActionId,
  text: string,
): Promise<ActionResult> {
  const argument = text.trim()
  const refused = refusal(id, text)
  if (refused !== null) {
    throw new ActionRefusal(refused)
  }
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
      await api.addNote(sessionId, argument)
      return { kind: 'toast', text: 'Note added.' }
    case 'ask':
      return { kind: 'answer', question: argument, answer: await api.ask(sessionId, argument) }
  }
}
