import type { ComponentType } from 'react'

import FilesTab from './files/FilesTab'
import PreviewTab from './preview/PreviewTab'
import ReviewTab from './review/ReviewTab'
import type { RightServices } from './services'
import type { TabKind, TabRecord } from './tabs'

export interface TabBodyProps {
  tab: TabRecord
  sessionId: string
  services: RightServices
  // open shows another tab: in the other pane when there are two, beside
  // this one otherwise.
  open(kind: TabKind, target: string): void
  // retarget changes what this tab shows, in place.
  retarget(target: string): void
}

export type TabBodies = Partial<Record<Exclude<TabKind, 'guide'>, ComponentType<TabBodyProps>>>

// tabBodies draws every kind but the guide, which the panel draws itself.
// The guide offers only the kinds listed here, and a saved tab of a kind
// with no body says it cannot be shown.
export const tabBodies: TabBodies = { files: FilesTab, preview: PreviewTab, review: ReviewTab }
