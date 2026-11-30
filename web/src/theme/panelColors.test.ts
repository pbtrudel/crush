import { describe, expect, it } from 'vitest'

import panelCss from '../panel/SessionPanel.module.css?raw'
import toggleCss from '../panel/SessionPanelToggle.module.css?raw'
import jobsCss from '../panel/JobsSection.module.css?raw'
import teamCss from '../panel/TeamBoard.module.css?raw'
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

pinned('the shared tasks board', teamCss, [
  ['team-fg', 'team-surface'],
  ['team-secondary-fg', 'team-surface'],
  ['team-muted-fg', 'team-surface'],
  ['team-fg', 'team-hover-bg'],
  ['team-fg', 'team-field-bg'],
  ['team-fg', 'team-button-bg'],
])

pinned('the background jobs', jobsCss, [
  ['jobs-fg', 'jobs-surface'],
  ['jobs-muted-fg', 'jobs-surface'],
  ['jobs-fg', 'jobs-hover-bg'],
  ['jobs-muted-fg', 'jobs-hover-bg'],
  ['jobs-armed-fg', 'jobs-armed-bg'],
  ['jobs-error-fg', 'jobs-surface'],
  ['jobs-error-fg', 'jobs-hover-bg'],
])

// The stop's two states read differently without hover, as DSH's do: the
// armed pill carries a label at its own type size, and a refusal keeps the
// danger ink.
describe("the job stop's two states", () => {
  const source = jobsCss.replace(/\/\*[\s\S]*?\*\//g, '')
  const body = (selector: string) => new RegExp(`${selector}\\s*\\{([^}]*)\\}`).exec(source)?.[1].replace(/\s+/g, ' ').trim() ?? ''

  it('labels the armed pill', () => {
    expect(body('\\.stopLabel')).toContain('font-size: 11px')
  })

  it('keeps the danger ink on a refusal', () => {
    expect(body('\\.stopFailed')).toContain('color: var(--jobs-error-fg)')
  })
})

// The box's edge is its elevation, as in DSH: no border, and the shadow's
// hairline is border-l4, so the panel never draws two hairlines.
describe("the session panel's edge", () => {
  const source = panelCss.replace(/\/\*[\s\S]*?\*\//g, '')
  const block = /\.panel \{([^}]*)\}/.exec(source)?.[1] ?? ''

  it('draws its edge as the shadow, never as a border', () => {
    expect(block, 'the panel block is read').not.toBe('')
    expect(block, 'no border').toMatch(/border: 0;/)
    expect(block, 'the panel elevation is stroked with border-l4').toMatch(
      /--panel-shadow:\s*0 0 0 0\.5px var\(--dsw-alias-border-l4\)/,
    )
    expect(block, 'and so is the prominent one').toMatch(
      /--panel-shadow-prominent:\s*0 0 0 0\.5px var\(--dsw-alias-border-l4\)/,
    )
  })
})
