import { createContext, useContext } from 'react'

import type { FlowStart } from './OAuthFlow'

// SignInRequest is an open sign-in dialog: on one provider, or on the list.
export interface SignInRequest {
  // id is the open's own number. App keys the dialog on it, so a re-open
  // starts every form over instead of reusing one that is busy (Task 12
  // carry).
  id: number
  provider: string | null
  // start is the flow the opener's click began (Ruling M21). The
  // re-authentication toast sends it from its Sign in handler, so the
  // dialog opens on the flow it started instead of the view's Start
  // button.
  start?: FlowStart | null
}

export interface SignInLauncher {
  get(): SignInRequest | null
  open(provider?: string | null, start?: FlowStart | null): void
  close(): void
  subscribe(listener: () => void): () => void
}

// createSignInLauncher is the tab's one sign-in dialog switch. The model
// picker, the re-authentication toast and the starting-agent hint open it;
// App renders the dialog while it is open.
export function createSignInLauncher(): SignInLauncher {
  let request: SignInRequest | null = null
  let next = 1
  const listeners = new Set<() => void>()
  const set = (nextRequest: SignInRequest | null) => {
    if (nextRequest === null && request === null) {
      return
    }
    request = nextRequest
    for (const listener of listeners) {
      listener()
    }
  }
  return {
    get: () => request,
    open: (provider = null, start = null) => {
      const id = next
      next += 1
      set(start === null ? { id, provider } : { id, provider, start })
    },
    close: () => set(null),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

const inert: SignInLauncher = {
  get: () => null,
  open: () => undefined,
  close: () => undefined,
  subscribe: () => () => undefined,
}

// SignInContext carries the tab's launcher. A component rendered without a
// provider (a unit test) opens nothing.
export const SignInContext = createContext<SignInLauncher>(inert)

export function useSignIn(): SignInLauncher {
  return useContext(SignInContext)
}
