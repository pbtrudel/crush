import { describe, expect, it } from 'vitest'

import dockCss from '../right/Dock.module.css?raw'
import guideCss from '../right/GuideTab.module.css?raw'
import columnCss from '../right/RightColumn.module.css?raw'
import toggleCss from '../right/RightToggle.module.css?raw'
import { rgbOf } from './contrast'
import { below, darkSheet, lightSheet, themes } from './sheetContrast'

// rule reads one property of one rule, so a test can pin which token a
// selector spends.
function rule(sheet: string, selector: string, property: string): string | null {
  let found: string | null = null
  const source = sheet.replace(/\/\*[\s\S]*?\*\//g, '')
  for (const block of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = block[1].split(',').map((entry) => entry.trim())
    if (!selectors.includes(selector)) {
      continue
    }
    const value = new RegExp(`${property}:\\s*([^;]+);`).exec(block[2])
    if (value) {
      found = value[1].trim()
    }
  }
  return found
}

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

// Ruling R17: the tab strip shows a thin scrollbar rather than hiding it,
// so a pointer user can see and reach the tabs past the strip's edge. The
// strip declares no scrollbar ink of its own: the theme's scrollbar sheet
// paints it, and its own tokens are what every other scroll area uses.
describe('the dock scrollbar', () => {
  it('keeps a thin horizontal scrollbar on the tab strip', () => {
    expect(rule(dockCss, '.stripTabs', 'overflow-x')).toBe('auto')
    expect(rule(dockCss, '.stripTabs', 'scrollbar-width')).toBe('thin')
    expect(dockCss, 'no rule hides the bar again').not.toContain('::-webkit-scrollbar')
  })

  it('takes the theme’s scrollbar inks, naming none of its own', () => {
    for (const property of ['scrollbar-color', 'color', 'background']) {
      expect(rule(dockCss, '.stripTabs', property)).toBeNull()
    }
  })
})
