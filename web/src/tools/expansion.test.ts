import { describe, expect, it } from 'vitest'

import { memoryStorage } from '../app/storage'
import { clampExpansion, expansionKey, expansionStore, expansionTools, readExpansion } from './expansion'
import { toolNames } from './registry'

describe('expansion preference', () => {
  it('reads no preference from a storage that holds none', () => {
    expect(readExpansion(memoryStorage())).toEqual({})
  })

  it('reads a stored choice', () => {
    const storage = memoryStorage({ [expansionKey]: '{"edit":"expanded","bash":"collapsed"}' })
    expect(readExpansion(storage)).toEqual({ edit: 'expanded', bash: 'collapsed' })
  })

  it('falls back to the defaults for a value that is not JSON', () => {
    expect(readExpansion(memoryStorage({ [expansionKey]: '{"edit":' }))).toEqual({})
  })

  it('reads a storage that refuses the read and a browser without one', () => {
    const refusing = memoryStorage()
    refusing.getItem = () => {
      throw new Error('blocked')
    }
    expect(readExpansion(refusing)).toEqual({})
  })

  it('drops a choice the chat does not know', () => {
    expect(clampExpansion({ edit: 'expanded', write: 'huge', bash: 3, view: null })).toEqual({
      edit: 'expanded',
    })
    expect(clampExpansion('expanded')).toEqual({})
    expect(clampExpansion(null)).toEqual({})
    expect(clampExpansion(['expanded'])).toEqual({})
  })

  it('writes a choice to the storage and reads it back', () => {
    const storage = memoryStorage()
    expansionStore(storage).choose('edit', 'expanded')
    expect(storage.getItem(expansionKey)).toBe('{"edit":"expanded"}')
    expect(readExpansion(storage)).toEqual({ edit: 'expanded' })
  })

  it('answers the one store for a storage', () => {
    const storage = memoryStorage()
    const store = expansionStore(storage)
    store.choose('edit', 'expanded')
    expect(expansionStore(storage).get()).toEqual({ edit: 'expanded' })
  })

  it('takes a choice back to the default by dropping it', () => {
    const storage = memoryStorage()
    const store = expansionStore(storage)
    store.choose('edit', 'expanded')
    store.choose('edit', 'default')
    expect(store.get()).toEqual({})
    expect(storage.getItem(expansionKey)).toBe('{}')
  })

  it('keeps the choice for the page when the storage refuses the write', () => {
    const storage = memoryStorage()
    storage.setItem = () => {
      throw new Error('blocked')
    }
    const store = expansionStore(storage)
    store.choose('bash', 'collapsed')
    expect(store.get()).toEqual({ bash: 'collapsed' })
  })

  it('tells its listeners about a change, and only while they listen', () => {
    const store = expansionStore(memoryStorage())
    let calls = 0
    const stop = store.subscribe(() => {
      calls += 1
    })
    store.choose('edit', 'expanded')
    expect(calls).toBe(1)
    stop()
    store.choose('edit', 'collapsed')
    expect(calls).toBe(1)
  })

  it('offers every tool the chat draws, named once', () => {
    for (const name of toolNames) {
      expect(expansionTools, `${name} is offered`).toContain(name)
    }
    expect(expansionTools).toContain('apply_patch')
    expect(new Set(expansionTools).size).toBe(expansionTools.length)
  })
})