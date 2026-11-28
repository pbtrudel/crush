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
}

export const actionSpecs: readonly ActionSpec[] = [
  { id: 'compact', label: '/compact', detail: 'Summarize the session to free its context', takesText: false },
  { id: 'export', label: '/export', detail: 'Write the session to a Markdown file', takesText: false },
  { id: 'goal', label: '/goal', detail: 'Set a goal for the session; status or clear', takesText: true },
  { id: 'loop', label: '/loop', detail: 'Repeat a prompt on a schedule; status or clear', takesText: true },
  { id: 'note', label: '/note', detail: 'Add a note to the session', takesText: true },
  { id: 'ask', label: '/ask', detail: 'Ask a side question; nothing joins the conversation', takesText: true },
]

// actionSource is the Crush group of the / menu. It is the one source that
// needs nothing from the gateway: the six actions are the tab's own.
export function actionSource(): TriggerSource {
  return {
    name: 'actions',
    title: 'Crush',
    trigger: '/',
    fetch: async (query) =>
      actionSpecs
        .filter((spec) => matches(query, spec.id, spec.label))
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
