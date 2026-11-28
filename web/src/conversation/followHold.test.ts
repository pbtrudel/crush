import { describe, expect, it, vi } from 'vitest'

import { createFollowHold } from './followHold'

describe('createFollowHold', () => {
  it('tells every subscriber, and stops after unsubscribe', () => {
    const hold = createFollowHold()
    const first = vi.fn()
    const second = vi.fn()
    const stop = hold.subscribe(first)
    hold.subscribe(second)
    hold.hold()
    stop()
    hold.hold()
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(2)
  })

  it('survives a subscriber added twice, as StrictMode does', () => {
    const hold = createFollowHold()
    const listener = vi.fn()
    const a = hold.subscribe(listener)
    a()
    hold.subscribe(listener)
    hold.hold()
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
