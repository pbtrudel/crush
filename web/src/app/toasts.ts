import { createContext, useContext } from 'react'

import { HttpError } from '../api/http'
import type { AppState, AppStore } from '../store/app'
import type { Store } from '../store/store'

export type ToastTone = 'info' | 'error'

export interface Toast {
  id: number
  tone: ToastTone
  text: string
}

export interface Toasts {
  get(): Toast[]
  subscribe(listener: () => void): () => void
  push(tone: ToastTone, text: string): number
  dismiss(id: number): void
}

// maxToasts bounds the stack: a burst of refusals keeps its newest few.
export const maxToasts = 4

// toastLifetime is how long an info toast stays. An error stays until it is
// dismissed: it says something went wrong, and the reader decides when they
// have read it.
export const toastLifetime = 6000

const none: Toast[] = []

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
    push: (tone, text) => {
      const id = next
      next += 1
      items = [...items, { id, tone, text }].slice(-maxToasts)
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

// forwardGlobalErrors moves every global web_error (an empty session_id)
// from the store into a toast. A session's own error stays in the store,
// where the conversation shows it inline; a subagent's stays on its row.
export function forwardGlobalErrors(store: Store<AppState> & AppStore, toasts: Toasts): () => void {
  const check = () => {
    const error = store.get().error
    if (error !== null && error.session_id === '') {
      toasts.push('error', error.error)
      store.dismissError()
    }
  }
  check()
  return store.subscribe(check)
}
