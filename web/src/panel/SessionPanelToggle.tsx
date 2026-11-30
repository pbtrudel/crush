import { useStore } from '../store/store'
import { panelId, useSessionPanel, type SessionPanelServices } from './control'
import styles from './SessionPanelToggle.module.css'
import { presentationOf } from './visibility'

// SessionPanelToggle shows or hides the session panel from the
// conversation header. While the panel is hidden its name carries the
// count of the session's running subagents, the way DSH's dot does.
export default function SessionPanelToggle() {
  const panel = useSessionPanel()
  return panel === null ? null : <Toggle panel={panel} />
}

function Toggle({ panel }: { panel: SessionPanelServices }) {
  // What is on screen, not what the preference says: a docked panel with
  // nothing to show is drawn hidden, so it is not expanded (Ruling R17).
  const shown = useStore(panel.visibility, (view) => {
    const presentation = presentationOf(view, panel.sessionId)
    return presentation === 'overlay' || (presentation === 'docked' && view.content)
  })
  const running = useStore(
    panel.store,
    (state) =>
      state.agentRuns.filter((run) => run.status === 'running' && run.parent_session_id === panel.sessionId).length,
  )
  const counted = !shown && running > 0
  const label = counted
    ? `Session panel, ${running} ${running === 1 ? 'subagent' : 'subagents'} running`
    : 'Session panel'
  return (
    <button
      type="button"
      className={styles.toggle}
      data-session-panel-toggle=""
      aria-label={label}
      aria-expanded={shown}
      aria-controls={shown ? panelId : undefined}
      title={shown ? 'Hide the session panel' : 'Show the session panel'}
      onClick={() => panel.visibility.toggle(panel.sessionId)}
    >
      <span aria-hidden="true">☰</span>
      {counted ? <span className={styles.running} aria-hidden="true" /> : null}
    </button>
  )
}
