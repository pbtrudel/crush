import type {
  AgentEvent,
  AgentRun,
  AwsSso,
  Bootstrap,
  MessageEvent,
  ModelInfo,
  ParsedFrame,
  PermissionNotification,
  PermissionRequest,
  QuestionBatch,
  SecurePrompt,
  SessionEvent,
  SessionQueue,
  SessionRow,
  SessionSnapshot,
  SessionStatus,
  SessionStatusPayload,
  SignInState,
  TeamState,
  WebError,
  WireMessage,
} from '../api/wire'
import type { ConnectionState } from '../api/stream'
import { lineAlignWindow } from '../tools/clip'
import { createStore, type Store } from './store'
import { readSeen, writeSeen } from './seen'

// WireMessage is the message shape the wire schemas answer with: the store
// keeps it typed rather than restating the fields.
export type { WireMessage }

export interface SessionData {
  messages: WireMessage[]
  // older holds the pages read before the snapshot, oldest first. Live
  // edits and deletes reach them the same way they reach messages.
  older: WireMessage[]
  // hasMore says whether history exists before the oldest message held,
  // whichever list it is in.
  hasMore: boolean
  loadingOlder: boolean
  olderError: string | null
  queued: string[]
  files: { path: string }[]
  // filesRevision moves whenever the session's edited files may have
  // changed: each snapshot, each file event and each run end. The review
  // tab reads the list again when it moves.
  filesRevision: number
  // snapshotSeq counts the snapshots the tab has applied for the session.
  snapshotSeq: number
  // generation is the page generation this entry's list belongs to, taken
  // from AppState.generation. An older page is applied only under the
  // generation its request started in, so a page that answers across a
  // resync, a new snapshot, or an entry the store dropped and opened again
  // is dropped instead of joining the new list.
  generation: number
}

// ShellRun is one ! command streaming in a session. command is '' for a
// run another tab started: the frames do not carry it.
export interface ShellRun {
  runId: string
  sessionId: string
  command: string
  output: string
}

// maxShellOutput bounds what a live run holds: the persisted row keeps the
// whole (truncated by the workspace) output once the run ends.
export const maxShellOutput = 256 * 1024

// maxEndedShellRuns bounds the ended run ids the tab remembers. The route's
// answer can arrive after the run's end frame, so a start that names an
// ended run is stale (Ruling M5); the window only has to cover an answer
// a slow network delayed.
export const maxEndedShellRuns = 32

// emptyTeam is the board of a workspace with no team, one value so an
// empty board keeps its identity.
export const emptyTeam: TeamState = { team_id: '', members: [], tasks: [] }

// maxChildErrors bounds the subagent errors the tab keeps: a run of
// failing subagents keeps its newest.
export const maxChildErrors = 32

// noChildErrors is the one empty map, so a bootstrap that finds no child
// error keeps the identity a reader compares.
const noChildErrors: Record<string, WebError> = {}

export interface AppState {
  connection: ConnectionState
  bootstrap: Bootstrap | null
  sessions: SessionRow[]
  selectedSessionId: string | null
  sessionData: Record<string, SessionData>
  // generation is the tab's page counter. It only ever grows, and every
  // snapshot and every bootstrap reset takes the next value from it. Taking
  // one value per page set is what keeps a generation unique for the
  // session's lifetime: an entry deleted and opened again gets a value no
  // ticket handed out before the delete can name.
  generation: number
  // modelGeneration counts the model writes the gateway pushed: every
  // model_changed frame and every bootstrap, which re-reads the model. A
  // select or reasoning route captures it when its request starts and drops
  // its answer if one of those writes landed meanwhile. A route answer is
  // the change itself, so applyModel never bumps it.
  modelGeneration: number
  // signInGeneration counts the sign-in writes the gateway pushed: every
  // signin frame and every bootstrap. A sign-in route captures it when its
  // request starts and drops its answer if a frame landed meanwhile, which
  // a fast flow can beat the answer to the tab with (Ruling M9).
  signInGeneration: number
  // watchedChildren are the subagent sessions an open tool row or a viewer
  // follows. They are subscribed after the live sessions and never get a row.
  watchedChildren: string[]
  // childWatches counts the watchers of each watched child. A tool row and
  // the viewer can follow the same child, so only the last one to leave may
  // drop its data and its subscription.
  childWatches: Record<string, number>
  // goneChildren are the sessions the tab saw deleted. They leave
  // sessionData, so a viewer that was reading one says so instead of
  // waiting for a snapshot that cannot come.
  goneChildren: string[]
  // knownChildren are the subagent sessions the tab has been told exist: a
  // session frame for the child, a run the gateway reports, or a bootstrap
  // that listed either. A watch sent before then answers unknown_session, so
  // an open tool row waits for one of these; an answered call is the row's
  // other reason to try, since a settled run may be gone from every list.
  knownChildren: string[]
  // refusedChildren are the watched children the gateway answered
  // unknown_session for. Their watch is dropped and their row stops trying
  // until the child is announced, which is what a later frame can do: without
  // this, a row that tried too early would never subscribe again.
  refusedChildren: string[]
  // childStatuses is the run state of each watched child, taken from its own
  // snapshot and its own status frames. A subagent keeps working after its
  // parent's tool row has answered, so the parent's status cannot say whether
  // the child's last turn is still being written.
  childStatuses: Record<string, SessionStatus>
  lastSeen: Record<string, number>
  // error is the failure the session on screen shows as its end-of-log row.
  // A global failure and a failure of another top-level session are notices
  // instead, and a subagent's is childErrors', so none of them can take the
  // slot the open session's row reads.
  error: WebError | null
  // notices are the announcements waiting for the toaster, oldest first.
  notices: Notice[]
  // failures counts the web_error frames each session has drawn. A
  // background failure is drained by the toaster as a notice, so a reader
  // that needs to know one landed (the retry's hold) cannot look at the
  // error slot; a counter it can compare before and after is what says so.
  failures: Record<string, number>
  // gatewayClosing records the gateway_closing frame: Crush is shutting down
  // and no reconnect can succeed until the terminal hands out a new link.
  gatewayClosing: boolean
  // permissionMode is the workspace's permission mode as the gateway
  // writes it: normal, yolo or sysadmin.
  permissionMode: string
  // inputMode is the terminal's plan or code mode; it is global, not per
  // session.
  inputMode: 'plan' | 'code'
  // planReadySessionId is the session whose ready plan waits for a handoff,
  // or '' when none does.
  planReadySessionId: string
  // permissions and questions are the requests waiting for the person, in
  // arrival order, for every session: the frames are global.
  permissions: PermissionRequest[]
  questions: QuestionBatch[]
  // securePrompts is the open GPG and SSH set, as the gateway last sent it.
  securePrompts: SecurePrompt[]
  // signIn is the gateway's one sign-in flow, current or last.
  signIn: SignInState | null
  // awsSso is a running AWS SSO refresh.
  awsSso: AwsSso | null
  // awsSsoRefresh counts the refreshes the tab has seen. The coordinator
  // sends the same command every time and the gateway clears its refresh
  // on the result, so a refresh is identified by this count, not by its
  // text (Ruling M23).
  awsSsoRefresh: number
  // shellRuns are the ! commands streaming in any session on this tab,
  // keyed by run id. A run leaves the map when its end frame arrives; the
  // persisted shell_command row is what the log keeps then.
  shellRuns: Record<string, ShellRun>
  // endedShellRuns are the ids of the runs that have already ended, oldest
  // first. A start answer that arrives behind its own end frame names one
  // of these and is ignored (Ruling M5).
  endedShellRuns: string[]
  // agentRuns is the gateway's run list: every subagent and teammate run
  // that started, and a finished one for two minutes after it ended.
  agentRuns: AgentRun[]
  // team is the Agent Team roster and board, as the gateway last sent it.
  team: TeamState
  // childErrors holds each subagent session's last failure, by its id. A
  // child's error never takes the slot the session on screen owns (the M4
  // carry on Ruling M13); its tool row and its panel row read it here.
  childErrors: Record<string, WebError>
  // systemsRevision moves on every lsp_event and mcp_event frame: Settings
  // reads its server lists again when it does.
  systemsRevision: number
  // configRevision moves on every config_changed frame; configStale says a
  // config file changed on disk since the last reload (config_stale).
  configRevision: number
  configStale: boolean
}

