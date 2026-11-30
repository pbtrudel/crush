import { describe, expect, it } from 'vitest'

import { memoryStorage } from '../app/storage'
import { findTab, initialLayout, maxTabs, openTab, retargetTab, splitPane } from './dock'
import {
  maxSavedLayouts,
  maxStoredChars,
  parseLayout,
  readLayouts,
  rightLayoutsKey,
  writeLayouts,
} from './persist'

// withTarget retargets the one tab showing kind/target, so a test can store
// a path the dock would never mint from a picker.
function withPreviewTarget(target: string) {
  const layout = openTab(initialLayout(), 'preview', 'a.md')
  return retargetTab(layout, findTab(layout, 'preview', 'a.md')?.id ?? '', target)
}

function withReviewTarget(target: string) {
  const layout = openTab(initialLayout(), 'review', '/repo/a.go')
  return retargetTab(layout, findTab(layout, 'review', '/repo/a.go')?.id ?? '', target)
}

describe('layout persistence', () => {
  it('round-trips a layout', () => {
    const storage = memoryStorage()
    const layout = openTab(splitPane(openTab(initialLayout(), 'files', '')), 'preview', 'docs/a.md')
    writeLayouts(storage, { s1: layout })
    expect(readLayouts(storage)).toEqual({ s1: layout })
  })

  it('reads nothing from an empty, foreign or broken value', () => {
    expect(readLayouts(memoryStorage())).toEqual({})
    expect(readLayouts(memoryStorage({ [rightLayoutsKey]: 'not json' }))).toEqual({})
    expect(readLayouts(memoryStorage({ [rightLayoutsKey]: '{"v":2,"bySession":{}}' }))).toEqual({})
    expect(readLayouts(memoryStorage({ [rightLayoutsKey]: '[]' }))).toEqual({})
    expect(readLayouts(memoryStorage({ [rightLayoutsKey]: '{"v":1}' }))).toEqual({})
    expect(readLayouts(memoryStorage({ [rightLayoutsKey]: '' }))).toEqual({})
  })

  it('reads nothing from a storage that refuses the read', () => {
    const storage = memoryStorage({ [rightLayoutsKey]: JSON.stringify({ v: 1, bySession: {} }) })
    storage.getItem = () => {
      throw new DOMException('blocked', 'SecurityError')
    }
    expect(readLayouts(storage)).toEqual({})
  })

  it('drops an oversized value without parsing it', () => {
    const huge = memoryStorage({ [rightLayoutsKey]: 'x'.repeat(maxStoredChars + 1) })
    expect(() => readLayouts(huge)).not.toThrow()
    expect(readLayouts(huge)).toEqual({})
  })

  it('drops only the entry that fails its checks', () => {
    const good = openTab(initialLayout(), 'files', '')
    const raw = JSON.stringify({
      v: 1,
      bySession: {
        good,
        unknownKind: { ...good, tabs: { t2: { id: 't2', kind: 'browser', target: '' } } },
        missingTab: { ...good, panes: [{ tabs: ['t9'], active: 't9' }] },
        activeElsewhere: { ...good, panes: [{ tabs: ['t2'], active: 't1' }] },
        twoFiles: {
          ...good,
          tabs: { t2: { id: 't2', kind: 'files', target: '' }, t3: { id: 't3', kind: 'files', target: '' } },
          panes: [{ tabs: ['t2', 't3'], active: 't2' }],
          minted: 3,
        },
        futureId: { ...good, minted: 1 },
        badSplit: { ...good, split: 2 },
        threePanes: { ...good, panes: [good.panes[0], good.panes[0], good.panes[0]] },
        orphan: { ...good, tabs: { ...good.tabs, t7: { id: 't7', kind: 'preview', target: 'a' } }, minted: 7 },
      },
    })
    expect(readLayouts(memoryStorage({ [rightLayoutsKey]: raw }))).toEqual({ good })
  })

  it('refuses a layout that is not an object', () => {
    expect(parseLayout(null)).toBeNull()
    expect(parseLayout('layout')).toBeNull()
    expect(parseLayout(initialLayout())).toEqual(initialLayout())
  })

  it('keeps any review target, which is only compared with the history list', () => {
    // A review names the history path a tool recorded; the tab compares it
    // with the session's changed files and never opens it as a path, so a
    // spelling the gateway refuses is still a layout worth keeping.
    const layout = openTab(withReviewTarget('/repo/we\\ird.txt'), 'files', '')
    const storage = memoryStorage()
    writeLayouts(storage, { s1: layout })
    expect(readLayouts(storage)).toEqual({ s1: layout })
    expect(Object.values(layout.tabs).map((entry) => entry.kind).sort()).toEqual(['files', 'review'])
    expect(parseLayout(withReviewTarget('/repo/docs/a.go'))).not.toBeNull()
    expect(parseLayout(withReviewTarget('')), 'a review with no file yet').not.toBeNull()
    expect(parseLayout(withReviewTarget('C:\\repo\\a.go'))).not.toBeNull()
    expect(parseLayout(withReviewTarget('relative/a.go'))).not.toBeNull()
    expect(parseLayout(withReviewTarget('x'.repeat(4097))), 'the schema bounds the target').toBeNull()
  })

  it('drops a preview, or a guide, whose path fails paths.ts', () => {
    expect(parseLayout(withPreviewTarget('docs/a.md'))).not.toBeNull()
    expect(parseLayout(withPreviewTarget('../secret.md'))).toBeNull()
    expect(parseLayout(withPreviewTarget('docs/../../secret.md'))).toBeNull()
    expect(parseLayout(withPreviewTarget('docs\\a.md'))).toBeNull()
    expect(parseLayout(withPreviewTarget('C:\\repo\\a.md'))).toBeNull()
    expect(parseLayout(withPreviewTarget('/etc/passwd'))).toBeNull()
    expect(parseLayout(withPreviewTarget(''))).toBeNull()
    const guide = initialLayout()
    const named = { ...guide, tabs: { t1: { id: 't1', kind: 'guide', target: 'a.md' } } }
    expect(parseLayout(named)).toBeNull()
  })

  it('keeps the newest maxSavedLayouts sessions of a bigger value', () => {
    const layout = openTab(initialLayout(), 'files', '')
    const bySession: Record<string, unknown> = {}
    for (let i = 0; i <= maxSavedLayouts; i++) {
      bySession[`s${i}`] = layout
    }
    const raw = JSON.stringify({ v: 1, bySession })
    const saved = readLayouts(memoryStorage({ [rightLayoutsKey]: raw }))
    expect(Object.keys(saved)).toHaveLength(maxSavedLayouts)
    expect(saved.s0).toBeUndefined()
    expect(saved[`s${maxSavedLayouts}`]).toEqual(layout)
  })

  it('round-trips a split layout at the cap', () => {
    let layout = openTab(initialLayout(), 'files', '')
    for (let i = 0; i < maxTabs; i++) {
      layout = openTab(layout, 'preview', `f${i}`)
    }
    const split = splitPane(layout)
    const storage = memoryStorage()
    writeLayouts(storage, { s1: split })
    expect(readLayouts(storage)).toEqual({ s1: split })
  })

  it('drops a stored layout with two previews of one path', () => {
    const layout = openTab(openTab(initialLayout(), 'files', ''), 'preview', 'a.md')
    const host = layout.panes[0]
    const doubled = {
      ...layout,
      tabs: { ...layout.tabs, t9: { id: 't9', kind: 'preview', target: 'a.md' } },
      panes: [{ tabs: [...host.tabs, 't9'], active: host.active }],
      minted: 9,
    }
    expect(parseLayout(doubled)).toBeNull()
  })

  it('stores the dock layout and nothing else', () => {
    // No file content, no diff, no token: the value is tab kinds and paths.
    const storage = memoryStorage()
    writeLayouts(storage, { s1: openTab(initialLayout(), 'preview', 'docs/a.md') })
    const raw = JSON.parse(storage.getItem(rightLayoutsKey) ?? '{}')
    expect(Object.keys(raw)).toEqual(['v', 'bySession'])
    expect(Object.keys(raw.bySession)).toEqual(['s1'])
    expect(Object.keys(raw.bySession.s1).sort()).toEqual(['focused', 'minted', 'open', 'panes', 'split', 'tabs'])
    const [tab] = Object.values(raw.bySession.s1.tabs) as Record<string, unknown>[]
    expect(Object.keys(tab).sort()).toEqual(['id', 'kind', 'target'])
  })

  it('survives a storage that refuses to write', () => {
    const storage = memoryStorage()
    storage.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError')
    }
    expect(() => writeLayouts(storage, { s1: initialLayout() })).not.toThrow()
  })
})
