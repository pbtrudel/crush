import { useMemo, useState } from 'react'

import type { WebError } from '../api/wire'
import { useConversationReveal } from '../conversation/reveal'
import { useStore } from '../store/store'
import Fold, { foldLimit, foldable } from './Fold'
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
  const { panel, dismiss } = props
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
      panel.toasts.push('info', 'That call is not on screen. Load the earlier messages first.')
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
        <Fold expanded={unfolded} hidden={rows.length - foldLimit} onToggle={() => setUnfolded((value) => !value)} />
      ) : null}
    </>
  )
}

interface RunLineProps {
  row: RunRow
  now: number
  error: WebError | null
  onShow: (() => void) | null
}

function RunLine({ row, now, error, onShow }: RunLineProps) {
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
    <div data-session-panel-row="" data-depth={row.depth}>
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
