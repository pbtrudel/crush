import { createContext, useContext } from 'react'

// SignInRequest is an open sign-in dialog: on one provider, or on the list.
export interface SignInRequest {
  provider: string | null
}

export interface SignInLauncher {
  get(): SignInRequest | null
  open(provider?: string | null): void
  close(): void
  subscribe(listener: () => void): () => void
}

// createSignInLauncher is the tab's one sign-in dialog switch. The model
// picker, the re-authentication toast and the starting-agent hint open it;
// App renders the dialog while it is open.
export function createSignInLauncher(): SignInLauncher {
  let request: SignInRequest | null = null
  const listeners = new Set<() => void>()
  const set = (next: SignInRequest | null) => {
    if (next === null && request === null) {
      return
    }
    request = next
    for (const listener of listeners) {
      listener()
    }
  }
  return {
    get: () => request,
    open: (provider = null) => set({ provider }),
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
