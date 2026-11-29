import { describe, expect, it } from 'vitest'

import { clampRightWidth, defaultRightWidth, rightMaxWidth, rightMinWidth } from './rightWidth'

describe('clampRightWidth', () => {
  it('keeps a drag inside its bounds and whole pixels', () => {
    expect(clampRightWidth(600.4, 1440, 280)).toBe(600)
    // 70% of 1440 is 1008, but the conversation keeps 400 px beside a
    // 280 px sidebar and two 1 px rules: 758.
    expect(clampRightWidth(2000, 1440, 280)).toBe(758)
    expect(clampRightWidth(100, 1440, 280)).toBe(rightMinWidth)
  })

  it('answers the floor when the window has no room for more', () => {
    expect(clampRightWidth(500, 900, 280)).toBe(rightMinWidth)
  })
})

describe('rightMaxWidth', () => {
  it('answers the width that leaves the conversation its 400 px', () => {
    expect(rightMaxWidth(1440, 280)).toBe(758)
    expect(rightMaxWidth(1440, 56)).toBe(982)
    // 70% of the viewport is the ceiling once the center fits.
    expect(rightMaxWidth(2560, 280)).toBe(1792)
  })

  it('never falls under the floor a drag starts from', () => {
    expect(rightMaxWidth(900, 280)).toBe(rightMinWidth)
  })
})

describe('defaultRightWidth', () => {
  it('reads the sheet’s 45% default inside the drag’s bounds', () => {
    expect(defaultRightWidth(1440, 280)).toBe(648)
    // 45% of 900 is 405, but this window cannot give the conversation its
    // 400 px beside the sidebar, so the panel opens at its floor.
    expect(defaultRightWidth(900, 280)).toBe(rightMinWidth)
  })
})
