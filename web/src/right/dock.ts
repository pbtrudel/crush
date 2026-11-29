import { isSingleton, type TabKind, type TabRecord } from './tabs'

// maxTabs bounds one layout; opening one more closes the leftmost
// inactive tab of the pane it opens in.
export const maxTabs = 20
// minSplit and maxSplit bound the first pane's share of the width.
export const minSplit = 0.25
export const maxSplit = 0.75

export interface Pane {
  tabs: string[]
  active: string
}

// DockLayout is one session's side panel. There are one or two panes,
// side by side; focused is the pane a new tab opens in; split is the
// first pane's share of the width when there are two; minted counts the
// ids handed out, so a closed tab's id never comes back.
export interface DockLayout {
  open: boolean
  panes: Pane[]
  focused: number
  split: number
  tabs: Record<string, TabRecord>
  minted: number
}

export interface OpenOptions {
  // pane is where a new tab opens; the focused pane by default.
  pane?: number
  // replace names the guide the tab was picked from: the tab takes its
  // place.
  replace?: string
}

export function initialLayout(): DockLayout {
  return {
    open: false,
    panes: [{ tabs: ['t1'], active: 't1' }],
    focused: 0,
    split: 0.5,
    tabs: { t1: { id: 't1', kind: 'guide', target: '' } },
    minted: 1,
  }
}

export function paneOf(layout: DockLayout, id: string): number {
  return layout.panes.findIndex((pane) => pane.tabs.includes(id))
}

// findTab answers the open tab that already shows kind and target: the
// one tab of a singleton kind, or a preview of the same path. A guide is
// never found: each pane may hold its own.
export function findTab(layout: DockLayout, kind: TabKind, target: string): TabRecord | null {
  if (kind === 'guide') {
    return null
  }
  for (const tab of Object.values(layout.tabs)) {
    if (tab.kind === kind && (isSingleton(kind) || tab.target === target)) {
      return tab
    }
  }
  return null
}

// isQuiet reports the lone guide of a lone pane: a label, not a choice,
// that cannot close.
export function isQuiet(layout: DockLayout, id: string): boolean {
  return layout.panes.length === 1 && layout.panes[0].tabs.length === 1 && layout.tabs[id]?.kind === 'guide'
}

function withPane(layout: DockLayout, index: number, pane: Pane): Pane[] {
  return layout.panes.map((entry, at) => (at === index ? pane : entry))
}

function without(tabs: Record<string, TabRecord>, ...ids: string[]): Record<string, TabRecord> {
  const out = { ...tabs }
  for (const id of ids) {
    delete out[id]
  }
  return out
}

export function activateTab(layout: DockLayout, id: string): DockLayout {
  const pane = paneOf(layout, id)
  if (pane === -1 || (layout.panes[pane].active === id && layout.focused === pane)) {
    return layout
  }
  return { ...layout, focused: pane, panes: withPane(layout, pane, { ...layout.panes[pane], active: id }) }
}

