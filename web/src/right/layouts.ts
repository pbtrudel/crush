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
  // unsaved lists the sessions whose last write storage refused: their
  // value lives in this page only until a later write carries it. A
  // successful write clears it, so a value this page saved long ago is
  // never re-asserted over a newer one the other tab wrote (R13).
  const unsaved = new Set<string>()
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
      store.set({ bySession: memory })
      // The write starts from what is stored now, so a session the other
      // tab wrote since this one read survives; this session changes, and
      // the ones an earlier refused write left behind go with it.
      const written = replaceNewest(readLayouts(storage), sessionId, next)
      for (const pending of unsaved) {
        const layout = memory[pending]
        if (layout !== undefined) {
          // A retried session goes last, so the cap counts it newest and
          // cannot evict the very value the write is trying to save.
          delete written[pending]
          written[pending] = layout
        }
      }
      if (writeLayouts(storage, capped(written))) {
        unsaved.clear()
      } else {
        unsaved.add(sessionId)
      }
    },
    prune: (liveIds) => {
      // A list with no session says nothing about which sessions still
      // exist, so it prunes nothing (the M3 draft rule).
      if (liveIds.length === 0) {
        return
      }
      const live = new Set(liveIds)
      // A session that is gone cannot be retried: the prune is the news
      // that it will never come back.
      for (const pending of [...unsaved]) {
        if (!live.has(pending)) {
          unsaved.delete(pending)
        }
      }
      const current = store.get().bySession
      const memory = keepLive(current, live)
      const raw = readLayouts(storage)
      const stored = keepLive(raw, live)
      if (memory !== current) {
        store.set({ bySession: memory })
      }
      // A prune with nothing to say writes nothing: a session only the
      // other tab knows survives, and a value this page saved already
      // stays as stored, so a newer one the other tab wrote wins.
      if (stored === raw && unsaved.size === 0) {
        return
      }
      let written = stored
      for (const pending of unsaved) {
        const layout = current[pending]
        if (layout === undefined) {
          continue
        }
        if (written === stored) {
          written = { ...stored }
        }
        // A retried session goes last, so the cap counts it newest and
        // cannot evict the very value the write is trying to save.
        delete written[pending]
        written[pending] = layout
      }
      // Two tabs' sessions together can pass the cap; the newest win.
      if (writeLayouts(storage, capped(written))) {
        unsaved.clear()
      }
    },
  }
}