export const emptySessionData: SessionData = {
  messages: [],
  older: [],
  hasMore: false,
  loadingOlder: false,
  olderError: null,
  queued: [],
  files: [],
  filesRevision: 0,
  snapshotSeq: 0,
  generation: 0,
}

// unknownSessionCode is the gateway's answer to a subscribe for a session it
// does not have (internal/web/stream.go handleSubscribe).
export const unknownSessionCode = 'unknown_session'

// Notice is something the tab announces once and forgets: a toast's
// content waiting for the toaster. A global error and a background
// session's error are notices, so they never take the slot the session on
// screen's inline row reads. A watched subagent's error is neither: it
// lives in childErrors under its own id, where its parent's agent row
// reads it. A re-authentication request and an AWS SSO result are one-off
// news and join the same queue. A shell command that could not start has no
// row to land in, so its sentence is news for the session's toast alone
// (Ruling M13).
export type Notice =
  | { kind: 'error'; error: WebError }
  | { kind: 'reauth'; provider: string }
  | { kind: 'aws_sso_result'; error: string }
  | { kind: 'shell_failed'; sessionId: string; error: string }

// maxNotices bounds the queue: a burst keeps its newest entries.
export const maxNotices = 16

// backgroundErrorCodes are the failures raised for a top-level session
// the tab is not showing that become toasts naming the session: a prompt
// that never ran, an agent that was still starting, and a compaction that
// failed or found the agent starting. A subscribe refusal is the stream's
// own concern and is dropped.
export const backgroundErrorCodes: ReadonlySet<string> = new Set([
  'prompt_failed',
  'agent_starting',
  'summarize_failed',
  'summarize_starting',
])

// pushNotice appends one notice, keeping the newest maxNotices.
function pushNotice(notices: Notice[], notice: Notice): Notice[] {
  return [...notices, notice].slice(-maxNotices)
}

// countFailure records that the gateway raised an error for a session.
function countFailure(failures: Record<string, number>, sessionID: string): Record<string, number> {
  return { ...failures, [sessionID]: (failures[sessionID] ?? 0) + 1 }
}

// noMessages is the one empty list, so an empty page keeps its identity.
const noMessages: WireMessage[] = []

export interface OlderPageTicket {
  sessionId: string
  generation: number
  before: string | null
}

// MessagesPage is what GET /api/sessions/{sid}/messages answers.
export interface MessagesPage {
  messages: WireMessage[]
  has_more: boolean
}

// isChildSession reports a subagent's session: the workspace lists only
// top-level sessions, and a child that slips in through a frame must not
// become a sidebar row.
export function isChildSession(row: { parent_session_id?: string }): boolean {
  return (row.parent_session_id ?? '') !== ''
}

