import { describe, expect, it } from 'vitest'

import {
  entryLabel,
  groupTitles,
  keyLabel,
  matchShortcuts,
  shortcutCatalog,
  type ShortcutGroup,
} from './catalog'

describe('the shortcut catalog', () => {
  it('names the platform modifier', () => {
    expect(keyLabel('Mod', true)).toBe('⌘')
    expect(keyLabel('Mod', false)).toBe('Ctrl')
    expect(keyLabel('Enter', true)).toBe('Enter')
  })

  it('opens with the reference itself and documents the menu keys', () => {
    expect(shortcutCatalog[0]).toMatchObject({ id: 'shortcuts.open', keys: [['Mod', '/']] })
    const pick = shortcutCatalog.find((entry) => entry.id === 'menu.pick')
    expect(pick?.keys).toEqual([['Enter'], ['Tab']])
  })

  // The list is only worth showing if every row is on a real behaviour:
  // each id is unique, every group has a title, and no row is keyless.
  it('keeps one row per id, in a titled group, with keys', () => {
    const ids = shortcutCatalog.map((entry) => entry.id)
    expect(new Set(ids).size).toBe(ids.length)
    const groups = new Set<ShortcutGroup>(shortcutCatalog.map((entry) => entry.group))
    for (const group of groups) {
      expect(groupTitles[group], group).toBeTruthy()
    }
    for (const entry of shortcutCatalog) {
      expect(entry.keys.length, entry.id).toBeGreaterThan(0)
      for (const chord of entry.keys) {
        expect(chord.length, entry.id).toBeGreaterThan(0)
      }
    }
  })

  // The Task 16 review's four missing rows, each read from its handler.
  it('names the option key and the panel tab order', () => {
    expect(keyLabel('Alt', true)).toBe('⌥')
    expect(keyLabel('Alt', false)).toBe('Alt')
    expect(shortcutCatalog.find((entry) => entry.id === 'pane.move')?.keys).toEqual([
      ['←'],
      ['→'],
      ['Home'],
      ['End'],
    ])
    expect(shortcutCatalog.find((entry) => entry.id === 'pane.close')?.keys).toEqual([
      ['Delete'],
      ['Backspace'],
    ])
  })

  it('documents the model and reasoning pickers and the word chord', () => {
    const word = shortcutCatalog.find((entry) => entry.id === 'composer.word')
    expect(word?.keys).toEqual([
      ['Alt', '←'],
      ['Alt', '→'],
    ])
    expect(word?.label, 'Ctrl moves a word too').toMatch(/Ctrl/)
    expect(shortcutCatalog.find((entry) => entry.id === 'picker.move')?.keys).toEqual([
      ['↑'],
      ['↓'],
      ['←'],
      ['→'],
    ])
    expect(shortcutCatalog.find((entry) => entry.id === 'picker.choose')?.keys).toEqual([
      ['Enter'],
      ['Space'],
    ])
    expect(shortcutCatalog.find((entry) => entry.id === 'reasoning.move')?.keys).toEqual([
      ['↑'],
      ['↓'],
      ['←'],
      ['→'],
    ])
    expect(shortcutCatalog.find((entry) => entry.id === 'reasoning.choose')?.keys).toEqual([
      ['Enter'],
      ['Space'],
    ])
    expect(shortcutCatalog.find((entry) => entry.id === 'picker.filter')?.keys).toEqual([['Enter']])
  })

  // macOS takes the option key for a word at a time: the row drops its Ctrl
  // note there (Task 18 carry).
  it('drops the Ctrl note from the word row on macOS', () => {
    const word = shortcutCatalog.find((entry) => entry.id === 'composer.word')
    expect(word).toBeDefined()
    expect(entryLabel(word!, true)).not.toMatch(/Ctrl/)
    expect(entryLabel(word!, false)).toMatch(/Ctrl/)
    expect(entryLabel(shortcutCatalog[0], true)).toBe('Show the keyboard shortcuts')
  })

  it('matches a description or a key, case aside', () => {
    expect(matchShortcuts('NEW LINE', false).map((entry) => entry.id)).toEqual(['composer.newline'])
    expect(matchShortcuts('tab', false).map((entry) => entry.id)).toContain('menu.pick')
    expect(matchShortcuts('ctrl', false).map((entry) => entry.id)).toContain('shortcuts.open')
    expect(matchShortcuts('⌘', true).map((entry) => entry.id)).toContain('shortcuts.open')
    expect(matchShortcuts('nothing like this', false)).toEqual([])
    expect(matchShortcuts('  ', false)).toHaveLength(shortcutCatalog.length)
  })
})
