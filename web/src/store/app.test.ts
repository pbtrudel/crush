import { describe, expect, it } from 'vitest'

import golden from '../../../internal/web/testdata/frames.golden.json'
import { bootstrapSchema, parseFrame, teamStateSchema, type Bootstrap, type ParsedFrame } from '../api/wire'
import { memoryStorage } from '../app/storage'
import {
  backgroundErrorCodes,
  connectionNotice,
  createAppStore,
  emptySessionData,
  emptyTeam,
  isUnread,
  isUnreadRow,
  maxChildErrors,
  maxEndedShellRuns,
  maxKnownChildren,
  maxNotices,
  maxShellOutput,
  maxSubscriptions,
  ownerSession,
  permissionCount,
  permissionFor,
  questionFor,
  reduceBootstrap,
  reduceFrame,
  reduceOlderPage,
  secureDialogPrompt,
  shellRunFor,
  touchPrompt,
  visibleMessages,
  visibleSessionError,
  wantedSubscriptions,
  type AppState,
  type OlderPageTicket,
  type WireMessage,
} from './app'

const bootstrap: Bootstrap = {
  version: 'test',
  working_dir: '/repo',
  current_session_id: 's1',
  sessions: [
    { id: 's1', parent_session_id: '', title: 'Parser refactor', message_count: 2, updated_at: 20, status: 'idle' },
    { id: 's2', parent_session_id: '', title: 'Tests', message_count: 0, updated_at: 10, status: 'running' },
  ],
  model: {
    id: 'm',
    name: 'M',
    provider: 'p',
    context_window: 1,
    agent_ready: true,
    can_reason: false,
    effort_levels: [],
    reasoning_effort: '',
    think: false,
  },
  agent_ready: true,
  config_stale: false,
  permission_mode: 'normal',
  input_mode: 'code',
  plan_ready_session_id: '',
  lsp: {},
  mcp: {},
  agent_runs: [],
  permissions: [],
  questions: [],
  secure_prompts: [],
} as Bootstrap

function frame(type: string, payload: unknown, seq = 1, sessionId?: string): ParsedFrame {
  return { seq, type, payload, sessionId }
}

// snapshotOf applies the snapshot a subscribe answers with. Message frames
// only arrive behind it, so a test that streams a message seeds one first.
function snapshotOf(state: AppState, sessionID: string): AppState {
  return reduceFrame(
    state,
    frame('session_snapshot', { session_id: sessionID, messages: [], has_more: false, files: [], busy: false, queued: [] }, 0, sessionID),
  )
}

// messageFrame is one created or updated message in the given session.
function messageFrame(sessionID: string, id: string, type = 'created'): ParsedFrame {
  return frame(
    'message',
    { type, payload: { id, role: 'user', session_id: sessionID, parts: [], created_at: 1, updated_at: 1 } },
    2,
    sessionID,
  )
}

describe('reduceBootstrap', () => {
  it('fills the session list and the selected session', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    const state = store.get()
    expect(state.sessions.map((row) => row.id)).toEqual(['s1', 's2'])
    expect(state.selectedSessionId).toBe('s1')
    expect(state.bootstrap?.working_dir).toBe('/repo')
  })

  it('falls through an empty current session id to the first row', () => {
    const start = reduceBootstrap(createAppStore(memoryStorage()).get(), { ...bootstrap, current_session_id: '' })
    expect(start.selectedSessionId).toBe('s1')
  })

  it('clears the last web_error', () => {
    const store = createAppStore(memoryStorage())
    store.set({ selectedSessionId: 's1' })
    store.applyFrame(frame('web_error', { session_id: 's1', code: 'gateway', error: 'the gateway is busy' }, 7))
    expect(store.get().error).not.toBeNull()
    // A bootstrap is the gateway saying it is alive now: an error from the
    // previous connection must not outlive it.
    store.applyBootstrap(bootstrap)
    expect(store.get().error).toBeNull()
  })

  it("forgets a subagent's refusal on a reconnect", () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.applyFrame(
      frame('web_error', { session_id: child.id, code: 'snapshot_failed', error: 'the session could not be read' }, 6),
    )
    expect(store.get().childErrors[child.id]?.code).toBe('snapshot_failed')
    // A bootstrap re-reads the world: the child's row shows Loading, not the
    // refusal of the connection before it.
    store.applyBootstrap(bootstrapPayload([top]))
    expect(store.get().childErrors).toEqual({})
  })
})

describe('the files revision', () => {
  function fileFrame(sessionID: string, path: string): ParsedFrame {
    return frame('file', { type: 'created', payload: { session_id: sessionID, path } }, 3, sessionID)
  }

  it('moves on a snapshot, a file event and a run end', () => {
    const start = snapshotOf(reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap), 's1')
    expect(start.sessionData.s1.filesRevision).toBe(1)

    const edited = reduceFrame(start, fileFrame('s1', '/repo/a.go'))
    expect(edited.sessionData.s1.filesRevision).toBe(2)
    expect(edited.sessionData.s1.files).toEqual([{ path: '/repo/a.go' }])

    const again = reduceFrame(edited, fileFrame('s1', '/repo/a.go'))
    expect(again.sessionData.s1.files, 'a path is listed once').toEqual([{ path: '/repo/a.go' }])
    expect(again.sessionData.s1.filesRevision).toBe(3)

    const ended = reduceFrame(
      again,
      frame('run_complete', { type: 'created', payload: { session_id: 's1', message_id: 'm' } }),
    )
    expect(ended.sessionData.s1.filesRevision).toBe(4)
    expect(ended.permissions, 'an unchanged list keeps its identity').toBe(again.permissions)
  })

  it('ignores a file event for a session the tab holds no data for', () => {
    const start = reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap)
    expect(reduceFrame(start, fileFrame('s9', '/repo/a.go'))).toBe(start)
  })

  it('leaves the store alone for a run ended on a session it holds no data for', () => {
    const start = snapshotOf(reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap), 's1')
    const edited = reduceFrame(start, fileFrame('s1', '/repo/a.go'))
    const done = reduceFrame(
      edited,
      frame('run_complete', { type: 'created', payload: { session_id: 's9', message_id: 'm' } }),
    )
    expect(done).toBe(edited)
    expect(done.sessionData.s9).toBeUndefined()
  })

  it('bumps only the child when a watched child’s file frame arrives', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.watchChild(child.id)
    store.applyFrame(snapshot('s1', []))
    store.applyFrame(snapshot(child.id, [], 's1'))
    const before = store.get()
    store.applyFrame(frame('file', { type: 'created', payload: { session_id: child.id, path: '/w/child.go' } }, 6, child.id))
    const after = store.get()
    expect(after.sessionData[child.id].files).toEqual([{ path: '/w/child.go' }])
    expect(after.sessionData[child.id].filesRevision).toBe(before.sessionData[child.id].filesRevision + 1)
    expect(after.sessionData.s1.filesRevision, 'the parent is not bumped').toBe(before.sessionData.s1.filesRevision)
  })

  it('leaves every unrelated frame alone', () => {
    const start = snapshotOf(reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap), 's1')
    const untouched = [
      frame('session_status', { session_id: 's1', status: 'running' }, 9),
      frame('session_queue', { session_id: 's1', queued: [] }, 10),
      frame('input_mode_changed', { mode: 'plan' }, 11),
    ]
    for (const one of untouched) {
      expect(reduceFrame(start, one).sessionData.s1.filesRevision, one.type).toBe(1)
    }
  })
})

describe('reduceFrame', () => {
  it('moves a session status without touching the list order', () => {
    const start = reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap)
    const next = reduceFrame(start, frame('session_status', { session_id: 's1', status: 'running' }, 5))
    expect(next.sessions[0].status).toBe('running')
    expect(next.sessions.map((row) => row.id)).toEqual(['s1', 's2'])
  })

  it('upserts a message by id', () => {
    const start = snapshotOf(reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap), 's1')
    const first = reduceFrame(
      start,
      frame('message', { type: 'created', payload: { id: 'm1', role: 'user', session_id: 's1', parts: [], created_at: 1, updated_at: 1 } }, 2, 's1'),
    )
    expect(first.sessionData.s1.messages).toHaveLength(1)

    const second = reduceFrame(
      first,
      frame('message', { type: 'updated', payload: { id: 'm1', role: 'user', session_id: 's1', parts: [], created_at: 1, updated_at: 9 } }, 3, 's1'),
    )
    expect(second.sessionData.s1.messages).toHaveLength(1)
    expect(second.sessionData.s1.messages[0].updated_at).toBe(9)
  })

  it('rewrites the last copy of a message the log holds twice', () => {
    // Older pages are prepended in front of the snapshot, so one id can name
    // two entries. The upsert has to land on the copy the end of the list
    // shows, or a streamed update would change a message behind the fold.
    const start = reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap)
    const copy: WireMessage = {
      id: 'm1',
      role: 'user',
      session_id: 's1',
      parts: [],
      created_at: 1,
      updated_at: 1,
    }
    const withCopies = {
      ...start,
      sessionData: {
        s1: { ...emptySessionData, messages: [copy, copy] },
      },
    }
    const next = reduceFrame(
      withCopies,
      frame('message', { type: 'updated', payload: { ...copy, updated_at: 9 } }, 3, 's1'),
    )
    expect(next.sessionData.s1.messages).toHaveLength(2)
    expect(next.sessionData.s1.messages[0].updated_at).toBe(1)
    expect(next.sessionData.s1.messages[1].updated_at).toBe(9)
  })

  it('upserts a session entity and keeps its status', () => {
    const start = reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap)
    const next = reduceFrame(
      start,
      frame('session', { type: 'updated', payload: { id: 's2', title: 'Renamed', message_count: 1, updated_at: 30 } }, 4),
    )
    expect(next.sessions[0].id).toBe('s2')
    expect(next.sessions[0].title).toBe('Renamed')
    expect(next.sessions[0].status).toBe('running')
  })

  it('drops a deleted session', () => {
    const start = reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap)
    const next = reduceFrame(start, frame('session', { type: 'deleted', payload: { id: 's2' } }, 5))
    expect(next.sessions.map((row) => row.id)).toEqual(['s1'])
  })

  it('replaces a session from its snapshot', () => {
    const start = reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap)
    const next = reduceFrame(
      start,
      frame('session_snapshot', {
        session_id: 's2',
        messages: [{ id: 'm2', role: 'user', session_id: 's2', parts: [], created_at: 1, updated_at: 1 }],
        has_more: true,
        files: [],
        busy: false,
        queued: ['later'],
      }, 6, 's2'),
    )
    expect(next.sessionData.s2.messages).toHaveLength(1)
    expect(next.sessionData.s2.hasMore).toBe(true)
    expect(next.sessionData.s2.queued).toEqual(['later'])
  })

  it('counts the snapshots it applies for a session', () => {
    const start = reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap)
    const snapshot = frame('session_snapshot', {
      session_id: 's2',
      messages: [],
      has_more: false,
      files: [],
      busy: false,
      queued: [],
    }, 6, 's2')
    const once = reduceFrame(start, snapshot)
    const twice = reduceFrame(once, snapshot)
    expect(once.sessionData.s2.snapshotSeq).toBe(1)
    expect(twice.sessionData.s2.snapshotSeq).toBe(2)
  })

  it('drops a deleted message', () => {
    const start = snapshotOf(reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap), 's1')
    const withMessage = reduceFrame(
      start,
      frame('message', { type: 'created', payload: { id: 'm1', role: 'user', session_id: 's1', parts: [], created_at: 1, updated_at: 1 } }, 2, 's1'),
    )
    const next = reduceFrame(
      withMessage,
      frame('message', { type: 'deleted', payload: { id: 'm1', role: 'user', session_id: 's1', parts: [], created_at: 1, updated_at: 1 } }, 3, 's1'),
    )
    expect(next.sessionData.s1.messages).toHaveLength(0)
  })

  it('marks a session unread when its updated_at moves past what was seen', () => {
    const start = reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap)
    const state = reduceFrame(
      start,
      frame('session', { type: 'updated', payload: { id: 's2', title: 'Tests', message_count: 3, updated_at: 40 } }, 9),
    )
    expect(isUnread(state, 's2')).toBe(true)
    expect(isUnread(state, 's1'), 'the open session is never unread').toBe(false)
  })

  it('marks the open session seen when its own update arrives', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    store.selectSession('s1')
    store.applyFrame(frame('session', { type: 'updated', payload: { id: 's1', title: 'Parser refactor', message_count: 3, updated_at: 55 } }, 10))
    expect(isUnread(store.get(), 's1')).toBe(false)
  })

  it('records the seen updated_at a frame for the open session carries', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    store.selectSession('s1')
    store.applyFrame(frame('session', { type: 'updated', payload: { id: 's1', title: 'Parser refactor', message_count: 3, updated_at: 55 } }, 10))
    expect(store.get().lastSeen.s1).toBe(55)
  })
})

