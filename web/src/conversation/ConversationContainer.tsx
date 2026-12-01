import { useCallback, useMemo, useState } from 'react'

import type { ApiClient } from '../api/http'
import { errorText, useToasts } from '../app/toasts'
import { finishOf, messageParts } from '../chat/parts'
import { renderTranscript } from '../chat/Transcript'
import { createComposerApi } from '../composer/api'
import ComposerContainer from '../composer/ComposerContainer'
import { createPending, type Pending } from '../composer/pending'
import { lastUserPrompt } from '../composer/recall'
import { stopTurn } from '../composer/stop'
import { createInteractionApi } from '../interactions/api'
import GlobalNotices from '../interactions/GlobalNotices'
import InteractionDock from '../interactions/InteractionDock'
import { createResolver } from '../interactions/resolve'
import {
  permissionFor,
  questionFor,
  visibleMessages,
  visibleSessionError,
  type AppState,
  type AppStore,
  type MessagesPage,
  type WireMessage,
} from '../store/app'
import { useStore, type Store } from '../store/store'
import { ToolEnvironmentProvider } from '../tools/environment'
import { expansionStore, type ExpansionStore } from '../tools/expansion'
import Conversation from './Conversation'
import styles from './ConversationContainer.module.css'
import { createFollowHold } from './followHold'
import LiveShell from './LiveShell'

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

// retryHoldMs bounds how long an accepted retry keeps the session: a
// status frame or a new finish normally settles it in a frame or two, and
// a gateway that never shows the turn must not lock the session forever.
export const retryHoldMs = 10_000

// SentPrompt is the prompt the composer delivered to a session, with the
// id of the newest user prompt in that session's log when the send was
// made. A user prompt with another id is newer than the send (a terminal
// prompt, or the send's own user message), and outranks the browser's
// text. text is null for a turn-starting run: the run's prompt is not text
// the tab knows, so only a newer user message may be retried.
interface SentPrompt {
  text: string | null
  after: string | null
}

// finishSignature names the last turn end in a log: the message carrying
// the finish and the finish itself. An empty log or a turn still running
// answers ''.
function finishSignature(messages: readonly WireMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message.role !== 'assistant') {
      continue
    }
    const finish = finishOf(messageParts(message))
    if (finish !== null) {
      return `${message.id}:${finish.reason}:${finish.time}`
    }
  }
  return ''
}

// visibleFinishSignature is finishSignature over everything the session's
// log holds, pages included, read from the store at call time.
function visibleFinishSignature(store: Store<AppState> & AppStore, sessionId: string): string {
  const data = store.get().sessionData[sessionId]
  return data === undefined ? '' : finishSignature(visibleMessages(data.older, data.messages))
}

