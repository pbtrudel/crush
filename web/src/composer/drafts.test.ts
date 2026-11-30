import { describe, expect, it } from 'vitest'

import { memoryStorage } from '../app/storage'
import { normalizeDraft, textDraft } from './draft'
import {
  clearDrafts,
  draftsKey,
  loadDraft,
  maxDraftUnits,
  maxStoredDrafts,
  maxStoredUnits,
  newSessionKey,
  pruneDrafts,
  saveDraft,
} from './drafts'

// failingStorage refuses the first `failures` writes, then behaves like the
// storage it wraps, so a test can pin the save retry.
function failingStorage(base: Storage, failures = 1): Storage {
  let remaining = failures
  return {
    get length() {
      return base.length
    },
    clear: () => base.clear(),
    getItem: (key: string) => base.getItem(key),
    key: (index: number) => base.key(index),
    removeItem: (key: string) => base.removeItem(key),
    setItem: (key: string, value: string) => {
      if (remaining > 0) {
        remaining -= 1
        throw new Error('QuotaExceededError')
      }
      base.setItem(key, value)
    },
  }
}

describe('the drafts store', () => {
  it('uses the documented unit caps', () => {
    expect(maxDraftUnits).toBe(64 * 1024)
    expect(maxStoredUnits).toBe(1024 * 1024)
  })

  it('keeps one draft per session and one for a session not created yet', () => {
    const storage = memoryStorage()
    saveDraft(storage, 's1', textDraft('first'))
    saveDraft(storage, null, textDraft('brand new'))
    expect(loadDraft(storage, 's1')).toEqual(textDraft('first'))
    expect(loadDraft(storage, null)).toEqual(textDraft('brand new'))
    expect(loadDraft(storage, 's2').parts).toEqual([])
    expect(Object.keys(JSON.parse(storage.getItem(draftsKey) ?? '{}'))).toEqual([
      's1',
      newSessionKey,
    ])
  })

  it('forgets a draft that went empty', () => {
    const storage = memoryStorage()
    saveDraft(storage, 's1', textDraft('x'))
    saveDraft(storage, 's1', textDraft('  '))
    expect(storage.getItem(draftsKey)).toBe('{}')
  })

  it('keeps the previous draft when the new one is over the unit cap', () => {
    const storage = memoryStorage()
    saveDraft(storage, 's1', textDraft('kept'))
    expect(saveDraft(storage, 's1', textDraft('x'.repeat(maxDraftUnits)))).toBe(false)
    expect(loadDraft(storage, 's1')).toEqual(textDraft('kept'))
  })

  it('accepts a draft just under the unit cap', () => {
    const storage = memoryStorage()
    expect(saveDraft(storage, 's1', textDraft('x'.repeat(maxDraftUnits - 100)))).toBe(true)
    expect(loadDraft(storage, 's1').parts).toHaveLength(1)
  })

  it('reads past malformed storage and malformed parts', () => {
    const storage = memoryStorage({ [draftsKey]: 'not json' })
    expect(loadDraft(storage, 's1').parts).toEqual([])
    storage.setItem(
      draftsKey,
      JSON.stringify({
        s1: [{ kind: 'text', text: 'ok' }, { kind: 'chip', x: 1 }, 'junk'],
      }),
    )
    expect(loadDraft(storage, 's1')).toEqual(textDraft('ok'))
  })

  it('strips a forged chip character from a stored draft', () => {
    const storage = memoryStorage({
      [draftsKey]: JSON.stringify({ s1: [{ kind: 'text', text: 'a\uFFFCb' }] }),
    })
    expect(loadDraft(storage, 's1')).toEqual(textDraft('ab'))
  })

  it('drops a stored chip whose label, path, name or id is blank', () => {
    const storage = memoryStorage({
      [draftsKey]: JSON.stringify({
        s1: [
          { kind: 'command', id: 'note', label: '' },
          { kind: 'command', id: '', label: '/note' },
          { kind: 'command', id: 'note', label: '   ' },
          { kind: 'mention', path: '' },
          { kind: 'skill', name: ' ' },
          { kind: 'command', id: 'ok', label: '/ok' },
          { kind: 'mention', path: 'a.go' },
          { kind: 'skill', name: 'go-tests' },
          { kind: 'text', text: 'ok' },
        ],
      }),
    })
    expect(loadDraft(storage, 's1')).toEqual(
      normalizeDraft([
        { kind: 'command', id: 'ok', label: '/ok' },
        { kind: 'mention', path: 'a.go' },
        { kind: 'skill', name: 'go-tests' },
        { kind: 'text', text: 'ok' },
      ]),
    )
  })

  it('prunes the drafts of sessions that are gone, keeping the new-session one', () => {
    const storage = memoryStorage()
    saveDraft(storage, 's1', textDraft('a'))
    saveDraft(storage, 's2', textDraft('b'))
    saveDraft(storage, null, textDraft('c'))
    pruneDrafts(storage, ['s2'])
    expect(loadDraft(storage, 's1').parts).toEqual([])
    expect(loadDraft(storage, 's2')).toEqual(textDraft('b'))
    expect(loadDraft(storage, null)).toEqual(textDraft('c'))
  })

  it('bounds the map to the most recently written drafts', () => {
    const storage = memoryStorage()
    for (let index = 0; index <= maxStoredDrafts; index += 1) {
      saveDraft(storage, `s${index}`, textDraft(`draft ${index}`))
    }
    const stored = JSON.parse(storage.getItem(draftsKey) ?? '{}') as Record<string, unknown>
    expect(Object.keys(stored)).toHaveLength(maxStoredDrafts)
    expect(loadDraft(storage, 's0').parts).toEqual([])
    expect(loadDraft(storage, `s${maxStoredDrafts}`)).toEqual(textDraft(`draft ${maxStoredDrafts}`))
    expect(storage.length).toBe(1)
  })

  it('keeps a rewritten draft when the map is full', () => {
    const storage = memoryStorage()
    for (let index = 0; index < maxStoredDrafts; index += 1) {
      saveDraft(storage, `s${index}`, textDraft(`draft ${index}`))
    }
    saveDraft(storage, 's0', textDraft('edited'))
    saveDraft(storage, 'new', textDraft('newest'))
    expect(loadDraft(storage, 's0')).toEqual(textDraft('edited'))
    expect(loadDraft(storage, 's1').parts).toEqual([])
    expect(loadDraft(storage, 'new')).toEqual(textDraft('newest'))
  })

  const bigText = 'x'.repeat(60_000)

  it('evicts the oldest-updated drafts when the map passes its unit cap', () => {
    const storage = memoryStorage()
    for (let index = 0; index < 18; index += 1) {
      expect(saveDraft(storage, `s${index}`, textDraft(bigText))).toBe(true)
    }
    const serialized = storage.getItem(draftsKey) ?? ''
    expect(serialized.length).toBeLessThanOrEqual(maxStoredUnits)
    expect(loadDraft(storage, 's0').parts).toEqual([])
    expect(loadDraft(storage, 's17')).toEqual(textDraft(bigText))
  })

  it('moves a rewritten draft to the newest slot before evicting', () => {
    const storage = memoryStorage()
    for (let index = 0; index < 17; index += 1) {
      saveDraft(storage, `s${index}`, textDraft(bigText))
    }
    saveDraft(storage, 's0', textDraft(bigText))
    saveDraft(storage, 's17', textDraft(bigText))
    expect(loadDraft(storage, 's0')).toEqual(textDraft(bigText))
    expect(loadDraft(storage, 's1').parts).toEqual([])
    expect(loadDraft(storage, 's17')).toEqual(textDraft(bigText))
  })

  it('evicts one more entry and retries once when a write fails', () => {
    const base = memoryStorage()
    saveDraft(base, 'oldest', textDraft('oldest'))
    saveDraft(base, 'older', textDraft('older'))
    const storage = failingStorage(base)
    expect(saveDraft(storage, 'new', textDraft('new'))).toBe(true)
    expect(loadDraft(storage, 'new')).toEqual(textDraft('new'))
    expect(loadDraft(storage, 'oldest').parts).toEqual([])
    expect(loadDraft(storage, 'older')).toEqual(textDraft('older'))
  })

  it('keeps the previous draft when the storage keeps refusing', () => {
    const base = memoryStorage()
    saveDraft(base, 's1', textDraft('kept'))
    const storage = failingStorage(base, Number.POSITIVE_INFINITY)
    expect(saveDraft(storage, 's1', textDraft('new'))).toBe(false)
    expect(loadDraft(storage, 's1')).toEqual(textDraft('kept'))
  })
})

describe('clearDrafts', () => {
  it('removes every saved draft and nothing else', () => {
    const storage = memoryStorage({ [draftsKey]: '{"s1":{"text":"hi"}}', 'crush.theme': 'dark' })
    expect(clearDrafts(storage)).toBe(true)
    expect(storage.getItem(draftsKey)).toBeNull()
    expect(storage.getItem('crush.theme')).toBe('dark')
  })

  it('answers false when the storage refuses', () => {
    const blocked = { ...memoryStorage(), removeItem: () => { throw new Error('blocked') } } as Storage
    expect(clearDrafts(blocked)).toBe(false)
  })
})
