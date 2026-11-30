import { useCallback, useEffect, useRef, useState } from 'react'

// twoPressMs is how long an armed control waits for its confirming press.
export const twoPressMs = 3000

export type TwoPressState = 'idle' | 'armed' | 'pending'

// useTwoPress is DSH's two-press stop: the first press arms, a second one
// within twoPressMs runs the action, and the arm runs out on its own. The
// timer belongs to the effect of the armed state, so a StrictMode remount
// or an unmount clears it.
export function useTwoPress(): { state: TwoPressState; press(action: () => Promise<void>): void } {
  const [state, setState] = useState<TwoPressState>('idle')
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  useEffect(() => {
    if (state !== 'armed') {
      return
    }
    const timer = window.setTimeout(() => setState('idle'), twoPressMs)
    return () => window.clearTimeout(timer)
  }, [state])
  const press = useCallback(
    (action: () => Promise<void>) => {
      if (state === 'idle') {
        setState('armed')
        return
      }
      if (state !== 'armed') {
        return
      }
      setState('pending')
      void action().finally(() => {
        if (live.current) {
          setState('idle')
        }
      })
    },
    [state],
  )
  return { state, press }
}
