import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'

import type { ApiClient } from '../api/http'
import type { ModelInfo } from '../api/wire'
import { errorText, useToasts } from '../app/toasts'
import { isTurnActive } from '../chat/toolStatus'
import { useSignIn } from '../interactions/signin/launcher'
import { useSidebarControl } from '../layout/AppFrame'
import { useSessionPanel } from '../panel/control'
import { presentationOf } from '../panel/visibility'
import { createSettingsApi } from '../settings/api'
import { useSettings } from '../settings/launcher'
import { sessionActions } from '../sidebar/actions'
import { shellRunFor, visibleMessages, type AppState, type AppStore } from '../store/app'
import { useStore, type Store } from '../store/store'
import { ActionRefusal, actionSpecs, actionSource, refusal, runAction, startsTurn, type ActionResult } from './actions'
import ArgsForm from './ArgsForm'
import { createComposerApi, type PermissionMode } from './api'
import Composer, { type Submission } from './Composer'
import { draftMentions, draftSkills, draftText, leadingCommand, normalizeDraft, shellCommandOf, type Draft } from './draft'
import { loadDraft, pruneDrafts, saveDraft } from './drafts'
import GoalStrip from './GoalStrip'
import ModelPicker from './ModelPicker'
import PermissionPicker from './PermissionPicker'
import PlanHandoff from './PlanHandoff'
import PlanModeChip from './PlanModeChip'
import { handlePick, skillFiles, type ArgsRequest } from './picks'
import { createPending, type Pending } from './pending'
import { createRecallSelector, lastUserPrompt } from './recall'
import ReasoningPicker from './ReasoningPicker'
import SideAnswer from './SideAnswer'
import { maxPromptMentions, mentionSource, skippedMentionsText } from './sources/mentions'
import { commandSource, mcpPromptSource, skillSource } from './sources/slash'
import { stopTurn } from './stop'
import { runSystem, systemSource, type SystemContext } from './systemCommands'
import type { ActionId, ComposerPick, PickEditor, SystemCommandId } from './triggers/types'

export interface ComposerContainerProps {
  sessionId: string | null
  client: ApiClient
  store: Store<AppState> & AppStore
  storage: Storage
  // onSent reports a prompt the composer delivered, with the session it
  // went to and the newest user prompt the log held when the send was
  // made: the log's retry row resends it when the turn fails, unless a
  // newer prompt has arrived. The session is the one the request named,
  // not the one on screen when it landed.
  onSent?(sessionId: string, text: string, after: string | null): void
  // onRun reports a command, MCP prompt or turn-starting Crush action
  // starting for the session, with the newest user prompt the log held at
  // that moment. The run is a prompt the gateway delivers too, but its text
  // is not the tab's: the log's retry may only offer a user message newer
  // than this point. /export, /note and /ask never call it.
  onRun?(sessionId: string, after: string | null): void
  // pending is the per-session guard shared with the log's retry row, so a
  // retry never races a prompt or a run for the same session. A container
  // rendered on its own keeps its own.
  pending?: Pending
  // editorFocus is a counter the conversation bumps after its error row
  // goes, so the editor takes the focus back instead of the body.
  editorFocus?: number
  // concealed hides the composer while a card for the session shows.
  concealed?: boolean
}

const noQueue: string[] = []

// shellExtrasText refuses a ! command that carries what a shell has no use
// for: a file in the rail or a skill chip.
export const shellExtrasText = 'A shell command does not take files or skills.'

// shellBusyText refuses a second ! in a session whose run is still live
// (Ruling M24): one command runs per session at a time from this tab.
export const shellBusyText = 'A shell command is already running in this session.'

// sessionTitle names a session in a toast the way the background error
// toasts do: the title, or "a session" when the row is missing.
function sessionTitle(store: Store<AppState>, sessionId: string | null): string {
  const title =
    sessionId === null ? undefined : store.get().sessions.find((row) => row.id === sessionId)?.title
  return title === undefined || title === '' ? 'a session' : title
}

