import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'

import { isAtEnd } from './scroll'

// followEnd is a reading surface's grip on its end: whether the view follows
// new content, and the way back when the reader scrolled away. The log and
// the agent viewer share it, so a subagent's transcript follows its agent
// exactly as the chat follows its session.
export interface FollowEnd {
  // pinned is whether the view follows the end. It is a ref because the
  // layout effect reads it, and a state would lag one render behind the
  // scroll.
  pinned: RefObject<boolean>
  // away is whether the view left the end, which is what Back to bottom
  // answers.
  away: boolean
  // setPinned follows the end or leaves it, and tells the reader.
  setPinned(value: boolean): void
  // trackScroll records where the reader is; onScroll runs after, with the
  // element, for a surface that keeps its own books.
  trackScroll(onScroll?: (element: HTMLElement) => void): void
  // jumpToEnd returns to the end and follows it again.
  jumpToEnd(): void
}

export function useFollowEnd(element: RefObject<HTMLElement | null>): FollowEnd {
  const pinned = useRef(true)
  const [away, setAway] = useState(false)

  const setPinned = useCallback((value: boolean) => {
    pinned.current = value
    setAway(!value)
  }, [])

  // Every commit: a pinned view sits at its end, whatever grew. The reader
  // who scrolled up has pinned false and is left where they are.
  useLayoutEffect(() => {
    const target = element.current
    if (target === null || !pinned.current) {
      return
    }
    target.scrollTop = target.scrollHeight
  })

  // A streamed delta lands in a row's own memoised view, which does not
  // re-render the surface: the layout effect above cannot see it grow. The
  // observer reads the mutation before the browser paints, so a pinned view
  // follows a child-only tick too.
  useEffect(() => {
    const target = element.current
    if (target === null) {
      return
    }
    const observer = new MutationObserver(() => {
      if (pinned.current) {
        target.scrollTop = target.scrollHeight
      }
    })
    observer.observe(target, { characterData: true, childList: true, subtree: true })
    return () => observer.disconnect()
  }, [element])

  const trackScroll = useCallback(
    (onScroll?: (element: HTMLElement) => void) => {
      const target = element.current
      if (target === null) {
        return
      }
      setPinned(isAtEnd(target))
      onScroll?.(target)
    },
    [element, setPinned],
  )

  const jumpToEnd = useCallback(() => {
    const target = element.current
    if (target === null) {
      return
    }
    // The button goes away once the view is back at the end; take the focus
    // first, so it lands on the surface instead of the body.
    target.focus({ preventScroll: true })
    setPinned(true)
    target.scrollTop = target.scrollHeight
  }, [element, setPinned])

  // The grip is stable while the reader stays put: the tool environment
  // rebuilds its value when a prop changes, and one of its props is set
  // from this.
  return useMemo(
    () => ({ pinned, away, setPinned, trackScroll, jumpToEnd }),
    [away, jumpToEnd, pinned, setPinned, trackScroll],
  )
}