export function createAppStore(storage: Storage = localStorage): Store<AppState> & AppStore {
  const store = createStore<AppState>({
    connection: 'connecting',
    bootstrap: null,
    sessions: [],
    selectedSessionId: null,
    sessionData: {},
    generation: 0,
    modelGeneration: 0,
    signInGeneration: 0,
    watchedChildren: [],
    childWatches: {},
    goneChildren: [],
    knownChildren: [],
    refusedChildren: [],
    childStatuses: {},
    lastSeen: readSeen(storage),
    error: null,
    notices: [],
    failures: {},
    gatewayClosing: false,
    permissionMode: 'normal',
    inputMode: 'code',
    planReadySessionId: '',
    permissions: [],
    questions: [],
    securePrompts: [],
    signIn: null,
    awsSso: null,
    awsSsoRefresh: 0,
    shellRuns: {},
    endedShellRuns: [],
    agentRuns: [],
    team: emptyTeam,
    childErrors: noChildErrors,
    systemsRevision: 0,
    configRevision: 0,
    configStale: false,
  })
  // persistSeen writes lastSeen through after an action. Only a new reference
  // is durable: markSeen and pruneSeen hand back their input when they
  // changed nothing, so an action that moved no seen mark writes nothing.
  const persistSeen = (before: Record<string, number>) => {
    const after = store.get().lastSeen
    if (after !== before) {
      writeSeen(after, storage)
    }
  }
  return Object.assign(store, {
    applyBootstrap: (payload: Bootstrap) => {
      const before = store.get().lastSeen
      store.set((state) => reduceBootstrap(state, payload))
      persistSeen(before)
    },
    applyFrame: (frame: ParsedFrame) => {
      const before = store.get().lastSeen
      store.set((state) => reduceFrame(state, frame))
      persistSeen(before)
    },
    setConnection: (connection: ConnectionState) => store.set({ connection }),
    // applyModel writes the model a select or reasoning route answered with,
    // so every reader of the bootstrap model sees the new one at once.
    applyModel: (info: ModelInfo) =>
      store.set((state) => (state.bootstrap === null ? {} : { bootstrap: { ...state.bootstrap, model: info } })),
    dismissError: () => store.set({ error: null }),
    // takeNotices hands over the notices of one kind and forgets them. It
    // writes nothing when there are none, so a listener that calls it
    // from inside a store update cannot loop.
    takeNotices: <K extends Notice['kind']>(kind: K): Extract<Notice, { kind: K }>[] => {
      const all = store.get().notices
      const taken = all.filter((notice): notice is Extract<Notice, { kind: K }> => notice.kind === kind)
      if (taken.length === 0) {
        return []
      }
      store.set({ notices: all.filter((notice) => notice.kind !== kind) })
      return taken
    },
    // The resolve actions drop a request the tab answered at once, without
    // waiting for the notification; the frame that follows changes
    // nothing.
    resolvePermission: (id: string) =>
      store.set((state) => {
        const permissions = state.permissions.filter((entry) => entry.id !== id)
        return permissions.length === state.permissions.length ? {} : { permissions }
      }),
    resolveQuestion: (batchId: string) =>
      store.set((state) => {
        const questions = state.questions.filter((entry) => entry.id !== batchId)
        return questions.length === state.questions.length ? {} : { questions }
      }),
    resolveSecurePrompt: (source: string, id: string) =>
      store.set((state) => {
        const securePrompts = state.securePrompts.filter((entry) => entry.source !== source || entry.id !== id)
        return securePrompts.length === state.securePrompts.length ? {} : { securePrompts }
      }),
    // applySignIn writes a sign-in route's answer. generation is the
    // signInGeneration the caller read when its request began: a frame
    // that landed since then is newer, whoever it names, so the answer is
    // dropped (Ruling M9). A frame for the same flow that already moved
    // past waiting also wins, because a fast flow can beat its own start
    // answer to the tab.
    applySignIn: (signIn: SignInState, generation: number) =>
      store.set((state) => {
        if (generation !== state.signInGeneration) {
          return {}
        }
        const current = state.signIn
        if (current !== null && current.flow_id === signIn.flow_id && current.state !== 'waiting') {
          return {}
        }
        return { signIn }
      }),
    // startShellRun names a run the composer started. A chunk that beat the
    // route's answer has opened it already, and its output stays. An id the
    // tab has seen end is stale, because the end frame can beat the answer
    // here (Ruling M5).
    startShellRun: (runId: string, sessionId: string, command: string) =>
      store.set((state) => {
        if (state.endedShellRuns.includes(runId)) {
          return {}
        }
        const current = state.shellRuns[runId]
        return {
          shellRuns: { ...state.shellRuns, [runId]: { runId, sessionId, command, output: current?.output ?? '' } },
        }
      }),
    selectSession: (sessionID: string) => {
      const before = store.get().lastSeen
      store.set((state) => ({
        selectedSessionId: sessionID,
        // Selecting the session already on screen closes no row: it is the
        // sidebar's own row clicked again, so the children those rows follow
        // and the refusals they wait on stay. Only a real switch drops the
        // open rows of the previous session and their refusals with them.
        ...(sessionID === state.selectedSessionId ? {} : { watchedChildren: [], childWatches: {}, refusedChildren: [] }),
        lastSeen: markSeen(state.lastSeen, sessionID, updatedAtOf(state, sessionID)),
        error: errorForSelection(state.error, sessionID),
      }))
      persistSeen(before)
    },
    // releaseSession drops what the tab loaded for a session it no longer
    // follows. The row stays: the session still exists, the tab just holds no
    // page of its history any more. The open session keeps its data — it is
    // always wanted while it is selected, so the guard is a second belt on
    // the invariant the frame renders from.
    releaseSession: (sessionID: string) => {
      store.set((state) => {
        if (sessionID === state.selectedSessionId || !(sessionID in state.sessionData)) {
          return {}
        }
        const sessionData = { ...state.sessionData }
        delete sessionData[sessionID]
        return { sessionData }
      })
    },
    // forgetSession drops a deleted session at once, without waiting for the
    // gateway's deleted frame: the row, its messages, a selection pointing at
    // it and its seen mark all go.
    forgetSession: (sessionID: string) => {
      const before = store.get().lastSeen
      store.set((state) => dropSession(state, sessionID))
      persistSeen(before)
    },
    beginOlderPage: (sessionID: string): OlderPageTicket | null => {
      const data = store.get().sessionData[sessionID]
      if (data === undefined || data.loadingOlder) {
        return null
      }
      const oldest = data.older[0] ?? data.messages[0]
      const ticket = { sessionId: sessionID, generation: data.generation, before: oldest?.id ?? null }
      store.set((state) => patchSession(state, sessionID, { loadingOlder: true, olderError: null }))
      return ticket
    },
    applyOlderPage: (ticket: OlderPageTicket, page: MessagesPage) => {
      store.set((state) => reduceOlderPage(state, ticket, page))
    },
    failOlderPage: (ticket: OlderPageTicket, error: string) => {
      store.set((state) => {
        const data = state.sessionData[ticket.sessionId]
        if (data === undefined || data.generation !== ticket.generation) {
          return {}
        }
        return patchSession(state, ticket.sessionId, { loadingOlder: false, olderError: error })
      })
    },
    // watchChild counts its watchers: a subagent's transcript can be open in
    // its tool row and in the viewer at once, and the last watch is what
    // subscribes it. The gateway can refuse it while a watcher stays open;
    // the refusal drops every count, and the frame that announces the child
    // lets a watcher take it again.
    watchChild: (sessionID: string) => {
      store.set((state) => {
        const count = state.childWatches[sessionID] ?? 0
        const childWatches = { ...state.childWatches, [sessionID]: count + 1 }
        if (count > 0) {
          return { childWatches }
        }
        const watchedChildren = [...state.watchedChildren, sessionID]
        // A child an open row follows obviously exists, and being known is
        // what keeps that row watching: the cap may not forget it.
        return {
          childWatches,
          watchedChildren,
          knownChildren: rememberChild(state.knownChildren, sessionID, watchedChildren),
        }
      })
    },
    // unwatchChild drops one watch. Only the last one deletes the child's
    // messages and its run state: nobody draws them then, and the next watch
    // subscribes afresh and gets a new snapshot. The state goes even when the
    // watch is already gone, because a selection change clears the watches
    // before the rows unmount.
    unwatchChild: (sessionID: string) => {
      store.set((state) => {
        const count = state.childWatches[sessionID] ?? 0
        if (count === 0) {
          const childStatuses = withoutStatus(state.childStatuses, sessionID)
          return childStatuses === state.childStatuses ? {} : { childStatuses }
        }
        if (count > 1) {
          return { childWatches: { ...state.childWatches, [sessionID]: count - 1 } }
        }
        const sessionData = { ...state.sessionData }
        delete sessionData[sessionID]
        return {
          childWatches: withoutEntry(state.childWatches, sessionID),
          watchedChildren: state.watchedChildren.filter((id) => id !== sessionID),
          sessionData,
          childStatuses: withoutStatus(state.childStatuses, sessionID),
        }
      })
    },
  })
}

export interface AppStore {
  applyBootstrap(payload: Bootstrap): void
  applyFrame(frame: ParsedFrame): void
  setConnection(connection: ConnectionState): void
  applyModel(info: ModelInfo): void
  selectSession(sessionID: string): void
  releaseSession(sessionID: string): void
  forgetSession(sessionID: string): void
  dismissError(): void
  takeNotices<K extends Notice['kind']>(kind: K): Extract<Notice, { kind: K }>[]
  resolvePermission(id: string): void
  resolveQuestion(batchId: string): void
  resolveSecurePrompt(source: string, id: string): void
  applySignIn(signIn: SignInState, generation: number): void
  startShellRun(runId: string, sessionId: string, command: string): void
  beginOlderPage(sessionID: string): OlderPageTicket | null
  applyOlderPage(ticket: OlderPageTicket, page: MessagesPage): void
  failOlderPage(ticket: OlderPageTicket, error: string): void
  watchChild(sessionID: string): void
  unwatchChild(sessionID: string): void
}

