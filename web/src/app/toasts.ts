import { createContext, useContext } from 'react'

import { HttpError } from '../api/http'
import type { AppState, AppStore } from '../store/app'
import type { Store } from '../store/store'

export type ToastTone = 'info' | 'error'

// ToastAction is the one thing a toast can do besides go away: re-open a
// sign-in, say. Running it dismisses the toast.
export interface ToastAction {
  label: string
  run(): void
}

export interface Toast {
  id: number
  tone: ToastTone
  text: string
  action?: ToastAction
}

export interface Toasts {
  get(): Toast[]
  subscribe(listener: () => void): () => void
  push(tone: ToastTone, text: string, action?: ToastAction): number
  dismiss(id: number): void
}

// maxToasts bounds the stack: a burst of refusals keeps its newest few.
export const maxToasts = 4

// toastLifetime is how long an info toast stays. An error stays until it is
// dismissed: it says something went wrong, and the reader decides when they
// have read it.
export const toastLifetime = 6000

const none: Toast[] = []

// fit enforces the cap, giving up info toasts before errors: a refusal is
// what the person most needs to see, and a result can be repeated.
function fit(items: Toast[]): Toast[] {
  let fitted = items
  while (fitted.length > maxToasts) {
    const info = fitted.findIndex((toast) => toast.tone === 'info')
    const drop = info === -1 ? 0 : info
    fitted = fitted.filter((_, index) => index !== drop)
  }
  return fitted
}

export function createToasts(): Toasts {
  let items: Toast[] = none
  let next = 1
  const listeners = new Set<() => void>()
  const emit = () => {
    for (const listener of listeners) {
      listener()
    }
  }
  return {
    get: () => items,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    push: (tone, text, action) => {
      // A repeat of the newest toast is the same news: bump it, with the same
      // id and a fresh object so its clock starts over, instead of stacking a
      // twin. An older twin is a different toast. The newest action wins.
      const newest = items[items.length - 1]
      if (newest !== undefined && newest.tone === tone && newest.text === text) {
        items = [...items.slice(0, -1), { id: newest.id, tone, text, action }]
        emit()
        return newest.id
      }
      const id = next
      next += 1
      items = fit([...items, { id, tone, text, action }])
      emit()
      return id
    },
    dismiss: (id) => {
      if (!items.some((toast) => toast.id === id)) {
        return
      }
      items = items.filter((toast) => toast.id !== id)
      emit()
    },
  }
}

const inert: Toasts = {
  get: () => none,
  subscribe: () => () => undefined,
  push: () => 0,
  dismiss: () => undefined,
}

// ToastContext carries the tab's toasts. A component rendered without a
// provider (a unit test) pushes into nothing.
export const ToastContext = createContext<Toasts>(inert)

export function useToasts(): Toasts {
  return useContext(ToastContext)
}

// errorText is what a toast says for a failed request: the gateway's own
// sentence, which never carries the token, or a fixed one for a request
// that never reached it.
export function errorText(cause: unknown): string {
  if (cause instanceof HttpError) {
    return cause.message
  }
  return 'Crush could not be reached. Try again.'
}

// forwardGlobalErrors turns the store's error notices into toasts: a global
// web_error as it is, and a background prompt, start or compact failure
// named after its session. A session's own error stays in the store, where
// the conversation shows it inline; a subagent's stays on its agent row.
export function forwardGlobalErrors(store: Store<AppState> & AppStore, toasts: Toasts): () => void {
  const check = () => {
    for (const { error } of store.takeNotices('error')) {
      if (error.session_id === '') {
        toasts.push('error', error.error)
        continue
      }
      const title = store.get().sessions.find((row) => row.id === error.session_id)?.title
      toasts.push('error', `${title === undefined || title === '' ? 'a session' : title}: ${error.error}`)
    }
  }
  check()
  return store.subscribe(check)
}
