import { useCallback, useEffect, useRef, useState } from 'react'

import { menuClosed, menuReduce, type MenuEvent, type MenuState } from './menu'
import type { TriggerHit, TriggerSource } from './types'

function sameHit(a: TriggerHit | null, b: TriggerHit | null): boolean {
  return a !== null && b !== null && a.trigger === b.trigger && a.start === b.start && a.query === b.query
}

// Dismissed is the token a closed menu refuses to reopen. The trigger and
// its start are enough: typing more into the token, or moving the caret
// inside it, keeps the same identity, while a new trigger at another start
// (after a blank) is a new intent.
interface Dismissed {
  trigger: TriggerHit['trigger']
  start: number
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

  const remember = useCallback((hit: TriggerHit | null) => {
    dismissed.current = hit === null ? null : { trigger: hit.trigger, start: hit.start }
  }, [])

  const apply = useCallback(
    (event: MenuEvent) => {
      const previous = current.current
      const next = menuReduce(previous, event)
      if (next !== previous) {
        if (!next.open) {
          abort()
          // A menu that closed because its answers left nothing to show is
          // a dismissal too: its token must not refetch on the next caret
          // move or keystroke.
          if (previous.open && (event.type === 'settled' || event.type === 'failed')) {
            remember(previous.hit)
          }
        }
        current.current = next
        setState(next)
      }
      return next
    },
    [abort, remember],
  )

  // An unmount cancels the open request. StrictMode's first mount aborts
  // nothing, because no request can start without an edit.
  useEffect(() => () => abort(), [abort])

  const onHit = useCallback(
    (hit: TriggerHit | null) => {
      const previous = current.current
      if (hit === null) {
        remember(null)
        apply({ type: 'close' })
        return
      }
      const blocked = dismissed.current
      if (blocked !== null) {
        if (blocked.trigger === hit.trigger && blocked.start === hit.start) {
          return
        }
        remember(null)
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
    [abort, apply, remember],
  )

  return {
    state,
    stateRef: current,
    onHit,
    move: useCallback((dir: 1 | -1) => apply({ type: 'move', dir }), [apply]),
    hover: useCallback((source: string, index: number) => apply({ type: 'hover', source, index }), [apply]),
    close: useCallback(() => apply({ type: 'close' }), [apply]),
    // dismiss is the Escape path: it also remembers the token, so a caret
    // move or more typing in the same token cannot bring the menu back.
    dismiss: useCallback(() => {
      remember(current.current.hit)
      apply({ type: 'close' })
    }, [apply, remember]),
  }
}
