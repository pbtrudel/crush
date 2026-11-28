import { useCallback, useMemo, useState } from 'react'

import type { ApiClient } from '../api/http'
import { errorText, useToasts } from '../app/toasts'
import { renderTranscript } from '../chat/Transcript'
import { createComposerApi } from '../composer/api'
import ComposerContainer from '../composer/ComposerContainer'
import { createPending, type Pending } from '../composer/pending'
import { recallList } from '../composer/recall'
import {
  visibleMessages,
  visibleSessionError,
  type AppState,
  type AppStore,
  type MessagesPage,
  type WireMessage,
} from '../store/app'
import { useStore, type Store } from '../store/store'
import { ToolEnvironmentProvider } from '../tools/environment'
import Conversation from './Conversation'
import styles from './ConversationContainer.module.css'
import { createFollowHold } from './followHold'

export interface ConversationContainerProps {
  client: ApiClient
  store: Store<AppState> & AppStore
  storage: Storage
}

// messagePageLimit is the page size the tab asks for. It is explicit so the
// amount of history on screen does not depend on the gateway's default.
const messagePageLimit = 100

// noPages is the empty list of a session with nothing paged in. It is one
// value, so an empty list keeps its identity between renders.
const noPages: WireMessage[] = []

// ConversationContainer hands the selected session to its own conversation.
// The log's scroll position belongs to one session, so a new selection
// renders a new one rather than the old conversation with the new snapshot:
// that key is what keeps one session's view from appearing beside another,
// not even for a single render. It remounts the tool environment too, so a
// session's diff cache never outlives it. The composer stays outside that
// key: it owns one editor whose draft follows the selection, so a pending
// edit is written under its own session before the next one loads.
export default function ConversationContainer({ client, store, storage }: ConversationContainerProps) {
  const sessionId = useStore(store, (state) => state.selectedSessionId)
  const title = useStore(
    store,
    (state) => state.sessions.find((row) => row.id === state.selectedSessionId)?.title ?? '',
  )
  // pending is the one per-session guard a prompt, a command run and the
  // log's retry share: none of them starts beside another for the session.
  const [pending] = useState(createPending)
  // lastSent remembers the prompt the composer delivered to each session.
  // A prompt that failed before the agent wrote it is only known here, so
  // the retry row would have nothing to send otherwise.
  const [lastSent, setLastSent] = useState<Record<string, string>>({})
  const onSent = useCallback((sentSession: string, text: string) => {
    setLastSent((current) => ({ ...current, [sentSession]: text }))
  }, [])
  // A dismissed error hands the focus to the editor: the row's button is
  // about to unmount, and focus would otherwise fall to the body.
  const [editorFocus, setEditorFocus] = useState(0)
  const dismissError = useCallback(() => {
    setEditorFocus((tick) => tick + 1)
    store.dismissError()
  }, [store])
  return (
    <div className={styles.column}>
      <SessionConversation
        key={sessionId ?? ''}
        sessionId={sessionId}
        title={title}
        client={client}
        store={store}
        pending={pending}
        lastSent={sessionId === null ? null : (lastSent[sessionId] ?? null)}
        onDismissError={dismissError}
      />
      <ComposerContainer
        sessionId={sessionId}
        client={client}
        store={store}
        storage={storage}
        pending={pending}
        onSent={onSent}
        editorFocus={editorFocus}
      />
    </div>
  )
}

interface SessionConversationProps {
  sessionId: string | null
  title: string
  client: ApiClient
  store: Store<AppState> & AppStore
  pending: Pending
  lastSent: string | null
  onDismissError(): void
}

