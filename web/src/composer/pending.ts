// Pending is the one per-session guard a prompt, a command run or the
// log's retry holds while it is in flight. The composer and the retry row
// share an instance, so a retry can never race a prompt or a run for the
// same session, and a double click takes the guard once.
export interface Pending {
  // hold takes the session's guard, or answers false when something is
  // already in flight for it.
  hold(sessionId: string | null): boolean
  // release lets the session's guard go. Releasing a guard nobody holds is
  // harmless, so a cleanup path can call it without a flag.
  release(sessionId: string | null): void
  // busy reports a request in flight for the session. It is read on every
  // key and click, so it never lags a render.
  busy(sessionId: string | null): boolean
  // subscribe listens for a guard taken or let go, so a view can render
  // the busy state the live checks already honour.
  subscribe(listener: () => void): () => void
}

export function createPending(): Pending {
  const held = new Set<string | null>()
  const listeners = new Set<() => void>()
  const emit = () => {
    for (const listener of listeners) {
      listener()
    }
  }
  return {
    hold: (sessionId) => {
      if (held.has(sessionId)) {
        return false
      }
      held.add(sessionId)
      emit()
      return true
    },
    release: (sessionId) => {
      if (!held.delete(sessionId)) {
        return
      }
      emit()
    },
    busy: (sessionId) => held.has(sessionId),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
