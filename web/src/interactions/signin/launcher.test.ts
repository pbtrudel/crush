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
    expect(launcher.get()).toMatchObject({ id: 1, provider: 'anthropic' })
    launcher.open()
    expect(launcher.get()).toMatchObject({ id: 2, provider: null })
    launcher.close()
    launcher.close()
    expect(launcher.get()).toBeNull()
    expect(calls).toBe(3)
  })

  // Each open is a new request: the dialog keys on the id, so a re-open
  // while a form is busy starts that form over (Task 12 carry).
  it('gives every open a fresh request', () => {
    const launcher = createSignInLauncher()
    launcher.open('anthropic')
    const first = launcher.get()
    launcher.open('anthropic')
    expect(launcher.get()).not.toBe(first)
    expect(launcher.get()?.id).toBe(2)
  })
})