function SessionConversation({
  sessionId,
  title,
  client,
  store,
  pending,
  lastSent,
  onDismissError,
}: SessionConversationProps) {
  const data = useStore(store, (state) => (sessionId === null ? undefined : state.sessionData[sessionId]))
  const older = data?.older ?? noPages
  const live = data?.messages ?? noPages
  const messages = useMemo(() => visibleMessages(older, live), [older, live])

  // The store owns the page and its generation: a page that answers after a
  // resync or a new snapshot is dropped there, so nothing here has to guess.
  const loadOlder = useCallback(() => {
    if (sessionId === null) {
      return
    }
    const ticket = store.beginOlderPage(sessionId)
    if (ticket === null) {
      return
    }
    const query = ticket.before
      ? `?before=${encodeURIComponent(ticket.before)}&limit=${messagePageLimit}`
      : `?limit=${messagePageLimit}`
    void client
      .get<MessagesPage>(`/api/sessions/${encodeURIComponent(sessionId)}/messages${query}`)
      .then((page) => store.applyOlderPage(ticket, page))
      .catch((cause: unknown) => store.failOlderPage(ticket, pageErrorText(cause)))
  }, [client, sessionId, store])

  // The row keeps its identity until a frame changes it, so this selector
  // re-renders only on a real change.
  const row = useStore(store, (state) => state.sessions.find((entry) => entry.id === sessionId))
  const contextWindow = useStore(store, (state) => state.bootstrap?.model.context_window ?? 0)
  const usage = useMemo(
    () =>
      row === undefined
        ? null
        : {
            promptTokens: row.prompt_tokens ?? 0,
            completionTokens: row.completion_tokens ?? 0,
            cost: row.cost ?? 0,
            contextWindow,
          },
    [row, contextWindow],
  )
  // The bootstrap's MCP map keeps its identity until the next bootstrap,
  // so the server list is rebuilt only then: a fresh array on every render
  // would rebuild the tool environment and re-render every row in the log.
  const mcp = useStore(store, (state) => state.bootstrap?.mcp)
  const mcpServers = useMemo(() => Object.keys(mcp ?? {}), [mcp])
  // One hold per session: the provider and the log below are keyed by the
  // session, and so is this component.
  const [followHold] = useState(createFollowHold)

  const api = useMemo(() => createComposerApi(client), [client])
  const toasts = useToasts()
  const error = useStore(store, visibleSessionError)
  // The retry sends the prompt the composer last delivered for this session,
  // or the session's own last prompt when the tab has not sent one.
  const lastPrompt = useMemo(() => recallList(messages)[0] ?? null, [messages])
  const retryText = lastSent ?? lastPrompt
  const retry = useMemo(() => {
    if (sessionId === null || retryText === null) {
      return null
    }
    return () => {
      // One request at a time for the session: a second click, or a click
      // while a prompt or a command run is in flight, sends nothing.
      if (!pending.hold(sessionId)) {
        return
      }
      const answered = error
      api
        .sendPrompt(sessionId, { text: retryText, files: [], mentions: [] })
        .then(() => {
          // The error this retry answered is the one it clears: one that
          // landed while it was in flight is not this row's to dismiss.
          if (answered !== null && store.get().error === answered) {
            store.dismissError()
          }
        })
        .catch((cause: unknown) => toasts.push('error', errorText(cause)))
        .finally(() => pending.release(sessionId))
    }
  }, [api, error, pending, retryText, sessionId, store, toasts])
  const endOfTurn = useMemo(
    () => ({ error, onRetry: retry, onDismissError }),
    [error, onDismissError, retry],
  )

  // renderTranscript is the module's own function, so the environment's value
  // keeps its identity between renders and a streamed delta re-renders no
  // tool row but the one it changed.
  return (
    <div className={styles.conversation}>
      <ToolEnvironmentProvider
        mcpServers={mcpServers}
        store={store}
        renderTranscript={renderTranscript}
        onReaderExpand={followHold.hold}
      >
        <Conversation
          sessionId={sessionId}
          title={title}
          messages={messages}
          hasMore={data?.hasMore ?? false}
          loadingOlder={data?.loadingOlder ?? false}
          error={data?.olderError ?? null}
          status={row?.status}
          usage={usage}
          followHold={followHold}
          endOfTurn={endOfTurn}
          onLoadOlder={loadOlder}
        />
      </ToolEnvironmentProvider>
    </div>
  )
}

// pageErrorText is what a failed older page says: the gateway's own sentence
// for a refused request, or the thrown value for anything else.
function pageErrorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}