export function reduceBootstrap(state: AppState, payload: Bootstrap): AppState {
  // A subagent's session is never a row: the workspace lists only the
  // top-level sessions the person can open.
  const rows = payload.sessions.filter((row) => !isChildSession(row))
  // A selection the gateway no longer lists is gone: keeping it would leave
  // the tab pointed at a session that cannot be subscribed to or rendered.
  const current = state.selectedSessionId
  const stillListed = current !== null && rows.some((row) => row.id === current)
  // || and not ??: current_session_id is "" when no terminal is attached,
  // and an empty string must fall through to the first row.
  const selectedSessionId = stillListed ? current : payload.current_session_id || rows[0]?.id || null
  // An empty list means ListSessions failed, not that every session vanished:
  // pruning then would throw away every seen mark the person has.
  const pruned = rows.length === 0 ? state.lastSeen : pruneSeen(state.lastSeen, rows)
  // One value for the whole bootstrap: every entry the tab keeps belongs to
  // the new generation from here on, and no ticket can name it.
  const generation = state.generation + 1
  // A bootstrap lists only top-level sessions, so it cannot say which
  // children are gone: what the tab already knew stays known, or a watch
  // that outlives a reconnect would never be taken again. The runs it reports
  // are the ones a reload mid-run has to learn its subagents from.
  const known = knownPatch(state, [
    ...payload.sessions.filter(isChildSession).map((row) => row.id),
    ...childRuns(payload.agent_runs),
  ])
  return {
    ...state,
    bootstrap: payload,
    sessions: rows,
    selectedSessionId,
    generation,
    // A bootstrap re-reads the model from the gateway, so a select or
    // reasoning answer captured before it describes the old one.
    modelGeneration: state.modelGeneration + 1,
    // So does the sign-in, and an answer captured before it is stale.
    signInGeneration: state.signInGeneration + 1,
    ...(known ?? {}),
    sessionData: resetPages(state.sessionData, generation),
    // The session a bootstrap opens was on screen before it was selected, so
    // it starts seen instead of unread. Without this, switching away from it
    // would show a marker for a session the person has been reading.
    lastSeen: selectedSessionId === null ? pruned : markSeen(pruned, selectedSessionId, updatedAtIn(rows, selectedSessionId)),
    // A bootstrap is a live gateway: the error from the old connection and
    // the closing mark it left behind are both stale now.
    error: null,
    gatewayClosing: false,
    permissionMode: payload.permission_mode,
    inputMode: payload.input_mode,
    // Ruling R15: every bootstrap reports the gateway's staleness, so a
    // config_stale frame missed while disconnected is never lost. A fixture
    // cast past the schema falls back to a clean config.
    configStale: payload.config_stale ?? false,
    planReadySessionId: payload.plan_ready_session_id,
    agentRuns: payload.agent_runs,
    team: payload.team ?? emptyTeam,
    // A bootstrap re-reads the world, so a child's refusal from the
    // connection before it is stale: the row shows Loading until the child
    // answers again.
    childErrors: noChildErrors,
    // The interactions the gateway still holds, so a reload keeps the card
    // it would otherwise have missed. A test fixture may cast a bootstrap
    // without these, so each falls back to nothing open.
    permissions: payload.permissions ?? [],
    questions: payload.questions ?? [],
    securePrompts: payload.secure_prompts ?? [],
    signIn: payload.signin ?? null,
    awsSso: payload.aws_sso ?? null,
    // A bootstrap that brings a refresh while the tab already had one is
    // the same refresh, whose count stays; one that brings it back from
    // nothing is a refresh the tab never saw and gets the next count
    // (Ruling M23).
    awsSsoRefresh:
      state.awsSso === null && (payload.aws_sso ?? null) !== null
        ? state.awsSsoRefresh + 1
        : state.awsSsoRefresh,
  }
}

