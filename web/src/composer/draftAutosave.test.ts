import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { memoryStorage } from '../app/storage'
import { textDraft } from './draft'
import { createDraftAutosave, draftSaveDelay } from './draftAutosave'
import { draftsKey, loadDraft } from './drafts'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('the draft autosave', () => {
  it('saves once the 250 ms idle window closes', () => {
    const storage = memoryStorage()
    const autosave = createDraftAutosave(storage, 's1')
    expect(draftSaveDelay).toBe(250)
    autosave.schedule(textDraft('h'))
    vi.advanceTimersByTime(draftSaveDelay - 1)
    expect(loadDraft(storage, 's1').parts).toEqual([])
    autosave.schedule(textDraft('he'))
    vi.advanceTimersByTime(draftSaveDelay - 1)
    expect(loadDraft(storage, 's1').parts).toEqual([])
    vi.advanceTimersByTime(1)
    expect(loadDraft(storage, 's1')).toEqual(textDraft('he'))
    autosave.dispose()
  })

  it('writes every session draft under the one storage key', () => {
    const storage = memoryStorage()
    const autosave = createDraftAutosave(storage, 's1')
    autosave.schedule(textDraft('one'))
    autosave.flush()
    autosave.setSession('s2')
    autosave.schedule(textDraft('two'))
    autosave.flush()
    expect(storage.length).toBe(1)
    expect(storage.getItem(draftsKey)).not.toBeNull()
    expect(loadDraft(storage, 's1')).toEqual(textDraft('one'))
    expect(loadDraft(storage, 's2')).toEqual(textDraft('two'))
    autosave.dispose()
  })

  it('flushes when the page is hidden away', () => {
    const storage = memoryStorage()
    const autosave = createDraftAutosave(storage, 's1')
    autosave.schedule(textDraft('bye'))
    window.dispatchEvent(new Event('pagehide'))
    expect(loadDraft(storage, 's1')).toEqual(textDraft('bye'))
    autosave.dispose()
  })

  it('flushes before the page unloads', () => {
    const storage = memoryStorage()
    const autosave = createDraftAutosave(storage, 's1')
    autosave.schedule(textDraft('bye'))
    window.dispatchEvent(new Event('beforeunload'))
    expect(loadDraft(storage, 's1')).toEqual(textDraft('bye'))
    autosave.dispose()
  })

  it('flushes the old session before switching to the new one', () => {
    const storage = memoryStorage()
    const autosave = createDraftAutosave(storage, 's1')
    autosave.schedule(textDraft('old session'))
    autosave.setSession('s2')
    expect(loadDraft(storage, 's1')).toEqual(textDraft('old session'))
    autosave.schedule(textDraft('new session'))
    vi.advanceTimersByTime(draftSaveDelay)
    expect(loadDraft(storage, 's2')).toEqual(textDraft('new session'))
    autosave.dispose()
  })

  it('flushes on dispose and stops saving afterwards', () => {
    const storage = memoryStorage()
    const autosave = createDraftAutosave(storage, 's1')
    autosave.schedule(textDraft('left'))
    autosave.dispose()
    expect(loadDraft(storage, 's1')).toEqual(textDraft('left'))
    autosave.schedule(textDraft('ignored'))
    vi.advanceTimersByTime(draftSaveDelay)
    expect(loadDraft(storage, 's1')).toEqual(textDraft('left'))
  })
})