// openTab shows kind/target and opens the panel. An open tab that shows
// it already is activated, retargeted; a new one opens after the active
// tab of its pane, or in the place of the guide it was picked from.
export function openTab(layout: DockLayout, kind: TabKind, target: string, options: OpenOptions = {}): DockLayout {
  const existing = findTab(layout, kind, target)
  if (existing !== null) {
    // A guide that asked for a tab already open goes; the open tab is
    // shown in its own pane.
    let next = options.replace !== undefined && options.replace !== existing.id ? closeTab(layout, options.replace) : layout
    if (existing.target !== target) {
      next = { ...next, tabs: { ...next.tabs, [existing.id]: { ...existing, target } } }
    }
    return activateTab(next.open ? next : { ...next, open: true }, existing.id)
  }
  const minted = layout.minted + 1
  const id = `t${minted}`
  const record: TabRecord = { id, kind, target }
  const replaced = options.replace === undefined ? undefined : layout.tabs[options.replace]
  if (replaced !== undefined) {
    const pane = paneOf(layout, replaced.id)
    const host = layout.panes[pane]
    return {
      ...layout,
      open: true,
      minted,
      focused: pane,
      tabs: { ...without(layout.tabs, replaced.id), [id]: record },
      panes: withPane(layout, pane, { tabs: host.tabs.map((tab) => (tab === replaced.id ? id : tab)), active: id }),
    }
  }
  const pane = Math.min(Math.max(options.pane ?? layout.focused, 0), layout.panes.length - 1)
  const host = layout.panes[pane]
  // A lone guide gives way to the first real tab of its pane.
  const lonelyGuide =
    kind !== 'guide' && host.tabs.length === 1 && layout.tabs[host.tabs[0]]?.kind === 'guide' ? host.tabs[0] : null
  const kept = lonelyGuide === null ? host.tabs : []
  const at = lonelyGuide === null ? host.tabs.indexOf(host.active) + 1 : 0
  const next: DockLayout = {
    ...layout,
    open: true,
    minted,
    focused: pane,
    tabs: { ...(lonelyGuide === null ? layout.tabs : without(layout.tabs, lonelyGuide)), [id]: record },
    panes: withPane(layout, pane, { tabs: [...kept.slice(0, at), id, ...kept.slice(at)], active: id }),
  }
  return evict(next, pane, id)
}

// evict closes the leftmost inactive tabs of pane, then of the other
// pane, until the layout is back under the cap.
function evict(layout: DockLayout, pane: number, keep: string): DockLayout {
  let next = layout
  while (Object.keys(next.tabs).length > maxTabs) {
    const order = [pane, 1 - pane].filter((index) => index >= 0 && index < next.panes.length)
    const victim = order
      .map((index) => next.panes[index].tabs.find((id) => id !== keep && id !== next.panes[index].active))
      .find((id) => id !== undefined)
    if (victim === undefined) {
      return next
    }
    next = closeTab(next, victim)
  }
  return next
}

// closeTab closes one tab. The pane's next tab to the right, else the
// one to its left, becomes active. A second pane left empty goes, and the
// other takes the whole width; the last pane never empties: its last tab
// gives way to a guide. The quiet guide stays.
export function closeTab(layout: DockLayout, id: string): DockLayout {
  const pane = paneOf(layout, id)
  if (pane === -1 || isQuiet(layout, id)) {
    return layout
  }
  const host = layout.panes[pane]
  const index = host.tabs.indexOf(id)
  const rest = host.tabs.filter((tab) => tab !== id)
  const tabs = without(layout.tabs, id)
  if (rest.length === 0 && layout.panes.length === 2) {
    return { ...layout, tabs, panes: layout.panes.filter((_, at) => at !== pane), focused: 0 }
  }
  if (rest.length === 0) {
    const minted = layout.minted + 1
    const guide = `t${minted}`
    return {
      ...layout,
      minted,
      focused: 0,
      tabs: { ...tabs, [guide]: { id: guide, kind: 'guide', target: '' } },
      panes: [{ tabs: [guide], active: guide }],
    }
  }
  const active = host.active !== id ? host.active : (rest[index] ?? rest[index - 1])
  return { ...layout, tabs, panes: withPane(layout, pane, { tabs: rest, active }) }
}

export function retargetTab(layout: DockLayout, id: string, target: string): DockLayout {
  const tab = layout.tabs[id]
  if (tab === undefined || tab.target === target) {
    return layout
  }
  return { ...layout, tabs: { ...layout.tabs, [id]: { ...tab, target } } }
}

// splitPane adds a second pane holding a guide, focused. The guide is the
// pane's active tab, so it survives the eviction a layout at the cap needs.
export function splitPane(layout: DockLayout): DockLayout {
  if (layout.panes.length === 2) {
    return layout
  }
  const minted = layout.minted + 1
  const guide = `t${minted}`
  return evict(
    {
      ...layout,
      minted,
      focused: 1,
      split: 0.5,
      tabs: { ...layout.tabs, [guide]: { id: guide, kind: 'guide', target: '' } },
      panes: [...layout.panes, { tabs: [guide], active: guide }],
    },
    1,
    guide,
  )
}

