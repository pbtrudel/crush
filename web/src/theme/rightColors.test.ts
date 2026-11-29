import { describe, expect, it } from 'vitest'

import dockCss from '../right/Dock.module.css?raw'
import guideCss from '../right/GuideTab.module.css?raw'
import columnCss from '../right/RightColumn.module.css?raw'
import toggleCss from '../right/RightToggle.module.css?raw'
import { rgbOf } from './contrast'
import { below, darkSheet, lightSheet, themes } from './sheetContrast'

// pinned measures one sheet's ink and surface pairs in both themes, and
// checks every surface it names is opaque: an alpha colour composites over
// whatever is behind it, which no test can measure.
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

pinned('the dock', dockCss, [
  ['dock-tab-fg', 'dock-surface'],
  ['dock-tab-fg', 'dock-tab-hover-bg'],
  ['dock-tab-active-fg', 'dock-tab-active-bg'],
  ['dock-control-fg', 'dock-surface'],
  ['dock-control-fg', 'dock-tab-hover-bg'],
  ['dock-empty-fg', 'dock-surface'],
])

pinned('the guide', guideCss, [
  ['guide-entry-fg', 'guide-entry-bg'],
  ['guide-description-fg', 'guide-entry-bg'],
  ['guide-empty-fg', 'guide-surface'],
])

pinned('the column', columnCss, [['column-fg', 'column-surface']])

pinned('the header toggle', toggleCss, [
  ['toggle-fg', 'toggle-surface'],
  ['toggle-fg', 'toggle-hover-bg'],
])
