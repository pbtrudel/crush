import { useCallback, useEffect, useRef, useState } from 'react'

import styles from './Picker.module.css'

export interface PlanModeChipProps {
  mode: 'plan' | 'code'
  // onToggle asks the terminal for the other mode. It answers the request
  // when there is one, so the chip can hold a second press while it is in
  // flight; a plain call still works.
  onToggle(next: 'plan' | 'code'): void | Promise<unknown>
}

// PlanModeChip asks the terminal for the other mode. The pressed state is
// the terminal's reported mode, never a guess: the route only accepts the
// request, the terminal may refuse while it is busy, and input_mode_changed
// is what moves the chip.
export default function PlanModeChip({ mode, onToggle }: PlanModeChipProps) {
  const [pending, setPending] = useState(false)
  // pendingRef is the guard a second press reads before the render that
  // marks the chip aria-disabled has committed.
  const pendingRef = useRef(false)
  // mounted keeps a late answer from writing into a chip that went away.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const toggle = useCallback(() => {
    if (pendingRef.current) {
      return
    }
    pendingRef.current = true
    setPending(true)
    const request = Promise.resolve(onToggle(mode === 'plan' ? 'code' : 'plan'))
    void request
      .catch(() => undefined)
      .finally(() => {
        pendingRef.current = false
        if (mounted.current) {
          setPending(false)
        }
      })
  }, [mode, onToggle])

  // The picker scope is what declares the trigger inks, the pressed mix
  // included: without it the pressed colour would fall back to the card's.
  return (
    <div className={styles.picker}>
      <button
        type="button"
        className={styles.trigger}
        aria-pressed={mode === 'plan'}
        aria-disabled={pending || undefined}
        aria-busy={pending}
        onClick={toggle}
      >
        Plan mode
      </button>
    </div>
  )
}