export function reduceFrame(state: AppState, frame: ParsedFrame): AppState {
  switch (frame.type) {
    case 'session_snapshot': {
      const snapshot = frame.payload as SessionSnapshot
      const id = snapshot.session_id
      const entity = snapshot.session
      const childEntity = entity !== undefined && isChildSession(entity)
      let sessions = state.sessions
      if (childEntity) {
        // A subagent's session opens only for the tool row that asked.
        if (!state.watchedChildren.includes(id)) {
          return state
        }
      } else if (!hasSession(state, id)) {
        // A subscribe snapshot can beat the session created frame. When it
        // carries a non-empty entity the row comes from it; without one this
        // is a snapshot the tab cannot place and so must not keep.
        if (entity === undefined || entity.id === '') {
          return state
        }
        sessions = mergeSessionEvent(state.sessions, { type: 'created', payload: { ...entity, id } })
      }
      const previous = state.sessionData[id]
      // The next value from the tab's counter, so a generation this session
      // held at any earlier point cannot come round again.
      const generation = state.generation + 1
      return {
        ...state,
        sessions,
        generation,
        // A child's snapshot is its own answer, so a refusal about that
        // session is stale now; the tab shows it on the parent's tool row.
        childErrors: childEntity ? withoutEntry(state.childErrors, id) : state.childErrors,
        childStatuses: childEntity
          ? { ...state.childStatuses, [id]: snapshot.busy ? 'running' : 'idle' }
          : state.childStatuses,
        // A snapshot is a fresh subscribe's answer, and the gateway does not
        // replay a run it streamed before that subscribe: whatever this
        // session's live runs held is gone with the old stream (Ruling M5).
        shellRuns: runsOfOtherSessions(state.shellRuns, id),
        sessionData: {
          ...state.sessionData,
          [id]: {
            messages: snapshot.messages,
            older: noMessages,
            hasMore: snapshot.has_more,
            loadingOlder: false,
            olderError: null,
            queued: snapshot.queued,
            files: snapshot.files,
            filesRevision: (previous?.filesRevision ?? 0) + 1,
            snapshotSeq: (previous?.snapshotSeq ?? 0) + 1,
            generation,
          },
        },
      }
    }
    case 'session_status': {
      const payload = frame.payload as SessionStatusPayload
      // A child has no row to carry its status, so the frames are kept
      // beside the watch instead: its own run decides what its transcript
      // draws, which outlives its parent's tool call.
      const childStatuses = state.watchedChildren.includes(payload.session_id)
        ? { ...state.childStatuses, [payload.session_id]: payload.status }
        : state.childStatuses
      return {
        ...state,
        sessions: state.sessions.map((row) => (row.id === payload.session_id ? { ...row, status: payload.status } : row)),
        childStatuses,
      }
    }
    case 'session': {
      // A created or renamed session arrives as a full entity; a deleted one
      // leaves the list. The selected session is marked seen at the
      // updated_at the entity carries, which is how a tab that is open on a
      // session never shows it unread.
      const event = frame.payload as SessionEvent
      const id = typeof event.payload.id === 'string' ? event.payload.id : ''
      if (id === '') {
        return state
      }
      // A subagent's session is never a row, but it is a session: a deleted
      // one clears what the tab held, and a created or updated one says the
      // child exists, which is what lets its tool row subscribe without
      // answering unknown_session.
      if (isChildSession(event.payload)) {
        if (event.type === 'deleted') {
          return dropSession(state, id)
        }
        const patch = knownPatch(state, [id])
        return patch === null ? state : { ...state, ...patch }
      }
      // A session deleted in another tab leaves this one the same way a
      // local delete does: row, messages, selection and seen mark all go.
      if (event.type === 'deleted') {
        return dropSession(state, id)
      }
      const sessions = mergeSessionEvent(state.sessions, event)
      const lastSeen =
        id === state.selectedSessionId ? markSeen(state.lastSeen, id, updatedAtIn(sessions, id)) : state.lastSeen
      return { ...state, sessions, lastSeen }
    }
    case 'message': {
      // A deleted message leaves the list; a created or updated one is
      // upserted by id, which is idempotent for a frame a snapshot echoed.
      const envelope = frame.payload as MessageEvent
      const id = envelope.payload.session_id
      // Only a snapshot opens a session's data. A message counts only while
      // the tab holds that page: one the gateway had in flight when the tab
      // unsubscribed must not put back what releaseSession dropped, and one
      // that beats the snapshot is in the snapshot already. Data without a
      // row cannot exist — the snapshot that opens it needs the row — so this
      // also keeps frames for an unlisted session out.
      const current = state.sessionData[id]
      if (current === undefined) {
        return state
      }
      const next = envelope.payload
      if (envelope.type === 'deleted') {
        return {
          ...state,
          sessionData: {
            ...state.sessionData,
            [id]: {
              ...current,
              messages: current.messages.filter((entry) => entry.id !== next.id),
              older: current.older.filter((entry) => entry.id !== next.id),
            },
          },
        }
      }
      // An edit to a message that lives in a loaded older page is written
      // there; anything else is upserted into the live list.
      const olderIndex = current.older.findIndex((entry) => entry.id === next.id)
      if (olderIndex >= 0) {
        const older = current.older.slice()
        older[olderIndex] = next
        return { ...state, sessionData: { ...state.sessionData, [id]: { ...current, older } } }
      }
      return {
        ...state,
        sessionData: { ...state.sessionData, [id]: { ...current, messages: upsertMessage(current.messages, next) } },
      }
    }
    case 'model_changed': {
      if (state.bootstrap === null) {
        return state
      }
      return {
        ...state,
        modelGeneration: state.modelGeneration + 1,
        bootstrap: { ...state.bootstrap, model: frame.payload as ModelInfo },
      }
    }
    case 'agent_runs': {
      // The run registry names the session of every subagent that started,
      // and the panel lists the runs themselves.
      const runs = frame.payload as AgentRun[]
      const patch = knownPatch(state, childRuns(runs))
      return { ...state, ...(patch ?? {}), agentRuns: runs }
    }
    case 'team_state': {
      return { ...state, team: frame.payload as TeamState }
    }
    case 'lsp_event':
    case 'mcp_event': {
      // A server was added, removed or changed its state: Settings reads the
      // bootstrap's server lists again when this moves.
      return { ...state, systemsRevision: state.systemsRevision + 1 }
    }
    case 'config_changed': {
      return { ...state, configRevision: state.configRevision + 1, configStale: false }
    }
    case 'config_stale': {
      return { ...state, configStale: true }
    }
    case 'web_error': {
      const error = frame.payload as WebError
      if (error.session_id === '') {
        return { ...state, notices: pushNotice(state.notices, { kind: 'error', error }) }
      }
      const failures = countFailure(state.failures, error.session_id)
      // A subagent's id joins its parent message and call ids with "$$".
      const child = state.watchedChildren.includes(error.session_id) || error.session_id.includes('$')
      if (!child) {
        if (error.session_id !== state.selectedSessionId) {
          // A top-level session the tab is not showing: its failure is a
          // toast or nothing, never the slot the session on screen owns.
          return backgroundErrorCodes.has(error.code)
            ? { ...state, failures, notices: pushNotice(state.notices, { kind: 'error', error }) }
            : state
        }
        return { ...state, error, failures }
      }
      // A subagent's failure lives under its own id: its tool row and its
      // panel row show it, and the open session's row keeps its own.
      const childErrors = withChildError(state.childErrors, error)
      if (error.code !== unknownSessionCode || !state.watchedChildren.includes(error.session_id)) {
        return { ...state, childErrors, failures }
      }
      // The gateway does not have the child's session (yet). The watch has to
      // go, or the later frame that announces the child could never take it
      // again: watchChild ignores an id it already holds. The child is not
      // known either — the watch that marked it was a guess — and the refusal
      // stops its row from trying until a frame really announces it.
      const sessionData = { ...state.sessionData }
      delete sessionData[error.session_id]
      return {
        ...state,
        childErrors,
        failures,
        sessionData,
        watchedChildren: state.watchedChildren.filter((id) => id !== error.session_id),
        childWatches: withoutEntry(state.childWatches, error.session_id),
        knownChildren: withoutId(state.knownChildren, error.session_id),
        refusedChildren: rememberId(state.refusedChildren, error.session_id),
        childStatuses: withoutStatus(state.childStatuses, error.session_id),
      }
    }
    case 'gateway_closing': {
      // The gateway is shutting down on purpose. The client keeps retrying
      // until its token is refused, but the tab can say at once that the
      // terminal is gone.
      return { ...state, gatewayClosing: true }
    }
    case 'permission_mode_changed': {
      const event = frame.payload as { payload: { mode: string } }
      return { ...state, permissionMode: event.payload.mode }
    }
    case 'input_mode_changed': {
      return { ...state, inputMode: (frame.payload as { mode: 'plan' | 'code' }).mode }
    }
    case 'plan_ready': {
      return { ...state, planReadySessionId: (frame.payload as { session_id: string }).session_id }
    }
    case 'session_queue': {
      // A per-session frame, buffered behind the subscription's snapshot,
      // so it is always newer than the queue the snapshot carried.
      const queue = frame.payload as SessionQueue
      return { ...state, ...patchSession(state, queue.session_id, { queued: queue.queued }) }
    }
    case 'permission_request': {
      const request = (frame.payload as { payload: PermissionRequest }).payload
      return { ...state, permissions: upsertById(state.permissions, request) }
    }
    case 'permission_notification': {
      // The service answers by tool call; an empty one would match every
      // request that lacks one, as the gateway's own pending store knows.
      const note = (frame.payload as { payload: PermissionNotification }).payload
      if (note.tool_call_id === '') {
        return state
      }
      const permissions = state.permissions.filter((entry) => entry.tool_call_id !== note.tool_call_id)
      return permissions.length === state.permissions.length ? state : { ...state, permissions }
    }
    case 'question_batch_request': {
      const batch = (frame.payload as { payload: QuestionBatch }).payload
      return { ...state, questions: upsertById(state.questions, batch) }
    }
    case 'question_batch_notification': {
      const batchId = (frame.payload as { payload: { batch_id: string } }).payload.batch_id
      const questions = state.questions.filter((entry) => entry.id !== batchId)
      return questions.length === state.questions.length ? state : { ...state, questions }
    }
    case 'file': {
      // A file event says one of the session's files has a new version.
      // The gateway drops the content, so the frame names the path only.
      const event = frame.payload as { payload: { session_id: string; path: string } }
      const sessionId = frame.sessionId ?? event.payload.session_id
      const data = state.sessionData[sessionId]
      if (data === undefined) {
        return state
      }
      const path = event.payload.path
      const files = data.files.some((entry) => entry.path === path) ? data.files : [...data.files, { path }]
      return {
        ...state,
        sessionData: { ...state.sessionData, [sessionId]: { ...data, files, filesRevision: data.filesRevision + 1 } },
      }
    }
    case 'run_complete': {
      // The run that asked is over, so nothing it asked can be answered.
      // The match is on the asking session alone: a subagent keeps working
      // after its parent's turn ends, so the top-level session only decides
      // where its request shows (Ruling M1).
      const sessionId = (frame.payload as { payload: { session_id: string } }).payload.session_id
      const permissions = state.permissions.filter((entry) => entry.session_id !== sessionId)
      const questions = state.questions.filter((entry) => entry.session_id !== sessionId)
      // A run's end settles what it edited, a subagent's edits included:
      // their file events went to the child's subscription, not this one.
      const data = state.sessionData[sessionId]
      const samePermissions = permissions.length === state.permissions.length
      const sameQuestions = questions.length === state.questions.length
      if (data === undefined && samePermissions && sameQuestions) {
        return state
      }
      return {
        ...state,
        permissions: samePermissions ? state.permissions : permissions,
        questions: sameQuestions ? state.questions : questions,
        sessionData:
          data === undefined
            ? state.sessionData
            : { ...state.sessionData, [sessionId]: { ...data, filesRevision: data.filesRevision + 1 } },
      }
    }
    case 'secure_prompt': {
      // The gateway sends the whole open set each time, so a prompt it no
      // longer lists is answered or gone.
      return { ...state, securePrompts: (frame.payload as { prompts: SecurePrompt[] }).prompts }
    }
    case 'signin': {
      // Every frame counts as a write, even a repeated one, so an answer
      // its request started before can tell it was overtaken (Ruling M9).
      return { ...state, signIn: frame.payload as SignInState, signInGeneration: state.signInGeneration + 1 }
    }
    case 'shell_output': {
      // One run streams chunks and ends with one frame of the same type. A
      // chunk for a run that has ended is a straggler from before the end,
      // and it may not reopen the card.
      const output = frame.payload as {
        run_id: string
        session_id: string
        chunk?: string
        done?: boolean
        error?: string
      }
      if (state.endedShellRuns.includes(output.run_id)) {
        return state
      }
      if (output.done === true) {
        const shellRuns = { ...state.shellRuns }
        delete shellRuns[output.run_id]
        const failed = output.error ?? ''
        return {
          ...state,
          shellRuns,
          endedShellRuns: [...state.endedShellRuns, output.run_id].slice(-maxEndedShellRuns),
          // The exit code is the persisted row's to tell; only a command
          // that could not start has no row, and its sentence goes to the
          // session's toast (Ruling M13).
          notices:
            failed === ''
              ? state.notices
              : pushNotice(state.notices, { kind: 'shell_failed', sessionId: output.session_id, error: failed }),
        }
      }
      const current = state.shellRuns[output.run_id] ?? {
        runId: output.run_id,
        sessionId: output.session_id,
        command: '',
        output: '',
      }
      return {
        ...state,
        shellRuns: {
          ...state.shellRuns,
          [output.run_id]: { ...current, output: holdShellTail(current.output + (output.chunk ?? '')) },
        },
      }
    }
    case 'agent_event': {
      const event = (frame.payload as { payload: AgentEvent }).payload
      if (event.type === 'aws_sso_auth') {
        // An event with neither a command nor a URL is not news: the same
        // state goes back, so nothing redraws and no listener fires.
        const awsSso = followAwsSso(state.awsSso, event)
        if (awsSso === state.awsSso) {
          return state
        }
        // A refresh that starts from nothing is a new refresh, however
        // familiar its command is (Ruling M23).
        return {
          ...state,
          awsSso,
          awsSsoRefresh:
            state.awsSso === null && awsSso !== null ? state.awsSsoRefresh + 1 : state.awsSsoRefresh,
        }
      }
      if (event.type === 'aws_sso_auth_result') {
        return {
          ...state,
          awsSso: null,
          notices: pushNotice(state.notices, { kind: 'aws_sso_result', error: event.error ?? '' }),
        }
      }
      if (event.type === 're_authenticate' && (event.provider_id ?? '') !== '') {
        return { ...state, notices: pushNotice(state.notices, { kind: 'reauth', provider: event.provider_id }) }
      }
      return state
    }
    default: {
      return state
    }
  }
}

