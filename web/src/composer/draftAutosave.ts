import type { Draft } from './draft'
import { saveDraft } from './drafts'

// draftSaveDelay is the idle window an edit waits before it is written.
// Typing keeps restarting it, so a fast typist costs one write, not one
// per keystroke.
export const draftSaveDelay = 250

export interface DraftAutosave {
  // schedule holds the latest draft and restarts the idle window.
  schedule(draft: Draft): void
  // flush writes a waiting draft now.
  flush(): void
  // setSession flushes the old session before it adopts the new one.
  setSession(sessionId: string | null): void
  // dispose flushes, removes the unload listeners and stops scheduling.
  dispose(): void
}

export interface DraftAutosaveOptions {
  delay?: number
  // target carries pagehide and beforeunload: window in the browser, or a
  // test's stand-in.
  target?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null
}

// createDraftAutosave owns the debounce for one composer's session. It is
// created in an effect, and its dispose is the effect's cleanup, so
// StrictMode's second mount starts with no timer from the first.
export function createDraftAutosave(
  storage: Storage,
  sessionId: string | null,
  options: DraftAutosaveOptions = {},
): DraftAutosave {
  const delay = options.delay ?? draftSaveDelay
  const target =
    options.target === undefined ? (typeof window === 'undefined' ? null : window) : options.target
  let current = sessionId
  let timer: ReturnType<typeof setTimeout> | null = null
  let pending: Draft | null = null
  let disposed = false

  const flush = (): void => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    if (pending === null) {
      return
    }
    const draft = pending
    pending = null
    saveDraft(storage, current, draft)
  }

  target?.addEventListener('pagehide', flush)
  target?.addEventListener('beforeunload', flush)

  return {
    schedule(draft: Draft): void {
      if (disposed) {
        return
      }
      pending = draft
      if (timer !== null) {
        clearTimeout(timer)
      }
      timer = setTimeout(flush, delay)
    },
    flush,
    setSession(next: string | null): void {
      if (disposed || next === current) {
        return
      }
      flush()
      current = next
    },
    dispose(): void {
      if (disposed) {
        return
      }
      disposed = true
      flush()
      target?.removeEventListener('pagehide', flush)
      target?.removeEventListener('beforeunload', flush)
    },
  }
}
