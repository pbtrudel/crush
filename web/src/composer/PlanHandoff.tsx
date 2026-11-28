import { useCallback, useEffect, useId, type KeyboardEvent } from 'react'

import styles from './Composer.module.css'
import { usePending } from './usePending'

type HandoffAction = 'code' | 'code_yolo'

export interface PlanHandoffProps {
  // permissionMode is the mode the tab holds now. Start coding turns any
  // mode but Ask off, so the card says what it will turn off under the
  // button; a mode frame moves the note.
  permissionMode?: string
  // keepPlanningRef receives the guarded keep-planning action, so the
  // composer's editor Escape takes the same in-flight guard as the card's
  // own Escape. A caller without one (a unit test) renders the card alone.
  keepPlanningRef?: { current: (() => void) | null }
  // onHandoff asks the terminal to confirm the ready plan. It answers the
  // request when there is one, so the card can hold a second press while it
  // is in flight; a plain call still works.
  onHandoff(action: HandoffAction): void | Promise<unknown>
  onKeepPlanning(): void
}

// PlanHandoff is the terminal's ready-plan confirmation, in the browser: the
// TUI's Start coding, Code with YOLO and keep-planning choices. A handoff in
// flight holds every button with aria-disabled, so a double click hands off
// once; a refusal is the caller's toast, and the card stays where it was.
// Escape collapses the card like the TUI's does, which keeps the plan
// pending rather than confirming it. The TUI's third choice, asking for
// changes, is the composer itself in M3: typing a revision there starts the
// run whose settlement shows the card again.
export default function PlanHandoff({
  permissionMode,
  keepPlanningRef,
  onHandoff,
  onKeepPlanning,
}: PlanHandoffProps) {
  const { pending, holds, start, finish } = usePending()
  const hintId = useId()
  const hint =
    permissionMode === 'yolo'
      ? 'Turns auto-approve off.'
      : permissionMode === 'sysadmin'
        ? 'Leaves sysadmin.'
        : null

  const handoff = useCallback(
    (action: HandoffAction) => {
      if (!start()) {
        return
      }
      const request = Promise.resolve(onHandoff(action))
      void request.catch(() => undefined).finally(finish)
    },
    [finish, onHandoff, start],
  )

  // keep is the card's guarded keep-planning action: the button, the card's
  // Escape and the composer's editor Escape all take it, so none of them can
  // hide the card under a handoff whose failure would leave it hidden.
  const keep = useCallback(() => {
    if (holds()) {
      return
    }
    onKeepPlanning()
  }, [holds, onKeepPlanning])
  useEffect(() => {
    const slot = keepPlanningRef
    if (slot === undefined) {
      return
    }
    slot.current = keep
    return () => {
      slot.current = null
    }
  }, [keep, keepPlanningRef])

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) {
      return
    }
    // The key is the card's even while a handoff is in flight: it must not
    // reach the composer and close a card underneath, and it must not hide
    // this one under a request whose failure would leave it hidden.
    event.preventDefault()
    keep()
  }

  return (
    <section className={styles.cardAbove} aria-label="Plan ready" onKeyDown={onKeyDown}>
      <p className={styles.answerQuestion}>The plan is ready.</p>
      <div className={styles.actions}>
        <div className={styles.handoffChoice}>
          <button
            type="button"
            className={styles.send}
            aria-disabled={pending || undefined}
            aria-busy={pending}
            aria-describedby={hint !== null ? hintId : undefined}
            onClick={() => handoff('code')}
          >
            Start coding
          </button>
          {hint !== null ? (
            <span id={hintId} className={styles.fieldHint}>
              {hint}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          className={styles.stop}
          aria-disabled={pending || undefined}
          aria-busy={pending}
          onClick={() => handoff('code_yolo')}
        >
          Start coding with auto-approve
        </button>
        <button
          type="button"
          className={styles.link}
          aria-disabled={pending || undefined}
          onClick={keep}
        >
          Keep planning
        </button>
      </div>
    </section>
  )
}
