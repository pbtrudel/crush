import { describe, expect, it } from 'vitest'

import {
  activateTab,
  closePane,
  closeTab,
  findTab,
  focusPane,
  initialLayout,
  isQuiet,
  maxTabs,
  moveToOtherPane,
  openTab,
  paneOf,
  resizeSplit,
  retargetTab,
  setOpen,
  splitPane,
  type DockLayout,
} from './dock'
import { tabTitle } from './tabs'

// kinds lists each pane's tab kinds, so a test reads the shape at a glance.
function kinds(layout: DockLayout): string[][] {
  return layout.panes.map((pane) => pane.tabs.map((id) => `${layout.tabs[id].kind}:${layout.tabs[id].target}`))
}

function active(layout: DockLayout, pane = layout.focused): string {
  const id = layout.panes[pane].active
  return `${layout.tabs[id].kind}:${layout.tabs[id].target}`
}

describe('the dock model', () => {
  it('starts closed with one quiet guide', () => {
    const layout = initialLayout()
    expect(layout.open).toBe(false)
    expect(kinds(layout)).toEqual([['guide:']])
    expect(isQuiet(layout, layout.panes[0].active)).toBe(true)
    expect(closeTab(layout, layout.panes[0].active)).toBe(layout)
  })

  it('lets the first real tab take a lone guide’s place, and opens the panel', () => {
    const layout = openTab(initialLayout(), 'files', '')
    expect(layout.open).toBe(true)
    expect(kinds(layout)).toEqual([['files:']])
  })

  it('opens a picked kind in the guide’s place', () => {
    const start = openTab(initialLayout(), 'files', '')
    const withGuide = splitPane(start)
    const guide = withGuide.panes[1].active
    const picked = openTab(withGuide, 'review', '', { replace: guide })
    expect(kinds(picked)).toEqual([['files:'], ['review:']])
    expect(picked.tabs[guide]).toBeUndefined()
  })

  it('shows an open singleton again, retargeted, and closes the guide that asked', () => {
    const start = openTab(openTab(initialLayout(), 'review', '/repo/a.go'), 'preview', 'a.go')
    const again = openTab(start, 'review', '/repo/b.go')
    expect(kinds(again)).toEqual([['review:/repo/b.go', 'preview:a.go']])
    expect(active(again)).toBe('review:/repo/b.go')

    const split = splitPane(again)
    const guide = split.panes[1].active
    const fromGuide = openTab(split, 'review', '', { replace: guide })
    expect(kinds(fromGuide), 'the empty pane goes with its guide').toEqual([['review:', 'preview:a.go']])
  })

  it('opens one preview per path, after the active tab', () => {
    let layout = openTab(initialLayout(), 'files', '')
    layout = openTab(layout, 'preview', 'a.md')
    layout = activateTab(layout, layout.panes[0].tabs[0])
    layout = openTab(layout, 'preview', 'b.md')
    expect(kinds(layout)).toEqual([['files:', 'preview:b.md', 'preview:a.md']])
    const same = openTab(layout, 'preview', 'a.md')
    expect(kinds(same)).toEqual(kinds(layout))
    expect(active(same)).toBe('preview:a.md')
  })

  it('activates the right neighbour of a closed active tab, else the left one', () => {
    let layout = openTab(openTab(openTab(initialLayout(), 'files', ''), 'preview', 'a'), 'preview', 'b')
    layout = activateTab(layout, findTab(layout, 'preview', 'a')?.id ?? '')
    const closed = closeTab(layout, findTab(layout, 'preview', 'a')?.id ?? '')
    expect(active(closed)).toBe('preview:b')
    const last = closeTab(closed, findTab(closed, 'preview', 'b')?.id ?? '')
    expect(active(last)).toBe('files:')
  })

  it('leaves a guide when the last tab of the last pane closes', () => {
    const layout = openTab(initialLayout(), 'files', '')
    const closed = closeTab(layout, layout.panes[0].active)
    expect(kinds(closed)).toEqual([['guide:']])
    expect(closed.minted).toBeGreaterThan(layout.minted)
  })

  it('drops a second pane left empty and keeps the other whole', () => {
    const start = openTab(openTab(initialLayout(), 'files', ''), 'preview', 'a')
    const layout = moveToOtherPane(start, findTab(start, 'preview', 'a')?.id ?? '')
    expect(kinds(layout)).toEqual([['files:'], ['preview:a']])
    const closed = closeTab(layout, layout.panes[1].active)
    expect(kinds(closed)).toEqual([['files:']])
    expect(closed.focused).toBe(0)
  })

  it('moves a tab between panes, and back', () => {
    const start = openTab(openTab(initialLayout(), 'files', ''), 'preview', 'a')
    const id = findTab(start, 'preview', 'a')?.id ?? ''
    const moved = moveToOtherPane(start, id)
    expect(kinds(moved)).toEqual([['files:'], ['preview:a']])
    expect(moved.focused).toBe(1)
    const back = moveToOtherPane(moved, id)
    expect(kinds(back)).toEqual([['files:', 'preview:a']])
    const lone = openTab(initialLayout(), 'files', '')
    expect(moveToOtherPane(lone, lone.panes[0].active)).toBe(lone)
  })

  it('splits into a guide pane and merges a closed pane’s tabs into the other', () => {
    const start = openTab(initialLayout(), 'files', '')
    const split = splitPane(start)
    expect(kinds(split)).toEqual([['files:'], ['guide:']])
    expect(split.focused).toBe(1)
    expect(splitPane(split)).toBe(split)
    const withPreview = openTab(split, 'preview', 'a')
    expect(kinds(withPreview)).toEqual([['files:'], ['preview:a']])
    const merged = closePane(withPreview, 1)
    expect(kinds(merged)).toEqual([['files:', 'preview:a']])
    expect(closePane(merged, 0)).toBe(merged)
  })

  it('opens in the pane it is asked to', () => {
    const split = openTab(splitPane(openTab(initialLayout(), 'files', '')), 'preview', 'a')
    const left = openTab(focusPane(split, 1), 'preview', 'b', { pane: 0 })
    expect(kinds(left)).toEqual([['files:', 'preview:b'], ['preview:a']])
    expect(left.focused).toBe(0)
  })

  it('closes the leftmost inactive tab past the cap', () => {
    let layout = openTab(initialLayout(), 'files', '')
    for (let i = 0; i < maxTabs; i++) {
      layout = openTab(layout, 'preview', `f${i}`)
    }
    expect(Object.keys(layout.tabs)).toHaveLength(maxTabs)
    expect(findTab(layout, 'files', '')).toBeNull()
    expect(active(layout)).toBe(`preview:f${maxTabs - 1}`)
  })

  it('clamps the split share, retargets in place and opens and closes', () => {
    const layout = splitPane(openTab(initialLayout(), 'files', ''))
    expect(resizeSplit(layout, 0.05).split).toBe(0.25)
    expect(resizeSplit(layout, 0.9).split).toBe(0.75)
    expect(resizeSplit(layout, 0.4321).split).toBe(0.432)
    const review = openTab(layout, 'review', '')
    const id = findTab(review, 'review', '')?.id ?? ''
    expect(retargetTab(review, id, '/repo/a.go').tabs[id].target).toBe('/repo/a.go')
    expect(paneOf(review, id)).toBe(1)
    expect(setOpen(review, false).open).toBe(false)
    expect(setOpen(review, true)).toBe(review)
  })

  it('titles each kind', () => {
    expect(tabTitle({ kind: 'guide', target: '' })).toBe('New tab')
    expect(tabTitle({ kind: 'files', target: '' })).toBe('Files')
    expect(tabTitle({ kind: 'review', target: '/repo/a.go' })).toBe('Review')
    expect(tabTitle({ kind: 'preview', target: 'docs/guide.md' })).toBe('guide.md')
  })

  it('never finds a guide twice, and leaves an unknown id alone', () => {
    const start = openTab(initialLayout(), 'files', '')
    expect(findTab(start, 'guide', '')).toBeNull()
    expect(activateTab(start, 'nope')).toBe(start)
    expect(closeTab(start, 'nope')).toBe(start)
    expect(retargetTab(start, 'nope', 'x')).toBe(start)
    expect(paneOf(start, 'nope')).toBe(-1)
    expect(focusPane(start, 1)).toBe(start)
  })

  it('splits at the cap without minting a twenty-first tab', () => {
    let layout = openTab(initialLayout(), 'files', '')
    for (let i = 0; i < maxTabs; i++) {
      layout = openTab(layout, 'preview', `f${i}`)
    }
    const before = kinds(layout)[0]
    const split = splitPane(layout)
    expect(Object.keys(split.tabs), 'the split keeps the layout under the cap').toHaveLength(maxTabs)
    expect(kinds(split)).toEqual([before.slice(1), ['guide:']])
    expect(active(split, 0), 'each pane keeps its active tab').toBe(before[before.length - 1])
    expect(active(split)).toBe('guide:')
  })

  it('replaces a lone guide when a tab moves into its pane', () => {
    const start = splitPane(openTab(initialLayout(), 'files', ''))
    const guide = start.panes[1].active
    const moved = moveToOtherPane(start, start.panes[0].active)
    expect(kinds(moved)).toEqual([['files:']])
    expect(moved.tabs[guide], 'the guide that gave way is gone').toBeUndefined()
  })

  it('ignores a split share that is not a number', () => {
    const layout = splitPane(openTab(initialLayout(), 'files', ''))
    expect(resizeSplit(layout, Number.NaN)).toBe(layout)
    expect(resizeSplit(layout, Number.POSITIVE_INFINITY)).toBe(layout)
    expect(resizeSplit(layout, Number.NEGATIVE_INFINITY)).toBe(layout)
  })
})
