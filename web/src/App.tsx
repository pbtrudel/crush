import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'

import type { ApiClient } from './api/http'
import ConnectionStatus from './app/ConnectionStatus'
import { safeStorage } from './app/storage'
import Toaster from './app/Toaster'
import { ToastContext, createToasts, forwardGlobalErrors, type Toasts } from './app/toasts'
import Unauthorized from './app/Unauthorized'
import Unreachable from './app/Unreachable'
import { useGateway } from './app/useGateway'
import ConversationContainer from './conversation/ConversationContainer'
import { createInteractionApi } from './interactions/api'
import { forwardInteractionNotices } from './interactions/notices'
import SecurePromptDialog from './interactions/SecurePromptDialog'
import SignInDialog from './interactions/signin/SignInDialog'
import SignInWatch from './interactions/signin/SignInWatch'
import { SignInContext, createSignInLauncher } from './interactions/signin/launcher'
import AppFrame from './layout/AppFrame'
import SidebarContainer from './sidebar/SidebarContainer'
import { secureDialogPrompt, type AppState, type AppStore } from './store/app'
import { useStore, type Store } from './store/store'

export default function App() {
  const gateway = useGateway()
  const [toasts] = useState(createToasts)
  const [storage] = useState(() => safeStorage('local'))
  // The store outlives StrictMode's double effect, so the second subscribe
  // simply replaces the first.
  useEffect(() => forwardGlobalErrors(gateway.store, toasts), [gateway.store, toasts])

  if (gateway.state === 'authenticating') {
    return <p>Connecting to Crush…</p>
  }
  if (gateway.state === 'unreachable') {
    return <Unreachable message={gateway.error} />
  }
  if (gateway.state === 'unauthorized') {
    return <Unauthorized />
  }
  return (
    <ToastContext.Provider value={toasts}>
      <Shell client={gateway.client} store={gateway.store} storage={storage} toasts={toasts} />
    </ToastContext.Provider>
  )
}

interface ShellProps {
  client: ApiClient
  store: Store<AppState> & AppStore
  storage: Storage
  toasts: Toasts
}

// Shell is the ready tab. The sidebar and the conversation share the frame:
// the sidebar belongs to the shell, the conversation reads the selected
// session from the same store. A session's own error is the conversation
// log's last row, so the frame has no row of its own for it. The toaster is
// the tab's one notification stack, and it stays outside the frame: a modal
// makes the frame inert, and only the frame, so the toasts' region keeps
// speaking while a dialog is open. A secure prompt is that dialog: the key
// or PIN it asks for blocks the terminal, so the tab cannot be used around
// it. The sign-in dialog is the other one, opened from the model picker; a
// secure prompt that arrives while it stands sits over it and makes it
// inert.
function Shell({ client, store, storage, toasts }: ShellProps) {
  const interactions = useMemo(() => createInteractionApi(client), [client])
  const [launcher] = useState(createSignInLauncher)
  const signInRequest = useSyncExternalStore(launcher.subscribe, launcher.get)
  // The store and the launcher live as long as the tab, so StrictMode's
  // second subscribe replaces the first: one notice, one toast.
  useEffect(
    () => forwardInteractionNotices(store, toasts, launcher, interactions),
    [store, toasts, launcher, interactions],
  )
  const securePrompt = useStore(store, secureDialogPrompt)
  const modal = securePrompt !== null || signInRequest !== null
  // React 18 does not know the inert attribute, so it goes through as an
  // unknown string attribute: any value other than undefined means inert.
  const inert = modal ? { inert: '' } : {}
  const signInInert = securePrompt !== null ? { inert: '' } : {}
  return (
    <SignInContext.Provider value={launcher}>
      <div data-shell="" {...inert}>
        <AppFrame
          covered={modal}
          sidebar={<SidebarContainer client={client} store={store} />}
          status={<ConnectionStatus store={store} />}
        >
          <ConversationContainer client={client} store={store} storage={storage} />
        </AppFrame>
      </div>
      <Toaster toasts={toasts} />
      <SignInWatch store={store} />
      {signInRequest !== null ? (
        <div {...signInInert}>
          {/* A re-open is a new request: keying on its id starts every
              form over, so a toast action that re-targets the dialog never
              leaves a key check stuck at "Checking…" (Task 12 carry). */}
          <SignInDialog
            key={signInRequest.id}
            api={interactions}
            store={store}
            launcher={launcher}
            request={signInRequest}
          />
        </div>
      ) : null}
      {securePrompt !== null ? (
        <SecurePromptDialog
          key={`${securePrompt.source}:${securePrompt.id}`}
          prompt={securePrompt}
          api={interactions}
          store={store}
        />
      ) : null}
    </SignInContext.Provider>
  )
}