// upsertMessage writes a message by id. The search runs from the end: a log
// that holds an id twice shows its last copy, so that is the one an update
// has to reach.
function upsertMessage(messages: WireMessage[], next: WireMessage): WireMessage[] {
  const index = messages.findLastIndex((message) => message.id === next.id)
  if (index < 0) {
    return [...messages, next]
  }
  const copy = messages.slice()
  copy[index] = next
  return copy
}

// upsertById replaces an entry with the same id in place, or appends it.
function upsertById<T extends { id: string }>(entries: T[], next: T): T[] {
  const index = entries.findIndex((entry) => entry.id === next.id)
  if (index < 0) {
    return [...entries, next]
  }
  const copy = entries.slice()
  copy[index] = next
  return copy
}

// holdShellTail keeps the last maxShellOutput units of a run's output. The
// cut is a text index, so it can land inside a line: when a line starts
// within lineAlignWindow of it, the window starts after that line instead,
// dropping the partial one and any escape sequence it split. Farther than
// that (and with no newline at all) the raw cut stands, moved off a split
// surrogate pair so the terminal never receives half a character.
function holdShellTail(text: string): string {
  if (text.length <= maxShellOutput) {
    return text
  }
  let start = text.length - maxShellOutput
  const newline = text.indexOf('\n', start)
  if (newline >= 0 && newline - start <= lineAlignWindow) {
    return text.slice(newline + 1)
  }
  const unit = text.charCodeAt(start)
  if (unit >= 0xdc00 && unit <= 0xdfff) {
    start += 1
  }
  return text.slice(start)
}

// runsOfOtherSessions drops the live runs of one session and hands the map
// back unchanged when it held none, so the other cards keep their objects.
function runsOfOtherSessions(runs: Record<string, ShellRun>, sessionID: string): Record<string, ShellRun> {
  const held = Object.values(runs).some((run) => run.sessionId === sessionID)
  if (!held) {
    return runs
  }
  const out: Record<string, ShellRun> = {}
  for (const [id, run] of Object.entries(runs)) {
    if (run.sessionId !== sessionID) {
      out[id] = run
    }
  }
  return out
}

// followAwsSso folds one aws_sso_auth event into the refresh, the way the
// gateway's pending store does: a command starts or replaces it, a URL
// fills it in, and an event with neither changes nothing.
function followAwsSso(current: AwsSso | null, event: AgentEvent): AwsSso | null {
  const command = event.aws_sso_command ?? ''
  const url = event.aws_sso_url ?? ''
  if (command === '' && url === '') {
    return current
  }
  return {
    command: command !== '' ? command : (current?.command ?? ''),
    url: url !== '' ? url : (current?.url ?? ''),
  }
}

// ownerSession is the session a request shows on: the top-level session
// the gateway resolved, or the one that asked when it sent none.
export function ownerSession(entry: { session_id: string; root_session_id?: string }): string {
  return entry.root_session_id || entry.session_id
}

// shownIn reports whether a request belongs on the view of sessionId. A
// request whose session no row lists (a title session, a failed list)
// shows wherever the person is: otherwise nobody could answer it.
function shownIn(state: AppState, entry: { session_id: string; root_session_id?: string }, sessionId: string | null) {
  const owner = ownerSession(entry)
  return owner === sessionId || !state.sessions.some((row) => row.id === owner)
}

