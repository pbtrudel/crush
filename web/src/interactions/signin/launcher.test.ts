import { describe, expect, it } from 'vitest'

import { createSignInLauncher } from './launcher'

describe('createSignInLauncher', () => {
  it('opens on a provider or on the list, and closes', () => {
    const launcher = createSignInLauncher()
    let calls = 0
    launcher.subscribe(() => {
      calls += 1
    })
    expect(launcher.get()).toBeNull()
    launcher.open('anthropic')
    expect(launcher.get()).toEqual({ provider: 'anthropic' })
    launcher.open()
    expect(launcher.get()).toEqual({ provider: null })
    launcher.close()
    launcher.close()
    expect(launcher.get()).toBeNull()
    expect(calls).toBe(3)
  })
})
