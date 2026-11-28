import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { ApiClient } from '../api/http'
import { errorText, useToasts } from '../app/toasts'
import type { AppState, AppStore } from '../store/app'
import { useStore, type Store } from '../store/store'
import { ActionRefusal, actionSource, runAction, type ActionResult } from './actions'
import ArgsForm from './ArgsForm'
import { createComposerApi } from './api'
import Composer, { type Submission } from './Composer'
import { draftMentions, draftSkills, draftText, leadingCommand } from './draft'
import { pruneDrafts } from './drafts'
import GoalStrip from './GoalStrip'
import { handlePick, skillFiles, type ArgsRequest } from './picks'
import { createRecallSelector } from './recall'
import SideAnswer from './SideAnswer'
import { commandSource, mcpPromptSource, skillSource } from './sources/slash'
import type { ActionId, ComposerPick, PickEditor } from './triggers/types'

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
  // created is the session a first send or run had to make. A retry after
  // a refusal writes into that same session instead of leaving an empty one
  // behind for every attempt; a success clears it.
  const created = useRef<string | null>(null)
  // createdListed says the created session reached the session list, so a
  // later absence means it was deleted rather than not announced yet.
  const createdListed = useRef(false)
  // view follows the selection; a success compares against it, so a send or
  // run made from the new-session view never opens its session while the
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

  // ensureOpenSession answers the open session, creating one when none is.
  // It never opens what it created: the caller opens the session through
  // opened once its send or run went through.
  const ensureOpenSession = useCallback(async () => {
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

  // openedAfterSuccess runs a send or a run that went through. A session
  // the new-session view had to create opens only now, and only while that
  // view is still the one on screen; the draft cleared is the one that was
  // delivered (the composer's own success does that for a prompt, the
  // pick's trigger removal for a run), never text typed in flight.
  const openedAfterSuccess = useCallback(
    (id: string) => {
      created.current = null
      createdListed.current = false
      if (sessionId === null && view.current === null) {
        store.selectSession(id)
      }
    },
    [sessionId, store],
  )

  // pendingRuns holds the sessions a picked command or MCP prompt is still
  // running in, keyed by the view the pick came from (null is the
  // new-session view). A run is one per session at a time: while one is in
  // flight the composer refuses a prompt and ignores a second run pick.
  const pendingRuns = useRef(new Set<string | null>())
  const [runsPending, setRunsPending] = useState<ReadonlySet<string | null>>(() => new Set())
  const markRun = useCallback((target: string | null, pending: boolean) => {
    if (pending) {
      pendingRuns.current.add(target)
    } else {
      pendingRuns.current.delete(target)
    }
    setRunsPending(new Set(pendingRuns.current))
  }, [])

  // answer and goal are the cards above the editor, and both belong to the
  // session they came from: a switch clears them.
  const [answer, setAnswer] = useState<{ question: string; answer: string } | null>(null)
  const [goal, setGoal] = useState<string | null>(null)
  // ignoreSwitch names the session an action created and is about to open.
  // Its result belongs to that new session, so the switch landing there
  // must not clear the card the action is about to show.
  const ignoreSwitch = useRef<string | null>(null)

  // showResult puts an action's result where it belongs. A result that is
  // only news (a compact, an export, a note, a loop) is a toast.
  const showResult = useCallback(
    (result: ActionResult) => {
      if (result.kind === 'toast') {
        toasts.push('info', result.text)
      } else if (result.kind === 'answer') {
        setAnswer({ question: result.question, answer: result.answer })
      } else {
        setGoal(result.reply)
      }
    },
    [toasts],
  )

  // dispatch runs one action once and shows its result or its refusal. It
  // holds the same per-session guard as a picked command: while it is in
  // flight a prompt is refused and another action waits. A refusal the
  // action raised itself (no text) is shown in its own words, so the toast
  // says what to write.
  const dispatch = useCallback(
    async (id: ActionId, text: string) => {
      const target = sessionId
      if (pendingRuns.current.has(target)) {
        return false
      }
      markRun(target, true)
      try {
        const opened = await ensureOpenSession()
        const result = await runAction(api, opened, id, text)
        // A result belongs to the view its action came from, so one that
        // lands after a switch is dropped. A first action opens the session
        // it created only now, and that switch keeps the card it is about
        // to show.
        const stillHere = view.current === target
        if (target === null && view.current === null) {
          ignoreSwitch.current = opened
        }
        openedAfterSuccess(opened)
        if (stillHere) {
          showResult(result)
        }
        return true
      } catch (cause) {
        toasts.push('error', cause instanceof ActionRefusal ? cause.message : errorText(cause))
        return false
      } finally {
        markRun(target, false)
      }
    },
    [api, ensureOpenSession, markRun, openedAfterSuccess, sessionId, showResult, toasts],
  )

  const onSubmit = useCallback(
    async ({ draft, files }: Submission) => {
      // A run owns the session: a prompt must not slip out beside it, even
      // when the key that asked for it missed the composer's own guard.
      if (pendingRuns.current.has(sessionId)) {
        return false
      }
      // A leading command chip is an action, and the rest of the draft is
      // its argument. It is dispatched, never sent as a prompt.
      const command = leadingCommand(draft)
      if (command !== null) {
        return dispatch(command.id as ActionId, draftText(draft))
      }
      try {
        const id = await ensureOpenSession()
        // A skill travels as the Markdown file the agent reads. A failed
        // attach fails the send: the draft, chips and all stay where they
        // are, and the toast names the reason.
        const skills = await skillFiles(api, draftSkills(draft))
        await api.sendPrompt(id, {
          text: draftText(draft),
          files: [...files, ...skills],
          mentions: draftMentions(draft),
        })
        openedAfterSuccess(id)
        return true
      } catch (cause) {
        toasts.push('error', errorText(cause))
        return false
      }
    },
    [api, dispatch, ensureOpenSession, openedAfterSuccess, sessionId, toasts],
  )

  const sources = useMemo(
    () => [actionSource(), commandSource(api), skillSource(api), mcpPromptSource(api)],
    [api],
  )
  const [argsRequest, setArgsRequest] = useState<ArgsRequest | null>(null)
  const closeArgs = useCallback(() => setArgsRequest(null), [])

  // A form and the cards belong to the session they were opened in: a
  // switch closes them, so their values can never run against the session
  // the person moved to, and another session's answer is never shown.
  useEffect(() => {
    setArgsRequest(null)
    if (ignoreSwitch.current !== null && ignoreSwitch.current === sessionId) {
      // The action's own session, opened after it succeeded: keep its card.
      ignoreSwitch.current = null
      return
    }
    ignoreSwitch.current = null
    setAnswer(null)
    setGoal(null)
  }, [sessionId])

  // onPick does what a / or @ menu entry asks for. A run that needs a
  // session starts in the one created for it, but the tab opens it only
  // after the run succeeded.
  const onPick = useCallback(
    (pick: ComposerPick, editor: PickEditor) => {
      const target = sessionId
      handlePick(pick, editor, {
        api,
        ensureSession: ensureOpenSession,
        toasts,
        // A form belongs to the view it was opened in: a refused run that
        // lands after a switch must not bring it back into another session.
        askArgs: (request) => {
          if (view.current === target) {
            setArgsRequest(request)
          }
        },
        opened: openedAfterSuccess,
        runPending: () => pendingRuns.current.has(target),
        runStarted: () => markRun(target, true),
        runSettled: () => markRun(target, false),
        runAction: (id, text) => void dispatch(id, text),
      })
    },
    [api, dispatch, ensureOpenSession, markRun, openedAfterSuccess, sessionId, toasts],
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

  // above is null when no card is open, so the composer can tell a card
  // closing from an empty set of cards and give the focus back to the
  // editor exactly then.
  const above =
    argsRequest === null && answer === null && goal === null ? null : (
      <>
        {argsRequest !== null ? <ArgsForm request={argsRequest} onDone={closeArgs} /> : null}
        {answer !== null ? (
          <SideAnswer question={answer.question} answer={answer.answer} onClose={() => setAnswer(null)} />
        ) : null}
        {goal !== null ? (
          <GoalStrip
            reply={goal}
            onStatus={() => void dispatch('goal', 'status')}
            onClear={() => void dispatch('goal', 'clear')}
            onHide={() => setGoal(null)}
          />
        ) : null}
      </>
    )

  return (
    <Composer
      sessionId={sessionId}
      status={status}
      queued={queued}
      agentReady={agentReady}
      storage={storage}
      history={history}
      sources={sources}
      onPick={onPick}
      runPending={runsPending.has(sessionId)}
      isRunPending={() => pendingRuns.current.has(sessionId)}
      onSubmit={onSubmit}
      onStop={onStop}
      onClearQueue={onClearQueue}
      above={above}
    />
  )
}
