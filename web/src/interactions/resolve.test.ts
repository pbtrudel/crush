import { describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import type { PermissionRequest, QuestionBatch } from '../api/wire'
import { memoryStorage } from '../app/storage'
import { createToasts } from '../app/toasts'
import { createAppStore } from '../store/app'
import type { InteractionApi } from './api'
import { answeredElsewhereText, createResolver } from './resolve'

const request: PermissionRequest = {
  id: 'p1',
  session_id: 's1',
  tool_call_id: 'tc1',
  tool_name: 'bash',
  description: '',
  action: 'execute',
  path: '',
  danger: '',
  root_session_id: 's1',
}

const batch: QuestionBatch = {
  id: 'b1',
  session_id: 's1',
  tool_call_id: 'tc2',
  questions: [],
  confirm_title: '',
  confirm_description: '',
  root_session_id: 's1',
}

function setup(api: Partial<InteractionApi>) {
  const store = createAppStore(memoryStorage())
  store.set({ permissions: [request], questions: [batch] })
  const toasts = createToasts()
  return { store, toasts, resolver: createResolver(api as InteractionApi, store, toasts) }
}

describe('createResolver', () => {
  it('drops a granted request at once', async () => {
    const grant = vi.fn(async () => undefined)
    const { store, resolver } = setup({ grant })
    await resolver.permission(request, 'allow')
    expect(grant).toHaveBeenCalledWith('p1', 'allow')
    expect(store.get().permissions).toEqual([])
  })

  it('closes a request answered elsewhere with a note, not an error', async () => {
    const { store, toasts, resolver } = setup({
      grant: async () => {
        throw new HttpError(404, 'not_pending', 'permission request is no longer pending')
      },
      answerQuestions: async () => {
        throw new HttpError(404, 'not_pending', 'question batch is no longer pending')
      },
    })
    await resolver.permission(request, 'deny')
    await resolver.answer(batch, [])
    expect(store.get()).toMatchObject({ permissions: [], questions: [] })
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: answeredElsewhereText }])
  })

  it('closes a dismissed batch answered elsewhere too', async () => {
    const { store, toasts, resolver } = setup({
      cancelQuestions: async () => {
        throw new HttpError(404, 'not_pending', 'question batch is no longer pending')
      },
    })
    await resolver.dismiss(batch)
    expect(store.get().questions).toEqual([])
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: answeredElsewhereText }])
  })

  it('keeps the card open and toasts a failure the person can retry', async () => {
    const { store, toasts, resolver } = setup({
      cancelQuestions: async () => {
        throw new TypeError('Failed to fetch')
      },
    })
    await expect(resolver.dismiss(batch)).rejects.toThrow('Failed to fetch')
    expect(store.get().questions).toHaveLength(1)
    expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'Crush could not be reached. Try again.' }])
  })

  // Two clicks on the same answer are one answer: the guard is read when the
  // call lands, not captured when the resolver was made, and it is released
  // however the request settled.
  it('sends one answer for two clicks, then releases the guard', async () => {
    let release!: () => void
    const grant = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            release = resolve
          }),
      )
      .mockResolvedValueOnce(undefined)
    const { store, resolver } = setup({ grant })
    const first = resolver.permission(request, 'allow')
    const second = resolver.permission(request, 'allow')
    expect(grant).toHaveBeenCalledTimes(1)
    release()
    await Promise.all([first, second])
    expect(store.get().permissions).toEqual([])
    await resolver.permission(request, 'deny')
    expect(grant).toHaveBeenCalledTimes(2)
  })

  // A second call is the same answer already on its way, so it gets that
  // answer's promise: both callers see the same outcome, and a failure is
  // toasted once.
  it('returns the answer already in flight to a second call', async () => {
    let refuse!: (cause: unknown) => void
    const grant = vi.fn(
      () =>
        new Promise<void>((_, reject) => {
          refuse = reject
        }),
    )
    const { store, toasts, resolver } = setup({ grant })
    const first = resolver.permission(request, 'allow')
    const second = resolver.permission(request, 'deny')
    expect(grant).toHaveBeenCalledTimes(1)
    const cause = new TypeError('Failed to fetch')
    refuse(cause)
    await expect(second).rejects.toBe(cause)
    await expect(first).rejects.toBe(cause)
    expect(store.get().permissions).toHaveLength(1)
    expect(toasts.get()).toHaveLength(1)
  })

  it('sends one request for an answer and a dismiss of the same batch', async () => {
    let release!: () => void
    const answerQuestions = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        }),
    )
    const cancelQuestions = vi.fn(async () => undefined)
    const { store, resolver } = setup({ answerQuestions, cancelQuestions })
    const first = resolver.answer(batch, [])
    const dismissed = resolver.dismiss(batch)
    expect(answerQuestions).toHaveBeenCalledTimes(1)
    expect(cancelQuestions).not.toHaveBeenCalled()
    release()
    await Promise.all([first, dismissed])
    expect(store.get().questions).toEqual([])
  })

  it('releases the guard after a failure, so a retry sends', async () => {
    const grant = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(undefined)
    const { store, resolver } = setup({ grant })
    await expect(resolver.permission(request, 'allow')).rejects.toThrow('Failed to fetch')
    expect(store.get().permissions).toHaveLength(1)
    await resolver.permission(request, 'allow')
    expect(grant).toHaveBeenCalledTimes(2)
    expect(store.get().permissions).toEqual([])
  })

  it('never calls a timeout an answer from elsewhere', async () => {
    const cause = new HttpError(0, 'timeout', 'Crush did not answer in time. Try again.')
    const { store, toasts, resolver } = setup({
      grant: async () => {
        throw cause
      },
    })
    await expect(resolver.permission(request, 'allow')).rejects.toBe(cause)
    expect(store.get().permissions).toHaveLength(1)
    expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'Crush did not answer in time. Try again.' }])
    expect(toasts.get().some((toast) => toast.text === answeredElsewhereText)).toBe(false)
  })

  it('never calls an abort an answer from elsewhere', async () => {
    const cause = new DOMException('The operation was aborted.', 'AbortError')
    const { store, toasts, resolver } = setup({
      grant: async () => {
        throw cause
      },
    })
    await expect(resolver.permission(request, 'allow')).rejects.toBe(cause)
    expect(store.get().permissions).toHaveLength(1)
    expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'Crush could not be reached. Try again.' }])
    expect(toasts.get().some((toast) => toast.text === answeredElsewhereText)).toBe(false)
  })
})
