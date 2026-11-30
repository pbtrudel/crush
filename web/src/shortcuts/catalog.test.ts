import { describe, expect, it } from 'vitest'

import { groupTitles, keyLabel, matchShortcuts, shortcutCatalog, type ShortcutGroup } from './catalog'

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

  it('matches a description or a key, case aside', () => {
    expect(matchShortcuts('NEW LINE', false).map((entry) => entry.id)).toEqual(['composer.newline'])
    expect(matchShortcuts('tab', false).map((entry) => entry.id)).toContain('menu.pick')
    expect(matchShortcuts('ctrl', false).map((entry) => entry.id)).toContain('shortcuts.open')
    expect(matchShortcuts('⌘', true).map((entry) => entry.id)).toContain('shortcuts.open')
    expect(matchShortcuts('nothing like this', false)).toEqual([])
    expect(matchShortcuts('  ', false)).toHaveLength(shortcutCatalog.length)
  })
})
