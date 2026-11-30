import { useCallback, useEffect, useState } from 'react'

// twoPressMs is how long an armed row waits for its confirming press.
export const twoPressMs = 3000

// twoPressFailMs is how long a row shows that its second press did not take
// (DSH's kill.failed hint).
export const twoPressFailMs = 4000

export type TwoPressState = 'idle' | 'armed' | 'pending' | 'failed'

export interface TwoPress {
  // stateOf answers a row's own phase: every other row is idle.
  stateOf(key: string): TwoPressState
  // press arms the row, or runs the action when the row is the armed one.
  // The action answers whether it took: a refusal shows the failed hint for
  // a moment, and a rejection counts as one. A row whose action is still
  // pending ignores the press, so a stop cannot be asked for twice.
  press(key: string, action: () => Promise<boolean>): void
}

interface Phase {
  key: string
  state: Exclude<TwoPressState, 'idle'>
}

// useTwoPress is DSH's two-press stop (ui-jobs JobsSection at the pin): one
// arm for the whole section, keyed by row, so arming a row disarms any
// other. The arm runs out after twoPressMs, and the row then shows what its
// second press did: a stop that is still pending or one that failed keeps
// its phase for twoPressFailMs. DSH waits for the row's own frame to end a
// pending one; ours also comes back on its own, so a member the team frame
// never marks stopped can be tried again (Ruling R20). stoppable is the set
// of rows that can still act: a row that leaves it (a teammate that stops
// running, a job that settles) is disarmed.
export function useTwoPress(stoppable: ReadonlySet<string>): TwoPress {
  const [phase, setPhase] = useState<Phase | undefined>(undefined)

  useEffect(() => {
    if (phase === undefined) {
      return
    }
    if (!stoppable.has(phase.key)) {
      setPhase(undefined)
      return
    }
    const timer = window.setTimeout(
      () => setPhase(undefined),
      phase.state === 'armed' ? twoPressMs : twoPressFailMs,
    )
    return () => window.clearTimeout(timer)
  }, [phase, stoppable])

  const stateOf = useCallback(
    (key: string): TwoPressState => (phase !== undefined && phase.key === key ? phase.state : 'idle'),
    [phase],
  )

  const press = useCallback(
    (key: string, action: () => Promise<boolean>) => {
      if (phase?.key === key && phase.state === 'pending') {
        return
      }
      if (phase?.key !== key || phase.state !== 'armed') {
        setPhase({ key, state: 'armed' })
        return
      }
      setPhase({ key, state: 'pending' })
      const settle = (took: boolean) => {
        setPhase((current) =>
          current?.key === key && current.state === 'pending' && !took ? { key, state: 'failed' } : current,
        )
      }
      action().then(settle, () => settle(false))
    },
    [phase],
  )
  return { stateOf, press }
}