describe('frames for a session the tab released', () => {
  it('leaves no entry for a message that was queued behind the unsubscribe', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    store.applyFrame(
      frame('session_snapshot', {
        session_id: 's2',
        messages: [{ id: 's2-m1', role: 'user', session_id: 's2', parts: [], created_at: 1, updated_at: 1 }],
        has_more: false,
        files: [],
        busy: false,
        queued: [],
      }, 1, 's2'),
    )
    store.releaseSession('s2')
    const released = store.get()

    // The gateway had this frame in flight when the tab unsubscribed. It must
    // not put the page the tab just dropped back into the store.
    store.applyFrame(messageFrame('s2', 's2-m2'))
    expect(store.get().sessionData.s2).toBeUndefined()
    expect(store.get()).toBe(released)
  })

  it('still applies the first live message of the session on screen', () => {
    const selected = reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap)
    expect(selected.selectedSessionId).toBe('s1')
    const afterSnapshot = snapshotOf(selected, 's1')
    const next = reduceFrame(afterSnapshot, messageFrame('s1', 'm1'))
    expect(next.sessionData.s1.messages.map((message) => message.id)).toEqual(['m1'])
  })

  it('still applies a message to a session whose snapshot beat its created frame', () => {
    // A session created and selected in this tab: the subscribe snapshot is
    // the first frame that mentions it, and it carries the row.
    const start = reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap)
    const created = reduceFrame(
      start,
      frame('session_snapshot', {
        session_id: 's4',
        session: { id: 's4', title: 'Fresh', message_count: 0, updated_at: 50 },
        messages: [],
        has_more: false,
        files: [],
        busy: false,
        queued: [],
      }, 1, 's4'),
    )
    expect(created.sessions.map((row) => row.id)).toEqual(['s4', 's1', 's2'])
    const next = reduceFrame(created, messageFrame('s4', 's4-m1'))
    expect(next.sessionData.s4.messages.map((message) => message.id)).toEqual(['s4-m1'])
  })
})

describe('run_complete frames', () => {
  it('leaves the store alone: the row status is the run state', () => {
    // The frame says a run ended, and the session_status frame beside it is
    // what the list shows. Nothing reads a second copy of that state, so the
    // reducer has nothing to do.
    const start = reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap)
    const done = reduceFrame(start, frame('run_complete', { type: 'complete', payload: { session_id: 's1', message_id: 'm1' } }, 4, 's1'))
    expect(done).toBe(start)
  })
})

describe('isUnreadRow', () => {
  it('answers what isUnread answers, without looking the row up again', () => {
    const start = reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap)
    const state = reduceFrame(
      start,
      frame('session', { type: 'updated', payload: { id: 's2', title: 'Tests', message_count: 3, updated_at: 40 } }, 9),
    )
    for (const row of state.sessions) {
      expect(isUnreadRow(state, row), row.id).toBe(isUnread(state, row.id))
    }
    const moved = state.sessions.find((row) => row.id === 's2')
    expect(moved).toBeDefined()
    expect(isUnreadRow(state, moved!)).toBe(true)
    // The session on screen is being read, so it never carries the marker.
    const open = state.sessions.find((row) => row.id === 's1')
    expect(isUnreadRow({ ...state, selectedSessionId: 's1' }, open!)).toBe(false)
  })
})

describe('AppStore.selectSession', () => {
  it('marks the row seen at its updated_at and persists it', () => {
    const storage = memoryStorage()
    const store = createAppStore(storage)
    store.applyBootstrap(bootstrap)
    store.applyFrame(frame('session', { type: 'updated', payload: { id: 's2', title: 'Tests', message_count: 3, updated_at: 40 } }, 9))
    expect(isUnread(store.get(), 's2')).toBe(true)
    store.selectSession('s2')
    expect(isUnread(store.get(), 's2')).toBe(false)
    expect(storage.getItem('crush.seen')).toContain('"s2":40')
  })

  // The sidebar re-selects the session already on screen when its row is
  // clicked again. Nothing closed, so the open rows keep the children they
  // follow and the pages they loaded: clearing them would unsubscribe the
  // child and leave its transcript loading forever.
  it('keeps its watched children when the open session is selected again', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.watchChild(child.id)
    store.applyFrame(snapshot(child.id, [msg('c1', 'child says', child.id)], 's1'))

    store.selectSession('s1')

    expect(store.get().selectedSessionId).toBe('s1')
    expect(store.get().watchedChildren).toEqual([child.id])
    expect(store.get().sessionData[child.id]?.messages.map((entry) => entry.id)).toEqual(['c1'])
  })
})

describe('AppStore.releaseSession', () => {
  function withMessages(store: ReturnType<typeof createAppStore>, sessionID: string) {
    store.applyFrame(
      frame('session_snapshot', {
        session_id: sessionID,
        messages: [{ id: `${sessionID}-m1`, role: 'user', session_id: sessionID, parts: [], created_at: 1, updated_at: 1 }],
        has_more: false,
        files: [],
        busy: false,
        queued: [],
      }, 2, sessionID),
    )
  }

  it('drops what the tab loaded for a session it stopped following', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    withMessages(store, 's2')
    expect(store.get().sessionData.s2).toBeDefined()
    store.releaseSession('s2')
    expect(store.get().sessionData.s2).toBeUndefined()
    // The row stays: the session still exists, the tab just holds no page of
    // its history any more.
    expect(store.get().sessions.map((row) => row.id)).toEqual(['s1', 's2'])
  })

  it('never releases the session on screen', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    store.selectSession('s2')
    withMessages(store, 's2')
    store.releaseSession('s2')
    expect(store.get().sessionData.s2?.messages).toHaveLength(1)
  })

  it('keeps the state object when there is nothing to release', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    const before = store.get()
    store.releaseSession('s2')
    expect(store.get()).toBe(before)
  })
})

describe('AppStore.forgetSession', () => {
  it('clears the selection and the messages of the deleted session', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    store.selectSession('s2')
    store.forgetSession('s2')
    expect(store.get().sessions.map((row) => row.id)).toEqual(['s1'])
    expect(store.get().selectedSessionId).toBeNull()
    expect(store.get().sessionData.s2).toBeUndefined()
  })

  it('drops the messages a snapshot had loaded for the deleted session', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    store.selectSession('s2')
    store.applyFrame(
      frame('session_snapshot', {
        session_id: 's2',
        messages: [{ id: 'm2', role: 'user', session_id: 's2', parts: [], created_at: 1, updated_at: 1 }],
        has_more: false,
        files: [],
        busy: false,
        queued: [],
      }, 6, 's2'),
    )
    expect(store.get().sessionData.s2.messages).toHaveLength(1)
    store.forgetSession('s2')
    expect(store.get().sessionData.s2).toBeUndefined()
  })
})

const threeSessions: Bootstrap = {
  ...bootstrap,
  sessions: [
    ...bootstrap.sessions,
    { id: 's3', parent_session_id: '', title: 'Docs', message_count: 0, updated_at: 10, status: 'idle' },
  ],
}

describe('unread persistence', () => {
  it('does not mark the session the bootstrap opened unread after switching away', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    store.selectSession('s2')
    expect(isUnread(store.get(), 's1')).toBe(false)
  })

  it('remembers a turn watched on a selected session across a reload', () => {
    const storage = memoryStorage()
    const first = createAppStore(storage)
    first.applyBootstrap(threeSessions)
    first.selectSession('s3')
    first.applyFrame(
      frame('session', { type: 'updated', payload: { id: 's3', title: 'Docs', message_count: 1, updated_at: 30 } }, 7),
    )
    expect(first.get().lastSeen.s3).toBe(30)

    const reloaded: Bootstrap = {
      ...threeSessions,
      current_session_id: 's1',
      sessions: threeSessions.sessions.map((row) => (row.id === 's3' ? { ...row, updated_at: 30 } : row)),
    }
    const second = createAppStore(storage)
    second.applyBootstrap(reloaded)
    expect(second.get().selectedSessionId).toBe('s1')
    expect(isUnread(second.get(), 's3')).toBe(false)
  })

  it('writes crush.seen only when a seen mark moves', () => {
    const storage = memoryStorage()
    const store = createAppStore(storage)
    store.applyBootstrap(bootstrap)
    store.applyFrame(
      frame('session_snapshot', { session_id: 's1', messages: [], has_more: false, files: [], busy: false, queued: [] }, 1, 's1'),
    )
    const afterBootstrap = storage.getItem('crush.seen')
    store.applyFrame(
      frame('message', { type: 'created', payload: { id: 'm1', role: 'user', session_id: 's1', parts: [], created_at: 1, updated_at: 1 } }, 2, 's1'),
    )
    store.applyFrame(
      frame('session', { type: 'updated', payload: { id: 's2', title: 'Tests', message_count: 3, updated_at: 40 } }, 3),
    )
    expect(storage.getItem('crush.seen')).toBe(afterBootstrap)
  })
})