export function permissionFor(state: AppState, sessionId: string | null): PermissionRequest | null {
  return state.permissions.find((entry) => shownIn(state, entry, sessionId)) ?? null
}

export function permissionCount(state: AppState, sessionId: string | null): number {
  return state.permissions.filter((entry) => shownIn(state, entry, sessionId)).length
}

export function questionFor(state: AppState, sessionId: string | null): QuestionBatch | null {
  return state.questions.find((entry) => shownIn(state, entry, sessionId)) ?? null
}

// A touch is answered by the key itself, so it is a notice, never a
// dialog the person could be stuck in.
export function secureDialogPrompt(state: AppState): SecurePrompt | null {
  return state.securePrompts.find((entry) => entry.kind !== 'touch') ?? null
}

export function touchPrompt(state: AppState): SecurePrompt | null {
  return state.securePrompts.find((entry) => entry.kind === 'touch') ?? null
}

// shellRunFor answers the newest live run of a session. It hands back the
// run object itself, so a chunk of another session leaves the answer (and
// with it the card reading it) alone.
export function shellRunFor(state: AppState, sessionId: string | null): ShellRun | null {
  let newest: ShellRun | null = null
  for (const run of Object.values(state.shellRuns)) {
    if (run.sessionId === sessionId) {
      newest = run
    }
  }
  return newest
}

function patchSession(state: AppState, sessionID: string, patch: Partial<SessionData>): Partial<AppState> {
  const data = state.sessionData[sessionID]
  if (data === undefined) {
    return {}
  }
  return { sessionData: { ...state.sessionData, [sessionID]: { ...data, ...patch } } }
}

// reduceOlderPage puts an older page in front of what is loaded, unless the
// session's generation moved while the request was out.
export function reduceOlderPage(state: AppState, ticket: OlderPageTicket, page: MessagesPage): AppState {
  const data = state.sessionData[ticket.sessionId]
  if (data === undefined || data.generation !== ticket.generation) {
    return state
  }
  const held = new Set([...data.older, ...data.messages].map((entry) => entry.id))
  const fresh = page.messages.filter((entry) => !held.has(entry.id))
  return {
    ...state,
    sessionData: {
      ...state.sessionData,
      [ticket.sessionId]: {
        ...data,
        older: fresh.length === 0 ? data.older : [...fresh, ...data.older],
        hasMore: page.has_more,
        loadingOlder: false,
        olderError: null,
      },
    },
  }
}

// visibleMessages is the log a conversation shows: the loaded pages, then
// the snapshot and its live updates, each id once. A resync can echo a
// message the tab already paged in; the first copy wins.
export function visibleMessages(older: WireMessage[], messages: WireMessage[]): WireMessage[] {
  if (older.length === 0) {
    return messages
  }
  const seen = new Set<string>()
  const out: WireMessage[] = []
  for (const entry of [...older, ...messages]) {
    if (!seen.has(entry.id)) {
      seen.add(entry.id)
      out.push(entry)
    }
  }
  return out
}

// resetPages drops every loaded older page and moves every entry to the
// generation a bootstrap reset takes from the tab's counter: whatever was
// read under the old connection belongs to a list the new snapshots
// replace. Dropping a page means history exists before the snapshot, so
// has_more turns true.
function resetPages(sessionData: Record<string, SessionData>, generation: number): Record<string, SessionData> {
  const out: Record<string, SessionData> = {}
  for (const [id, data] of Object.entries(sessionData)) {
    out[id] = {
      ...data,
      older: noMessages,
      hasMore: data.older.length > 0 ? true : data.hasMore,
      loadingOlder: false,
      olderError: null,
      generation,
    }
  }
  return out
}

function mergeSessionEvent(rows: SessionRow[], event: SessionEvent): SessionRow[] {
  const entity = event.payload as Record<string, unknown>
  const id = typeof entity.id === 'string' ? entity.id : ''
  if (!id) {
    return rows
  }
  const existing = rows.find((row) => row.id === id)
  const fallback: SessionRow = existing ?? {
    id,
    parent_session_id: '',
    title: '',
    message_count: 0,
    updated_at: 0,
    status: 'idle',
  }
  const merged = { ...fallback, ...entity, status: existing?.status ?? 'idle' } as SessionRow
  const next = rows.filter((row) => row.id !== id).concat(merged)
  // Newest updated first, the ID breaking ties, the gateway's order.
  next.sort((a, b) => b.updated_at - a.updated_at || a.id.localeCompare(b.id))
  return next
}

// dropSession is the one cleanup for a session that is gone, whether the
// tab deleted it or another tab did: the row, its messages, a watch on it,
// its run state, a selection pointing at it and its seen mark. The guards in
// reduceFrame then ignore a later snapshot, message or run end for it, so no
// orphan data comes back.
function dropSession(state: AppState, sessionID: string): AppState {
  const sessionData = { ...state.sessionData }
  delete sessionData[sessionID]
  const selectedSessionId = state.selectedSessionId === sessionID ? null : state.selectedSessionId
  return {
    ...state,
    sessions: state.sessions.filter((row) => row.id !== sessionID),
    sessionData,
    // A deleted subagent stops holding a subscription slot as well, and the
    // tab forgets it existed.
    watchedChildren: state.watchedChildren.includes(sessionID)
      ? state.watchedChildren.filter((id) => id !== sessionID)
      : state.watchedChildren,
    childWatches: withoutEntry(state.childWatches, sessionID),
    goneChildren: [...state.goneChildren.filter((id) => id !== sessionID), sessionID].slice(-maxKnownChildren),
    knownChildren: state.knownChildren.includes(sessionID)
      ? state.knownChildren.filter((id) => id !== sessionID)
      : state.knownChildren,
    refusedChildren: withoutId(state.refusedChildren, sessionID),
    childStatuses: withoutStatus(state.childStatuses, sessionID),
    selectedSessionId,
    lastSeen: withoutKey(state.lastSeen, sessionID),
    failures: withoutKey(state.failures, sessionID),
    childErrors: withoutEntry(state.childErrors, sessionID),
    // A run of a deleted session has no row to end in, and its card could
    // never leave the screen.
    shellRuns: runsOfOtherSessions(state.shellRuns, sessionID),
    error: errorForSelection(state.error, selectedSessionId),
  }
}

// maxKnownChildren bounds the subagent sessions the tab remembers. The list
// only says which children exist, so forgetting the oldest costs one row its
// early watch, and only for a call old enough that its row has closed. An id
// an open row is watching is never forgotten: being known is what keeps that
// row's watch from being dropped.
export const maxKnownChildren = 256

// rememberChild adds a child session id, keeping the input when it was
// already there so a repeated session frame changes nothing.
function rememberChild(known: string[], sessionID: string, watched: readonly string[]): string[] {
  if (known.includes(sessionID)) {
    return known
  }
  const next = [...known, sessionID]
  if (next.length <= maxKnownChildren) {
    return next
  }
  // Trim the oldest ids no open row is watching: forgetting a watched child
  // would end its row's watch and drop the transcript it is drawing, so the
  // cap yields to them.
  const kept = new Set(watched)
  let excess = next.length - maxKnownChildren
  const trimmed: string[] = []
  for (const id of next) {
    if (excess > 0 && !kept.has(id)) {
      excess -= 1
      continue
    }
    trimmed.push(id)
  }
  return trimmed
}