// moveToOtherPane moves a tab to the other pane, opening a pane when
// there is one only and the tab is not its pane's last.
export function moveToOtherPane(layout: DockLayout, id: string): DockLayout {
  const from = paneOf(layout, id)
  if (from === -1) {
    return layout
  }
  const source = layout.panes[from]
  const rest = source.tabs.filter((tab) => tab !== id)
  if (rest.length === 0 && layout.panes.length === 1) {
    return layout
  }
  const index = source.tabs.indexOf(id)
  const sourceActive = source.active !== id ? source.active : (rest[index] ?? rest[index - 1])
  if (layout.panes.length === 1) {
    return { ...layout, focused: 1, split: 0.5, panes: [{ tabs: rest, active: sourceActive }, { tabs: [id], active: id }] }
  }
  const to = 1 - from
  const target = layout.panes[to]
  const arriving = layout.tabs[id]
  // A lone guide gives way to the tab that moves onto it, as it does to a
  // real tab opened or merged there.
  const lonelyGuide =
    arriving !== undefined &&
    arriving.kind !== 'guide' &&
    target.tabs.length === 1 &&
    layout.tabs[target.tabs[0]]?.kind === 'guide'
      ? target.tabs[0]
      : null
  const kept = lonelyGuide === null ? target.tabs : []
  const at = lonelyGuide === null ? target.tabs.indexOf(target.active) + 1 : 0
  const arrived: Pane = { tabs: [...kept.slice(0, at), id, ...kept.slice(at)], active: id }
  const tabs = lonelyGuide === null ? layout.tabs : without(layout.tabs, lonelyGuide)
  if (rest.length === 0) {
    return { ...layout, focused: 0, tabs, panes: [arrived] }
  }
  const panes = layout.panes.map((_, position) => (position === to ? arrived : { tabs: rest, active: sourceActive }))
  return { ...layout, focused: to, tabs, panes }
}

// closePane closes one of two panes: its tabs join the other pane, its
// guides go, and a lone guide in the other pane gives way to them.
export function closePane(layout: DockLayout, index: number): DockLayout {
  if (layout.panes.length < 2 || index < 0 || index > 1) {
    return layout
  }
  const closing = layout.panes[index]
  const keep = layout.panes[1 - index]
  const guides = closing.tabs.filter((id) => layout.tabs[id]?.kind === 'guide')
  const moved = closing.tabs.filter((id) => layout.tabs[id]?.kind !== 'guide')
  const keepIsGuide = keep.tabs.length === 1 && layout.tabs[keep.tabs[0]]?.kind === 'guide' && moved.length > 0
  const dropped = keepIsGuide ? [...guides, keep.tabs[0]] : guides
  const tabs = keepIsGuide ? moved : [...keep.tabs, ...moved]
  const active = keepIsGuide ? moved[0] : keep.active
  return { ...layout, focused: 0, tabs: without(layout.tabs, ...dropped), panes: [{ tabs, active }] }
}

// resizeSplit clamps the share, rounded to a thousandth so a drag does not
// churn the layout. Anything that is not a finite number is ignored.
export function resizeSplit(layout: DockLayout, share: number): DockLayout {
  if (!Number.isFinite(share)) {
    return layout
  }
  const split = Math.round(Math.min(maxSplit, Math.max(minSplit, share)) * 1000) / 1000
  return split === layout.split ? layout : { ...layout, split }
}

export function setOpen(layout: DockLayout, open: boolean): DockLayout {
  return layout.open === open ? layout : { ...layout, open }
}

export function focusPane(layout: DockLayout, index: number): DockLayout {
  return index === layout.focused || index < 0 || index >= layout.panes.length ? layout : { ...layout, focused: index }
}
