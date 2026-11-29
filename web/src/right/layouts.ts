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
// read from storage once and written back on every change. A changed
// session moves to the end, so the cap drops the least recently changed.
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
      const bySession = { ...store.get().bySession }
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
      const kept = Object.fromEntries(Object.entries(current).filter(([sessionId]) => live.has(sessionId)))
      if (Object.keys(kept).length === Object.keys(current).length) {
        return
      }
      store.set({ bySession: kept })
      writeLayouts(storage, kept)
    },
  }
}
