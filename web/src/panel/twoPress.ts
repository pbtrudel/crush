import { useCallback, useEffect, useRef, useState } from 'react'

// twoPressMs is how long an armed row waits for its confirming press.
export const twoPressMs = 3000

// twoPressFailMs is how long a row shows what its second press did: a
// refusal that failed, or a stop that went through but whose frame never
// marked the row stopped.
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
  // attempt names the action this phase belongs to, so an answer only
  // settles the press that asked for it.
  attempt: number
  // settled marks an action that answered "took": the row's own frame clears
  // the phase next, and twoPressFailMs covers a frame that never comes.
  settled: boolean
}

// useTwoPress is DSH's two-press stop (ui-jobs JobsSection at the pin): one
// arm for the whole section, keyed by row, so arming a row disarms any
// other. The arm runs out after twoPressMs. A pending stop lasts until its
// own request answers -- fetchWithin's deadline bounds it -- and only then
// does the row show what happened: a refusal keeps the failed hint for
// twoPressFailMs, and a success waits that long for the row's frame before
// offering the stop again (Rulings R20, R21). stoppable is the set of rows
// that can still act: a row that leaves it (a teammate that stops running, a
// job that settles) is disarmed.
export function useTwoPress(stoppable: ReadonlySet<string>): TwoPress {
  const [phase, setPhase] = useState<Phase | undefined>(undefined)
  const attempts = useRef(0)

  // The disarm is its own effect: the set changes on every team frame, and a
  // timer restarted with it would never run out (Ruling R21).
  useEffect(() => {
    if (phase !== undefined && !stoppable.has(phase.key)) {
      setPhase(undefined)
    }
  }, [phase, stoppable])

  // The timers read the phase alone. An armed row waits twoPressMs for its
  // confirming press; a pending one waits for its request and nothing else;
  // a failed one, or one that took but has no frame yet, keeps the row's
  // answer for twoPressFailMs.
  useEffect(() => {
    if (phase === undefined || (phase.state === 'pending' && !phase.settled)) {
      return
    }
    const timer = window.setTimeout(
      () => setPhase(undefined),
      phase.state === 'armed' ? twoPressMs : twoPressFailMs,
    )
    return () => window.clearTimeout(timer)
  }, [phase])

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
        setPhase({ key, state: 'armed', attempt: attempts.current, settled: false })
        return
      }
      attempts.current += 1
      const attempt = attempts.current
      setPhase({ key, state: 'pending', attempt, settled: false })
      const answer = (took: boolean) => {
        setPhase((current) =>
          current?.key === key && current.state === 'pending' && current.attempt === attempt
            ? { key, state: took ? 'pending' : 'failed', attempt, settled: took }
            : current,
        )
      }
      action().then(answer, () => answer(false))
    },
    [phase],
  )
  return { stateOf, press }
}
