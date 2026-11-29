import { describe, expect, it } from 'vitest'

import {
  clampRightWidth,
  defaultRightWidth,
  rightMaxWidth,
  rightMinWidth,
  rightSideMinWidth,
} from './rightWidth'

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
  it('reads the sheet’s 45% default where the window can hold it', () => {
    expect(defaultRightWidth(1440, 280)).toBe(648)
    // 1240 px is where 45% and the conversation's 400 px meet.
    expect(defaultRightWidth(1240, 280)).toBe(558)
    expect(defaultRightWidth(2560, 280)).toBe(1152)
  })

  it('gives the conversation its 400 px in a window narrower than that', () => {
    // The sheet's clamp() alone would paint 405 px at 900 and 558 at 1240,
    // past what leaves the conversation its minimum; the default follows
    // the same subtraction the drag obeys: viewport - left - 400 - 2.
    expect(defaultRightWidth(900, 280)).toBe(218)
    expect(defaultRightWidth(1000, 280)).toBe(318)
    expect(defaultRightWidth(768, 280)).toBe(86)
    // A rail leaves 442 px, so the 45% share binds first.
    expect(defaultRightWidth(900, 56)).toBe(405)
  })
})

describe('rightSideMinWidth', () => {
  it('names the narrowest window that holds the columns', () => {
    // The sidebar, the conversation's 400 px, the panel's 320 px and the
    // two 1 px rules (Ruling R15).
    expect(rightSideMinWidth(280)).toBe(1002)
    expect(rightSideMinWidth(56)).toBe(778)
  })
})
