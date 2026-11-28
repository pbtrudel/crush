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
  // walking reports a recalled prompt on screen: the arrows keep walking
  // until an edit or a reset ends the walk.
  walking(): boolean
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
    walking: () => index >= 0,
    reset: () => {
      index = -1
      stash = emptyDraft
    },
  }
}

// RecallSelector is one memoised recallList for one reader. It answers the
// same array while the user's prompts are unchanged, so a streamed
// assistant delta, which makes a new message array but leaves every user
// message as it was, neither rescans the prompts nor re-renders the
// composer.
export type RecallSelector = (messages: readonly WireMessage[] | undefined) => string[]

export function createRecallSelector(): RecallSelector {
  let lastMessages: readonly WireMessage[] | undefined
  let lastUsers: readonly WireMessage[] = []
  let lastList: string[] = []
  return (messages) => {
    if (messages === lastMessages) {
      return lastList
    }
    const users = messages === undefined ? [] : messages.filter((message) => message.role === 'user')
    if (users.length === lastUsers.length && users.every((message, index) => message === lastUsers[index])) {
      lastMessages = messages
      return lastList
    }
    lastMessages = messages
    lastUsers = users
    lastList = recallList(messages ?? [])
    return lastList
  }
}
