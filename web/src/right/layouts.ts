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

// createRightLayouts is the side panel's store: every session's layout,
// read from storage once and written back on every change. A write reads
// storage again and replaces only the changed session, so a second tab of
// the app keeps its own sessions (R13; the same session edited in both
// keeps the last writer). A changed session moves to the end, so the cap
// drops the least recently changed.
export function createRightLayouts(storage: Storage): RightLayouts {
  const store = createStore<RightLayoutsState>({ bySession: readLayouts(storage) })
  return {
    ...store,
    layoutFor: (sessionId) => layoutOf(store.get(), sessionId),
    update: (sessionId, change) => {
      const current = layoutOf(store.get(), sessionId)
      const next = change(current)
      if (next === current) {
        return
      }
      // What is stored now is the truth: a second tab may have written
      // since this one read. Only the changed session is replaced, and the
      // store takes the merged value so its own readers see the tab's
      // siblings too.
      const bySession: Record<string, DockLayout> = { ...readLayouts(storage) }
      delete bySession[sessionId]
      bySession[sessionId] = next
      const keys = Object.keys(bySession)
      for (const old of keys.slice(0, Math.max(0, keys.length - maxSavedLayouts))) {
        delete bySession[old]
      }
      store.set({ bySession })
      writeLayouts(storage, bySession)
    },
    prune: (liveIds) => {
      // A list with no session says nothing about which sessions still
      // exist, so it prunes nothing (the M3 draft rule).
      if (liveIds.length === 0) {
        return
      }
      const live = new Set(liveIds)
      const current = store.get().bySession
      // What is stored now may hold a session a second tab wrote since
      // this one read, so both are pruned: a live session of the other tab
      // is not this tab's to drop.
      const merged: Record<string, DockLayout> = { ...current, ...readLayouts(storage) }
      const kept = Object.fromEntries(Object.entries(merged).filter(([sessionId]) => live.has(sessionId)))
      const keptKeys = Object.keys(kept)
      if (keptKeys.length === Object.keys(current).length && keptKeys.every((id) => current[id] !== undefined)) {
        // Nothing this tab held is gone; a session only storage knows waits
        // for the next write.
        return
      }
      store.set({ bySession: kept })
      writeLayouts(storage, kept)
    },
  }
}
