import { firstLine } from '../tools/input'
import styles from './Composer.module.css'

export interface QueueStripProps {
  queued: string[]
  onClear(): void
}

// QueueStrip lists the prompts waiting behind the running turn, in run
// order. The agent can only clear the whole queue, so that is the one
// action offered.
export default function QueueStrip({ queued, onClear }: QueueStripProps) {
  if (queued.length === 0) {
    return null
  }
  return (
    <section className={styles.queue} aria-label="Queued prompts">
      <p className={styles.queueTitle}>
        {queued.length === 1 ? '1 prompt queued' : `${queued.length} prompts queued`}
      </p>
      <ol className={styles.queueList}>
        {queued.map((text, index) => (
          <li key={index}>{firstLine(text, 120)}</li>
        ))}
      </ol>
      <button type="button" className={styles.link} onClick={onClear}>
        Clear queue
      </button>
    </section>
  )
}
