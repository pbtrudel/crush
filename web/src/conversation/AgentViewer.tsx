import { useCallback, useContext, useEffect, useId, useSyncExternalStore, type ReactNode } from 'react'

import type { SessionStatus } from '../api/wire'
import { useToasts } from '../app/toasts'
import { isTurnActive } from '../chat/toolStatus'
import Modal from '../interactions/Modal'
import { runState, runStatusText } from '../panel/runs'
import { teammateStatusText } from '../panel/team'
import { unknownSessionCode, type AppState, type WireMessage } from '../store/app'
import { ToolEnvironmentContext, ToolEnvironmentProvider } from '../tools/environment'
import type { AgentViewerRequest } from './agentViewer'
import styles from './AgentViewer.module.css'
import { callNotOnScreen } from './reveal'

// noSubscribe is the null store's subscription: a viewer without the
// environment's store reads nothing and watches nothing.
const noSubscribe = () => () => undefined

function noMessages(): WireMessage[] | undefined {
  return undefined
}

function neverRefused(): boolean {
  return false
}

function neverUnknown(): boolean {
  return false
}

function neverGone(): boolean {
  return false
}

function noStatus(): SessionStatus | undefined {
  return undefined
}

// liveStatus names the agent's state as the store holds it now: a run the
// registry still lists wins, then a team member's status. A session the tab
// knows neither of answers null and the header keeps the row's own word.
function liveStatus(state: AppState, sessionId: string): string | null {
  const run = state.agentRuns.find((entry) => entry.session_id === sessionId)
  if (run !== undefined) {
    return runStatusText[runState(run)]
  }
  const member = state.team.members.find((entry) => entry.session_id === sessionId)
  if (member !== undefined) {
    return teammateStatusText(member.status)
  }
  return null
}

export interface AgentViewerProps {
  request: AgentViewerRequest | null
  onClose(): void
}

// AgentViewer shows a subagent's or a teammate's conversation read-only,
// over the chat. It is a dialog of the Modal layer, so Escape and the close
// button hand the focus back to the row that opened it. The child is
// watched while the viewer stands: the same watch a tool row takes, counted
// in the store, so closing one leaves the other's transcript in place.
export default function AgentViewer({ request, onClose }: AgentViewerProps) {
  const titleId = useId()
  return request === null ? null : (
    <Modal wide labelledBy={titleId} onEscape={onClose}>
      <Viewer request={request} titleId={titleId} onClose={onClose} />
    </Modal>
  )
}

interface ViewerProps {
  request: AgentViewerRequest
  titleId: string
  onClose(): void
}

function Viewer({ request, titleId, onClose }: ViewerProps) {
  const environment = useContext(ToolEnvironmentContext)
  const store = environment.store
  const toasts = useToasts()
  const sessionId = request.sessionId

  const messages = useSyncExternalStore(
    store === null ? noSubscribe : store.subscribe,
    () => store?.get().sessionData[sessionId]?.messages,
    noMessages,
  )
  const refused = useSyncExternalStore(
    store === null ? noSubscribe : store.subscribe,
    () => store?.get().refusedChildren.includes(sessionId) === true,
    neverRefused,
  )

  // The watch is taken when the viewer opens and dropped when it closes,
  // and the store counts it beside any tool row already following the same
  // child. A watch the gateway refuses waits for the frame that announces
  // the child, which lifts the refusal and takes the watch again.
  useEffect(() => {
    if (store === null || refused) {
      return
    }
    store.watchChild(sessionId)
    return () => store.unwatchChild(sessionId)
  }, [refused, sessionId, store])
  const childStatus = useSyncExternalStore(
    store === null ? noSubscribe : store.subscribe,
    () => store?.get().childStatuses[sessionId],
    noStatus,
  )
  const status = useSyncExternalStore(
    store === null ? noSubscribe : store.subscribe,
    () => (store === null ? request.status : (liveStatus(store.get(), sessionId) ?? request.status)),
    () => request.status,
  )
  const unknown = useSyncExternalStore(
    store === null ? noSubscribe : store.subscribe,
    () => store?.get().childErrors[sessionId]?.code === unknownSessionCode,
    neverUnknown,
  )
  const gone = useSyncExternalStore(
    store === null ? noSubscribe : store.subscribe,
    () => store?.get().goneChildren.includes(sessionId) === true,
    neverGone,
  )
  const missing = refused || unknown || gone
  const running = isTurnActive(childStatus) || status === 'Running'

  // The viewer's own environment: expanding a block here must not stop the
  // main log following its end.
  const stopFollowing = useCallback(() => undefined, [])
  const revealCall: (() => boolean) | undefined = request.revealCall
  const showCall = () => {
    if (revealCall?.() === true) {
      onClose()
      return
    }
    toasts.push('info', callNotOnScreen)
  }

  let body: ReactNode
  if (missing) {
    body = <p className={styles.note}>This agent's conversation is not available.</p>
  } else if (messages === undefined) {
    body = <p className={styles.note}>Loading the agent's conversation…</p>
  } else if (messages.length === 0) {
    body = <p className={styles.note}>This agent has not written anything yet.</p>
  } else {
    body = environment.renderTranscript?.(messages, 0, running) ?? null
  }

  return (
    <div className={styles.sheet}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <h2 id={titleId} className={styles.title}>
            {request.name}
          </h2>
          <p className={styles.meta}>
            {status}
            {request.model === undefined || request.model === '' ? null : ` · ${request.model}`}
          </p>
        </div>
        <div className={styles.actions}>
          {revealCall === undefined ? null : (
            <button type="button" className={styles.action} onClick={showCall}>
              Show the call in the chat
            </button>
          )}
          <button type="button" className={styles.action} data-autofocus onClick={onClose}>
            Close
          </button>
        </div>
      </header>
      <ToolEnvironmentProvider
        mcpServers={environment.mcpServers}
        store={environment.store}
        renderTranscript={environment.renderTranscript}
        onReaderExpand={stopFollowing}
      >
        <div className={styles.body}>{body}</div>
      </ToolEnvironmentProvider>
    </div>
  )
}
