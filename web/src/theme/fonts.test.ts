import { describe, expect, it } from 'vitest'

import { memoryStorage } from '../app/storage'
import { applyFonts, clampFonts, createFontStore, defaultFonts, fontsKey, readFonts } from './fonts'

describe('the font sizes', () => {
  it('default to DSH’s 14, 11 and 13', () => {
    expect(readFonts(memoryStorage())).toEqual({ text: 14, code: 11, terminal: 13 })
  })

  it('read a corrupt, foreign or hand-edited value as the defaults or the nearest size', () => {
    expect(readFonts(memoryStorage({ [fontsKey]: '{not json' }))).toEqual(defaultFonts)
    expect(readFonts(memoryStorage({ [fontsKey]: '"big"' }))).toEqual(defaultFonts)
    expect(readFonts(memoryStorage({ [fontsKey]: '{"text":99,"code":"x","terminal":12.6}' }))).toEqual({
      text: 20,
      code: 11,
      terminal: 13,
    })
    expect(clampFonts({ text: 1 })).toEqual({ text: 12, code: 11, terminal: 13 })
  })

  it('reads a storage that throws as the defaults', () => {
    const blocked = { ...memoryStorage(), getItem: () => { throw new Error('blocked') } } as Storage
    expect(readFonts(blocked)).toEqual(defaultFonts)
  })

  it('apply as custom properties on the root', () => {
    const root = document.createElement('div')
    applyFonts(root, { text: 16, code: 12, terminal: 14 })
    expect(root.style.getPropertyValue('--crush-font-size-text')).toBe('16px')
    expect(root.style.getPropertyValue('--crush-font-size-code')).toBe('12px')
    expect(root.style.getPropertyValue('--crush-font-size-terminal')).toBe('14px')
    expect(root.getAttribute('style')).not.toContain('color')
  })

  it('save each change and a reset', () => {
    const storage = memoryStorage()
    const fonts = createFontStore(storage)
    fonts.change('text', 17)
    expect(fonts.get().text).toBe(17)
    expect(JSON.parse(storage.getItem(fontsKey) ?? '{}')).toEqual({ text: 17, code: 11, terminal: 13 })
    fonts.change('code', 40)
    expect(fonts.get().code, 'a change clamps to its range').toBe(16)
    fonts.reset()
    expect(fonts.get()).toEqual(defaultFonts)
    expect(storage.getItem(fontsKey)).toBeNull()
  })
})