describe('a session deleted by another tab', () => {
  it('forgets its messages, selection and seen mark', () => {
    const storage = memoryStorage()
    const store = createAppStore(storage)
    store.applyBootstrap(bootstrap)
    store.applyFrame(
      frame('session_snapshot', {
        session_id: 's2',
        messages: [{ id: 'm2', role: 'user', session_id: 's2', parts: [], created_at: 1, updated_at: 1 }],
        has_more: false,
        files: [],
        busy: false,
        queued: [],
      }, 2, 's2'),
    )
    store.selectSession('s2')
    store.applyFrame(frame('session', { type: 'deleted', payload: { id: 's2' } }, 3))
    expect(store.get().sessions.map((row) => row.id)).toEqual(['s1'])
    expect(store.get().selectedSessionId).toBeNull()
    expect(store.get().sessionData.s2).toBeUndefined()
    expect(store.get().lastSeen.s2).toBeUndefined()
    expect(storage.getItem('crush.seen')).not.toContain('s2')
  })

  it('keeps a selection the next bootstrap still lists', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    store.selectSession('s2')
    store.applyBootstrap(bootstrap)
    expect(store.get().selectedSessionId).toBe('s2')
  })

  it('moves a selection the next bootstrap no longer lists to a live one', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    store.selectSession('s2')
    store.applyBootstrap({ ...bootstrap, current_session_id: '', sessions: [bootstrap.sessions[0]] })
    expect(store.get().selectedSessionId).toBe('s1')
  })
})

describe('frames for a session the bootstrap does not list', () => {
  it('leaves no orphan session data', () => {
    const start = reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap)
    const snapshot = reduceFrame(
      start,
      frame('session_snapshot', { session_id: 'gone', messages: [], has_more: false, files: [], busy: true, queued: [] }, 2, 'gone'),
    )
    expect(snapshot.sessionData.gone).toBeUndefined()
    const message = reduceFrame(
      start,
      frame('message', { type: 'created', payload: { id: 'm9', role: 'user', session_id: 'gone', parts: [], created_at: 1, updated_at: 1 } }, 3, 'gone'),
    )
    expect(message.sessionData.gone).toBeUndefined()
    const done = reduceFrame(start, frame('run_complete', { type: 'complete', payload: { session_id: 'gone', message_id: 'm9' } }, 4))
    expect(done.sessionData.gone).toBeUndefined()
    expect(done).toBe(start)
  })
})

describe('seen pruning', () => {
  it('drops seen entries for sessions a bootstrap no longer lists', () => {
    const storage = memoryStorage({ 'crush.seen': JSON.stringify({ s1: 20, gone: 99 }) })
    const store = createAppStore(storage)
    store.applyBootstrap(bootstrap)
    expect(store.get().lastSeen.gone).toBeUndefined()
    expect(store.get().lastSeen.s1).toBe(20)
    expect(storage.getItem('crush.seen')).not.toContain('gone')
  })

  it('keeps every seen mark when the gateway sends no sessions', () => {
    const seeded = { s1: 20, s2: 10 }
    const storage = memoryStorage({ 'crush.seen': JSON.stringify(seeded) })
    const store = createAppStore(storage)
    // ListSessions failed, so the gateway answers an empty list. That is not
    // proof that every session vanished, and the seen marks must survive it.
    store.applyBootstrap({ ...bootstrap, current_session_id: '', sessions: [] })
    expect(store.get().lastSeen).toEqual(seeded)
    expect(storage.getItem('crush.seen')).toBe(JSON.stringify(seeded))
  })
})

describe('a snapshot that beats the session created frame', () => {
  it('adds the row the snapshot carries', () => {
    const start = reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap)
    const next = reduceFrame(
      start,
      frame('session_snapshot', {
        session_id: 's4',
        session: { id: 's4', title: 'Fresh', message_count: 1, updated_at: 50 },
        messages: [{ id: 'm4', role: 'user', session_id: 's4', parts: [], created_at: 1, updated_at: 1 }],
        has_more: false,
        files: [],
        busy: true,
        queued: [],
      }, 2, 's4'),
    )
    expect(next.sessions.map((row) => row.id)).toEqual(['s4', 's1', 's2'])
    expect(next.sessions[0].title).toBe('Fresh')
    expect(next.sessions[0].status).toBe('idle')
    expect(next.sessionData.s4.messages).toHaveLength(1)
  })

  it('still drops a snapshot with no session entity', () => {
    const start = reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap)
    const next = reduceFrame(
      start,
      frame('session_snapshot', { session_id: 'gone', messages: [], has_more: false, files: [], busy: true, queued: [] }, 2, 'gone'),
    )
    expect(next).toBe(start)
    expect(next.sessionData.gone).toBeUndefined()
  })
})

describe('the connection notice', () => {
  function stateWith(overrides: Partial<ReturnType<typeof createAppStore>['get']> = {}) {
    return { ...createAppStore(memoryStorage()).get(), ...overrides }
  }

  it('says nothing while the stream is open', () => {
    expect(connectionNotice(stateWith({ connection: 'open' }))).toBe('none')
    expect(connectionNotice(stateWith({ connection: 'connecting' }))).toBe('none')
  })

  it('reports a reconnecting stream', () => {
    expect(connectionNotice(stateWith({ connection: 'reconnecting' }))).toBe('reconnecting')
  })

  it('reports the end once the stream has stopped', () => {
    expect(connectionNotice(stateWith({ connection: 'closed' }))).toBe('ended')
  })

  it('records that the gateway is closing, even while the client retries', () => {
    const store = createAppStore(memoryStorage())
    store.applyFrame(frame('gateway_closing', { reason: 'the terminal quit' }, 9))
    expect(store.get().gatewayClosing).toBe(true)
    store.setConnection('reconnecting')
    expect(connectionNotice(store.get())).toBe('ended')
  })

  it('reopens the notice on a bootstrap from a live gateway', () => {
    const store = createAppStore(memoryStorage())
    store.applyFrame(frame('gateway_closing', { reason: 'the terminal quit' }, 9))
    store.applyBootstrap(bootstrap)
    expect(store.get().gatewayClosing).toBe(false)
    expect(connectionNotice(store.get())).toBe('none')
  })
})

describe('AppStore.dismissError', () => {
  it('clears the last web_error', () => {
    const store = createAppStore(memoryStorage())
    store.set({ selectedSessionId: 's1' })
    store.applyFrame(frame('web_error', { session_id: 's1', code: 'agent_busy', error: 'busy' }, 7))
    expect(store.get().error).not.toBeNull()
    store.dismissError()
    expect(store.get().error).toBeNull()
  })
})

describe('wantedSubscriptions', () => {
  it('follows the open session and every non-idle session', () => {
    const state = reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap)
    // bootstrap: s1 idle and current, s2 running.
    expect(wantedSubscriptions(state)).toEqual(['s1', 's2'])
    const other = { ...state, selectedSessionId: 's2' }
    expect(wantedSubscriptions(other)).toEqual(['s2'])
  })

  it('caps the set at the gateway limit', () => {
    const rows = Array.from({ length: maxSubscriptions + 5 }, (_, index) => ({
      id: `s${index}`,
      parent_session_id: '',
      title: `t${index}`,
      message_count: 0,
      updated_at: index,
      status: 'running' as const,
    }))
    const state = { ...reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap), sessions: rows, selectedSessionId: null }
    expect(maxSubscriptions).toBe(32)
    expect(wantedSubscriptions(state)).toHaveLength(maxSubscriptions)
  })
})

describe('web_error frames', () => {
  it('keeps a global error as a notice whichever session is selected', () => {
    const start = reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap)
    const next = reduceFrame(start, frame('web_error', { session_id: '', code: 'gateway', error: 'the gateway is busy' }, 7))
    expect(next.notices.map((notice) => (notice.kind === 'error' ? notice.error.error : notice.kind))).toEqual([
      'the gateway is busy',
    ])
    // It belongs to the whole tab, so it is never the slot a session row's
    // error comes from.
    expect(next.error).toBeNull()
    expect(visibleSessionError({ ...next, selectedSessionId: 's2' })).toBeNull()
  })

  it('shows a session error only while that session is selected', () => {
    const start = reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap)
    const shown = { ...start, selectedSessionId: 's2' }
    const next = reduceFrame(shown, frame('web_error', { session_id: 's2', code: 'agent_busy', error: 'busy' }, 7))
    expect(visibleSessionError(next)?.error).toBe('busy')
    expect(visibleSessionError({ ...next, selectedSessionId: 's1' })).toBeNull()
  })

  it('has no session error to show before one arrives', () => {
    expect(visibleSessionError(createAppStore(memoryStorage()).get())).toBeNull()
  })

  it('drops an error that names a session once the selection moves on', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    store.applyFrame(frame('web_error', { session_id: 's1', code: 'agent_busy', error: 'busy' }, 7))
    expect(store.get().error).not.toBeNull()
    store.selectSession('s2')
    expect(store.get().error).toBeNull()
  })

  it('keeps an error for the session that is still selected', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    store.applyFrame(frame('web_error', { session_id: 's1', code: 'agent_busy', error: 'busy' }, 7))
    store.selectSession('s1')
    expect(visibleSessionError(store.get())?.error).toBe('busy')
  })

  it('keeps a global error across a selection change', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    store.applyFrame(frame('web_error', { session_id: '', code: 'gateway', error: 'the gateway is busy' }, 7))
    store.selectSession('s2')
    expect(store.get().notices.map((notice) => (notice.kind === 'error' ? notice.error.error : notice.kind))).toEqual([
      'the gateway is busy',
    ])
  })

  it('drops a per-session error when a bootstrap moves the selection', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    store.applyFrame(frame('web_error', { session_id: 's1', code: 'agent_busy', error: 'busy' }, 7))
    store.applyBootstrap({
      ...bootstrap,
      current_session_id: 's2',
      sessions: [bootstrap.sessions[1]],
    })
    expect(store.get().selectedSessionId).toBe('s2')
    expect(store.get().error).toBeNull()
  })
})

// The paging tests below build their world from these helpers: one page of
// history, its live frames and a bootstrap that lists the sessions.
function msg(id: string, text: string, sessionID = 's1'): WireMessage {
  return {
    id,
    role: 'assistant',
    session_id: sessionID,
    parts: [{ type: 'text', data: { text } }],
    created_at: 1,
    updated_at: 1,
  }
}

function snapshot(sessionID: string, messages: WireMessage[], parent = '', busy = false): ParsedFrame {
  return {
    seq: 1,
    type: 'session_snapshot',
    sessionId: sessionID,
    payload: {
      session_id: sessionID,
      session: { id: sessionID, parent_session_id: parent, title: 'x', message_count: messages.length, updated_at: 1 },
      messages,
      has_more: true,
      busy,
      queued: [],
      files: [],
    },
  }
}

