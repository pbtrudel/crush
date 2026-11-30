import { useMemo, useRef, useState } from 'react'

import type { WebError } from '../api/wire'
import { callNotOnScreen, useConversationReveal } from '../conversation/reveal'
import { useFocusLeave } from '../interactions/focus'
import { useStore } from '../store/store'
import { landInPanel } from './control'
import Fold, { foldLimit, foldable, type FoldProps } from './Fold'
import {
  callOf,
  runElapsed,
  runProgress,
  runState,
  runStatusText,
  subagentRows,
  useNow,
  type RunRow,
} from './runs'
import type { PanelSectionDef, PanelSectionProps } from './sections'
import styles from './SessionPanel.module.css'

function useRows({ panel }: PanelSectionProps): RunRow[] {
  const runs = useStore(panel.store, (state) => state.agentRuns)
  return useMemo(() => subagentRows(runs, panel.sessionId), [panel.sessionId, runs])
}

function SubagentsProgress(props: PanelSectionProps) {
  const progress = runProgress(useRows(props))
  return progress === '' ? null : <span>{progress}</span>
}

function SubagentsBody(props: PanelSectionProps) {
  const { panel, dismiss, headingId } = props
  const rows = useRows(props)
  const childErrors = useStore(panel.store, (state) => state.childErrors)
  const now = useNow(rows.some((row) => runState(row.run) === 'running'))
  const reveal = useConversationReveal()
  const [unfolded, setUnfolded] = useState(false)
  // The roster draws no section without rows (isEmpty below), so the body
  // always has one.
  const folds = foldable(rows.length)
  const shown = folds && !unfolded ? rows.slice(0, foldLimit) : rows
  const show = (row: RunRow) => {
    const call = callOf(row.run.session_id)
    if (call === null || reveal === null || !reveal.reveal(call.messageId, call.callId)) {
      panel.toasts.push('info', callNotOnScreen)
      return
    }
    dismiss()
  }
  return (
    <>
      <ul className={styles.list}>
        {shown.map((row) => (
          <li key={row.run.session_id}>
            <RunLine
              row={row}
              headingId={headingId}
              now={now}
              error={childErrors[row.run.session_id] ?? null}
              onShow={
                row.depth === 0 && callOf(row.run.session_id) !== null && reveal !== null ? () => show(row) : null
              }
            />
          </li>
        ))}
      </ul>
      {folds ? (
        <FoldRow
          headingId={headingId}
          expanded={unfolded}
          hidden={rows.length - foldLimit}
          onToggle={() => setUnfolded((value) => !value)}
        />
      ) : null}
    </>
  )
}

// FoldRow wraps the shared Fold so the fold row's own hand-back can name
// the section's heading: Fold stays generic for the sections Tasks 8 and 9
// add. A fold row that goes with the focus inside it hands the keyboard to
// that heading (Rulings R6b, M27).
function FoldRow({ headingId, ...fold }: { headingId: string } & FoldProps) {
  const node = useRef<HTMLDivElement>(null)
  useFocusLeave(node, (held) => {
    if (held) {
      queueMicrotask(() => landInPanel(headingId))
    }
  })
  return (
    <div ref={node}>
      <Fold {...fold} />
    </div>
  )
}

interface RunLineProps {
  row: RunRow
  headingId: string
  now: number
  error: WebError | null
  onShow: (() => void) | null
}

function RunLine({ row, headingId, now, error, onShow }: RunLineProps) {
  const node = useRef<HTMLDivElement>(null)
  // A run that leaves the registry takes its row with it, and the focus
  // goes with it in Chrome without a blur: the section's heading takes the
  // keyboard when the row goes with the focus inside (Rulings R6b, M27).
  useFocusLeave(node, (held) => {
    if (held) {
      queueMicrotask(() => landInPanel(headingId))
    }
  })
  const state = runState(row.run)
  const name = row.run.name === '' ? 'Subagent' : row.run.name
  const elapsed = runElapsed(row.run, now)
  const body = (
    <>
      <span data-row-part="icon" aria-hidden="true">
        <span className={styles.dot} data-state={state} />
      </span>
      <span data-row-part="lines">
        <span data-row-part="content">{name}</span>
        <span data-row-part="detail" data-tone={error === null ? undefined : 'error'}>
          {error === null ? runStatusText[state] : `Failed: ${error.error}`}
        </span>
      </span>
    </>
  )
  return (
    <div ref={node} data-session-panel-row="" data-depth={row.depth}>
      {onShow === null ? (
        <div data-row-part="body">{body}</div>
      ) : (
        <button type="button" data-row-part="body" aria-label={`Show ${name} in the conversation`} onClick={onShow}>
          {body}
        </button>
      )}
      {elapsed === null ? null : <span data-row-part="trailing">{elapsed}</span>}
    </div>
  )
}

export const subagentsSection: PanelSectionDef = {
  id: 'subagents',
  title: 'Subagents',
  Body: SubagentsBody,
  Progress: SubagentsProgress,
  isEmpty: (state, sessionId) => subagentRows(state.agentRuns, sessionId).length === 0,
}
