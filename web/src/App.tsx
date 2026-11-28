import { useEffect, useState } from 'react'

import ConnectionStatus from './app/ConnectionStatus'
import { safeStorage } from './app/storage'
import Toaster from './app/Toaster'
import { ToastContext, createToasts, forwardGlobalErrors } from './app/toasts'
import Unauthorized from './app/Unauthorized'
import Unreachable from './app/Unreachable'
import { useGateway } from './app/useGateway'
import ConversationContainer from './conversation/ConversationContainer'
import AppFrame from './layout/AppFrame'
import SidebarContainer from './sidebar/SidebarContainer'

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

  // The sidebar and the conversation share the frame: the sidebar belongs
  // to the shell, the conversation reads the selected session from the same
  // store. A session's own error is the conversation log's last row now, so
  // the frame has no row of its own for it. The toaster is the tab's one
  // notification stack and hands its toasts to every composer action below
  // the provider.
  return (
    <ToastContext.Provider value={toasts}>
      <AppFrame
        sidebar={<SidebarContainer client={gateway.client} store={gateway.store} />}
        status={<ConnectionStatus store={gateway.store} />}
      >
        <ConversationContainer client={gateway.client} store={gateway.store} storage={storage} />
      </AppFrame>
      <Toaster toasts={toasts} />
    </ToastContext.Provider>
  )
}
