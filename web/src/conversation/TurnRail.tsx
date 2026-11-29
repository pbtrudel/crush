import { clsx } from 'clsx'
import { memo } from 'react'

import type { TurnMark } from './turns'
import styles from './TurnRail.module.css'

export interface TurnRailProps {
  marks: TurnMark[]
  active: number | null
  onJump(mark: TurnMark): void
}

// TurnRail is the column of turn marks beside the log. Each mark is a real
// button named by its turn and prompt, so the rail is a keyboard way
// through a long session too; the prompt's first line is its title, so a
// pointer hover shows it without a positioned popover.
function TurnRail({ marks, active, onJump }: TurnRailProps) {
  if (marks.length < 2) {
    return null
  }
  return (
    <nav className={styles.rail} aria-label="Turns">
      <ol className={styles.marks}>
        {marks.map((mark) => (
          <li key={mark.row} className={styles.item}>
            <button
              type="button"
              className={clsx(styles.mark, mark.turn === active && styles.active)}
              aria-label={`Turn ${mark.turn}: ${mark.preview}`}
              aria-current={mark.turn === active ? 'true' : undefined}
              title={mark.preview}
              onClick={() => onJump(mark)}
            />
          </li>
        ))}
      </ol>
    </nav>
  )
}

// The marks change only when the loaded log does, and the jump callback is
// stable; a streamed token re-renders the log, not the rail.
export default memo(TurnRail)