// childFrame is the session frame the gateway publishes when it creates or
// updates a subagent's session. It is a global frame, so it reaches a tab
// that only follows the parent.
function childFrame(type: 'created' | 'updated' | 'deleted'): ParsedFrame {
  return { seq: 4, type: 'session', payload: { type, payload: child } }
}

// statusFrame is the run state the gateway publishes for a session.
function statusFrame(sessionID: string, status: string, seq = 5): ParsedFrame {
  return { seq, type: 'session_status', payload: { session_id: sessionID, status } }
}

// messageEventFrame is one created, updated or deleted message carrying the
// message itself. The older helper above names a message by id instead.
function messageEventFrame(type: 'created' | 'updated' | 'deleted', next: WireMessage): ParsedFrame {
  return { seq: 2, type: 'message', sessionId: next.session_id, payload: { type, payload: next } }
}

function bootstrapPayload(sessions: Bootstrap['sessions'], agentRuns: unknown[] = []): Bootstrap {
  return bootstrapSchema.parse({
    version: 't',
    working_dir: '/w',
    current_session_id: 's1',
    sessions,
    model: { id: 'm', name: 'M', provider: 'p', context_window: 1000, agent_ready: true },
    agent_ready: true,
    config_stale: false,
    permission_mode: 'ask',
    input_mode: 'code',
    lsp: {},
    mcp: {},
    agent_runs: agentRuns,
  })
}

// agentRunOf is one row of the run registry, the shape the gateway reports in
// a bootstrap and in every agent_runs frame (internal/agentrun/registry.go).
function agentRunOf(sessionID: string, kind: 'subagent' | 'teammate' = 'subagent', parent = 's1') {
  return {
    id: sessionID,
    kind,
    name: 'Map the parser',
    session_id: sessionID,
    parent_session_id: parent,
    status: 'running',
    started_at: '2026-11-22T12:00:00Z',
  }
}

// runFrame is the global frame the gateway publishes when the run list
// changes.
function runFrame(runs: unknown[], seq = 7): ParsedFrame {
  return { seq, type: 'agent_runs', payload: runs }
}

const top = { id: 's1', parent_session_id: '', title: 'Top', message_count: 1, updated_at: 5, status: 'idle' as const }
const child = {
  id: 'a1$$tc-1',
  parent_session_id: 's1',
  title: 'Sub',
  message_count: 1,
  updated_at: 6,
  status: 'idle' as const,
}

describe('older pages', () => {
  function loaded() {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.applyFrame(snapshot('s1', [msg('m5', 'five')]))
    const ticket = store.beginOlderPage('s1') as OlderPageTicket
    store.applyOlderPage(ticket, { messages: [msg('m3', 'three'), msg('m4', 'four')], has_more: true })
    return store
  }

  it('asks for the page before the oldest message, once at a time', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.applyFrame(snapshot('s1', [msg('m5', 'five')]))
    const ticket = store.beginOlderPage('s1')
    expect(ticket).toMatchObject({ sessionId: 's1', before: 'm5' })
    expect(store.beginOlderPage('s1')).toBeNull()
    expect(store.get().sessionData.s1.loadingOlder).toBe(true)
  })

  it('pages back from the oldest message already loaded', () => {
    const store = loaded()
    expect(store.beginOlderPage('s1')?.before).toBe('m3')
  })

  it('applies a live edit to a message in a loaded older page', () => {
    const store = loaded()
    store.applyFrame(messageEventFrame('updated', msg('m3', 'three, edited')))
    const data = store.get().sessionData.s1
    expect(data.older.map((entry) => entry.parts[0].data)).toEqual([{ text: 'three, edited' }, { text: 'four' }])
    expect(data.messages.map((entry) => entry.id)).toEqual(['m5'])
  })

  it('applies a live delete to a message in a loaded older page', () => {
    const store = loaded()
    store.applyFrame(messageEventFrame('deleted', msg('m4', 'four')))
    expect(store.get().sessionData.s1.older.map((entry) => entry.id)).toEqual(['m3'])
  })

  it('drops a page that answers after a resync: the generation moved', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.applyFrame(snapshot('s1', [msg('m5', 'five')]))
    const ticket = store.beginOlderPage('s1') as OlderPageTicket
    // The resync replaces the bootstrap before the page answers, and the
    // new snapshot has not landed yet.
    store.applyBootstrap(bootstrapPayload([top]))
    store.applyOlderPage(ticket, { messages: [msg('m4', 'stale')], has_more: false })
    const data = store.get().sessionData.s1
    expect(data.older).toEqual([])
    expect(data.loadingOlder).toBe(false)
  })

  it('drops a page that answers after a new snapshot', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.applyFrame(snapshot('s1', [msg('m5', 'five')]))
    const ticket = store.beginOlderPage('s1') as OlderPageTicket
    store.applyFrame(snapshot('s1', [msg('m5', 'five')]))
    expect(reduceOlderPage(store.get(), ticket, { messages: [msg('m4', 'stale')], has_more: false })).toBe(store.get())
  })

  it('keeps has_more true when a resync drops loaded pages', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.applyFrame(snapshot('s1', [msg('m5', 'five')]))
    const ticket = store.beginOlderPage('s1') as OlderPageTicket
    // The page says the history starts there, so the control goes.
    store.applyOlderPage(ticket, { messages: [msg('m3', 'three')], has_more: false })
    expect(store.get().sessionData.s1.hasMore).toBe(false)
    // The resync drops the page, but history still exists before the
    // snapshot: dropping the page is what turns has_more back on.
    store.applyBootstrap(bootstrapPayload([top]))
    expect(store.get().sessionData.s1.older).toEqual([])
    expect(store.get().sessionData.s1.hasMore).toBe(true)
  })

  it('records the reason a page failed', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.applyFrame(snapshot('s1', [msg('m5', 'five')]))
    const ticket = store.beginOlderPage('s1') as OlderPageTicket
    store.failOlderPage(ticket, 'no such session')
    expect(store.get().sessionData.s1).toMatchObject({ loadingOlder: false, olderError: 'no such session' })
  })

  it('drops a page whose session was released and opened again', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top, { ...top, id: 's2', title: 'Other' }]))
    store.applyFrame(snapshot('s1', [msg('m5', 'five')]))
    const ticket = store.beginOlderPage('s1') as OlderPageTicket
    // The tab stops following the session and starts again: its entry is a
    // new lifetime, and the page that was in flight belongs to the old one.
    // Generations come from one counter that only ever grows, so the new
    // entry cannot answer to the ticket the old one handed out.
    store.selectSession('s2')
    store.releaseSession('s1')
    store.applyFrame(snapshot('s1', [msg('m5', 'five')]))
    store.applyOlderPage(ticket, { messages: [msg('m4', 'stale')], has_more: false })
    expect(store.get().sessionData.s1.older).toEqual([])
  })
})

describe('visibleMessages', () => {
  it('shows each id once, oldest first, the loaded page winning', () => {
    const out = visibleMessages([msg('m1', 'one'), msg('m2', 'two')], [msg('m2', 'echo'), msg('m3', 'three')])
    expect(out.map((entry) => entry.id)).toEqual(['m1', 'm2', 'm3'])
    expect(out[1].parts[0].data).toEqual({ text: 'two' })
  })
})

