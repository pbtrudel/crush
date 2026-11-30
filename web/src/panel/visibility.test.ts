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

  it('flips the saved preference when the body has room', () => {
    const storage = memoryStorage()
    const panel = createPanelVisibility(storage)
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
})
