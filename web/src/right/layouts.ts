import { createStore, type Store } from '../store/store'
import { initialLayout, type DockLayout } from './dock'
import { maxSavedLayouts, readLayouts, writeLayouts } from './persist'

export interface RightLayoutsState {
  bySession: Record<string, DockLayout>
}

export interface RightLayouts extends Store<RightLayoutsState> {
  layoutFor(sessionId: string): DockLayout
  update(sessionId: string, change: (layout: DockLayout) => DockLayout): void
  prune(liveIds: readonly string[]): void
}

// fallback is the one default every session without a layout reads, so a
// selector that answers it keeps its identity.
const fallback = initialLayout()

export function layoutOf(state: RightLayoutsState, sessionId: string): DockLayout {
  return state.bySession[sessionId] ?? fallback
}

// capped answers bySession without the oldest sessions past
// maxSavedLayouts, and the same object when it is under the cap.
function capped(bySession: Record<string, DockLayout>): Record<string, DockLayout> {
  const keys = Object.keys(bySession)
  const extra = keys.length - maxSavedLayouts
  if (extra <= 0) {
    return bySession
  }
  const out: Record<string, DockLayout> = { ...bySession }
  for (const old of keys.slice(0, extra)) {
    delete out[old]
  }
  return out
}

// replaceNewest answers bySession with one session replaced, moved to the
// end so the cap drops the least recently changed. The other sessions keep
// their identity.
function replaceNewest(
  bySession: Record<string, DockLayout>,
  sessionId: string,
  layout: DockLayout,
): Record<string, DockLayout> {
  const out: Record<string, DockLayout> = { ...bySession }
  delete out[sessionId]
  out[sessionId] = layout
  return capped(out)
}

// keepLive answers bySession without the sessions that are gone, and the
// same object when every one of them is live.
function keepLive(bySession: Record<string, DockLayout>, live: ReadonlySet<string>): Record<string, DockLayout> {
  if (Object.keys(bySession).every((sessionId) => live.has(sessionId))) {
    return bySession
  }
  return Object.fromEntries(Object.entries(bySession).filter(([sessionId]) => live.has(sessionId)))
}

// createRightLayouts is the side panel's store: every session's layout,
// read from storage once and written back on every change. The page's map
// is the truth for what it renders; only a write merges storage, so a
// second tab of the app keeps its own sessions and a storage that refuses
// writes or reads costs the page nothing (R13; the same session edited in
// both keeps the last writer).
export function createRightLayouts(storage: Storage): RightLayouts {
  const store = createStore<RightLayoutsState>({ bySession: readLayouts(storage) })
  // changed lists the sessions this page has written. Its value, not a
  // stored one, is what a merge keeps for them.
  const changed = new Set<string>()
  return {
    ...store,
    layoutFor: (sessionId) => layoutOf(store.get(), sessionId),
    update: (sessionId, change) => {
      const current = layoutOf(store.get(), sessionId)
      const next = change(current)
      if (next === current) {
        return
      }
      // The change replaces its one session and leaves the others as they
      // are, so nothing else re-renders even when storage is refusing.
      const memory = replaceNewest(store.get().bySession, sessionId, next)
      changed.add(sessionId)
      store.set({ bySession: memory })
      // The write starts from what is stored now, so a session the other
      // tab wrote since this one read survives; only this session changes.
      writeLayouts(storage, replaceNewest(readLayouts(storage), sessionId, next))
    },
    prune: (liveIds) => {
      // A list with no session says nothing about which sessions still
      // exist, so it prunes nothing (the M3 draft rule).
      if (liveIds.length === 0) {
        return
      }
      const live = new Set(liveIds)
      const current = store.get().bySession
      const memory = keepLive(current, live)
      // The write starts from storage, so a session only the other tab
      // knows survives; a session this page changed keeps this page's value,
      // which also retries a write storage refused earlier.
      const stored = readLayouts(storage)
      let written: Record<string, DockLayout> = stored
      for (const [sessionId, layout] of Object.entries(current)) {
        if (!changed.has(sessionId)) {
          continue
        }
        if (written === stored) {
          written = { ...stored }
        }
        written[sessionId] = layout
      }
      // Two tabs' sessions together can pass the cap; the newest win.
      written = capped(keepLive(written, live))
      if (memory !== current) {
        store.set({ bySession: memory })
      }
      if (written !== stored) {
        writeLayouts(storage, written)
      }
    },
  }
}
