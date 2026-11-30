import { describe, expect, it } from 'vitest'

import { memoryStorage } from '../app/storage'
import { createPanelVisibility, panelKey, presentationOf } from './visibility'

describe('createPanelVisibility', () => {
  it('starts docked, and reads only "hidden" as hidden', () => {
    expect(createPanelVisibility(memoryStorage()).get().docked).toBe(true)
    expect(createPanelVisibility(memoryStorage({ [panelKey]: 'hidden' })).get().docked).toBe(false)
    expect(createPanelVisibility(memoryStorage({ [panelKey]: 'docked' })).get().docked).toBe(true)
    expect(
      createPanelVisibility(memoryStorage({ [panelKey]: '{"docked":false}' })).get().docked,
      'a corrupt value reads as the default',
    ).toBe(true)
  })

  it('reads a storage that throws as docked', () => {
    const broken = {
      ...memoryStorage(),
      getItem: () => {
        throw new Error('blocked')
      },
    } as Storage
    expect(createPanelVisibility(broken).get().docked).toBe(true)
  })

  it('flips the saved preference when the body has room and something to show', () => {
    const storage = memoryStorage()
    const panel = createPanelVisibility(storage)
    panel.reportContent(true)
    panel.reportFit(true)
    expect(presentationOf(panel.get(), 's1')).toBe('docked')
    expect(presentationOf(panel.get(), 's2'), 'docking is one preference for every session').toBe('docked')
    panel.toggle('s1')
    expect(presentationOf(panel.get(), 's1')).toBe('hidden')
    expect(storage.getItem(panelKey)).toBe('hidden')
    panel.toggle('s1')
    expect(storage.getItem(panelKey)).toBe('docked')
  })

  it('opens one session’s overlay when the body has no room', () => {
    const panel = createPanelVisibility(memoryStorage())
    panel.reportFit(false)
    expect(presentationOf(panel.get(), 's1'), 'a docked preference without room shows nothing').toBe('hidden')
    panel.toggle('s1')
    expect(presentationOf(panel.get(), 's1')).toBe('overlay')
    expect(presentationOf(panel.get(), 's2')).toBe('hidden')
    panel.closeOverlay('s2')
    expect(presentationOf(panel.get(), 's1'), 'another session cannot close it').toBe('overlay')
    panel.toggle('s1')
    expect(presentationOf(panel.get(), 's1')).toBe('hidden')
  })

  it('closes the overlay once the body has room to dock', () => {
    const panel = createPanelVisibility(memoryStorage({ [panelKey]: 'hidden' }))
    panel.reportFit(false)
    panel.toggle('s1')
    panel.reportFit(true)
    expect(panel.get().overlay).toBeNull()
  })

  // Ruling R17: a press on a wide body whose panel has nothing to show
  // answers with the overlay, and never writes the preference.
  it('answers an empty panel with the overlay, docked or not, without saving', () => {
    const storage = memoryStorage()
    const panel = createPanelVisibility(storage)
    panel.reportFit(true)
    expect(presentationOf(panel.get(), 's1'), 'the shape is the dock; the aside hides an empty one').toBe('docked')
    panel.toggle('s1')
    expect(panel.get().overlay).toBe('s1')
    expect(presentationOf(panel.get(), 's1'), 'the answer is the overlay').toBe('overlay')
    expect(storage.getItem(panelKey), 'nothing is saved').toBeNull()
    panel.toggle('s1')
    expect(panel.get().overlay).toBeNull()
    expect(storage.getItem(panelKey), 'still nothing saved').toBeNull()
  })

  it('keeps an empty panel’s overlay through a resize that finds the room it already had', () => {
    const panel = createPanelVisibility(memoryStorage())
    panel.reportFit(true)
    panel.toggle('s1')
    panel.reportFit(true)
    expect(panel.get().overlay, 'the room was there all along').toBe('s1')
    panel.reportFit(false)
    expect(panel.get().overlay).toBe('s1')
  })

  // A panel with something to show docks and hides as it always did.
  it('toggles the preference once a section has something to show', () => {
    const storage = memoryStorage()
    const panel = createPanelVisibility(storage)
    panel.reportFit(true)
    panel.reportContent(true)
    panel.toggle('s1')
    expect(storage.getItem(panelKey)).toBe('hidden')
    expect(presentationOf(panel.get(), 's1')).toBe('hidden')
    panel.toggle('s1')
    expect(storage.getItem(panelKey)).toBe('docked')
    expect(presentationOf(panel.get(), 's1')).toBe('docked')
  })
})