describe('subagent sessions', () => {
  it('keeps a child session out of the rows the bootstrap lists', () => {
    const state = reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrapPayload([top, child]))
    expect(state.sessions.map((row) => row.id)).toEqual(['s1'])
  })

  it('ignores a session frame for a child session', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.applyFrame({ seq: 3, type: 'session', payload: { type: 'created', payload: child } })
    expect(store.get().sessions.map((row) => row.id)).toEqual(['s1'])
  })

  it('opens a watched child from its snapshot without adding a row', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.watchChild(child.id)
    store.applyFrame(snapshot(child.id, [msg('c1', 'child says', child.id)], 's1'))
    expect(store.get().sessionData[child.id].messages.map((entry) => entry.id)).toEqual(['c1'])
    expect(store.get().sessions.map((row) => row.id)).toEqual(['s1'])
  })

  it('drops the snapshot of a child nobody watches', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.applyFrame(snapshot(child.id, [msg('c1', 'child says', child.id)], 's1'))
    expect(store.get().sessionData[child.id]).toBeUndefined()
  })

  it('records a deleted session so a reader can say it is gone', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.watchChild(child.id)
    store.applyFrame(snapshot(child.id, [msg('c1', 'child says', child.id)], 's1'))
    store.applyFrame({ seq: 5, type: 'session', payload: { type: 'deleted', payload: child } })
    expect(store.get().goneChildren).toContain(child.id)
    expect(store.get().sessionData[child.id]).toBeUndefined()
  })

  it('stops watching a child the workspace deleted', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.watchChild(child.id)
    expect(wantedSubscriptions(store.get())).toEqual(['s1', child.id])
    // The subagent is gone, so nothing follows it any more: a watch left
    // behind would hold a subscription slot for a session that cannot
    // answer.
    store.applyFrame({ seq: 5, type: 'session', payload: { type: 'deleted', payload: child } })
    expect(store.get().watchedChildren).toEqual([])
    expect(wantedSubscriptions(store.get())).toEqual(['s1'])
  })

  it('subscribes a watched child after the live sessions, and forgets it on unwatch', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.watchChild(child.id)
    expect(wantedSubscriptions(store.get())).toEqual(['s1', child.id])
    store.applyFrame(snapshot(child.id, [msg('c1', 'child says', child.id)], 's1'))
    store.unwatchChild(child.id)
    expect(wantedSubscriptions(store.get())).toEqual(['s1'])
    expect(store.get().sessionData[child.id]).toBeUndefined()
  })

  it('keeps a child until the last of its watchers leaves', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.watchChild(child.id)
    store.watchChild(child.id)
    store.applyFrame(snapshot(child.id, [msg('c1', 'child says', child.id)], 's1'))
    // A tool row and the viewer can draw the same child at once: the first
    // one to close must not take the transcript from the other.
    store.unwatchChild(child.id)
    expect(store.get().watchedChildren).toEqual([child.id])
    expect(store.get().sessionData[child.id].messages.map((entry) => entry.id)).toEqual(['c1'])
    store.unwatchChild(child.id)
    expect(store.get().watchedChildren).toEqual([])
    expect(store.get().sessionData[child.id]).toBeUndefined()
  })

  it('clears the watch counts when the selection changes', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top, { ...top, id: 's2', title: 'Other' }]))
    store.watchChild(child.id)
    store.watchChild(child.id)
    store.selectSession('s2')
    expect(store.get().watchedChildren).toEqual([])
    expect(store.get().childWatches).toEqual({})
    // The rows that unmount after the switch leave their watches; a count
    // left behind would make the next watch start at two and never unwatch.
    store.unwatchChild(child.id)
    store.unwatchChild(child.id)
    store.watchChild(child.id)
    expect(store.get().watchedChildren).toEqual([child.id])
  })

  it('clears the watch counts of a child the gateway refuses', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.watchChild(child.id)
    store.watchChild(child.id)
    store.applyFrame(
      frame('web_error', { session_id: child.id, code: 'unknown_session', error: 'no such session' }, 6),
    )
    expect(store.get().watchedChildren).toEqual([])
    expect(store.get().childWatches).toEqual({})
    // The next watch of the announced child starts a fresh subscription.
    store.applyFrame(runFrame([agentRunOf(child.id)]))
    store.watchChild(child.id)
    expect(wantedSubscriptions(store.get())).toEqual(['s1', child.id])
  })

  it('stops watching children when the selection changes', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top, { ...top, id: 's2', title: 'Other' }]))
    store.watchChild(child.id)
    store.selectSession('s2')
    expect(store.get().watchedChildren).toEqual([])
  })

  it('records a child session the gateway created, without a row', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.applyFrame(childFrame('created'))
    // The tab has to know the child exists: a watch sent before then answers
    // unknown_session, and this frame is what lets the row try again.
    expect(store.get().knownChildren).toEqual([child.id])
    expect(store.get().sessions.map((row) => row.id)).toEqual(['s1'])
  })

  it('records a child an update names, so a missed created frame still counts', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.applyFrame(childFrame('updated'))
    expect(store.get().knownChildren).toEqual([child.id])
  })

  it('seeds the children it knows from a bootstrap that lists one', () => {
    const state = reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrapPayload([top, child]))
    expect(state.knownChildren).toEqual([child.id])
    expect(state.sessions.map((row) => row.id)).toEqual(['s1'])
  })

  it('keeps the children it already knew across a bootstrap', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.applyFrame(childFrame('created'))
    // A resync lists only top-level sessions, so it cannot say which children
    // are gone; a watch that outlives the reconnect must not be dropped.
    store.applyBootstrap(bootstrapPayload([top]))
    expect(store.get().knownChildren).toEqual([child.id])
  })

  it('forgets a known child the workspace deleted', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.applyFrame(childFrame('created'))
    store.applyFrame(childFrame('deleted'))
    expect(store.get().knownChildren).toEqual([])
  })

  it('seeds the children it knows from the runs the bootstrap reports', () => {
    const state = reduceBootstrap(
      createAppStore(memoryStorage()).get(),
      bootstrapPayload([top], [agentRunOf(child.id)]),
    )
    expect(state.knownChildren).toEqual([child.id])
    expect(state.sessions.map((row) => row.id)).toEqual(['s1'])
  })

  it('records a child the run frames name', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    // runSubAgent lists the child here right after creating its session, so
    // the run list is the second way a tab learns the child exists.
    store.applyFrame(runFrame([agentRunOf(child.id)]))
    expect(store.get().knownChildren).toEqual([child.id])
  })

  it('ignores a run that names a top-level session', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.applyFrame(runFrame([agentRunOf('s2', 'teammate', '')]))
    expect(store.get().knownChildren).toEqual([])
  })

  it('keeps a watched child known past the cap', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.watchChild(child.id)
    for (let index = 0; index <= maxKnownChildren; index += 1) {
      store.applyFrame({
        seq: 4,
        type: 'session',
        payload: { type: 'created', payload: { ...child, id: `a$$tc-${index}` } },
      })
    }
    // An open row must not lose its child to the cap: forgetting it would
    // end the watch and drop the transcript it is drawing.
    expect(store.get().knownChildren).toContain(child.id)
    expect(store.get().knownChildren).not.toContain('a$$tc-0')
  })

  it('drops a watch the gateway refuses and keeps the child unknown', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.watchChild(child.id)
    store.applyFrame(
      frame('web_error', { session_id: child.id, code: 'unknown_session', error: 'no such session' }, 6),
    )
    // A watch the gateway cannot resolve has to go, or a later frame that
    // announces the child could never take it again.
    expect(store.get().watchedChildren).toEqual([])
    expect(store.get().knownChildren).toEqual([])
    expect(store.get().refusedChildren).toEqual([child.id])
    expect(store.get().childErrors[child.id]?.code).toBe('unknown_session')
    expect(store.get().error, "a child's refusal never takes the open session's slot").toBeNull()
  })

  it('lifts a refusal once a run frame names the child', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.watchChild(child.id)
    store.applyFrame(
      frame('web_error', { session_id: child.id, code: 'unknown_session', error: 'no such session' }, 6),
    )
    store.applyFrame(runFrame([agentRunOf(child.id)]))
    expect(store.get().refusedChildren).toEqual([])
    expect(store.get().knownChildren).toEqual([child.id])
  })

  it('keeps a watch the gateway refused for another reason', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.watchChild(child.id)
    store.applyFrame(
      frame('web_error', { session_id: child.id, code: 'too_many_subscriptions', error: 'too many' }, 6),
    )
    // The session exists; only this connection is full, so the row keeps its
    // watch and names the reason instead.
    expect(store.get().watchedChildren).toEqual([child.id])
    expect(store.get().refusedChildren).toEqual([])
  })

  it('ignores an unknown_session for a session nobody watches', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.applyFrame(frame('web_error', { session_id: 'a9$$tc-9', code: 'unknown_session', error: 'no' }, 6))
    expect(store.get().refusedChildren).toEqual([])
    // The id names a child, so its failure lives under that id, not in the
    // slot the session on screen owns.
    expect(store.get().childErrors['a9$$tc-9']?.code).toBe('unknown_session')
    expect(store.get().error).toBeNull()
  })

  it('forgets the oldest child it knew past the cap', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    const ids = Array.from({ length: maxKnownChildren + 1 }, (_, index) => `a$$tc-${index}`)
    for (const id of ids) {
      store.applyFrame({
        seq: 4,
        type: 'session',
        payload: { type: 'created', payload: { ...child, id } },
      })
    }
    const known = store.get().knownChildren
    expect(known).toHaveLength(maxKnownChildren)
    expect(known).not.toContain(ids[0])
    expect(known).toContain(ids[ids.length - 1])
  })
})

describe("a watched child's run state", () => {
  it('takes the state from the snapshot the watch answers with', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.watchChild(child.id)
    store.applyFrame(snapshot(child.id, [msg('c1', 'child says', child.id)], 's1', true))
    expect(store.get().childStatuses[child.id]).toBe('running')

    store.watchChild('a2$$tc-2')
    store.applyFrame(snapshot('a2$$tc-2', [msg('c2', 'done', 'a2$$tc-2')], 's1', false))
    expect(store.get().childStatuses['a2$$tc-2']).toBe('idle')
  })

  it('follows the status frames of a watched child', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.watchChild(child.id)
    store.applyFrame(snapshot(child.id, [msg('c1', 'child says', child.id)], 's1', true))
    store.applyFrame(statusFrame(child.id, 'pending_interaction'))
    expect(store.get().childStatuses[child.id]).toBe('pending_interaction')
    store.applyFrame(statusFrame(child.id, 'idle', 6))
    expect(store.get().childStatuses[child.id]).toBe('idle')
  })

  it('ignores the status of a child nobody watches', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.applyFrame(statusFrame('a9$$tc-9', 'running'))
    expect(store.get().childStatuses).toEqual({})
  })

  it("drops the state when the watch ends", () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.watchChild(child.id)
    store.applyFrame(snapshot(child.id, [msg('c1', 'child says', child.id)], 's1', true))
    store.unwatchChild(child.id)
    expect(store.get().childStatuses).toEqual({})
  })

  it("drops the state of a child the workspace deleted", () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.watchChild(child.id)
    store.applyFrame(snapshot(child.id, [msg('c1', 'child says', child.id)], 's1', true))
    store.applyFrame(childFrame('deleted'))
    expect(store.get().childStatuses).toEqual({})
    expect(store.get().sessionData[child.id]).toBeUndefined()
  })
})

describe('a refusal about a subagent session', () => {
  it("is cleared when the child's snapshot lands", () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.watchChild(child.id)
    store.applyFrame(
      frame('web_error', { session_id: child.id, code: 'snapshot_failed', error: 'the session could not be read' }, 6),
    )
    expect(store.get().childErrors[child.id]?.code).toBe('snapshot_failed')
    store.applyFrame(snapshot(child.id, [msg('c1', 'child says', child.id)], 's1'))
    expect(store.get().childErrors).toEqual({})
  })

  it('leaves an error about another session alone', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.watchChild(child.id)
    store.applyFrame(frame('web_error', { session_id: 's1', code: 'snapshot_failed', error: 'no' }, 6))
    store.applyFrame(snapshot(child.id, [msg('c1', 'child says', child.id)], 's1'))
    expect(store.get().error?.code).toBe('snapshot_failed')
  })
})

describe('model_changed frames', () => {
  it('replace the bootstrap model the usage footer reads', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.applyFrame({
      seq: 4,
      type: 'model_changed',
      payload: { id: 'm2', name: 'Bigger', provider: 'p', context_window: 400000, agent_ready: true },
    })
    expect(store.get().bootstrap?.model.context_window).toBe(400000)
  })

  // The picker captures the generation when a change starts and compares
  // it when the answer lands: a frame, or a bootstrap that re-read the
  // model, in between is a newer model.
  it('bump the model generation for every frame and every bootstrap', () => {
    const store = createAppStore(memoryStorage())
    expect(store.get().modelGeneration).toBe(0)
    store.applyBootstrap(bootstrapPayload([top]))
    const afterBootstrap = store.get().modelGeneration
    expect(afterBootstrap).toBe(1)
    const payload = { id: 'm2', name: 'Bigger', provider: 'p', context_window: 400000, agent_ready: true }
    store.applyFrame({ seq: 4, type: 'model_changed', payload })
    expect(store.get().modelGeneration).toBe(afterBootstrap + 1)
    store.applyFrame({ seq: 5, type: 'model_changed', payload })
    expect(store.get().modelGeneration).toBe(afterBootstrap + 2)
    // A route answer is the change itself, not a frame that overtakes one.
    store.applyModel({ ...bootstrap.model, id: 'm3', name: 'Third' })
    expect(store.get().modelGeneration).toBe(afterBootstrap + 2)
  })
})

