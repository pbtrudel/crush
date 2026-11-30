import { useEffect, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'

import { land } from '../interactions/focus'
import AgentViewer from './AgentViewer'
import { useAgentViewer } from './agentViewer'

const noSubscribe = () => () => undefined

function noRequest() {
  return null
}

// AgentViewerHost draws the viewer as a portal outside the shell, so the
// shell can be inert under the dialog without the dialog going inert with
// it. It renders inside the conversation, so the transcript keeps the
// conversation's providers, and it portals the dialog itself to the page.
export default function AgentViewerHost() {
  const control = useAgentViewer()
  const request = useSyncExternalStore(
    control === null ? noSubscribe : control.subscribe,
    () => control?.get() ?? null,
    noRequest,
  )
  // The host goes with the conversation it was opened from: the request has
  // to go too, or the shell stays inert with no dialog to leave. The opener
  // is usually gone with that conversation, so the focus is left to land().
  // A StrictMode remount that closed no request is harmless.
  useEffect(() => {
    if (control === null) {
      return
    }
    return () => {
      if (control.get() === null) {
        return
      }
      control.close()
      // The frame waits for the commit that takes the shell out of inert,
      // or the composer cannot take the focus yet.
      requestAnimationFrame(() => land(null))
    }
  }, [control])
  if (control === null || request === null) {
    return null
  }
  return createPortal(<AgentViewer request={request} onClose={control.close} />, document.body)
}
