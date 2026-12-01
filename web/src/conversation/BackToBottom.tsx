import styles from './BackToBottom.module.css'

export interface BackToBottomProps {
  onClick(): void
}

// BackToBottom is the way back to a reading surface's end. The log and the
// agent viewer both draw it, and each places it on its own surface through
// the data-back-to-bottom hook.
export default function BackToBottom({ onClick }: BackToBottomProps) {
  return (
    <button type="button" className={styles.toEnd} data-back-to-bottom="" onClick={onClick}>
      Back to bottom
    </button>
  )
}