describe('composer state', () => {
  it('starts from the bootstrap modes and follows their frames', () => {
    let state = reduceBootstrap(createAppStore(memoryStorage()).get(), {
      ...bootstrap,
      permission_mode: 'normal',
      input_mode: 'code',
      plan_ready_session_id: 's1',
    } as Bootstrap)
    expect([state.permissionMode, state.inputMode, state.planReadySessionId]).toEqual(['normal', 'code', 's1'])
    state = reduceFrame(state, frame('permission_mode_changed', { type: 'updated', payload: { mode: 'yolo' } }))
    state = reduceFrame(state, frame('input_mode_changed', { mode: 'plan' }))
    state = reduceFrame(state, frame('plan_ready', { session_id: '' }))
    expect([state.permissionMode, state.inputMode, state.planReadySessionId]).toEqual(['yolo', 'plan', ''])
  })

  it('writes a live queue into the session it names, and only one the tab holds', () => {
    let state = snapshotOf(reduceBootstrap(createAppStore(memoryStorage()).get(), bootstrap), 's1')
    state = reduceFrame(state, frame('session_queue', { session_id: 's1', queued: ['and the tests'] }, 3, 's1'))
    state = reduceFrame(state, frame('session_queue', { session_id: 's2', queued: ['ignored'] }, 4, 's2'))
    expect(state.sessionData.s1.queued).toEqual(['and the tests'])
    expect(state.sessionData.s2).toBeUndefined()
  })

  it('applies a model a route answered with', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    store.applyModel({ ...bootstrap.model, id: 'm2', name: 'Model Two' })
    expect(store.get().bootstrap?.model.name).toBe('Model Two')
  })
})

describe('error notices', () => {
  function twoSessions() {
    const store = createAppStore(memoryStorage())
    store.set({
      sessions: [
        { id: 's1', parent_session_id: '', title: 'Parser refactor', message_count: 2, updated_at: 20, status: 'idle' },
        { id: 's2', parent_session_id: '', title: 'Tests', message_count: 0, updated_at: 10, status: 'idle' },
      ],
      selectedSessionId: 's1',
    })
    return store
  }
  const own = { session_id: 's1', code: 'prompt_failed', error: 'The prompt could not run.' }

  it("keeps the selected session's error when a background one lands", () => {
    const store = twoSessions()
    store.applyFrame(frame('web_error', own))
    store.applyFrame(frame('web_error', { session_id: 's2', code: 'prompt_failed', error: 'The prompt could not run.' }, 2))
    expect(store.get().error).toEqual(own)
    expect(store.takeNotices('error').map((notice) => notice.error.session_id)).toEqual(['s2'])
    expect(store.get().notices).toEqual([])
  })

  it('keeps it when a global one lands', () => {
    const store = twoSessions()
    store.applyFrame(frame('web_error', own))
    store.applyFrame(frame('web_error', { session_id: '', code: 'mcp_auth_failed', error: 'The MCP server could not be authorised.' }, 2))
    expect(store.get().error).toEqual(own)
    expect(store.takeNotices('error')).toHaveLength(1)
  })

  it('drops a refusal for a session the tab is not showing', () => {
    const store = twoSessions()
    store.applyFrame(frame('web_error', own))
    store.applyFrame(frame('web_error', { session_id: 's2', code: 'unknown_session', error: 'no such session' }, 2))
    expect(store.get().error).toEqual(own)
    expect(store.get().notices).toEqual([])
  })

  it('keeps the newest notices only', () => {
    const store = twoSessions()
    for (let index = 0; index < maxNotices + 3; index += 1) {
      store.applyFrame(frame('web_error', { session_id: '', code: 'x', error: `e${index}` }, index + 1))
    }
    const notices = store.takeNotices('error')
    expect(notices).toHaveLength(maxNotices)
    expect(notices[0].error.error).toBe('e3')
  })

  it('keeps the queued notices across a bootstrap', () => {
    const store = twoSessions()
    store.applyFrame(frame('web_error', { session_id: 's2', code: 'prompt_failed', error: 'The prompt could not run.' }, 2))
    store.applyBootstrap(bootstrap)
    expect(store.takeNotices('error').map((notice) => notice.error.session_id)).toEqual(['s2'])
  })

  it('treats a compaction that found the agent starting as background news', () => {
    expect(backgroundErrorCodes.has('summarize_starting')).toBe(true)
  })

  it('writes nothing when there is nothing to take', () => {
    const store = twoSessions()
    let calls = 0
    store.subscribe(() => {
      calls += 1
    })
    expect(store.takeNotices('error')).toEqual([])
    expect(calls).toBe(0)
  })
})

