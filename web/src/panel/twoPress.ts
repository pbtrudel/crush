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
  state: Exclude<TwoPressState, 'idle'>
  // attempt names the action this phase belongs to, so an answer only
  // settles the press that asked for it.
  attempt: number
  // settled marks an action that answered "took": the row's own frame clears
  // the phase next, and twoPressFailMs covers a frame that never comes.
  settled: boolean
}

const noPhases: ReadonlyMap<string, Phase> = new Map()

function without(phases: ReadonlyMap<string, Phase>, key: string): ReadonlyMap<string, Phase> {
  if (!phases.has(key)) {
    return phases
  }
  const next = new Map(phases)
  next.delete(key)
  return next
}

// waiting is how long a phase lasts on its own, or null while it waits for
// something else: a pending stop waits for its request, and that request's
// own deadline bounds it.
function waiting(phase: Phase): number | null {
  if (phase.state === 'armed') {
    return twoPressMs
  }
  return phase.state === 'failed' || phase.settled ? twoPressFailMs : null
}

// useTwoPress is DSH's two-press stop (ui-jobs JobsSection at the pin) with
// the one change the panel needs: one arm for the whole section, keyed by
// row, so arming a row disarms any other -- but a row whose stop is already
// in flight stays pending until its request answers, even while another row
// is armed (Ruling R22). The arm runs out after twoPressMs; a refusal keeps
// the failed hint for twoPressFailMs, and a success waits that long for the
// row's frame before the stop is offered again (Rulings R20, R21).
// stoppable is the set of rows that can still act: a row that leaves it (a
// teammate that stops running, a job that settles) is disarmed.
export function useTwoPress(stoppable: ReadonlySet<string>): TwoPress {
  const [phases, setPhases] = useState(noPhases)
  const attempts = useRef(0)
  const timers = useRef(new Map<string, number>())

  // The disarm is its own effect: the set changes on every team frame, and a
  // timer restarted with it would never run out (Ruling R21).
  useEffect(() => {
    setPhases((current) => {
      const gone = [...current.keys()].filter((key) => !stoppable.has(key))
      return gone.reduce(without, current)
    })
  }, [stoppable])

  // One timer per row, started when its phase first needs one and cleared
  // when the phase goes -- never restarted by a frame that leaves the phase
  // alone (Ruling R21).
  useEffect(() => {
    for (const [key, timer] of timers.current) {
      const phase = phases.get(key)
      if (phase !== undefined && waiting(phase) !== null) {
        continue
      }
      window.clearTimeout(timer)
      timers.current.delete(key)
    }
    for (const [key, phase] of phases) {
      if (timers.current.has(key)) {
        continue
      }
      const wait = waiting(phase)
      if (wait === null) {
        continue
      }
      timers.current.set(
        key,
        window.setTimeout(() => {
          timers.current.delete(key)
          setPhases((current) => without(current, key))
        }, wait),
      )
    }
  })

  // No timer outlives the section that owns it.
  useEffect(
    () => () => {
      for (const timer of timers.current.values()) {
        window.clearTimeout(timer)
      }
      timers.current.clear()
    },
    [],
  )

  const stateOf = useCallback((key: string): TwoPressState => phases.get(key)?.state ?? 'idle', [phases])

  const press = useCallback(
    (key: string, action: () => Promise<boolean>) => {
      const phase = phases.get(key)
      if (phase?.state === 'pending') {
        return
      }
      if (phase?.state !== 'armed') {
        // One arm for the section: the other arms and hints go, but a stop
        // already in flight keeps its row pending (Ruling R22).
        setPhases((current) => {
          const next = new Map(
            [...current].filter(([other, entry]) => other === key || entry.state === 'pending'),
          )
          next.set(key, { state: 'armed', attempt: attempts.current, settled: false })
          return next
        })
        return
      }
      attempts.current += 1
      const attempt = attempts.current
      setPhases((current) => new Map(current).set(key, { state: 'pending', attempt, settled: false }))
      const answer = (took: boolean) => {
        setPhases((current) => {
          const entry = current.get(key)
          if (entry?.state !== 'pending' || entry.attempt !== attempt) {
            return current
          }
          return new Map(current).set(key, {
            state: took ? 'pending' : 'failed',
            attempt,
            settled: took,
          })
        })
      }
      action().then(answer, () => answer(false))
    },
    [phases],
  )
  return { stateOf, press }
}
