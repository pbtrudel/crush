import { describe, expect, it } from 'vitest'

import { HttpError } from '../api/http'
import { createAppStore } from '../store/app'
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
})

describe('errorText', () => {
  it('answers the gateway sentence, or a fixed one for anything else', () => {
    expect(errorText(new HttpError(409, 'agent_busy', 'the agent is busy'))).toBe('the agent is busy')
    expect(errorText(new TypeError('Failed to fetch'))).toBe('Crush could not be reached. Try again.')
  })
})

describe('forwardGlobalErrors', () => {
  it('turns a global web_error into a toast and clears it from the store', () => {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const stop = forwardGlobalErrors(store, toasts)
    store.applyFrame({ seq: 1, type: 'web_error', payload: { session_id: '', code: 'mcp_auth_failed', error: 'The MCP server could not be authorised.' } })
    expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'The MCP server could not be authorised.' }])
    expect(store.get().error).toBeNull()
    store.applyFrame({ seq: 2, type: 'web_error', payload: { session_id: 's1', code: 'prompt_failed', error: 'The prompt could not run.' } })
    expect(toasts.get()).toHaveLength(1)
    expect(store.get().error?.session_id).toBe('s1')
    stop()
  })

  it("leaves a subagent's error on the agent row that shows it", () => {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const stop = forwardGlobalErrors(store, toasts)
    store.applyFrame({ seq: 1, type: 'web_error', payload: { session_id: 'm1$c1', code: 'unknown_session', error: 'no such session' } })
    expect(toasts.get()).toEqual([])
    expect(store.get().error?.session_id).toBe('m1$c1')
    stop()
  })
})