describe('interactions', () => {
  const rows = [
    { id: 's1', parent_session_id: '', title: 'Parser refactor', message_count: 2, updated_at: 20, status: 'idle' as const },
    { id: 's2', parent_session_id: '', title: 'Tests', message_count: 0, updated_at: 10, status: 'idle' as const },
  ]
  const permission = (id: string, sessionId: string, extra: Record<string, unknown> = {}) => ({
    id,
    session_id: sessionId,
    tool_call_id: `tc-${id}`,
    tool_name: 'bash',
    description: '',
    action: 'execute',
    path: '',
    danger: '',
    root_session_id: sessionId,
    ...extra,
  })
  const batch = (id: string, sessionId: string, extra: Record<string, unknown> = {}) => ({
    id,
    session_id: sessionId,
    tool_call_id: `tc-${id}`,
    questions: [{ id: 'q1', type: 'free_text', label: '', question: 'Which?', description: '', choices: [] }],
    confirm_title: '',
    confirm_description: '',
    root_session_id: sessionId,
    ...extra,
  })
  const created = (type: string, payload: unknown, seq = 1) => frame(type, { type: 'created', payload }, seq)
  function seeded() {
    const store = createAppStore(memoryStorage())
    store.set({ sessions: rows, selectedSessionId: 's1' })
    return store
  }

  it('restores the open requests from a bootstrap, so a reload keeps the card', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap({
      ...bootstrap,
      permissions: [permission('p1', 's1')],
      questions: [batch('b1', 's2')],
      secure_prompts: [{ source: 'pinentry', id: 'g1', kind: 'passphrase', title: 'GPG passphrase', message: 'Unlock', details: [], retry: '' }],
      signin: { flow_id: 'f1', state: 'waiting', kind: 'device', user_code: 'AB-CD' },
      aws_sso: { command: 'aws sso login', url: '' },
    } as Bootstrap)
    const state = store.get()
    expect(permissionFor(state, 's1')?.id).toBe('p1')
    expect(questionFor(state, 's2')?.id).toBe('b1')
    expect(secureDialogPrompt(state)?.id).toBe('g1')
    expect(state.signIn?.user_code).toBe('AB-CD')
    expect(state.awsSso).toEqual({ command: 'aws sso login', url: '' })
  })

  it('reads a bootstrap without the fields as nothing open', () => {
    const store = createAppStore(memoryStorage())
    const bare = { ...bootstrap } as Record<string, unknown>
    delete bare.permissions
    delete bare.questions
    delete bare.secure_prompts
    store.applyBootstrap(bare as unknown as Bootstrap)
    expect(store.get()).toMatchObject({ permissions: [], questions: [], securePrompts: [], signIn: null, awsSso: null })
  })

  it('closes a request answered elsewhere', () => {
    const store = seeded()
    store.applyFrame(created('permission_request', permission('p1', 's1')))
    store.applyFrame(created('permission_request', permission('p2', 's1'), 2))
    expect(permissionCount(store.get(), 's1')).toBe(2)
    store.applyFrame(frame('permission_notification', { type: 'updated', payload: { session_id: 's1', tool_call_id: 'tc-p1', granted: true } }, 3))
    expect(permissionFor(store.get(), 's1')?.id).toBe('p2')
    store.applyFrame(frame('permission_notification', { type: 'updated', payload: { session_id: 's1', tool_call_id: '' } }, 4))
    expect(permissionCount(store.get(), 's1')).toBe(1)
  })

  it('closes a question batch answered elsewhere, and keeps one request per id', () => {
    const store = seeded()
    store.applyFrame(created('question_batch_request', batch('b1', 's1')))
    store.applyFrame(created('question_batch_request', batch('b1', 's1'), 2))
    expect(store.get().questions).toHaveLength(1)
    store.applyFrame(frame('question_batch_notification', { type: 'updated', payload: { batch_id: 'b1', session_id: 's1' } }, 3))
    expect(questionFor(store.get(), 's1')).toBeNull()
  })

  // A subagent keeps working after its parent's turn ends, so only the run
  // of the exact session that asked closes its requests; the top-level
  // session is for display alone (Ruling M1).
  it('closes what a finished run asked, its subagents excepted', () => {
    const store = seeded()
    store.applyFrame(created('permission_request', permission('p1', 's1')))
    store.applyFrame(created('permission_request', permission('p2', 'm$$c', { root_session_id: 's1' }), 2))
    store.applyFrame(created('question_batch_request', batch('b2', 's2'), 3))
    store.applyFrame(frame('run_complete', { type: 'created', payload: { session_id: 's1', message_id: 'a1' } }, 4, 's1'))
    expect(store.get().permissions.map((entry) => entry.id)).toEqual(['p2'])
    expect(questionFor(store.get(), 's2')?.id).toBe('b2')
    store.applyFrame(frame('run_complete', { type: 'created', payload: { session_id: 'm$$c', message_id: 'a2' } }, 5))
    expect(store.get().permissions).toEqual([])
  })

  it("shows a subagent's request on its parent, and nowhere else", () => {
    const store = seeded()
    store.applyFrame(created('permission_request', permission('p2', 'm$$c', { root_session_id: 's1' })))
    expect(ownerSession(store.get().permissions[0])).toBe('s1')
    expect(permissionFor(store.get(), 's1')?.id).toBe('p2')
    expect(permissionFor(store.get(), 's2')).toBeNull()
  })

  it('shows a request whose session no row lists wherever the person is', () => {
    const store = seeded()
    store.applyFrame(created('permission_request', permission('p9', 'title-s1', { root_session_id: '' })))
    expect(permissionFor(store.get(), 's2')?.id).toBe('p9')
    expect(permissionFor(store.get(), null)?.id).toBe('p9')
  })

  it('drops a request the tab answered, once', () => {
    const store = seeded()
    store.applyFrame(created('permission_request', permission('p1', 's1')))
    store.applyFrame(created('question_batch_request', batch('b1', 's1'), 2))
    store.resolvePermission('p1')
    store.resolveQuestion('b1')
    expect(store.get()).toMatchObject({ permissions: [], questions: [] })
    let calls = 0
    store.subscribe(() => {
      calls += 1
    })
    store.resolvePermission('p1')
    expect(calls).toBe(0)
  })

  it('keeps the whole open set of secure prompts, touches apart', () => {
    const store = seeded()
    const touch = { source: 'ssh', id: 't1', kind: 'touch', title: 'Security key', message: 'Touch it', details: [], retry: '' }
    const pass = { source: 'ssh', id: 'p1', kind: 'password', title: 'SSH', message: 'Password', details: [], retry: '' }
    store.applyFrame(frame('secure_prompt', { prompts: [touch, pass] }))
    expect(secureDialogPrompt(store.get())?.id).toBe('p1')
    expect(touchPrompt(store.get())?.id).toBe('t1')
    store.resolveSecurePrompt('ssh', 'p1')
    expect(secureDialogPrompt(store.get())).toBeNull()
    store.applyFrame(frame('secure_prompt', { prompts: [] }, 2))
    expect(touchPrompt(store.get())).toBeNull()
  })

  it('never lets an older sign-in answer undo a newer frame', () => {
    const store = seeded()
    store.applyFrame(frame('signin', { flow_id: 'f1', state: 'done', provider_name: 'GitHub Copilot' }))
    // Both answers were captured after the frame, so the generation fits;
    // the flow itself is what stops the first, which is already done.
    const current = store.get().signInGeneration
    store.applySignIn({ flow_id: 'f1', state: 'waiting', user_code: 'AB-CD' }, current)
    expect(store.get().signIn?.state).toBe('done')
    store.applySignIn({ flow_id: 'f2', state: 'waiting', user_code: 'EF-GH' }, current)
    expect(store.get().signIn?.flow_id).toBe('f2')
  })

  // A route answer captured its generation when the request began (Ruling
  // M9); a frame that landed meanwhile is newer, whoever it names.
  it('drops a sign-in answer a frame overtook', () => {
    const store = seeded()
    const started = store.get().signInGeneration
    store.applyFrame(frame('signin', { flow_id: 'f2', state: 'waiting', user_code: 'EF-GH' }))
    store.applySignIn({ flow_id: 'f1', state: 'waiting', user_code: 'AB-CD' }, started)
    expect(store.get().signIn?.flow_id).toBe('f2')
  })

  it('bumps the sign-in generation for every frame and every bootstrap', () => {
    const store = createAppStore(memoryStorage())
    expect(store.get().signInGeneration).toBe(0)
    store.applyBootstrap(bootstrap)
    const afterBootstrap = store.get().signInGeneration
    expect(afterBootstrap).toBe(1)
    store.applyFrame(frame('signin', { flow_id: 'f1', state: 'waiting' }))
    expect(store.get().signInGeneration).toBe(afterBootstrap + 1)
    store.applyFrame(frame('signin', { flow_id: 'f2', state: 'waiting' }, 2))
    expect(store.get().signInGeneration).toBe(afterBootstrap + 2)
  })

  it('follows an AWS SSO refresh and announces its end', () => {
    const store = seeded()
    const event = (payload: Record<string, unknown>, seq: number) =>
      frame('agent_event', { type: 'created', payload: { type: 'aws_sso_auth', ...payload } }, seq)
    store.applyFrame(event({ aws_sso_command: 'aws sso login --profile dev' }, 1))
    store.applyFrame(event({ aws_sso_url: 'https://device.sso.example/?code=AB' }, 2))
    expect(store.get().awsSso).toEqual({ command: 'aws sso login --profile dev', url: 'https://device.sso.example/?code=AB' })
    store.applyFrame(frame('agent_event', { type: 'created', payload: { type: 'aws_sso_auth_result', error: '' } }, 3))
    expect(store.get().awsSso).toBeNull()
    expect(store.takeNotices('aws_sso_result')).toEqual([{ kind: 'aws_sso_result', error: '' }])
  })

  // The coordinator sends the same refresh command every time and the
  // gateway clears its refresh on the result, so a refresh is identified
  // by its count, not by its command (Ruling M23).
  it('counts each AWS SSO refresh', () => {
    const store = seeded()
    const event = (payload: Record<string, unknown>, seq: number) =>
      frame('agent_event', { type: 'created', payload: { type: 'aws_sso_auth', ...payload } }, seq)
    const result = (seq: number) =>
      frame('agent_event', { type: 'created', payload: { type: 'aws_sso_auth_result', error: '' } }, seq)
    expect(store.get().awsSsoRefresh).toBe(0)
    store.applyFrame(event({ aws_sso_command: 'aws sso login' }, 1))
    expect(store.get().awsSsoRefresh).toBe(1)
    store.applyFrame(event({ aws_sso_url: 'https://device.sso.example/?code=AB' }, 2))
    expect(store.get().awsSsoRefresh).toBe(1)
    store.applyFrame(result(3))
    expect(store.get().awsSsoRefresh).toBe(1)
    store.applyFrame(event({ aws_sso_command: 'aws sso login' }, 4))
    expect(store.get().awsSsoRefresh).toBe(2)
  })

  // A reload hands the tab the refresh through the bootstrap: one the tab
  // still holds keeps its count, one that comes back after the state was
  // empty is a refresh the tab never saw and gets the next count.
  it('counts a bootstrap refresh the tab never saw', () => {
    const running = { ...bootstrap, aws_sso: { command: 'aws sso login', url: '' } } as Bootstrap
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(running)
    expect(store.get().awsSsoRefresh).toBe(1)
    store.applyBootstrap(running)
    expect(store.get().awsSsoRefresh).toBe(1)
    store.applyBootstrap(bootstrap)
    expect(store.get().awsSso).toBeNull()
    expect(store.get().awsSsoRefresh).toBe(1)
    store.applyBootstrap(running)
    expect(store.get().awsSsoRefresh).toBe(2)
  })

  it('leaves everything alone for an AWS SSO event with neither command nor URL', () => {
    const store = seeded()
    const before = store.get()
    const event = frame('agent_event', { type: 'created', payload: { type: 'aws_sso_auth' } }, 3)
    expect(reduceFrame(before, event)).toBe(before)
    let calls = 0
    store.subscribe(() => {
      calls += 1
    })
    store.applyFrame(event)
    expect(store.get()).toBe(before)
    expect(calls).toBe(0)
  })

  it('turns a re-authentication event into a notice', () => {
    const store = seeded()
    store.applyFrame(frame('agent_event', { type: 'created', payload: { type: 're_authenticate', provider_id: 'anthropic' } }))
    expect(store.takeNotices('reauth')).toEqual([{ kind: 'reauth', provider: 'anthropic' }])
  })

  it('keeps a re-authentication notice across a bootstrap', () => {
    const store = seeded()
    store.applyFrame(frame('agent_event', { type: 'created', payload: { type: 're_authenticate', provider_id: 'anthropic' } }))
    store.applyBootstrap(bootstrap)
    expect(store.takeNotices('reauth')).toEqual([{ kind: 'reauth', provider: 'anthropic' }])
  })

  // A secret goes out in a request body and comes back nowhere, so the
  // shapes the store keeps describe the prompt and the flow alone. The
  // frames come from the golden file, the gateway's own bodies.
  it('stores no secret from a secure prompt or a sign-in frame', () => {
    const store = createAppStore(memoryStorage())
    store.applyFrame(parseFrame(JSON.stringify(golden.secure_prompt)))
    store.applyFrame(parseFrame(JSON.stringify(golden.signin)))
    const state = store.get()
    expect(Object.keys(state.securePrompts[0]).sort()).toEqual(['details', 'id', 'kind', 'message', 'retry', 'source', 'title'])
    expect(Object.keys(state.signIn ?? {}).sort()).toEqual([
      'flow_id',
      'kind',
      'provider',
      'provider_name',
      'state',
      'user_code',
      'verification_url',
    ])
    for (const key of ['secret', 'passphrase', 'pin', 'api_key', 'code', 'token', 'password']) {
      expect(state.securePrompts[0]).not.toHaveProperty(key)
      expect(state.signIn).not.toHaveProperty(key)
    }
  })
})

// wellFormed reports whether every surrogate in the string has its pair: a
// UTF-16 string a terminal renders must never hold half of one.
function wellFormed(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(index + 1)
      if (next < 0xdc00 || next > 0xdfff) {
        return false
      }
      index += 1
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false
    }
  }
  return true
}

