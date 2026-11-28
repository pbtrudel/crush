import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'

import styles from './Composer.module.css'

type HandoffAction = 'code' | 'code_yolo'

export interface PlanHandoffProps {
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
// pending rather than confirming it.
export default function PlanHandoff({ onHandoff, onKeepPlanning }: PlanHandoffProps) {
  const [pending, setPending] = useState(false)
  // pendingRef is the guard a second click reads before the render that
  // marks the buttons aria-disabled has committed.
  const pendingRef = useRef(false)
  // mounted keeps a late answer from writing into a card that went away.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const settle = useCallback(() => {
    pendingRef.current = false
    if (mounted.current) {
      setPending(false)
    }
  }, [])

  const handoff = useCallback(
    (action: HandoffAction) => {
      if (pendingRef.current) {
        return
      }
      pendingRef.current = true
      setPending(true)
      const request = Promise.resolve(onHandoff(action))
      void request.catch(() => undefined).finally(settle)
    },
    [onHandoff, settle],
  )

  const keepPlanning = useCallback(() => {
    if (pendingRef.current) {
      return
    }
    onKeepPlanning()
  }, [onKeepPlanning])

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) {
      return
    }
    // The key is the card's even while a handoff is in flight: it must not
    // reach the composer and close a card underneath, and it must not hide
    // this one under a request whose failure would leave it hidden.
    event.preventDefault()
    keepPlanning()
  }

  return (
    <section className={styles.cardAbove} aria-label="Plan ready" onKeyDown={onKeyDown}>
      <p className={styles.answerQuestion}>The plan is ready.</p>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.send}
          aria-disabled={pending || undefined}
          aria-busy={pending}
          onClick={() => handoff('code')}
        >
          Start coding
        </button>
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
          onClick={keepPlanning}
        >
          Keep planning
        </button>
      </div>
    </section>
  )
}
