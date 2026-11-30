import { act, render } from '@testing-library/react'
import { createElement, StrictMode, useEffect } from 'react'
import { describe, expect, it } from 'vitest'

import { HttpError } from '../api/http'
import { createAppStore } from '../store/app'
import type { AppState, AppStore } from '../store/app'
import type { Store } from '../store/store'
import { memoryStorage } from './storage'
import { createToasts, errorText, forwardGlobalErrors, maxToasts } from './toasts'

describe('createToasts', () => {
  it('keeps the newest toasts, oldest first', () => {
    const toasts = createToasts()
    for (let i = 0; i < maxToasts + 2; i += 1) {
      toasts.push('info', `toast ${i}`)
    }
    expect(toasts.get().map((toast) => toast.text)).toEqual(['toast 2', 'toast 3', 'toast 4', 'toast 5'])
  })

  it('dismisses one toast by id and tells its subscribers', () => {
    const toasts = createToasts()
    let calls = 0
    toasts.subscribe(() => {
      calls += 1
    })
    const id = toasts.push('error', 'refused')
    toasts.dismiss(id)
    toasts.dismiss(id)
    expect(toasts.get()).toEqual([])
    expect(calls).toBe(2)
  })

  it('bumps the newest toast instead of repeating it', () => {
    const toasts = createToasts()
    const first = toasts.push('info', 'Note added')
    const second = toasts.push('info', 'Note added')
    expect(toasts.get()).toHaveLength(1)
    // The toast stays one entry and keeps its id; the fresh object restarts
    // its clock in the toaster.
    expect(second).toBe(first)
    expect(toasts.get()[0].id).toBe(first)
    // Only the newest is compared: an older twin is a different toast.
    toasts.push('error', 'refused')
    toasts.push('info', 'Note added')
    expect(toasts.get()).toHaveLength(3)
  })

  it('keeps the action of the newest repeat', () => {
    const toasts = createToasts()
    const first = { label: 'Sign in', run: () => undefined }
    const second = { label: 'Sign in', run: () => undefined }
    toasts.push('error', 'anthropic asked you to sign in again.', first)
    toasts.push('error', 'anthropic asked you to sign in again.', second)
    expect(toasts.get()).toHaveLength(1)
    expect(toasts.get()[0].action).toBe(second)
  })

  it('gives up an info toast before an error when the stack overflows', () => {
    const toasts = createToasts()
    toasts.push('error', 'refused 0')
    toasts.push('info', 'Note added')
    for (let i = 1; i < maxToasts; i += 1) {
      toasts.push('error', `refused ${i}`)
    }
    // The note is newer than the oldest error and still goes first.
    expect(toasts.get().map((toast) => toast.text)).toEqual(['refused 0', 'refused 1', 'refused 2', 'refused 3'])
    toasts.push('error', 'refused 4')
    // With no info left, the oldest error is the one to go.
    expect(toasts.get().map((toast) => toast.text)).toEqual(['refused 1', 'refused 2', 'refused 3', 'refused 4'])
  })
})

describe('errorText', () => {
  it('answers the gateway sentence, or a fixed one for anything else', () => {
    expect(errorText(new HttpError(409, 'agent_busy', 'the agent is busy'))).toBe('the agent is busy')
    expect(errorText(new TypeError('Failed to fetch'))).toBe('Crush could not be reached. Try again.')
  })
})

// backgroundStore is a tab with two top-level sessions, Parser refactor (s1)
// and Tests (s2), showing s2.
function backgroundStore(): Store<AppState> & AppStore {
  const store = createAppStore(memoryStorage())
  store.set({
    sessions: [
      { id: 's1', parent_session_id: '', title: 'Parser refactor', message_count: 2, updated_at: 20, status: 'idle' },
      { id: 's2', parent_session_id: '', title: 'Tests', message_count: 0, updated_at: 10, status: 'idle' },
    ],
    selectedSessionId: 's2',
  })
  return store
}

