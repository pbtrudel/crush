import { describe, expect, it } from 'vitest'

import panelCss from '../panel/SessionPanel.module.css?raw'
import toggleCss from '../panel/SessionPanelToggle.module.css?raw'
import { rgbOf } from './contrast'
import { below, darkSheet, lightSheet, themes } from './sheetContrast'

// pinned measures one sheet's ink and surface pairs in both themes, and
// checks every surface it names is opaque. Tasks 8 and 9 add their sheets
// to this file.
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

pinned('the session panel', panelCss, [
  ['panel-fg', 'panel-surface'],
  ['panel-title-fg', 'panel-surface'],
  ['panel-muted-fg', 'panel-surface'],
  ['panel-fg', 'panel-hover-bg'],
  ['panel-muted-fg', 'panel-hover-bg'],
  ['panel-error-fg', 'panel-surface'],
  ['panel-error-fg', 'panel-hover-bg'],
])

pinned('the session panel toggle', toggleCss, [
  ['toggle-fg', 'toggle-surface'],
  ['toggle-fg', 'toggle-active-bg'],
  ['toggle-active-fg', 'toggle-active-bg'],
])
