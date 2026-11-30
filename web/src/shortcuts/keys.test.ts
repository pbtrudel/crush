import { describe, expect, it } from 'vitest'

import { isReferenceChord } from './keys'

const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init)

describe('isReferenceChord', () => {
  it('takes Ctrl+/ off macOS and Cmd+/ on it', () => {
    expect(isReferenceChord(key({ key: '/', code: 'Slash', ctrlKey: true }), false)).toBe(true)
    expect(isReferenceChord(key({ key: '/', code: 'Slash', metaKey: true }), true)).toBe(true)
    expect(isReferenceChord(key({ key: '/', code: 'Slash', metaKey: true }), false)).toBe(false)
    expect(isReferenceChord(key({ key: '/', code: 'Slash', ctrlKey: true }), true)).toBe(false)
  })

  it('refuses the slash alone, Alt, and a shifted slash key', () => {
    expect(isReferenceChord(key({ key: '/', code: 'Slash' }), false)).toBe(false)
    expect(isReferenceChord(key({ key: '/', code: 'Slash', ctrlKey: true, altKey: true }), false)).toBe(false)
    expect(isReferenceChord(key({ key: '?', code: 'Slash', ctrlKey: true, shiftKey: true }), false)).toBe(false)
  })

  it('takes a layout whose slash needs Shift', () => {
    // A German keyboard types / as Shift+7.
    expect(isReferenceChord(key({ key: '/', code: 'Digit7', ctrlKey: true, shiftKey: true }), false)).toBe(true)
  })

  // The composer's own word-move chord is Ctrl+Arrow, not this one.
  it('refuses another key with the modifier', () => {
    expect(isReferenceChord(key({ key: 'k', code: 'KeyK', ctrlKey: true }), false)).toBe(false)
  })
})
