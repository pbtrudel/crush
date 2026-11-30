import { describe, expect, it } from 'vitest'

import { memoryStorage } from '../app/storage'
import { initialLayout, openTab, setOpen } from './dock'
import { createRightLayouts, layoutOf } from './layouts'
import { maxSavedLayouts, readLayouts, rightLayoutsKey, writeLayouts } from './persist'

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
    // Another tab's session reaches this one on reload, not before: the
    // page's own map is what it renders.
    expect(second.layoutFor('s1'), 'no session is learned from storage').toEqual(initialLayout())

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

  it('keeps the page’s layouts when storage refuses writes', () => {
    const storage = memoryStorage()
    storage.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError')
    }
    const layouts = createRightLayouts(storage)
    layouts.update('s1', (layout) => openTab(layout, 'files', ''))
    const afterS1 = layouts.layoutFor('s1')
    layouts.update('s2', (layout) => openTab(layout, 'review', ''))
    expect(layouts.layoutFor('s1'), 'a refused write costs no other session').toBe(afterS1)
    expect(layouts.layoutFor('s2').open).toBe(true)
    expect(readLayouts(storage)).toEqual({})
  })

  it('keeps the page’s layouts when storage refuses reads', () => {
    const storage = memoryStorage()
    storage.getItem = () => {
      throw new DOMException('blocked', 'SecurityError')
    }
    const layouts = createRightLayouts(storage)
    layouts.update('s1', (layout) => openTab(layout, 'files', ''))
    const afterS1 = layouts.layoutFor('s1')
    layouts.update('s2', (layout) => openTab(layout, 'review', ''))
    expect(layouts.layoutFor('s1')).toBe(afterS1)
    expect(layouts.layoutFor('s2').open).toBe(true)
  })

  it('keeps a page’s unsaved layout when it prunes over a stale stored copy', () => {
    const storage = memoryStorage()
    // s2 is gone, so the prune really drops something and rewrites the map.
    writeLayouts(storage, { s1: openTab(initialLayout(), 'files', ''), s2: initialLayout() })
    const layouts = createRightLayouts(storage)
    storage.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError')
    }
    layouts.update('s1', (layout) => openTab(layout, 'preview', 'a.md'))
    const unsaved = layouts.layoutFor('s1')
    layouts.prune(['s1'])
    expect(layouts.layoutFor('s1'), 'the stored copy never overrides the page').toBe(unsaved)
    expect(layouts.layoutFor('s1').panes[0].tabs).toHaveLength(2)
  })

  it('keeps a stored session it never changed when it prunes', () => {
    const storage = memoryStorage()
    writeLayouts(storage, { s1: openTab(initialLayout(), 'files', '') })
    const layouts = createRightLayouts(storage)
    const stored = readLayouts(storage).s1
    layouts.prune(['s1'])
    expect(layouts.layoutFor('s1'), 'what the page read stays').toEqual(stored)
    expect(readLayouts(storage).s1, 'the stored value wins for it').toEqual(stored)
  })

  it('keeps the identity of sessions a change leaves alone', () => {
    const storage = memoryStorage()
    const layouts = createRightLayouts(storage)
    layouts.update('s1', (layout) => openTab(layout, 'files', ''))
    const first = layouts.get().bySession.s1
    layouts.update('s2', (layout) => openTab(layout, 'review', ''))
    expect(layouts.get().bySession.s1, 'an untouched session is not rebuilt').toBe(first)
  })

  it('writes at most maxSavedLayouts when it prunes two tabs’ sessions', () => {
    const storage = memoryStorage()
    const set = storage.setItem
    const first = createRightLayouts(storage)
    for (let i = 0; i < maxSavedLayouts; i++) {
      first.update(`a${i}`, (layout) => setOpen(layout, true))
    }
    const second = createRightLayouts(storage)
    // This tab's writes are refused, so its sessions live only in memory.
    storage.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError')
    }
    for (let i = 0; i < maxSavedLayouts; i++) {
      second.update(`b${i}`, (layout) => setOpen(layout, true))
    }
    storage.setItem = set
    const live = Array.from({ length: maxSavedLayouts * 2 }, (_, i) =>
      i < maxSavedLayouts ? `a${i}` : `b${i - maxSavedLayouts}`,
    )
    second.prune(live)
    // readLayouts caps what it answers too, so count the stored value.
    const raw = JSON.parse(storage.getItem(rightLayoutsKey) ?? '{"bySession":{}}') as { bySession: object }
    expect(Object.keys(raw.bySession)).toHaveLength(maxSavedLayouts)
  })

  it('leaves the map alone when prune finds nothing gone', () => {
    const storage = memoryStorage()
    const layouts = createRightLayouts(storage)
    layouts.update('s1', (layout) => setOpen(layout, true))
    const before = layouts.get()
    layouts.prune(['s1'])
    expect(layouts.get(), 'no re-render for a prune that drops nothing').toBe(before)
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

describe('createRightLayouts writes', () => {
  // R13: the other tab is the last writer for a session; a page that has
  // already saved its own value must not put it back when it prunes.
  it('leaves a newer value another tab wrote for a session it saved', () => {
    const storage = memoryStorage()
    const first = createRightLayouts(storage)
    first.update('s1', (layout) => setOpen(layout, true))
    first.update('s2', (layout) => setOpen(layout, true))

    const second = createRightLayouts(storage)
    second.update('s1', (layout) => openTab(layout, 'preview', 'a.md'))
    const newer = second.layoutFor('s1')

    // The person switches session: s2 is gone, so the prune rewrites the
    // map, and s1 must be what the other tab left there.
    first.prune(['s1'])
    expect(readLayouts(storage).s1, 'the other tab’s newer value stays').toEqual(newer)
    expect(Object.keys(readLayouts(storage))).toEqual(['s1'])
  })

  it('leaves storage alone when a prune drops nothing and nothing is unsaved', () => {
    const storage = memoryStorage()
    const layouts = createRightLayouts(storage)
    layouts.update('s1', (layout) => setOpen(layout, true))
    let writes = 0
    const setItem = storage.setItem.bind(storage)
    storage.setItem = (key: string, value: string) => {
      writes++
      setItem(key, value)
    }
    layouts.prune(['s1'])
    expect(writes, 'a prune with nothing to say writes nothing').toBe(0)
  })

  it('retries an unsaved layout when it prunes', () => {
    const storage = memoryStorage()
    const layouts = createRightLayouts(storage)
    const setItem = storage.setItem.bind(storage)
    storage.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError')
    }
    layouts.update('s1', (layout) => openTab(layout, 'files', ''))
    expect(readLayouts(storage)).toEqual({})

    storage.setItem = setItem
    // Every session is still live: the prune drops nothing, yet the
    // refused write is worth another try.
    layouts.prune(['s1'])
    expect(readLayouts(storage).s1).toEqual(layouts.layoutFor('s1'))
  })

  it('carries an unsaved layout with the next write', () => {
    const storage = memoryStorage()
    const layouts = createRightLayouts(storage)
    const setItem = storage.setItem.bind(storage)
    storage.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError')
    }
    layouts.update('s1', (layout) => openTab(layout, 'files', ''))

    storage.setItem = setItem
    layouts.update('s2', (layout) => openTab(layout, 'review', ''))
    expect(Object.keys(readLayouts(storage)).sort()).toEqual(['s1', 's2'])
    expect(readLayouts(storage).s1).toEqual(layouts.layoutFor('s1'))
  })

  it('keeps a retried layout newest so the cap cannot evict it', () => {
    const storage = memoryStorage()
    const seeded = createRightLayouts(storage)
    for (let i = 0; i < maxSavedLayouts; i++) {
      seeded.update(`a${i}`, (layout) => openTab(layout, 'files', ''))
    }
    const layouts = createRightLayouts(storage)
    const setItem = storage.setItem.bind(storage)
    storage.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError')
    }
    // a0 is the oldest stored session, and sX never reached storage: a
    // carried retry must not sit under the cap while sX makes the map 65.
    layouts.update('a0', (layout) => openTab(layout, 'preview', 'a.md'))
    layouts.update('sX', (layout) => openTab(layout, 'review', ''))
    storage.setItem = setItem

    const live = [...Array.from({ length: maxSavedLayouts }, (_, i) => `a${i}`), 'sX']
    layouts.prune(live)
    const saved = readLayouts(storage)
    expect(saved.a0, 'the retried layout survives the cap').toEqual(layouts.layoutFor('a0'))
    expect(saved.sX, 'the unsaved layout reached storage').toEqual(layouts.layoutFor('sX'))
    expect(Object.keys(saved)).toHaveLength(maxSavedLayouts)
  })

  it('stops retrying a layout once a write carries it', () => {
    const storage = memoryStorage()
    const layouts = createRightLayouts(storage)
    const setItem = storage.setItem.bind(storage)
    storage.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError')
    }
    layouts.update('s1', (layout) => setOpen(layout, true))
    layouts.update('s2', (layout) => setOpen(layout, true))
    storage.setItem = setItem
    layouts.update('s1', (layout) => openTab(layout, 'files', ''))
    expect(readLayouts(storage).s1).toEqual(layouts.layoutFor('s1'))

    // The other tab moves on; the prune writes (s2 is gone), and this
    // page's saved value is no longer re-asserted over it, because the
    // write that carried it succeeded.
    const second = createRightLayouts(storage)
    second.update('s1', (layout) => setOpen(layout, false))
    const newer = second.layoutFor('s1')
    layouts.prune(['s1'])
    expect(readLayouts(storage).s1, 'the other tab’s value stays').toEqual(newer)
    expect(Object.keys(readLayouts(storage))).toEqual(['s1'])
  })
})