// lastUserId is the newest user prompt in the session's log, pages
// included, at the moment a send is made.
function lastUserId(store: Store<AppState>, sessionId: string): string | null {
  const data = store.get().sessionData[sessionId]
  if (data === undefined) {
    return null
  }
  return lastUserPrompt(visibleMessages(data.older, data.messages))?.id ?? null
}

// withoutToken takes one typed trigger out of a stored draft, leaving the
// rest of it as it was, or answers null when the draft no longer holds that
// exact text (someone edited or cleared it, and the trigger is not there to
// remove twice).
function withoutToken(draft: Draft, token: string): Draft | null {
  if (token === '') {
    return null
  }
  for (let index = 0; index < draft.parts.length; index += 1) {
    const part = draft.parts[index]
    if (part.kind !== 'text') {
      continue
    }
    const at = part.text.indexOf(token)
    if (at === -1) {
      continue
    }
    const text = part.text.slice(0, at) + part.text.slice(at + token.length)
    return normalizeDraft([
      ...draft.parts.slice(0, index),
      { kind: 'text', text },
      ...draft.parts.slice(index + 1),
    ])
  }
  return null
}

// ComposerContainer wires the composer to the gateway and the store. The
// conversation above it is keyed by the session; the composer is not, so
// its editor follows the selection and a pending edit is written under the
// session it belongs to before the next session's draft loads.
export default function ComposerContainer({
  sessionId,
  client,
  store,
  storage,
  onSent,
  onRun,
  pending: sharedPending,
  editorFocus = 0,
  concealed = false,
}: ComposerContainerProps) {
  const api = useMemo(() => createComposerApi(client), [client])
  const [ownPending] = useState(createPending)
  const pending = sharedPending ?? ownPending
  // The guard's rendered answer drives the composer's aria-busy and Send
  // button: a send, a run and a retry all hold it, so the form says it is
  // busy while any of them is in flight.
  const guardBusy = useSyncExternalStore(pending.subscribe, () => pending.busy(sessionId))
  const toasts = useToasts()
  const signIn = useSignIn()
  const status = useStore(store, (state) => state.sessions.find((row) => row.id === sessionId)?.status)
  const queued = useStore(store, (state) =>
    sessionId === null ? noQueue : (state.sessionData[sessionId]?.queued ?? noQueue),
  )
  const agentReady = useStore(store, (state) => state.bootstrap?.model.agent_ready ?? false)
  const model = useStore(store, (state) => state.bootstrap?.model ?? null)
  const permissionMode = useStore(store, (state) => state.permissionMode)
  const inputMode = useStore(store, (state) => state.inputMode)
  const planReadySessionId = useStore(store, (state) => state.planReadySessionId)
  const sessions = useStore(store, (state) => state.sessions)
  // A bootstrap is the one update that moves both counters at once: a
  // snapshot moves the page counter only, and a model frame the model one.
  // The plan card uses the pair to see a full resync.
  const pageGeneration = useStore(store, (state) => state.generation)
  const modelEpoch = useStore(store, (state) => state.modelGeneration)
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
  // openedByMe is the session a first send or run just opened from the ~new
  // view. It is a ref, not state: it is set synchronously before the
  // store's selection, whose sync-lane commit can land before any
  // default-lane state update would, so the composer's rail switch and send
  // success read it in their own commit. Any other selection ends it: the
  // rail belongs to the session on screen again.
  const openedByMe = useRef<string | null>(null)
  useEffect(() => {
    if (openedByMe.current !== null && openedByMe.current !== sessionId) {
      openedByMe.current = null
    }
  }, [sessionId])

  // runStarts is where the log stood when a picked command or MCP prompt
  // started, per session. The run counts against the tab's last sent
  // prompt only once its request went through; a refused run leaves it
  // alone. A map, not one entry: a second run in another session (the
  // view moved) must not lose the first run's position.
  const runStarts = useRef(new Map<string, string | null>())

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
        openedByMe.current = id
        store.selectSession(id)
      }
    },
    [sessionId, store],
  )

  // A run is one per session at a time: while one is in flight the composer
  // refuses a prompt and ignores a second run pick.
  const markRun = useCallback(
    (target: string | null, running: boolean) => {
      if (running) {
        return pending.hold(target)
      }
      pending.release(target)
      return true
    },
    [pending],
  )

  // The cards above the editor, keyed by the session they came from: only
  // the card for the session on screen renders, so a switch can never show
  // another session's answer and no effect has to clear them.
  const [answer, setAnswer] = useState<{ session: string; question: string; answer: string } | null>(null)
  const [goal, setGoal] = useState<{ session: string; reply: string } | null>(null)

  // planReady is the terminal's pending handoff for the session on screen.
  // The card shows only there: another session's plan waits its turn.
  const planReady = sessionId !== null && planReadySessionId === sessionId
  // planStatus is the planned session's own run state. A browser prompt
  // does not clear the pending plan at the gateway, so a revision run leaves
  // the same plan_ready session id in place; the run is how a kept plan
  // becomes a new one. A run can be working or waiting for a permission or
  // a question, so isTurnActive is the test, not 'running' alone. Clearing
  // the hide on it and holding the card until the run settles shows the
  // revised plan without claiming it is ready while the agent still works.
  const planStatus =
    planReadySessionId === ''
      ? undefined
      : sessions.find((row) => row.id === planReadySessionId)?.status
  const planTurnActive = isTurnActive(planStatus)
  // hiddenPlan is the plan the person kept planning. It hides the card
  // while the terminal still reports that same plan; the terminal clears
  // the plan when it is confirmed or superseded, a run in the planned
  // session replaces it, and a frame about anything else is not a new plan.
  const [hiddenPlan, setHiddenPlan] = useState<string | null>(null)
  useEffect(() => {
    if (hiddenPlan !== null && (hiddenPlan !== planReadySessionId || planTurnActive)) {
      setHiddenPlan(null)
    }
  }, [hiddenPlan, planReadySessionId, planTurnActive])
  const showPlan = planReady && !planTurnActive && hiddenPlan !== planReadySessionId
  // A bootstrap is a full resync: a revision may have run while the tab was
  // away, so the kept plan is forgotten rather than hiding the new one
  // forever. The cost is one extra Keep planning click after a reconnect.
  const resync = useRef({ generation: pageGeneration, model: modelEpoch })
  useEffect(() => {
    const before = resync.current
    resync.current = { generation: pageGeneration, model: modelEpoch }
    if (pageGeneration !== before.generation && modelEpoch !== before.model) {
      setHiddenPlan(null)
    }
  }, [modelEpoch, pageGeneration])
  // focusTick asks the composer to give the editor back after a card hides
  // while another one stays open; the card-local focus restore cannot reach
  // the editor from the card.
  const [focusTick, setFocusTick] = useState(0)
  // keepHandoff is the card's guarded keep-planning action. The editor's
  // Escape goes through it, so it cannot hide the card under a handoff in
  // flight the way a direct hide would.
  const keepHandoff = useRef<(() => void) | null>(null)
  // hidePlan hides the card the way the TUI's Escape collapses it: the
  // plan stays pending in the terminal, and a new run's completion shows the
  // card again. The handoff card calls it only once its guard is clear.
  const hidePlan = useCallback(() => {
    if (!planReady || planReadySessionId === '') {
      return
    }
    setHiddenPlan(planReadySessionId)
    setFocusTick((tick) => tick + 1)
  }, [planReady, planReadySessionId])

  // showResult puts an action's result where it belongs. A toast is always
  // shown, named after its session when the view moved during the run; a
  // card is only shown while its own session is still the one on screen.
  const showResult = useCallback(
    (result: ActionResult, session: string, away: string | null) => {
      if (result.kind === 'toast') {
        toasts.push('info', away === null ? result.text : `${away}: ${result.text}`)
        return
      }
      if (away !== null) {
        return
      }
      if (result.kind === 'answer') {
        setAnswer({ session, question: result.question, answer: result.answer })
      } else {
        setGoal({ session, reply: result.reply })
      }
    },
    [toasts],
  )

  // dispatch runs one action once and shows its result or its refusal. It
  // holds the same per-session guard as a picked command: while it is in
  // flight a prompt is refused and another action waits. Everything that
  // can be refused without a request is refused here, before a session is
  // created for it; a refusal the action raises itself is shown in its own
  // words, as info so it goes away by itself.
  const dispatch = useCallback(
    async (id: ActionId, text: string, attachments = 0) => {
      const target = sessionId
      if (pending.busy(target)) {
        return false
      }
      const spec = actionSpecs.find((entry) => entry.id === id)
      if (spec === undefined) {
        toasts.push('info', 'That action is not available.')
        return false
      }
      if (target === null && spec.needsSession) {
        toasts.push('info', `Open a session to use ${spec.label}.`)
        return false
      }
      const refused = refusal(spec.id, text)
      if (refused !== null) {
        toasts.push('info', refused)
        return false
      }
      if (attachments > 0) {
        toasts.push('info', 'Actions do not take files or skills.')
        return false
      }
      // A run that starts a turn counts against the tab's last sent
      // prompt, but only once its request went through. The log position
      // is taken before the request: the run's own user prompt lands after
      // it, and is newer than this point.
      const turns = target !== null && startsTurn(spec.id, text)
      const after = turns ? lastUserId(store, target) : null
      if (!markRun(target, true)) {
        return false
      }
      // forSession is the session the request went to, named in a toast
      // when the view moves before its answer lands.
      let forSession: string | null = target
      try {
        const opened = await ensureOpenSession()
        forSession = opened
        const result = await runAction(api, opened, spec.id, text)
        // The request went through, so a turn-starting run has started
        // one: the log may only retry a prompt newer than where it stood.
        if (turns && target !== null) {
          onRun?.(target, after)
        }
        // The result belongs to the view it came from: a card that lands
        // after a switch is dropped, a toast names its session. A first
        // action opens the session it created only now, and its card is
        // keyed to that session.
        const away = view.current === target ? null : sessionTitle(store, forSession)
        openedAfterSuccess(opened)
        showResult(result, opened, away)
        return true
      } catch (cause) {
        const ownRefusal = cause instanceof ActionRefusal
        const sentence = ownRefusal ? cause.message : errorText(cause)
        const away = view.current === target ? null : sessionTitle(store, forSession)
        toasts.push(ownRefusal ? 'info' : 'error', away === null ? sentence : `${away}: ${sentence}`)
        return false
      } finally {
        markRun(target, false)
      }
    },
    [api, ensureOpenSession, markRun, onRun, openedAfterSuccess, pending, sessionId, showResult, store, toasts],
  )

  // runShell starts a ! command the way the TUI's bang mode does. It holds
  // the session's guard like a prompt, so a retry or a run cannot start
  // beside it, and lets the store follow the run it answered. The command
  // is refused before a session is created when it carries what a shell
  // cannot use or when the session already runs one (Ruling M24).
  const runShell = useCallback(
    async (command: string, extras: number) => {
      if (extras > 0) {
        toasts.push('info', shellExtrasText)
        return false
      }
      if (command === '') {
        return false
      }
      if (sessionId !== null && shellRunFor(store.get(), sessionId) !== null) {
        toasts.push('info', shellBusyText)
        return false
      }
      if (!pending.hold(sessionId)) {
        return false
      }
      try {
        const id = await ensureOpenSession()
        const runId = await api.runShell(id, command)
        store.startShellRun(runId, id, command)
        openedAfterSuccess(id)
        return true
      } catch (cause) {
        toasts.push('error', errorText(cause))
        return false
      } finally {
        pending.release(sessionId)
      }
    },
    [api, ensureOpenSession, openedAfterSuccess, pending, sessionId, store, toasts],
  )

  const onSubmit = useCallback(
    async ({ draft, files }: Submission) => {
      // A run owns the session: a prompt must not slip out beside it, even
      // when the key that asked for it missed the composer's own guard.
      if (pending.busy(sessionId)) {
        return false
      }
      // A ! draft is a shell command, never a prompt and never a queue
      // entry: it goes to the shell route and runs beside a working agent,
      // as the TUI's bang mode does.
      const shell = shellCommandOf(draft)
      if (shell !== null) {
        return runShell(shell, files.length + draftSkills(draft).length)
      }
      const mentions = draftMentions(draft)
      // A leading command chip is an action, and the rest of the draft is
      // its argument. It is dispatched, never sent as a prompt.
      const command = leadingCommand(draft)
      if (command !== null) {
        // A skill or mention chip, or an attached file, would be dropped
        // silently by a route that only takes text, so the action refuses
        // them instead.
        return dispatch(
          command.id as ActionId,
          draftText(draft),
          files.length + draftSkills(draft).length + mentions.length,
        )
      }
      // The gateway refuses more than twenty mentions; refusing here as
      // well costs no request and leaves the draft where the person wrote
      // it, ready to be trimmed.
      if (mentions.length > maxPromptMentions) {
        toasts.push('info', `A prompt can mention at most ${maxPromptMentions} files.`)
        return false
      }
      // The prompt holds the session's guard from before the first request
      // to its settle, so the log's retry cannot send beside it.
      if (!pending.hold(sessionId)) {
        return false
      }
      // The log's newest user prompt at the moment of the send: a later
      // one outranks the text this tab is about to deliver.
      const after = sessionId === null ? null : lastUserId(store, sessionId)
      try {
        const id = await ensureOpenSession()
        // A skill travels as the Markdown file the agent reads. A failed
        // attach fails the send: the draft, chips and all stay where they
        // are, and the toast names the reason.
        const skills = await skillFiles(api, draftSkills(draft))
        const text = draftText(draft)
        const answer = await api.sendPrompt(id, {
          text,
          files: [...files, ...skills],
          mentions,
        })
        // The prompt went through: the log's retry row may now resend it
        // for the session the request named, whichever one is on screen.
        onSent?.(id, text, after)
        // A mention the gateway skipped still names the file in the prompt
        // and leaves it for the agent to read. Say which ones, with the
        // session's title when the view moved while the send was in
        // flight, so the report cannot be mistaken for the new session's.
        if (answer.skipped.length > 0) {
          const away = view.current === sessionId ? null : sessionTitle(store, id)
          const report = skippedMentionsText(answer.skipped)
          toasts.push('info', away === null ? report : `${away}: ${report}`)
        }
        openedAfterSuccess(id)
        return true
      } catch (cause) {
        toasts.push('error', errorText(cause))
        return false
      } finally {
        pending.release(sessionId)
      }
    },
    [api, dispatch, ensureOpenSession, onSent, openedAfterSuccess, pending, runShell, sessionId, store, toasts],
  )

  const settings = useSettings()
  const panel = useSessionPanel()
  const sidebar = useSidebarControl()
  const settingsApi = useMemo(() => createSettingsApi(client), [client])
  // The pickers and the file chooser open on a counter's change.
  const [modelRequest, setModelRequest] = useState(0)
  const [reasoningRequest, setReasoningRequest] = useState(0)
  const [fileRequest, setFileRequest] = useState(0)
  // systemContext is read when the menu asks, so a model or session change
  // relabels the System group without rebuilding the sources.
  const systemContext = useRef<SystemContext>({ hasSession: false, model: null, layout: false })
  systemContext.current = { hasSession: sessionId !== null, model, layout: sidebar !== null }
  const onSystem = useCallback(
    (id: SystemCommandId) => {
      void runSystem(id, {
        toasts,
        sessionId,
        model,
        permissionMode,
        createSession: async () => (await sessionActions(client).create()).id,
        selectSession: (id) => store.selectSession(id),
        detach: () => settingsApi.detach(),
        reloadConfig: () => settingsApi.reloadConfig(),
        reloadSkills: () => settingsApi.reloadSkills(),
        agentTeams: async () => (await settingsApi.config()).agent_teams,
        setAgentTeams: (enabled) => settingsApi.setAgentTeams(enabled),
        dockerMcp: async () => (await settingsApi.mcpServers()).docker,
        setDockerMcp: (enabled) => settingsApi.setDockerMcp(enabled),
        setThink: async (think) => store.applyModel(await api.setReasoning({ think })),
        setPermissionMode: (mode) => api.setPermissionMode(mode),
        initProject: () => settingsApi.initProject(),
        remoteControl: (id) => api.remoteControl(id),
        openSettings: (section) => settings.open(section),
        openModelPicker: () => setModelRequest((count) => count + 1),
        openReasoningPicker: () => setReasoningRequest((count) => count + 1),
        openFilePicker: () => setFileRequest((count) => count + 1),
        showPanel: () => {
          if (panel !== null && presentationOf(panel.visibility.get(), panel.sessionId) === 'hidden') {
            panel.visibility.toggle(panel.sessionId)
          }
        },
        togglePanel: () => panel?.visibility.toggle(panel.sessionId),
        showSessions: () => sidebar?.showSessions(),
        toggleSidebar: () => sidebar?.toggleSidebar(),
      })
    },
    [api, client, model, panel, permissionMode, sessionId, settings, settingsApi, sidebar, store, toasts],
  )

  const sources = useMemo(
    () => [
      actionSource(sessionId !== null),
      systemSource(() => systemContext.current),
      commandSource(api),
      skillSource(api),
      mcpPromptSource(api),
      mentionSource(api),
    ],
    [api, sessionId],
  )
  const [argsRequest, setArgsRequest] = useState<ArgsRequest | null>(null)
  const closeArgs = useCallback(() => setArgsRequest(null), [])

  // A form belongs to the session it was opened in: a switch closes it, so
  // its values can never run against the session the person moved to. The
  // cards are keyed by their own session and need no clearing.
  useEffect(() => {
    setArgsRequest(null)
  }, [sessionId])

  // settle ends a run pick in the draft it came from. If the view is still
  // the pick's session, the typed trigger leaves the editor. If it moved,
  // the editor holds another session's draft and is never touched: the
  // trigger is removed from the pick's own stored draft, only while that
  // draft still holds exactly the token that was typed.
  const settle = useCallback(
    (editor: PickEditor, token: string) => {
      if (view.current === sessionId) {
        editor.replace(null)
        return
      }
      const next = withoutToken(loadDraft(storage, sessionId), token)
      if (next !== null) {
        saveDraft(storage, sessionId, next)
      }
    },
    [sessionId, storage],
  )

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
        runPending: () => pending.busy(target),
        runStarted: () => {
          if (!markRun(target, true)) {
            return
          }
          // A custom command or MCP prompt starts a turn. The log position
          // is taken before its request: the run's own user prompt lands
          // after it, and is newer than this point.
          if (target !== null) {
            runStarts.current.set(target, lastUserId(store, target))
          }
        },
        // Only a run whose request went through starts a turn: a refused
        // one leaves the last sent prompt alone.
        runSucceeded: (session) => {
          if (!runStarts.current.has(session)) {
            return
          }
          const after = runStarts.current.get(session) ?? null
          runStarts.current.delete(session)
          onRun?.(session, after)
        },
        runSettled: () => {
          if (target !== null) {
            runStarts.current.delete(target)
          }
          markRun(target, false)
        },
        runAction: (id, text) => dispatch(id, text),
        runSystem: onSystem,
        settle,
      })
    },
    [api, dispatch, ensureOpenSession, markRun, onRun, onSystem, openedAfterSuccess, pending, sessionId, settle, store, toasts],
  )

  const onStop = useCallback(() => stopTurn(client, sessionId, toasts), [client, sessionId, toasts])

  const onClearQueue = useCallback(() => {
    if (sessionId !== null) {
      api.clearQueue(sessionId).catch((cause: unknown) => toasts.push('error', errorText(cause)))
    }
  }, [api, sessionId, toasts])

  // The picker applies the route's answer at once, so the trigger never
  // waits for the model_changed frame; the frame writes the same model
  // when it lands, in either order. The generation it reads at answer time
  // lets it drop an answer a later frame has overtaken.
  const onModel = useCallback((info: ModelInfo) => store.applyModel(info), [store])
  const modelGeneration = useCallback(() => store.get().modelGeneration, [store])

  // report runs a permission, input-mode or handoff request. Those routes
  // carry no mode of their own: the frames are the truth, so nothing is
  // written here but the failure toast. The promise goes back to the
  // control so it can hold a second press while the request is in flight.
  const report = useCallback(
    (request: Promise<unknown>) =>
      request.catch((cause: unknown) => {
        toasts.push('error', errorText(cause))
      }),
    [toasts],
  )
  const setPermission = useCallback(
    (mode: PermissionMode) => report(api.setPermissionMode(mode)),
    [api, report],
  )
  // The plan chip never flips on its own: a refused toggle arrives as the
  // terminal's global web_error toast, and input_mode_changed moves it.
  const togglePlan = useCallback(
    (next: 'plan' | 'code') => report(api.setInputMode(next)),
    [api, report],
  )
  const handoffPlan = useCallback(
    (action: 'code' | 'code_yolo') => {
      if (sessionId === null) {
        return
      }
      return report(api.handoffPlan(sessionId, action))
    },
    [api, report, sessionId],
  )

  // Only the cards of the session on screen render. above is null when
  // none is open, so the composer can tell a card closing from an empty set
  // and give the focus back to the editor exactly then. The cards stack in
  // this order, the plan handoff topmost; Escape acts on one at a time: a
  // card with the focus takes the key itself (the handoff keeps planning,
  // the form cancels, the answer closes), and from the editor the handoff
  // goes first, then the answer.
  const shownAnswer = answer !== null && answer.session === sessionId ? answer : null
  const shownGoal = goal !== null && goal.session === sessionId ? goal : null
  const above =
    argsRequest === null && shownAnswer === null && shownGoal === null && !showPlan ? null : (
      <>
        {showPlan ? (
          <PlanHandoff
            permissionMode={permissionMode}
            keepPlanningRef={keepHandoff}
            onHandoff={handoffPlan}
            onKeepPlanning={hidePlan}
          />
        ) : null}
        {argsRequest !== null ? <ArgsForm request={argsRequest} onDone={closeArgs} /> : null}
        {shownAnswer !== null ? (
          <SideAnswer
            question={shownAnswer.question}
            answer={shownAnswer.answer}
            onClose={() => setAnswer(null)}
          />
        ) : null}
        {shownGoal !== null ? (
          <GoalStrip
            reply={shownGoal.reply}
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
      runPending={guardBusy}
      isRunPending={() => pending.busy(sessionId)}
      onSubmit={onSubmit}
      onStop={onStop}
      onClearQueue={onClearQueue}
      wasOpenedByMe={(id) => openedByMe.current === id}
      toolbar={
        <>
          {model !== null ? (
            <ModelPicker
              generation={modelGeneration}
              model={model}
              api={api}
              onModel={onModel}
              onSignIn={() => signIn.open()}
              openRequest={modelRequest}
            />
          ) : null}
          {model !== null ? (
            <ReasoningPicker
              generation={modelGeneration}
              model={model}
              api={api}
              onModel={onModel}
              openRequest={reasoningRequest}
            />
          ) : null}
          <PermissionPicker mode={permissionMode} onChange={setPermission} />
          <PlanModeChip mode={inputMode} onToggle={togglePlan} />
        </>
      }
      above={above}
      concealed={concealed}
      focusEditor={focusTick + editorFocus}
      fileRequest={fileRequest}
      onEscape={() => {
        if (showPlan) {
          // The card's own guard decides: a handoff in flight keeps both
          // the card and the answer underneath. Either way the key was
          // the card's.
          keepHandoff.current?.()
          return true
        }
        const open = answer !== null && answer.session === sessionId
        setAnswer((current) => (current !== null && current.session === sessionId ? null : current))
        return open
      }}
    />
  )
}