describe('shell runs', () => {
  const rows = [
    { id: 's1', parent_session_id: '', title: 'One', message_count: 0, updated_at: 2, status: 'idle' as const },
    { id: 's2', parent_session_id: '', title: 'Two', message_count: 0, updated_at: 1, status: 'idle' as const },
  ]
  const chunk = (runId: string, text: string, seq = 1, sessionId = 's1') =>
    frame('shell_output', { run_id: runId, session_id: sessionId, chunk: text }, seq, sessionId)
  const end = (runId: string, extra: Record<string, unknown> = {}, seq = 9, sessionId = 's1') =>
    frame('shell_output', { run_id: runId, session_id: sessionId, done: true, exit_code: 0, ...extra }, seq, sessionId)
  const snapshot = (sessionID: string) =>
    frame(
      'session_snapshot',
      { session_id: sessionID, messages: [], has_more: false, files: [], busy: false, queued: [] },
      1,
      sessionID,
    )

  it('follows a run from its start to its end', () => {
    const store = createAppStore(memoryStorage())
    store.startShellRun('r1', 's1', 'go test ./...')
    store.applyFrame(chunk('r1', 'ok  parser\n'))
    store.applyFrame(chunk('r1', 'ok  lexer\n', 2))
    expect(shellRunFor(store.get(), 's1')).toEqual({
      runId: 'r1',
      sessionId: 's1',
      command: 'go test ./...',
      output: 'ok  parser\nok  lexer\n',
    })
    expect(shellRunFor(store.get(), 's2')).toBeNull()
    expect(shellRunFor(store.get(), null)).toBeNull()
    store.applyFrame(end('r1'))
    expect(store.get().shellRuns).toEqual({})
    expect(store.get().notices).toEqual([])
  })

  it('keeps output that beat the start, and names the command when it lands', () => {
    const store = createAppStore(memoryStorage())
    store.applyFrame(chunk('r1', 'early\n'))
    store.startShellRun('r1', 's1', 'ls')
    expect(shellRunFor(store.get(), 's1')).toMatchObject({ command: 'ls', output: 'early\n' })
  })

  // A frame carries no command, so the tab names one only when it started
  // the run itself: a run another tab started shows no command line.
  it('shows a run another tab started without a command', () => {
    const store = createAppStore(memoryStorage())
    store.applyFrame(chunk('r9', 'out\n'))
    expect(shellRunFor(store.get(), 's1')).toEqual({ runId: 'r9', sessionId: 's1', command: '', output: 'out\n' })
  })

  it('holds the last 256 KiB of a long run', () => {
    const store = createAppStore(memoryStorage())
    store.startShellRun('r1', 's1', 'yes')
    store.applyFrame(chunk('r1', 'a'.repeat(maxShellOutput)))
    store.applyFrame(chunk('r1', 'tail', 2))
    const output = shellRunFor(store.get(), 's1')?.output ?? ''
    expect(output.length).toBe(maxShellOutput)
    expect(output.endsWith('tail')).toBe(true)
  })

  // The cut is a UTF-16 index, so the last 256 KiB can start between the two
  // halves of a surrogate pair; a lone half would render as a replacement
  // character.
  it('trims a long run without splitting a surrogate pair', () => {
    const store = createAppStore(memoryStorage())
    store.startShellRun('r1', 's1', 'yes')
    const head = 'x'.repeat(maxShellOutput - 1)
    const body = `😀${'z'.repeat(maxShellOutput - 1)}`
    store.applyFrame(chunk('r1', head))
    store.applyFrame(chunk('r1', body, 2))
    const output = shellRunFor(store.get(), 's1')?.output ?? ''
    // A trailing slice would keep the low half at the cut.
    expect(wellFormed((head + body).slice(-maxShellOutput))).toBe(false)
    expect(wellFormed(output)).toBe(true)
    expect(output.length).toBe(maxShellOutput - 1)
    expect(output.startsWith('z')).toBe(true)
    expect(output.endsWith('z')).toBe(true)
  })

  // The cut is a text index as well, so without a line to align to it can
  // land inside an escape sequence and show its bytes as text. The window
  // starts at the next line instead, as a terminal's own scrollback would.
  it('trims a long run at a line, never inside an escape sequence', () => {
    const store = createAppStore(memoryStorage())
    store.startShellRun('r1', 's1', 'printf')
    const head = 'a'.repeat(5)
    const tail = '\x1b[31mred\nok\n'
    // s + b = maxShellOutput + 1, so the cut lands one unit into the escape
    // and a bare slice would begin with its bytes: "[31mred".
    const body = 'b'.repeat(maxShellOutput - tail.length + 1)
    const text = head + tail + body
    expect(text.length).toBe(maxShellOutput + 6)
    expect(text.slice(-maxShellOutput).startsWith('[31mred')).toBe(true)
    store.applyFrame(chunk('r1', text))
    expect(shellRunFor(store.get(), 's1')?.output).toBe(`ok\n${body}`)
  })

  // A command can print one line longer than the window, with its only
  // newline at the far end: searching the whole held output for one to
  // align to would drop everything the card is showing. The search is
  // bounded to 4 KiB, so the raw cut keeps the tail.
  it('keeps the raw cut when no line follows within 4 KiB of it', () => {
    const store = createAppStore(memoryStorage())
    store.startShellRun('r1', 's1', 'cat one-line')
    store.applyFrame(chunk('r1', `${'a'.repeat(maxShellOutput + 512 * 1024)}\n`))
    const output = shellRunFor(store.get(), 's1')?.output ?? ''
    expect(output.length).toBe(maxShellOutput)
    expect(output.startsWith('a')).toBe(true)
    expect(output.endsWith('a\n')).toBe(true)
  })

  // The line search is exactly 4 KiB: a newline 4096 units past the cut
  // starts the window after it, one at 4097 is too far and the raw cut
  // stands.
  it('aligns the cut to a line only within 4 KiB', () => {
    const before = 'a'.repeat(maxShellOutput)
    const aligned = createAppStore(memoryStorage())
    aligned.startShellRun('r1', 's1', 'seq')
    aligned.applyFrame(chunk('r1', `${before}\n${'b'.repeat(maxShellOutput - 1 - 4096)}`))
    const kept = shellRunFor(aligned.get(), 's1')?.output ?? ''
    expect(kept.startsWith('b')).toBe(true)
    expect(kept.length).toBe(maxShellOutput - 4097)

    const raw = createAppStore(memoryStorage())
    raw.startShellRun('r1', 's1', 'seq')
    raw.applyFrame(chunk('r1', `${before}\n${'b'.repeat(maxShellOutput - 1 - 4097)}`))
    const cut = shellRunFor(raw.get(), 's1')?.output ?? ''
    expect(cut.startsWith('a')).toBe(true)
    expect(cut.length).toBe(maxShellOutput)
  })

  it('reports a command that could not start', () => {
    const store = createAppStore(memoryStorage())
    store.startShellRun('r1', 's1', 'nope')
    store.applyFrame(end('r1', { exit_code: -1, error: 'The command could not run. The terminal log has the details.' }))
    expect(store.takeNotices('shell_failed')).toEqual([
      { kind: 'shell_failed', sessionId: 's1', error: 'The command could not run. The terminal log has the details.' },
    ])
  })

  // The POST answer travels its own way, and the end frame can beat it to the
  // tab. A start that lands after the end must not reopen the card (Ruling
  // M5), and neither may a chunk that strays in behind the end frame.
  it('ignores a start, or a chunk, that lands after the run ended', () => {
    const ended = createAppStore(memoryStorage())
    ended.applyFrame(end('r1'))
    ended.startShellRun('r1', 's1', 'ls')
    expect(ended.get().shellRuns).toEqual({})

    const late = createAppStore(memoryStorage())
    late.startShellRun('r1', 's1', 'ls')
    late.applyFrame(chunk('r1', 'done\n'))
    late.applyFrame(end('r1'))
    late.applyFrame(chunk('r1', 'straggler\n', 2))
    expect(late.get().shellRuns).toEqual({})
  })

  // The ended ids are a memory, not a history: the last 32 are enough to
  // cover a start answer that a slow network delayed, and the window keeps
  // them from growing with every command of the session.
  it('remembers the last 32 ended run ids', () => {
    const store = createAppStore(memoryStorage())
    for (let index = 0; index < maxEndedShellRuns; index += 1) {
      store.applyFrame(end(`r${index}`))
    }
    store.startShellRun('r0', 's1', 'old')
    expect(store.get().shellRuns).toEqual({})
    store.applyFrame(end(`r${maxEndedShellRuns}`))
    store.startShellRun('r0', 's1', 'forgotten')
    expect(shellRunFor(store.get(), 's1')?.runId).toBe('r0')
    expect(store.get().endedShellRuns).toHaveLength(maxEndedShellRuns)
  })

  // A snapshot is the gateway's answer to a fresh subscribe, and the gateway
  // does not replay a run it streamed before it: whatever the tab held for
  // that session is stale.
  it('drops the live runs of the session a snapshot opens', () => {
    const store = createAppStore(memoryStorage())
    store.set({ sessions: rows })
    store.startShellRun('r1', 's1', 'go test')
    store.startShellRun('r2', 's2', 'ls')
    store.applyFrame(snapshot('s1'))
    expect(Object.keys(store.get().shellRuns)).toEqual(['r2'])
  })

  it('drops the live runs of a session that is gone', () => {
    const store = createAppStore(memoryStorage())
    store.set({ sessions: rows })
    store.startShellRun('r1', 's1', 'go test')
    store.startShellRun('r2', 's2', 'ls')
    store.forgetSession('s1')
    expect(Object.keys(store.get().shellRuns)).toEqual(['r2'])
  })

  it('answers the newest live run of a session', () => {
    const store = createAppStore(memoryStorage())
    store.startShellRun('r1', 's1', 'one')
    store.startShellRun('r2', 's1', 'two')
    expect(shellRunFor(store.get(), 's1')?.runId).toBe('r2')
    store.applyFrame(chunk('r1', 'x'))
    expect(shellRunFor(store.get(), 's1')?.runId).toBe('r2')
  })

  // The selector is what keeps a chunk of another session from re-rendering
  // the card: the object of a session whose run did not move stays the same.
  it('hands back the same run of a session another session\u2019s chunk left alone', () => {
    const store = createAppStore(memoryStorage())
    store.startShellRun('r1', 's1', 'go test')
    store.startShellRun('r2', 's2', 'ls')
    const before = shellRunFor(store.get(), 's1')
    store.applyFrame(chunk('r2', 'out\n', 1, 's2'))
    expect(shellRunFor(store.get(), 's1')).toBe(before)
  })
})

describe('the panel state', () => {
  it('keeps the run list from the bootstrap and from every run frame', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top], [agentRunOf(child.id)]))
    expect(store.get().agentRuns.map((run) => run.session_id)).toEqual([child.id])
    store.applyFrame(runFrame([]))
    expect(store.get().agentRuns).toEqual([])
    store.applyFrame(runFrame([agentRunOf('a2$$tc-2'), agentRunOf('team-m-1', 'teammate')]))
    expect(store.get().agentRuns.map((run) => run.kind)).toEqual(['subagent', 'teammate'])
  })

  it('keeps the team from the bootstrap and from every team frame', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    expect(store.get().team).toEqual(emptyTeam)
    const team = { team_id: 't', members: [], tasks: [{ id: 'k', revision: 1, subject: 'Ship', status: 'pending' }] }
    store.applyFrame(frame('team_state', teamStateSchema.parse(team), 8))
    expect(store.get().team.tasks.map((task) => task.subject)).toEqual(['Ship'])
    store.applyBootstrap(bootstrapSchema.parse({ ...bootstrapPayload([top]), team }))
    expect(store.get().team.team_id).toBe('t')
  })

  it("gives a watched child's error its own home", () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.watchChild(child.id)
    store.applyFrame(frame('web_error', { session_id: 's1', code: 'prompt_failed', error: 'the open one' }, 6))
    store.applyFrame(frame('web_error', { session_id: child.id, code: 'prompt_failed', error: 'the child' }, 7))
    expect(store.get().error?.error).toBe('the open one')
    expect(store.get().childErrors[child.id]?.error).toBe('the child')
    expect(store.get().failures[child.id]).toBe(1)
  })

  it('keeps the newest child errors only', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    for (let index = 0; index <= maxChildErrors; index += 1) {
      store.applyFrame(frame('web_error', { session_id: `m${index}$$tc`, code: 'prompt_failed', error: 'x' }, 6))
    }
    const kept = Object.keys(store.get().childErrors)
    expect(kept).toHaveLength(maxChildErrors)
    expect(kept).not.toContain('m0$$tc')
    expect(kept).toContain(`m${maxChildErrors}$$tc`)
  })

  it('forgets a deleted child’s error', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    store.applyFrame(frame('web_error', { session_id: child.id, code: 'prompt_failed', error: 'x' }, 6))
    store.forgetSession(child.id)
    expect(store.get().childErrors).toEqual({})
  })

  it('moves the systems and config revisions on their frames', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    const before = store.get()
    store.applyFrame(frame('lsp_event', { type: 'updated', payload: {} }, 9))
    store.applyFrame(frame('mcp_event', { type: 'updated', payload: {} }, 10))
    expect(store.get().systemsRevision).toBe(before.systemsRevision + 2)
    store.applyFrame(frame('config_stale', { type: 'updated', payload: { changed: ['/repo/crushrc'] } }, 11))
    expect(store.get().configStale).toBe(true)
    store.applyFrame(frame('config_changed', { type: 'updated', payload: {} }, 12))
    expect(store.get().configStale).toBe(false)
    expect(store.get().configRevision).toBe(before.configRevision + 1)
  })

  // Ruling R15: every bootstrap reports the gateway's staleness, so a frame
  // missed while the tab was disconnected is never lost.
  it('takes the config staleness from each bootstrap', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrapPayload([top]))
    expect(store.get().configStale).toBe(false)
    store.applyBootstrap({ ...bootstrapPayload([top]), config_stale: true })
    expect(store.get().configStale).toBe(true)
    store.applyBootstrap({ ...bootstrapPayload([top]), config_stale: false })
    expect(store.get().configStale).toBe(false)
  })
})
