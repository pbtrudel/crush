import { useCallback, useRef, useState } from 'react'

import { menuClosed, menuReduce, type MenuEvent, type MenuState } from './menu'
import type { TriggerHit, TriggerSource } from './types'

function sameHit(a: TriggerHit | null, b: TriggerHit | null): boolean {
  return a !== null && b !== null && a.trigger === b.trigger && a.start === b.start && a.query === b.query
}

// useTriggerMenu runs the reducer for one composer and fetches each open
// group. The reducer's own generation drops an answer that arrives after
// the query moved on, so no request needs cancelling. Every member a
// registration may depend on is stable across renders: the returned object
// is new each time, but onHit, move, hover, close and stateRef are not.
export function useTriggerMenu(sources: readonly TriggerSource[]) {
  const [state, setState] = useState<MenuState>(menuClosed)
  const current = useRef(state)
  const sourcesRef = useRef(sources)
  sourcesRef.current = sources

  const apply = useCallback((event: MenuEvent) => {
    const next = menuReduce(current.current, event)
    if (next !== current.current) {
      current.current = next
      setState(next)
    }
    return next
  }, [])

  const onHit = useCallback(
    (hit: TriggerHit | null) => {
      const previous = current.current
      if (hit === null) {
        apply({ type: 'close' })
        return
      }
      if (previous.open && sameHit(previous.hit, hit)) {
        return
      }
      const matching = sourcesRef.current.filter((source) => source.trigger === hit.trigger)
      if (matching.length === 0) {
        apply({ type: 'close' })
        return
      }
      const reopen = !previous.open || previous.hit?.trigger !== hit.trigger || previous.hit.start !== hit.start
      const next = apply(
        reopen
          ? { type: 'open', hit, sources: matching.map((source) => ({ name: source.name, title: source.title })) }
          : { type: 'refine', hit },
      )
      for (const source of matching) {
        source
          .fetch(hit.query)
          .then((items) => apply({ type: 'settled', generation: next.generation, source: source.name, items }))
          .catch(() => apply({ type: 'failed', generation: next.generation, source: source.name }))
      }
    },
    [apply],
  )

  return {
    state,
    stateRef: current,
    onHit,
    move: useCallback((dir: 1 | -1) => apply({ type: 'move', dir }), [apply]),
    hover: useCallback((source: string, index: number) => apply({ type: 'hover', source, index }), [apply]),
    close: useCallback(() => apply({ type: 'close' }), [apply]),
  }
}
