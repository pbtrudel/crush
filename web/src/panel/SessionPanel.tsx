import { useId, useLayoutEffect, useRef } from 'react'

import { land, useFocusLeave } from '../interactions/focus'
import { useStore } from '../store/store'
import { panelToggle, type SessionPanelServices } from './control'
import { panelSections, type PanelSectionDef } from './sections'
import styles from './SessionPanel.module.css'
import { useJobs, type JobsView } from './useJobs'

// sessionPanelMarker is the budget check's marker for this lazy chunk.
export const sessionPanelMarker = 'crush-lazy:session-panel'

export interface SessionPanelProps {
  panel: SessionPanelServices
  dismiss(): void
  presentation: 'docked' | 'overlay'
  // onContent tells the host whether any section has something to show.
  onContent?(has: boolean): void
  // sections replaces the roster in a test.
  sections?: readonly PanelSectionDef[]
}

// SessionPanel draws the roster's sections that have something to show,
// in order, each under its own heading; an empty section draws nothing,
// as in DSH (Rulings R6, R6a). With every section empty a docked panel
// draws nothing and an overlay one line. The panel reads the job list
// once for every section, while it shows and a section asks for it.
export default function SessionPanel({
  panel,
  dismiss,
  presentation,
  onContent,
  sections = panelSections,
}: SessionPanelProps) {
  const jobs = useJobs(
    panel.api,
    panel.sessionId,
    sections.some((section) => section.readsJobs === true),
  )
  // The selector answers a string, so the panel renders again only when
  // the set of sections on screen changes.
  const shownIds = useStore(panel.store, (state) =>
    sections
      .filter((section) => !section.isEmpty(state, panel.sessionId, jobs))
      .map((section) => section.id)
      .join('\n'),
  )
  const ids = shownIds.split('\n')
  const shown = sections.filter((section) => ids.includes(section.id))
  const has = shown.length > 0
  useLayoutEffect(() => onContent?.(has), [has, onContent])
  if (!has) {
    return presentation === 'overlay' ? (
      <p className={styles.note} data-marker={sessionPanelMarker}>
        Nothing is running in this session.
      </p>
    ) : null
  }
  return (
    <div data-marker={sessionPanelMarker}>
      {shown.map((section) => (
        <PanelSection key={section.id} section={section} panel={panel} dismiss={dismiss} jobs={jobs} />
      ))}
    </div>
  )
}

interface SectionProps {
  section: PanelSectionDef
  panel: SessionPanelServices
  dismiss(): void
  jobs: JobsView
}

function PanelSection({ section, panel, dismiss, jobs }: SectionProps) {
  const headingId = useId()
  const node = useRef<HTMLElement>(null)
  // A section that empties goes with the focus inside it: the toggle
  // takes it (Ruling R6b).
  useFocusLeave(node, (held) => {
    if (held) {
      queueMicrotask(() => land(panelToggle()))
    }
  })
  const { Body, Progress } = section
  const props = { panel, headingId, dismiss, jobs }
  return (
    <section
      ref={node}
      className={styles.section}
      aria-labelledby={headingId}
      data-session-panel-section={section.id}
    >
      <div className={styles.head}>
        <h2 id={headingId} className={styles.title} tabIndex={-1}>
          {section.title}
        </h2>
        <div className={styles.actions}>{Progress === undefined ? null : <Progress {...props} />}</div>
      </div>
      <div className={styles.body}>
        <Body {...props} />
      </div>
    </section>
  )
}
