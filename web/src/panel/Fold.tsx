import { useRef } from 'react'

import { useFocusLeave } from '../interactions/focus'
import { landInPanel } from './control'

// foldLimit is how many rows a list shows before its fold row.
export const foldLimit = 5

// foldable reports a list long enough to fold: the fold row takes a row
// itself, so folding holds back two rows or more (DSH).
export function foldable(count: number): boolean {
  return count > foldLimit + 1
}

export interface FoldProps {
  expanded: boolean
  hidden: number
  onToggle(): void
  // headingId is the section's h2. The fold row goes when the list no
  // longer folds, and one that goes with the focus inside it hands the
  // keyboard there (Rulings R6b, M27).
  headingId?: string
}

// Fold is a list's last row: it shows the rows held back or folds them
// again, in the quieter type of the counts.
export default function Fold({ expanded, hidden, onToggle, headingId }: FoldProps) {
  const node = useRef<HTMLDivElement>(null)
  useFocusLeave(node, (held) => {
    if (held && headingId !== undefined) {
      queueMicrotask(() => landInPanel(headingId))
    }
  })
  return (
    <div ref={node} data-session-panel-row="fold">
      <button type="button" data-row-part="body" aria-expanded={expanded} onClick={onToggle}>
        <span data-row-part="icon" aria-hidden="true">
          {expanded ? '▴' : '▾'}
        </span>
        <span data-row-part="content">{expanded ? 'Show less' : `Show ${hidden} more`}</span>
      </button>
    </div>
  )
}
