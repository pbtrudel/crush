import { useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'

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
  if (control === null || request === null) {
    return null
  }
  return createPortal(<AgentViewer request={request} onClose={control.close} />, document.body)
}
