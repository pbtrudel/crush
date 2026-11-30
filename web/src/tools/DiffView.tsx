import { clsx } from 'clsx'
import { useMemo } from 'react'

import { thousands } from './clip'
import { clipDiffLines, type DiffLine } from './diff'
import { useReveal } from './reveal'
import styles from './DiffView.module.css'

export interface DiffViewProps {
  lines: DiffLine[]
  // revealKey names this diff in the environment's revealed set, so "Show
  // all" survives the row unmounting. Without one the diff keeps the state
  // itself.
  revealKey?: string
  // whole draws every line it is given, with no clip and no height cap:
  // the review tab is the reader's own pane, and it bounds the lines
  // itself.
  whole?: boolean
  // wrap breaks long lines instead of scrolling them sideways.
  wrap?: boolean
}

// The mark and the spoken word carry a change, so a diff still reads when
// the colour is missing: colour is never the only signal.
const marks: Record<DiffLine['kind'], string> = { hunk: '', marker: '', add: '+', del: '−', context: ' ' }
const spoken: Record<DiffLine['kind'], string> = {
  hunk: '',
  marker: '',
  add: 'Added: ',
  del: 'Removed: ',
  context: '',
}

// DiffView draws a diff, one row per line with both line numbers. A long
// diff is clipped the way a long result is, so one huge file cannot stall
// the log; a reader that bounds the lines itself asks for them whole.
export default function DiffView({ lines, revealKey, whole = false, wrap = false }: DiffViewProps) {
  const { all, reveal } = useReveal(revealKey)
  const shown = useMemo(
    () => (all || whole ? { rows: lines, clipped: false, byChars: false } : clipDiffLines(lines)),
    [all, whole, lines],
  )
  if (lines.length === 0) {
    return <p className={styles.empty}>No changes</p>
  }
  const chars = shown.byChars ? lines.reduce((total, line) => total + line.text.length, 0) : 0
  return (
    <div className={clsx(styles.view, whole && styles.wholeView)}>
      {/* A long diff scrolls inside its own cap, so the region is in the
          tab order: a scrollable region that cannot take the focus is a
          WCAG 2.1.1 failure (axe's scrollable-region-focusable). */}
      <pre
        className={clsx(styles.diff, whole && styles.whole, wrap && styles.wrapped)}
        role="group"
        tabIndex={0}
        aria-label="Diff"
        data-wrap={wrap ? 'true' : undefined}
      >
        {shown.rows.map((line, index) => (
          <span key={index} className={clsx(styles.line, styles[line.kind])} data-kind={line.kind}>
            <span className={styles.number} aria-hidden="true">
              {line.oldNumber ?? ''}
            </span>
            <span className={styles.number} aria-hidden="true">
              {line.newNumber ?? ''}
            </span>
            <span className={styles.mark} aria-hidden="true">
              {marks[line.kind]}
            </span>
            <span className={styles.spoken}>{spoken[line.kind]}</span>
            <span className={styles.text}>{line.text}</span>
          </span>
        ))}
      </pre>
      {shown.clipped ? (
        <button type="button" className={styles.more} onClick={reveal}>
          {shown.byChars ? `Show all (${thousands(chars)} K characters)` : `Show all ${lines.length} lines`}
        </button>
      ) : null}
    </div>
  )
}
