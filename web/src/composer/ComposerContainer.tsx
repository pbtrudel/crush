import { useCallback, useEffect, useMemo, useRef } from 'react'

import type { ApiClient } from '../api/http'
import { errorText, useToasts } from '../app/toasts'
import type { AppState, AppStore } from '../store/app'
import { useStore, type Store } from '../store/store'
import { createComposerApi } from './api'
import Composer, { type Submission } from './Composer'
import { draftMentions, draftText } from './draft'
import { pruneDrafts } from './drafts'
import { createRecallSelector } from './recall'

export interface ComposerContainerProps {
  sessionId: string | null
  client: ApiClient
  store: Store<AppState> & AppStore
  storage: Storage
}

const noQueue: string[] = []

// ComposerContainer wires the composer to the gateway and the store. The
// conversation above it is keyed by the session; the composer is not, so
// its editor follows the selection and a pending edit is written under the
// session it belongs to before the next session's draft loads.
export default function ComposerContainer({ sessionId, client, store, storage }: ComposerContainerProps) {
  const api = useMemo(() => createComposerApi(client), [client])
  const toasts = useToasts()
  const status = useStore(store, (state) => state.sessions.find((row) => row.id === sessionId)?.status)
  const queued = useStore(store, (state) =>
    sessionId === null ? noQueue : (state.sessionData[sessionId]?.queued ?? noQueue),
  )
  const agentReady = useStore(store, (state) => state.bootstrap?.model.agent_ready ?? false)
  const sessions = useStore(store, (state) => state.sessions)
  // The recall list is the session's user messages, memoised on the
  // prompts alone: a streamed assistant delta makes a new message array
  // but not a new list, so the composer does not re-render for it.
  const selectHistory = useMemo(() => createRecallSelector(), [])
  const history = useStore(store, (state) =>
    selectHistory(sessionId === null ? undefined : state.sessionData[sessionId]?.messages),
  )
  // created is the session a first send had to make. A retry after a
  // refused prompt sends to that same session instead of leaving an empty
  // one behind for every attempt; a success clears it.
  const created = useRef<string | null>(null)
  // createdListed says the created session reached the session list, so a
  // later absence means it was deleted rather than not announced yet.
  const createdListed = useRef(false)
  // view follows the selection; the success below compares against it, so a
  // send made from the new-session view never opens its session while the
  // person is reading another one.
  const view = useRef(sessionId)
  view.current = sessionId

  // A session the person opened ends the reuse: the next new-session send
  // starts a session of its own.
  useEffect(() => {
    if (sessionId !== null) {
      created.current = null
      createdListed.current = false
    }
  }, [sessionId])

  // A created session that reached the list and then left it was deleted;
  // the next send must not keep writing into it.
  useEffect(() => {
    if (created.current === null) {
      return
    }
    if (sessions.some((row) => row.id === created.current)) {
      createdListed.current = true
      return
    }
    if (createdListed.current) {
      created.current = null
      createdListed.current = false
    }
  }, [sessions])

  // An empty list means the session list failed to load, not that every
  // session is gone, the same rule the seen marks follow. The selected
  // session keeps its draft even before its row arrives.
  useEffect(() => {
    if (sessions.length === 0) {
      return
    }
    const live = sessions.map((row) => row.id)
    if (sessionId !== null && !live.includes(sessionId)) {
      live.push(sessionId)
    }
    pruneDrafts(storage, live)
  }, [sessions, sessionId, storage])

  // ensureSession answers the open session, creating one when none is.
  const ensureSession = useCallback(async () => {
    if (sessionId !== null) {
      return sessionId
    }
    if (created.current === null) {
      created.current = await api.createSession()
      // The stream may have announced the session while the POST was in
      // flight, before the list effect could see a created id; read the
      // live list here so a later delete still resets it.
      createdListed.current = store.get().sessions.some((row) => row.id === created.current)
    }
    return created.current
  }, [api, sessionId, store])

  const onSubmit = useCallback(
    async ({ draft, files }: Submission) => {
      try {
        const id = await ensureSession()
        await api.sendPrompt(id, {
          text: draftText(draft),
          files,
          mentions: draftMentions(draft),
        })
        created.current = null
        createdListed.current = false
        if (sessionId === null && view.current === null) {
          // The session opens only now, after the send went through, and
          // only while the new-session view is still the one on screen.
          store.selectSession(id)
        }
        return true
      } catch (cause) {
        toasts.push('error', errorText(cause))
        return false
      }
    },
    [api, ensureSession, sessionId, store, toasts],
  )

  const onStop = useCallback(() => {
    if (sessionId !== null) {
      api.cancel(sessionId).catch((cause: unknown) => toasts.push('error', errorText(cause)))
    }
  }, [api, sessionId, toasts])

  const onClearQueue = useCallback(() => {
    if (sessionId !== null) {
      api.clearQueue(sessionId).catch((cause: unknown) => toasts.push('error', errorText(cause)))
    }
  }, [api, sessionId, toasts])

  return (
    <Composer
      sessionId={sessionId}
      status={status}
      queued={queued}
      agentReady={agentReady}
      storage={storage}
      history={history}
      onSubmit={onSubmit}
      onStop={onStop}
      onClearQueue={onClearQueue}
    />
  )
}
