import { useCallback, useEffect, useMemo, useRef } from 'react'

import type { ApiClient } from '../api/http'
import { errorText, useToasts } from '../app/toasts'
import type { AppState, AppStore } from '../store/app'
import { useStore, type Store } from '../store/store'
import { createComposerApi, type PromptResponse } from './api'
import Composer, { type Submission } from './Composer'
import { draftMentions, draftText, emptyDraft } from './draft'
import { pruneDrafts, saveDraft } from './drafts'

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
  // The last prompt answer is kept whole: it names the mentions the
  // gateway skipped, which the composer shows with the rest of its
  // results.
  const lastAnswer = useRef<PromptResponse | null>(null)
  // opened names the session a send had to create. The ~new draft is
  // cleared once that session is open, after the composer wrote the last
  // pending edit under it, so a sent prompt cannot come back.
  const opened = useRef<string | null>(null)

  // An empty list means the session list failed to load, not that every
  // session is gone, the same rule the seen marks follow.
  useEffect(() => {
    if (sessions.length > 0) {
      pruneDrafts(storage, sessions.map((row) => row.id))
    }
  }, [sessions, storage])

  useEffect(() => {
    if (opened.current !== null && opened.current === sessionId) {
      saveDraft(storage, null, emptyDraft)
      opened.current = null
    }
  }, [sessionId, storage])

  // ensureSession answers the open session, creating one when none is.
  const ensureSession = useCallback(async () => sessionId ?? api.createSession(), [api, sessionId])

  const onSubmit = useCallback(
    async ({ draft, files }: Submission) => {
      try {
        const id = await ensureSession()
        lastAnswer.current = await api.sendPrompt(id, {
          text: draftText(draft),
          files,
          mentions: draftMentions(draft),
        })
        if (sessionId === null) {
          // The session opens only now, after the send went through; the
          // draft it was written from is cleared with it.
          opened.current = id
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
      onSubmit={onSubmit}
      onStop={onStop}
      onClearQueue={onClearQueue}
    />
  )
}
