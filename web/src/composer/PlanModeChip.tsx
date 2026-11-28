import { useCallback } from 'react'

import styles from './Picker.module.css'
import { usePending } from './usePending'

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
  const { pending, start, finish } = usePending()

  const toggle = useCallback(() => {
    if (!start()) {
      return
    }
    const request = Promise.resolve(onToggle(mode === 'plan' ? 'code' : 'plan'))
    void request.catch(() => undefined).finally(finish)
  }, [finish, mode, onToggle, start])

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
