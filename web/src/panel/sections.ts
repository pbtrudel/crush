import type { ComponentType } from 'react'

import type { AppState } from '../store/app'
import type { SessionPanelServices } from './control'
import { jobsSection } from './JobsSection'
import { subagentsSection } from './SubagentsSection'
import { teamSection } from './TeamSection'
import type { JobsView } from './useJobs'

export interface PanelSectionProps {
  panel: SessionPanelServices
  // headingId is the section's h2: a control that removes itself hands
  // the focus to it through landInPanel.
  headingId: string
  // dismiss closes the panel's overlay, as a section that sends the
  // reader to the transcript does.
  dismiss(): void
  // jobs is the panel's one read of the background jobs.
  jobs: JobsView
}

export interface PanelSectionDef {
  id: string
  title: string
  Body: ComponentType<PanelSectionProps>
  // Progress is the short count beside the title.
  Progress?: ComponentType<PanelSectionProps>
  // isEmpty reports a section with nothing to show for the session: the
  // panel draws no <section> for it, docked or laid over (Ruling R6a).
  isEmpty(state: AppState, sessionId: string, jobs: JobsView): boolean
  // readsJobs asks the panel to read the job list while it shows.
  readsJobs?: boolean
}

// panelSections is the panel's roster, in display order. Only the lazy
// SessionPanel imports this module, so each section's code stays in that
// chunk.
export const panelSections: readonly PanelSectionDef[] = [subagentsSection, teamSection, jobsSection]
