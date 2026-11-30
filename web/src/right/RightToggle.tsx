import { useRightPanel } from './control'
import styles from './RightToggle.module.css'

// RightToggle opens and closes the side panel from the conversation
// header. Unlike DSH's expand button it stays while the panel shows, so
// the focus always has a home when the panel goes.
export default function RightToggle() {
  const control = useRightPanel()
  if (control === null) {
    return null
  }
  return (
    <button
      type="button"
      className={styles.toggle}
      data-right-toggle=""
      aria-label="Side panel"
      aria-expanded={control.isOpen}
      aria-controls={control.isOpen ? 'crush-right' : undefined}
      title={control.isOpen ? 'Hide the side panel' : 'Show the side panel'}
      onClick={control.toggle}
    >
      <span aria-hidden="true">◨</span>
    </button>
  )
}
