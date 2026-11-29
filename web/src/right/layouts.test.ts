import { describe, expect, it } from 'vitest'

import { memoryStorage } from '../app/storage'
import { initialLayout, openTab, setOpen } from './dock'
import { createRightLayouts, layoutOf } from './layouts'
import { maxSavedLayouts, readLayouts } from './persist'

describe('createRightLayouts', () => {
  it('answers one stable default for a session with no layout', () => {
    const layouts = createRightLayouts(memoryStorage())
    expect(layouts.layoutFor('s1')).toEqual(initialLayout())
    expect(layouts.layoutFor('s1')).toBe(layouts.layoutFor('s2'))
    expect(layoutOf(layouts.get(), 's1')).toBe(layouts.layoutFor('s1'))
  })

  it('saves a change for its session only', () => {
    const storage = memoryStorage()
    const layouts = createRightLayouts(storage)
    layouts.update('s1', (layout) => openTab(layout, 'files', ''))
    expect(layouts.layoutFor('s1').open).toBe(true)
    expect(layouts.layoutFor('s2').open).toBe(false)
    expect(Object.keys(readLayouts(storage))).toEqual(['s1'])
    expect(createRightLayouts(storage).layoutFor('s1')).toEqual(layouts.layoutFor('s1'))
  })

  it('writes nothing for a change that changes nothing', () => {
    const storage = memoryStorage()
    const layouts = createRightLayouts(storage)
    layouts.update('s1', (layout) => setOpen(layout, false))
    expect(readLayouts(storage)).toEqual({})
  })

  it('keeps the newest layouts past the cap', () => {
    const storage = memoryStorage()
    const layouts = createRightLayouts(storage)
    for (let i = 0; i <= maxSavedLayouts; i++) {
      layouts.update(`s${i}`, (layout) => setOpen(layout, true))
    }
    const saved = Object.keys(readLayouts(storage))
    expect(saved).toHaveLength(maxSavedLayouts)
    expect(saved).not.toContain('s0')
    expect(saved).toContain(`s${maxSavedLayouts}`)
  })

  it('moves a session changed again to the newest end', () => {
    const storage = memoryStorage()
    const layouts = createRightLayouts(storage)
    layouts.update('s1', (layout) => setOpen(layout, true))
    layouts.update('s2', (layout) => setOpen(layout, true))
    layouts.update('s1', (layout) => setOpen(layout, false))
    expect(Object.keys(readLayouts(storage))).toEqual(['s2', 's1'])
  })

  it('prunes the layouts of sessions that are gone', () => {
    const storage = memoryStorage()
    const layouts = createRightLayouts(storage)
    layouts.update('s1', (layout) => setOpen(layout, true))
    layouts.update('s2', (layout) => setOpen(layout, true))
    layouts.prune(['s2'])
    expect(Object.keys(readLayouts(storage))).toEqual(['s2'])
    expect(layouts.layoutFor('s1').open).toBe(false)
  })

  it('keeps the sessions another store wrote through the same storage', () => {
    const storage = memoryStorage()
    const first = createRightLayouts(storage)
    const second = createRightLayouts(storage)
    first.update('s1', (layout) => openTab(layout, 'files', ''))
    second.update('s2', (layout) => openTab(layout, 'review', ''))
    expect(Object.keys(readLayouts(storage))).toEqual(['s1', 's2'])
    expect(second.layoutFor('s1'), 'the second store learns what it wrote').toEqual(first.layoutFor('s1'))

    // The same session edited in both: the last writer wins, and nothing
    // else goes with it.
    first.update('s1', (layout) => setOpen(layout, false))
    second.update('s2', (layout) => setOpen(layout, false))
    expect(readLayouts(storage).s1.open).toBe(false)
    expect(Object.keys(readLayouts(storage))).toEqual(['s1', 's2'])
  })

  it('keeps a session another store wrote when it prunes', () => {
    const storage = memoryStorage()
    const first = createRightLayouts(storage)
    first.update('s1', (layout) => setOpen(layout, true))
    first.update('s2', (layout) => setOpen(layout, true))
    // The second tab opens later and knows a session this one never read.
    const second = createRightLayouts(storage)
    second.update('s3', (layout) => openTab(layout, 'files', ''))
    first.prune(['s2', 's3'])
    expect(Object.keys(readLayouts(storage))).toEqual(['s2', 's3'])
  })

  it('keeps every layout when the session list is empty', () => {
    // The M3 draft rule: a bootstrap that lists no session (a failed read,
    // say) says nothing about which sessions still exist.
    const storage = memoryStorage()
    const layouts = createRightLayouts(storage)
    layouts.update('s1', (layout) => openTab(layout, 'files', ''))
    layouts.prune([])
    expect(Object.keys(readLayouts(storage))).toEqual(['s1'])
    expect(layouts.layoutFor('s1').open).toBe(true)
  })

  it('reads the saved layouts once, when the store is made', () => {
    const storage = memoryStorage()
    createRightLayouts(storage).update('s1', (layout) => openTab(layout, 'files', ''))
    let reads = 0
    const counting: Storage = {
      ...storage,
      getItem: (key: string) => {
        reads++
        return storage.getItem(key)
      },
    }
    const layouts = createRightLayouts(counting)
    expect(reads).toBe(1)
    layouts.layoutFor('s1')
    layouts.layoutFor('s2')
    expect(reads).toBe(1)
  })

  it('notifies its listeners for a change and not for a no-op', () => {
    const layouts = createRightLayouts(memoryStorage())
    const seen: string[] = []
    const stop = layouts.subscribe(() => seen.push('changed'))
    layouts.update('s1', (layout) => openTab(layout, 'files', ''))
    layouts.update('s1', (layout) => setOpen(layout, true))
    expect(seen).toHaveLength(1)
    stop()
    layouts.update('s1', (layout) => setOpen(layout, false))
    expect(seen).toHaveLength(1)
  })
})