describe('forwardGlobalErrors', () => {
  it('turns a global web_error into a toast, leaving no error behind', () => {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const stop = forwardGlobalErrors(store, toasts)
    store.applyFrame({ seq: 1, type: 'web_error', payload: { session_id: '', code: 'mcp_auth_failed', error: 'The MCP server could not be authorised.' } })
    expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'The MCP server could not be authorised.' }])
    expect(store.get().error).toBeNull()
    stop()
  })

  it("leaves the session on screen's error to its inline row", () => {
    const store = backgroundStore()
    const toasts = createToasts()
    const stop = forwardGlobalErrors(store, toasts)
    store.applyFrame({ seq: 1, type: 'web_error', payload: { session_id: 's2', code: 'prompt_failed', error: 'The prompt could not run.' } })
    expect(toasts.get()).toEqual([])
    expect(store.get().error?.session_id).toBe('s2')
    stop()
  })

  it('names the session whose background prompt failed', () => {
    const store = backgroundStore()
    const toasts = createToasts()
    const stop = forwardGlobalErrors(store, toasts)
    store.applyFrame({ seq: 1, type: 'web_error', payload: { session_id: 's1', code: 'prompt_failed', error: 'The prompt could not run.' } })
    expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'Parser refactor: The prompt could not run.' }])
    expect(store.get().error).toBeNull()
    stop()
  })

  it('names the session whose background start or compact failed', () => {
    for (const [code, sentence] of [
      ['agent_starting', 'Crush is starting the agent'],
      ['summarize_failed', 'The session could not be compacted.'],
    ] as const) {
      const store = backgroundStore()
      const toasts = createToasts()
      const stop = forwardGlobalErrors(store, toasts)
      store.applyFrame({ seq: 1, type: 'web_error', payload: { session_id: 's1', code, error: sentence } })
      expect(toasts.get(), code).toMatchObject([{ tone: 'error', text: `Parser refactor: ${sentence}` }])
      stop()
    }
  })

  it('falls back to "a session" when the row is gone', () => {
    const store = backgroundStore()
    const toasts = createToasts()
    const stop = forwardGlobalErrors(store, toasts)
    store.applyFrame({ seq: 1, type: 'web_error', payload: { session_id: 'deleted', code: 'summarize_failed', error: 'The session could not be compacted.' } })
    expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'a session: The session could not be compacted.' }])
    stop()
  })

  it('never toasts a subagent, whose agent row shows its error', () => {
    const store = backgroundStore()
    const toasts = createToasts()
    const stop = forwardGlobalErrors(store, toasts)
    store.applyFrame({ seq: 1, type: 'web_error', payload: { session_id: 'm1$c1', code: 'prompt_failed', error: 'The prompt could not run.' } })
    expect(toasts.get()).toEqual([])
    // A subagent's failure keeps to its own id, where its agent row reads it.
    expect(store.get().childErrors['m1$c1']?.session_id).toBe('m1$c1')
    stop()
  })

  it('stays silent for a subscribe refusal', () => {
    for (const code of ['unknown_session', 'snapshot_failed', 'too_many_subscriptions']) {
      const store = backgroundStore()
      const toasts = createToasts()
      const stop = forwardGlobalErrors(store, toasts)
      store.applyFrame({ seq: 1, type: 'web_error', payload: { session_id: 's1', code, error: 'the session could not be followed' } })
      expect(toasts.get(), code).toEqual([])
      expect(store.get().error, code).toBeNull()
      stop()
    }
  })

  it("keeps the session on screen's inline error when a background one is toasted", () => {
    const store = backgroundStore()
    const toasts = createToasts()
    const stop = forwardGlobalErrors(store, toasts)
    const own = { session_id: 's2', code: 'prompt_failed', error: 'The prompt could not run.' }
    store.applyFrame({ seq: 1, type: 'web_error', payload: own })
    store.applyFrame({ seq: 2, type: 'web_error', payload: { session_id: 's1', code: 'summarize_starting', error: 'Crush is starting the agent; compact the session again in a moment' } })
    expect(toasts.get()).toMatchObject([
      { tone: 'error', text: 'Parser refactor: Crush is starting the agent; compact the session again in a moment' },
    ])
    expect(store.get().error).toEqual(own)
    stop()
  })

  // StrictMode runs the shell's effect twice. The queue is what makes the
  // two runs safe: the first drains the notice and toasts it once, and the
  // second finds nothing left to say.
  it('toasts a queued notice once when the effect mounts twice under StrictMode', () => {
    const store = backgroundStore()
    const toasts = createToasts()
    store.applyFrame({ seq: 1, type: 'web_error', payload: { session_id: 's1', code: 'prompt_failed', error: 'The prompt could not run.' } })
    function Errors() {
      useEffect(() => forwardGlobalErrors(store, toasts), [])
      return null
    }
    act(() => {
      render(createElement(StrictMode, null, createElement(Errors)))
    })
    expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'Parser refactor: The prompt could not run.' }])
  })

  it('does not lose a notice queued while the effect is not mounted', () => {
    const store = backgroundStore()
    const toasts = createToasts()
    // StrictMode's cleanup runs between the two mounts; a failure that lands
    // in that gap waits in the queue for the subscribing run.
    forwardGlobalErrors(store, toasts)()
    store.applyFrame({ seq: 1, type: 'web_error', payload: { session_id: 's1', code: 'prompt_failed', error: 'The prompt could not run.' } })
    const stop = forwardGlobalErrors(store, toasts)
    expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'Parser refactor: The prompt could not run.' }])
    stop()
  })
})
