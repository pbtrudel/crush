import { useContext } from 'react'

import { ToolEnvironmentContext } from '../tools/environment'
import { firstLine } from '../tools/input'
import { formatDuration } from './format'
import styles from './MessageView.module.css'

export interface ReasoningProps {
  thinking: string
  startedAt: number
  finishedAt: number
  streaming: boolean
}

// Reasoning is the model's thinking: a one-line preview that opens to the
// whole text. It is never Markdown, because it is not written for people.
export default function Reasoning({ thinking, startedAt, finishedAt, streaming }: ReasoningProps) {
  // The click runs before the details element toggles, so the log is
  // unpinned before the reasoning grows.
  const { readerExpand } = useContext(ToolEnvironmentContext)
  // A part that carries its own finish is done thinking, whatever the turn
  // around it is still doing. A start and a finish in the same second are
  // still a finish: the span reads as under a second, never as Thinking.
  const finished = finishedAt > 0
  const span = finishedAt - startedAt
  const label = finished
    ? startedAt > 0
      ? `Thought for ${span < 1 ? '<1s' : formatDuration(span)}`
      : 'Reasoning'
    : streaming
      ? 'Thinking…'
      : 'Reasoning'
  return (
    <details className={styles.reasoning}>
      <summary className={styles.reasoningSummary} onClick={readerExpand}>
        <span className={styles.reasoningLabel}>{label}</span>
        <span className={styles.reasoningPreview}>{firstLine(thinking, 120)}</span>
      </summary>
      <div className={styles.reasoningBody}>{thinking}</div>
    </details>
  )
}
