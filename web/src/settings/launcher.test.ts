import { describe, expect, it, vi } from 'vitest'

import { createSettingsLauncher } from './launcher'

describe('createSettingsLauncher', () => {
  it('opens on General, numbers each open and switches sections only while open', () => {
    const launcher = createSettingsLauncher()
    const listener = vi.fn()
    launcher.subscribe(listener)
    launcher.select('systems')
    expect(launcher.get(), 'a closed dialog has no section to switch').toBeNull()
    launcher.open()
    expect(launcher.get()).toEqual({ id: 1, section: 'general' })
    launcher.select('systems')
    expect(launcher.get()).toEqual({ id: 1, section: 'systems' })
    launcher.close()
    launcher.open('config')
    expect(launcher.get()).toEqual({ id: 2, section: 'config' })
    expect(listener).toHaveBeenCalledTimes(4)
  })
})
