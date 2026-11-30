import { baseName } from './paths'

// The tab kinds this milestone draws. The registry is open: a follow-up
// spec adds its kind here and its body in bodies.ts.
export type TabKind = 'guide' | 'files' | 'review' | 'preview'

export const tabKinds: readonly TabKind[] = ['guide', 'files', 'review', 'preview']

export interface TabRecord {
  id: string
  kind: TabKind
  // target is what the tab shows: '' for the guide and the file tree, the
  // edited path a review tab has selected ('' for its first file), the
  // workspace-relative path of a preview.
  target: string
}

// singletons have at most one tab per layout: opening one again shows
// the open tab, retargeted.
const singletons: ReadonlySet<TabKind> = new Set(['files', 'review'])

export function isSingleton(kind: TabKind): boolean {
  return singletons.has(kind)
}

export function tabTitle(tab: Pick<TabRecord, 'kind' | 'target'>): string {
  switch (tab.kind) {
    case 'guide':
      return 'New tab'
    case 'files':
      return 'Files'
    case 'review':
      return 'Review'
    case 'preview':
      return baseName(tab.target) || 'Preview'
  }
}

// tabDomId and panelDomId tie a tab to its panel. Ids are unique in a
// layout, and the tab shows one layout at a time.
export function tabDomId(id: string): string {
  return `crush-tab-${id}`
}

export function panelDomId(id: string): string {
  return `crush-tabpanel-${id}`
}
