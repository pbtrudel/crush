import styles from './Composer.module.css'

export interface GoalStripProps {
  reply: string
  onStatus(): void
  onClear(): void
  onHide(): void
}

// GoalStrip is the last answer of /goal, with the two follow-ups the TUI's
// palette offers. The terminal owns the goal; this strip only shows what
// it said.
export default function GoalStrip({ reply, onStatus, onClear, onHide }: GoalStripProps) {
  return (
    <section className={styles.goal} aria-label="Goal">
      <p className={styles.goalText}>{reply}</p>
      <button type="button" className={styles.link} aria-label="Goal status" onClick={onStatus}>
        Status
      </button>
      <button type="button" className={styles.link} aria-label="Clear the goal" onClick={onClear}>
        Clear
      </button>
      <button type="button" className={styles.link} aria-label="Hide the goal" onClick={onHide}>
        Hide
      </button>
    </section>
  )
}
