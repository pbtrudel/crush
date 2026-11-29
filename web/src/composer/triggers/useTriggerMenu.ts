import { useCallback, useEffect, useRef, useState } from 'react'

import { menuClosed, menuReduce, type MenuEvent, type MenuState } from './menu'
import type { TriggerHit, TriggerSource } from './types'

function sameHit(a: TriggerHit | null, b: TriggerHit | null): boolean {
  return a !== null && b !== null && a.trigger === b.trigger && a.start === b.start && a.query === b.query
}

// Dismissed is what a closed menu refuses to reopen. Escape shuts the whole
// token; a failure shuts the exact query it failed on (a selection update
// is quiet, a new character asks again); an all-empty answer shuts that
// query and every extension of it, so only a shorter query (backspace)
// searches again.
type Dismissed =
  | { mode: 'token'; trigger: TriggerHit['trigger']; start: number }
  | { mode: 'failed'; trigger: TriggerHit['trigger']; start: number; query: string }
  | { mode: 'empty'; trigger: TriggerHit['trigger']; start: number; query: string }

function stillDismissed(dismissed: Dismissed, hit: TriggerHit, changed: boolean): boolean {
  if (dismissed.trigger !== hit.trigger || dismissed.start !== hit.start) {
    return false
  }
  // A selection update is not a new search: a caret move inside the token
  // stays quiet, however the caret-derived query changed.
  if (!changed) {
    return true
  }
  switch (dismissed.mode) {
    case 'token':
      return true
    case 'failed':
      return hit.query === dismissed.query
    case 'empty':
      return hit.query.startsWith(dismissed.query)
  }
}

// useTriggerMenu runs the reducer for one composer and fetches each open
// group. Every member a registration may depend on is stable across
// renders: the returned object is new each time, but onHit, move, hover,
// close, dismiss and stateRef are not. An answer is only applied while its
// generation is open; aborting the request as well keeps a slow source
// from doing work for a menu nobody is looking at.
export function useTriggerMenu(sources: readonly TriggerSource[]) {
  const [state, setState] = useState<MenuState>(menuClosed)
  const current = useRef(state)
  const sourcesRef = useRef(sources)
  sourcesRef.current = sources
  const dismissed = useRef<Dismissed | null>(null)
  const request = useRef<AbortController | null>(null)

  const abort = useCallback(() => {
    request.current?.abort()
    request.current = null
  }, [])

  const forget = useCallback(() => {
    dismissed.current = null
  }, [])

  const apply = useCallback(
    (event: MenuEvent) => {
      const previous = current.current
      const next = menuReduce(previous, event)
      if (next !== previous) {
        if (!next.open) {
          abort()
          // A menu that closed because its answers left nothing to show is
          // a dismissal too. The trigger, start and query are remembered,
          // so a selection update cannot churn the source; the mode
          // decides whether a changed query is a retry. An empty query
          // latches nothing: every query starts with it, so it would shut
          // the token for good.
          if (previous.open && previous.hit !== null) {
            const { trigger, start, query } = previous.hit
            if (event.type === 'failed') {
              dismissed.current = { mode: 'failed', trigger, start, query }
            } else if (event.type === 'settled' && query !== '') {
              dismissed.current = { mode: 'empty', trigger, start, query }
            }
          }
        }
        current.current = next
        setState(next)
      }
      return next
    },
    [abort],
  )

  // An unmount cancels the open request. StrictMode's first mount aborts
  // nothing, because no request can start without an edit.
  useEffect(() => () => abort(), [abort])

  const onHit = useCallback(
    (hit: TriggerHit | null, changed: boolean) => {
      const previous = current.current
      if (hit === null) {
        forget()
        apply({ type: 'close' })
        return
      }
      const blocked = dismissed.current
      if (blocked !== null) {
        if (stillDismissed(blocked, hit, changed)) {
          return
        }
        forget()
      }
      if (previous.open && sameHit(previous.hit, hit)) {
        return
      }
      const matching = sourcesRef.current.filter((source) => source.trigger === hit.trigger)
      if (matching.length === 0) {
        apply({ type: 'close' })
        return
      }
      abort()
      const controller = new AbortController()
      request.current = controller
      const reopen = !previous.open || previous.hit?.trigger !== hit.trigger || previous.hit.start !== hit.start
      const next = apply(
        reopen
          ? { type: 'open', hit, sources: matching.map((source) => ({ name: source.name, title: source.title })) }
          : { type: 'refine', hit },
      )
      for (const source of matching) {
        // The fetch is called from a promise so a source that throws
        // synchronously becomes a failed group instead of escaping the
        // editor's update listener.
        void Promise.resolve()
          .then(() => source.fetch(hit.query, controller.signal))
          .then((items) => apply({ type: 'settled', generation: next.generation, source: source.name, items }))
          .catch(() => apply({ type: 'failed', generation: next.generation, source: source.name }))
      }
    },
    [abort, apply, forget],
  )

  return {
    state,
    stateRef: current,
    onHit,
    move: useCallback((dir: 1 | -1) => apply({ type: 'move', dir }), [apply]),
    hover: useCallback((source: string, index: number) => apply({ type: 'hover', source, index }), [apply]),
    close: useCallback(() => apply({ type: 'close' }), [apply]),
    // dismiss is the Escape path: it shuts the whole token, so a caret
    // move or more typing in the same token cannot bring the menu back.
    dismiss: useCallback(() => {
      const hit = current.current.hit
      dismissed.current = hit === null ? null : { mode: 'token', trigger: hit.trigger, start: hit.start }
      apply({ type: 'close' })
    }, [apply]),
  }
}
