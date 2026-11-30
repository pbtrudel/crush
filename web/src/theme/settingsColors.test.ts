import { describe, expect, it } from 'vitest'

import settingsCss from '../settings/Settings.module.css?raw'
import referenceCss from '../shortcuts/Reference.module.css?raw'
import { rgbOf } from './contrast'
import { below, darkSheet, lightSheet, themes } from './sheetContrast'

// pinned measures one sheet's ink and surface pairs in both themes, and
// checks every surface it names is opaque.
function pinned(name: string, css: string, pairs: [string, string][]) {
  describe(name, () => {
    const { lightLocal, darkLocal } = themes(css)
    it('keeps every ink at 4.5:1 in the light theme', () => {
      expect(below(lightSheet, lightLocal, pairs)).toEqual([])
    })
    it('keeps every ink at 4.5:1 in the dark theme', () => {
      expect(below(darkSheet, darkLocal, pairs)).toEqual([])
    })
    it('paints opaque surfaces only', () => {
      for (const [, surface] of pairs) {
        expect(() => rgbOf(lightLocal.get(surface) ?? surface, lightSheet)).not.toThrow()
        expect(() => rgbOf(darkLocal.get(surface) ?? surface, darkSheet)).not.toThrow()
      }
    })
  })
}

pinned('the settings dialog', settingsCss, [
  ['settings-fg', 'settings-surface'],
  ['settings-secondary-fg', 'settings-surface'],
  ['settings-muted-fg', 'settings-surface'],
  ['settings-fg', 'settings-nav-active-bg'],
  ['settings-fg', 'settings-hover-bg'],
  ['settings-fg', 'settings-button-bg'],
  ['settings-error-fg', 'settings-surface'],
  ['settings-fg', 'settings-trigger-surface'],
])

pinned('the shortcuts reference', referenceCss, [
  ['ref-fg', 'ref-surface'],
  ['ref-secondary-fg', 'ref-surface'],
  ['ref-muted-fg', 'ref-surface'],
  ['ref-fg', 'ref-field-bg'],
  ['ref-muted-fg', 'ref-field-bg'],
  ['ref-fg', 'ref-badge-bg'],
])
