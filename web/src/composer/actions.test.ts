import { describe, expect, it, vi } from 'vitest'

import type { ComposerApi } from './api'
import { actionSource, runAction } from './actions'

function api(overrides: Partial<ComposerApi>): ComposerApi {
  return overrides as ComposerApi
}

// signal is a live signal: every source takes the one it is given.
const signal = new AbortController().signal

describe('the Crush actions', () => {
  it('lists the actions that match, with their detail', async () => {
    const items = await actionSource().fetch('no', signal)
    expect(items).toEqual([
      { id: 'action:note', label: '/note', detail: 'Add a note to the session', pick: { kind: 'action', action: 'note' } },
    ])
    expect((await actionSource().fetch('', signal)).map((item) => item.label)).toEqual([
      '/compact',
      '/export',
      '/goal',
      '/loop',
      '/note',
      '/ask',
    ])
  })

  it('matches an action on its id and label, never its description', async () => {
    // "summarize" is only in /compact's detail, never in its id or label.
    expect(await actionSource().fetch('summarize', signal)).toEqual([])
    expect((await actionSource().fetch('COMPACT', signal)).map((item) => item.label)).toEqual(['/compact'])
  })

  it('answers each action with where its result belongs', async () => {
    const calls = api({
      summarize: vi.fn(async () => undefined),
      exportSession: vi.fn(async () => '/repo/session.md'),
      automation: vi.fn(async (_s: string, name: string, args: string) => `${name}: ${args}`),
      addNote: vi.fn(async () => undefined),
      ask: vi.fn(async () => 'Recursive descent.'),
    })
    await expect(runAction(calls, 's1', 'compact', '')).resolves.toEqual({ kind: 'toast', text: 'Compacting the session.' })
    await expect(runAction(calls, 's1', 'export', '')).resolves.toEqual({ kind: 'toast', text: 'Exported to /repo/session.md' })
    await expect(runAction(calls, 's1', 'goal', 'ship it')).resolves.toEqual({ kind: 'goal', reply: 'goal: ship it' })
    await expect(runAction(calls, 's1', 'loop', '10m check')).resolves.toEqual({ kind: 'toast', text: 'loop: 10m check' })
    await expect(runAction(calls, 's1', 'note', 'buy milk')).resolves.toEqual({ kind: 'toast', text: 'Note added.' })
    await expect(runAction(calls, 's1', 'ask', 'How?')).resolves.toEqual({ kind: 'answer', question: 'How?', answer: 'Recursive descent.' })
    expect(calls.addNote).toHaveBeenCalledWith('s1', 'buy milk')
    // The goal strip's Status and Clear are the same arguments the TUI's
    // palette items send, through the same automation route.
    await runAction(calls, 's1', 'goal', 'status')
    await runAction(calls, 's1', 'goal', 'clear')
    expect(calls.automation).toHaveBeenCalledWith('s1', 'goal', 'status')
    expect(calls.automation).toHaveBeenCalledWith('s1', 'goal', 'clear')
  })

  it('refuses a note or a side question with no text before any request', async () => {
    const addNote = vi.fn()
    await expect(runAction(api({ addNote }), 's1', 'note', '  ')).rejects.toThrow('Write the note after /note.')
    await expect(runAction(api({}), 's1', 'ask', '')).rejects.toThrow('Write the question after /ask.')
    expect(addNote).not.toHaveBeenCalled()
  })
})