// isChildRun reports a run whose session belongs to a subagent: runSubAgent
// registers the child there right after creating its session, so the run
// list is a second way to learn that a tool row's session exists.
function isChildRun(run: AgentRun): boolean {
  if (run.session_id === '') {
    return false
  }
  return run.kind === 'subagent' || run.parent_session_id !== ''
}

// childRuns answers the sessions of the subagent runs a run list names.
function childRuns(runs: readonly AgentRun[]): string[] {
  return runs.filter(isChildRun).map((run) => run.session_id)
}

// knownPatch records the children the gateway has just named, and lifts the
// refusal of each: a row that gave up on a child tries again once the child
// is announced. It answers null when nothing changed.
function knownPatch(state: AppState, ids: Iterable<string>): Partial<AppState> | null {
  let knownChildren = state.knownChildren
  let refusedChildren = state.refusedChildren
  for (const id of ids) {
    knownChildren = rememberChild(knownChildren, id, state.watchedChildren)
    refusedChildren = withoutId(refusedChildren, id)
  }
  if (knownChildren === state.knownChildren && refusedChildren === state.refusedChildren) {
    return null
  }
  return { knownChildren, refusedChildren }
}

// rememberId adds an id to a list, keeping the input when it was already
// there so a repeated refusal changes nothing.
function rememberId(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids : [...ids, id]
}

// withoutId drops one id, keeping the input when it was absent.
function withoutId(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((entry) => entry !== id) : ids
}

// withoutStatus drops one child's run state, keeping the input when it was
// absent so a caller can tell "changed" from "already gone".
function withoutStatus(statuses: Record<string, SessionStatus>, sessionID: string): Record<string, SessionStatus> {
  if (!(sessionID in statuses)) {
    return statuses
  }
  const next = { ...statuses }
  delete next[sessionID]
  return next
}

// withoutKey drops one entry, keeping the input when the key was absent so a
// caller can tell "changed" from "already gone" by the reference.
function withoutKey(seen: Record<string, number>, sessionID: string): Record<string, number> {
  if (!(sessionID in seen)) {
    return seen
  }
  const next: Record<string, number> = {}
  for (const [id, value] of Object.entries(seen)) {
    if (id !== sessionID) {
      next[id] = value
    }
  }
  return next
}

// withoutEntry drops one key from any record, keeping the input when the
// key was absent.
function withoutEntry<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) {
    return record
  }
  const next = { ...record }
  delete next[key]
  return next
}

// withChildError records a child's newest failure, moved to the end so the
// cap drops the oldest first.
function withChildError(errors: Record<string, WebError>, error: WebError): Record<string, WebError> {
  const next = { ...withoutEntry(errors, error.session_id), [error.session_id]: error }
  const keys = Object.keys(next)
  for (const key of keys.slice(0, Math.max(0, keys.length - maxChildErrors))) {
    delete next[key]
  }
  return next
}

// pruneSeen drops seen marks for sessions the bootstrap no longer lists. The
// map otherwise grows with every session the workspace ever had.
function pruneSeen(seen: Record<string, number>, rows: SessionRow[]): Record<string, number> {
  const ids = new Set(rows.map((row) => row.id))
  const stale = Object.keys(seen).filter((id) => !ids.has(id))
  if (stale.length === 0) {
    return seen
  }
  const next: Record<string, number> = {}
  for (const [id, value] of Object.entries(seen)) {
    if (ids.has(id)) {
      next[id] = value
    }
  }
  return next
}

function hasSession(state: AppState, sessionID: string): boolean {
  return state.sessions.some((row) => row.id === sessionID)
}

// markSeen records the updated_at the person has seen for a session.
function markSeen(seen: Record<string, number>, sessionID: string, updatedAt: number): Record<string, number> {
  if ((seen[sessionID] ?? 0) >= updatedAt) {
    return seen
  }
  return { ...seen, [sessionID]: updatedAt }
}

function updatedAtIn(rows: SessionRow[], sessionID: string): number {
  return rows.find((row) => row.id === sessionID)?.updated_at ?? 0
}

function updatedAtOf(state: AppState, sessionID: string): number {
  return updatedAtIn(state.sessions, sessionID)
}

// isUnreadRow reports whether a session changed since the person last looked
// at it. The comparison is on the row's updated_at, which the workspace owns:
// it survives a Crush restart and needs no background subscription.
export function isUnreadRow(state: AppState, row: SessionRow): boolean {
  if (state.selectedSessionId === row.id) {
    return false
  }
  return row.updated_at > (state.lastSeen[row.id] ?? 0)
}

// isUnread is isUnreadRow for a caller that holds an id and not the row. The
// list asks the row version, so marking a list of sessions costs one pass.
export function isUnread(state: AppState, sessionID: string): boolean {
  const row = state.sessions.find((entry) => entry.id === sessionID)
  return row !== undefined && isUnreadRow(state, row)
}

export type ConnectionNotice = 'none' | 'reconnecting' | 'ended'

// connectionNotice is what the connection banner says. A stream that stopped
// after the shell rendered is over, and so is one whose gateway announced it
// is closing; a reconnect in progress is the only case that may recover.
export function connectionNotice(state: AppState): ConnectionNotice {
  if (state.gatewayClosing || state.connection === 'closed') {
    return 'ended'
  }
  if (state.connection === 'reconnecting') {
    return 'reconnecting'
  }
  return 'none'
}

// errorForSelection drops an error that names a session the tab is no longer
// on, so a stale message neither shows up later nor comes back when the
// selection returns. A global error never reaches the slot: reduceFrame
// turns it into a notice, so only a named session's error can survive here.
function errorForSelection(error: WebError | null, selectedSessionId: string | null): WebError | null {
  return error !== null && error.session_id === selectedSessionId ? error : null
}

// visibleSessionError is the error of the session on screen, and only that:
// a global error (an empty session_id) is a toast's to show. A subagent's
// error names its own session, which has no row and cannot be selected, so
// its agent row shows it instead.
export function visibleSessionError(state: AppState): WebError | null {
  const error = state.error
  if (error === null || error.session_id === '' || error.session_id !== state.selectedSessionId) {
    return null
  }
  return error
}

// maxSubscriptions mirrors the gateway's per-connection cap.
export const maxSubscriptions = 32

// wantedSubscriptions is the set a tab follows: the selected session first,
// then every session that is not idle in session-list order, capped at the
// gateway's limit. The status comes from the global frames, so this needs no
// extra traffic to compute and only controls which session streams the tab
// receives.
export function wantedSubscriptions(state: AppState): string[] {
  const wanted = new Set<string>()
  if (state.selectedSessionId !== null) {
    wanted.add(state.selectedSessionId)
  }
  for (const row of state.sessions) {
    if (row.status !== 'idle') {
      wanted.add(row.id)
    }
  }
  for (const sessionID of state.watchedChildren) {
    wanted.add(sessionID)
  }
  return [...wanted].slice(0, maxSubscriptions)
}