// holdRetryUntilSettled keeps the session's guard after a 202 until the new
// turn shows (a status other than idle, or a new finish) or the fallback
// timeout lets it go. The store subscription and the timer release the one
// guard; neither touches React state, so a session switch or an unmount
// cannot leave the guard locked. A failure that lands while the tab is on
// another session is a notice the toaster drains, not the error slot, so the
// session's failure count is the tell that the retry failed.
export function holdRetryUntilSettled(
  sessionId: string,
  before: string,
  store: Store<AppState> & AppStore,
  pending: Pending,
  failuresBefore: number = store.get().failures[sessionId] ?? 0,
): void {
  let timer: number | undefined
  let unsubscribe: () => void = () => undefined
  let done = false
  const release = () => {
    if (done) {
      return
    }
    done = true
    if (timer !== undefined) {
      window.clearTimeout(timer)
    }
    unsubscribe()
    pending.release(sessionId)
  }
  const check = () => {
    const state = store.get()
    const status = state.sessions.find((entry) => entry.id === sessionId)?.status
    const error = state.error
    if (
      (status !== undefined && status !== 'idle') ||
      (error !== null && error.session_id === sessionId) ||
      (state.failures[sessionId] ?? 0) !== failuresBefore ||
      visibleFinishSignature(store, sessionId) !== before
    ) {
      release()
    }
  }
  unsubscribe = store.subscribe(check)
  timer = window.setTimeout(release, retryHoldMs)
  check()
}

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
  // lastSent remembers the prompt the composer delivered to each session,
  // and the newest user prompt the log held when the send was made. A
  // prompt that failed before the agent wrote it is only known here, so
  // the retry row would have nothing to send otherwise.
  const [lastSent, setLastSent] = useState<Record<string, SentPrompt>>({})
  // The cards' own defaults are the browser's, read once for every row the
  // log draws.
  const [expansion] = useState(() => expansionStore(storage))
  const onSent = useCallback((sentSession: string, text: string, after: string | null) => {
    setLastSent((current) => ({ ...current, [sentSession]: { text, after } }))
  }, [])
  // A run that starts a turn records where the log stood and no text: its
  // prompt is not the tab's. Only a user message newer than that point may
  // be retried; an older, already-answered prompt is never offered.
  const onRun = useCallback((runSession: string, after: string | null) => {
    setLastSent((current) => ({ ...current, [runSession]: { text: null, after } }))
  }, [])
  // A dismissed error hands the focus to the editor: the row's button is
  // about to unmount, and focus would otherwise fall to the body.
  const [editorFocus, setEditorFocus] = useState(0)
  const dismissError = useCallback(() => {
    setEditorFocus((tick) => tick + 1)
    store.dismissError()
  }, [store])
  const toasts = useToasts()
  // The one answer path the approval and question cards share.
  const resolver = useMemo(
    () => createResolver(createInteractionApi(client), store, toasts),
    [client, store, toasts],
  )
  // The live shell card only stops a run; the composer's ! draft starts one.
  const composerApi = useMemo(() => createComposerApi(client), [client])
  // A card for the session on screen stands in for the composer.
  const concealed = useStore(
    store,
    (state) => permissionFor(state, sessionId) !== null || questionFor(state, sessionId) !== null,
  )
  // giveEditorFocus is the dock's hand-back: the last card left while it
  // held the focus, so the editor that was hidden under it takes it again.
  const giveEditorFocus = useCallback(() => setEditorFocus((tick) => tick + 1), [])
  // stopRun is the dock's Stop: the composer that carried the turn's own is
  // concealed with the card, and both use the one helper.
  const stopRun = useCallback(() => stopTurn(client, sessionId, toasts), [client, sessionId, toasts])
  return (
    <div className={styles.column}>
      <SessionConversation
        key={sessionId ?? ''}
        sessionId={sessionId}
        title={title}
        client={client}
        store={store}
        pending={pending}
        sent={sessionId === null ? null : (lastSent[sessionId] ?? null)}
        expansion={expansion}
        onDismissError={dismissError}
      />
      <LiveShell sessionId={sessionId} store={store} api={composerApi} onClosed={giveEditorFocus} />
      <GlobalNotices store={store} />
      <InteractionDock
        sessionId={sessionId}
        store={store}
        resolver={resolver}
        onCardClosed={giveEditorFocus}
        onStop={stopRun}
      />
      <ComposerContainer
        sessionId={sessionId}
        client={client}
        store={store}
        storage={storage}
        pending={pending}
        onSent={onSent}
        onRun={onRun}
        editorFocus={editorFocus}
        concealed={concealed}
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
  sent: SentPrompt | null
  expansion: ExpansionStore
  onDismissError(): void
}

function SessionConversation({
  sessionId,
  title,
  client,
  store,
  pending,
  sent,
  expansion,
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
  // The retry sends the prompt the composer last delivered for this
  // session, or a user prompt newer than that send (a terminal prompt, or
  // the send's own user message). It never falls back to an older prompt
  // the send already answered, and a turn-starting run leaves no text to
  // send at all.
  const newest = useMemo(() => lastUserPrompt(messages), [messages])
  const retryText = (() => {
    if (sent === null) {
      return newest?.text ?? null
    }
    if (newest !== null && sent.after !== newest.id) {
      return newest.text
    }
    return sent.text
  })()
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
      // The turn end this retry starts from: a new finish means the turn
      // it asked for has landed. The session's failure count is read here,
      // not when the hold begins, so a failure of this very send cannot
      // slip in between the answer and the subscription.
      const before = visibleFinishSignature(store, sessionId)
      const failuresBefore = store.get().failures[sessionId] ?? 0
      api
        .sendPrompt(sessionId, { text: retryText, files: [], mentions: [] })
        .then(() => {
          // The error this retry answered is the one it clears: one that
          // landed while it was in flight is not this row's to dismiss.
          if (answered !== null && store.get().error === answered) {
            store.dismissError()
          }
          // A 202 means the gateway accepted the prompt. The tab keeps the
          // session until the new turn shows, so a second click (or a
          // refused Enter) cannot send the same prompt twice.
          holdRetryUntilSettled(sessionId, before, store, pending, failuresBefore)
        })
        .catch((cause: unknown) => {
          toasts.push('error', errorText(cause))
          pending.release(sessionId)
        })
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
        expansion={expansion}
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
