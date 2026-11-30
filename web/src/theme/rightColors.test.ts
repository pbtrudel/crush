import { describe, expect, it } from 'vitest'

import dockCss from '../right/Dock.module.css?raw'
import filesCss from '../right/files/FilesTab.module.css?raw'
import treeCss from '../right/files/FileTree.module.css?raw'
import guideCss from '../right/GuideTab.module.css?raw'
import imageCss from '../right/preview/ImagePreview.module.css?raw'
import previewCss from '../right/preview/Preview.module.css?raw'
import reviewCss from '../right/review/ReviewTab.module.css?raw'
import columnCss from '../right/RightColumn.module.css?raw'
import toggleCss from '../right/RightToggle.module.css?raw'
import diffCss from '../tools/DiffView.module.css?raw'
import { contrast, rgbOf } from './contrast'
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

pinned('the file tree', treeCss, [
  ['tree-fg', 'tree-surface'],
  ['tree-hidden-fg', 'tree-surface'],
  ['tree-other-fg', 'tree-surface'],
  ['tree-error-fg', 'tree-surface'],
  ['tree-fg', 'tree-current-bg'],
  ['tree-hidden-fg', 'tree-current-bg'],
  ['tree-other-fg', 'tree-current-bg'],
])

pinned('the files header', filesCss, [
  ['files-path-fg', 'files-surface'],
  ['files-tool-fg', 'files-surface'],
  ['files-tool-fg', 'files-tool-hover-bg'],
  ['files-field-fg', 'files-field-bg'],
  ['files-placeholder-fg', 'files-field-bg'],
  ['files-status-fg', 'files-surface'],
])

pinned('the preview', previewCss, [
  ['preview-path-fg', 'preview-surface'],
  ['preview-meta-fg', 'preview-surface'],
  ['preview-status-fg', 'preview-surface'],
  ['preview-tool-fg', 'preview-surface'],
  ['preview-tool-fg', 'preview-tool-hover-bg'],
  ['preview-toggle-fg', 'preview-surface'],
  ['preview-toggle-fg', 'preview-toggle-on-bg'],
])

pinned('the image preview', imageCss, [
  ['image-status-fg', 'image-surface'],
  ['image-toggle-fg', 'image-surface'],
  ['image-toggle-fg', 'image-toggle-on-bg'],
])

pinned('the review tab', reviewCss, [
  ['review-fg', 'review-surface'],
  ['review-secondary-fg', 'review-surface'],
  ['review-meta-fg', 'review-surface'],
  ['review-add-fg', 'review-surface'],
  ['review-del-fg', 'review-surface'],
  ['review-fg', 'review-tool-on-bg'],
  ['review-secondary-fg', 'review-tool-on-bg'],
  ['review-fg', 'review-field-bg'],
])

// P4 non-text: the pressed fill is a whisper on the surface, so the toggle's
// boundary carries the state and the focus ring marks every control. Both
// are 3:1 on the surface (WCAG 1.4.11).
describe('the image controls', () => {
  it('spends the business ink on the pressed boundary and the focus ring', () => {
    expect(rule(imageCss, ".toggle[aria-pressed='true']", 'border-color')).toBe('var(--image-toggle-on-border)')
    expect(rule(imageCss, '.toggle:focus-visible', 'outline')).toBe('2px solid var(--image-focus-ring)')
    expect(rule(imageCss, '.step:focus-visible', 'outline')).toBe('2px solid var(--image-focus-ring)')
  })

  it('keeps the pressed boundary and the focus ring at 3:1 in both themes', () => {
    const { lightLocal, darkLocal } = themes(imageCss)
    for (const [theme, sheet, local] of [
      ['light', lightSheet, lightLocal],
      ['dark', darkSheet, darkLocal],
    ] as const) {
      const surface = rgbOf(local.get('image-surface') ?? '', sheet)
      for (const ink of ['image-toggle-on-border', 'image-focus-ring']) {
        expect(contrast(rgbOf(local.get(ink) ?? '', sheet), surface), `${theme} ${ink}`).toBeGreaterThanOrEqual(3)
      }
    }
  })

  // The scale rides custom properties the component sets on the element, so
  // the sheet consumes it and no style attribute comes from the render.
  it('scales the image through the property the component sets', () => {
    expect(rule(imageCss, '.image', 'max-width')).toBe('100%')
    expect(rule(imageCss, ".image[data-fit='false']", 'max-width')).toBe('none')
    expect(rule(imageCss, ".image[data-fit='false']", 'width')).toBe('var(--image-zoom-width, auto)')
    expect(rule(imageCss, '.scrollport', 'overflow'), 'the scaled image scrolls the region').toBe('auto')
  })

  // A zoom at the cursor has to bind at once, so the sheet declares no
  // transition. One added later must sit inside a reduced-motion gate.
  it('zooms at once, with no transition to gate', () => {
    expect(imageCss.replace(/\/\*[\s\S]*?\*\//g, '')).not.toContain('transition')
  })
})

// The preview hands each view one scroll region that takes the focus: axe's
// scrollable-region-focusable, and CodeBlock's own pre stops scrolling
// inside it, so a long line scrolls the region and not the card.
describe('the preview scroll regions', () => {
  it('scrolls one focusable region per view', () => {
    expect(rule(previewCss, '.scroll', 'overflow')).toBe('auto')
    expect(rule(previewCss, '.scroll pre', 'overflow')).toBe('visible')
    expect(rule(previewCss, '.document', 'overflow')).toBe('auto')
    expect(rule(imageCss, '.scrollport', 'overflow')).toBe('auto')
  })

  it('wraps a code line only when the toggle asks', () => {
    const wrapped = ".code[data-wrap='true'] .scroll pre > code > span"
    expect(rule(previewCss, wrapped, 'white-space')).toBe('pre-wrap')
    expect(rule(previewCss, wrapped, 'overflow-wrap')).toBe('anywhere')
  })
})

// A rendered document holds a fenced block, display math and a table, each of
// which the chat lets scroll on its own. Inside the preview a fenced line
// wraps instead, and the document is the one scrollport, which is the one that
// takes the focus (axe's scrollable-region-focusable, both themes).
describe('the rendered Markdown document', () => {
  it('keeps its fences, math and tables from scrolling on their own', () => {
    expect(rule(previewCss, '.document pre', 'overflow')).toBe('visible')
    expect(rule(previewCss, ".document [data-math='display']", 'overflow')).toBe('visible')
    expect(rule(previewCss, '.document div:has(> table)', 'overflow')).toBe('visible')
  })

  it('wraps a fenced line instead', () => {
    const fenced = '.document pre > code > span'
    expect(rule(previewCss, fenced, 'white-space')).toBe('pre-wrap')
    expect(rule(previewCss, fenced, 'overflow-wrap')).toBe('anywhere')
  })
})

// CodeBlock's card grows to its longest line, so its banner (the language and
// Copy code) would travel off to the right with it. The banner takes the
// region's visible width and sticks to its left edge instead.
describe('the code banner', () => {
  const banner = '.scroll > div > div:first-child'

  it('stays at the region’s visible width', () => {
    expect(rule(previewCss, '.scroll', 'container-type')).toBe('inline-size')
    expect(rule(previewCss, banner, 'position')).toBe('sticky')
    expect(rule(previewCss, banner, 'left')).toBe('0')
    expect(rule(previewCss, banner, 'box-sizing'), 'its own padding is inside the width').toBe('border-box')
    expect(rule(previewCss, banner, 'width')).toBe('100cqw')
  })

  it('takes the card’s fill so the lines do not show through', () => {
    expect(rule(previewCss, banner, 'background')).toBe('inherit')
  })
})

// P4: the part of a name a search matched carries weight and underline, not
// a colour of its own: it inherits the row's ink, which the tree's pins
// hold at 4.5:1 on both fills, where DSH's business blue is 4.23:1 on
// white.
describe('the search mark', () => {
  it('takes the row ink rather than a colour of its own', () => {
    expect(rule(treeCss, '.match', 'color')).toBe('inherit')
    expect(rule(treeCss, '.match', 'background')).toBe('transparent')
    expect(rule(treeCss, '.match', 'font-weight')).toBe('600')
    expect(rule(treeCss, '.match', 'text-decoration')).toBe('underline')
  })

  it('inherits an ink that clears 4.5:1 on every row fill in both themes', () => {
    const { lightLocal, darkLocal } = themes(treeCss)
    const pairs: [string, string][] = [
      ['tree-fg', 'tree-surface'],
      ['tree-fg', 'tree-current-bg'],
    ]
    expect(below(lightSheet, lightLocal, pairs)).toEqual([])
    expect(below(darkSheet, darkLocal, pairs)).toEqual([])
  })
})

describe('the file tree error ink', () => {
  // The light error token is 4.50:1 on white, below AA once rounded down,
  // so the row ink is DiffView's mix toward red-900; the dark token mixes
  // toward red-100.
  it('pins the mixes', () => {
    const { lightLocal, darkLocal } = themes(treeCss)
    expect(lightLocal.get('tree-error-fg')).toBe(
      'color-mix(in srgb, var(--dsw-static-red-600) 85%, var(--dsw-static-red-900))',
    )
    expect(darkLocal.get('tree-error-fg')).toBe(
      'color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-100))',
    )
  })
})

// The counts sit on the tab's own surface, and the light success and error
// tokens are 2.28:1 and 4.50:1 on white: they are the mixes DiffView already
// spends on an added and a removed row, so the two sheets agree by test.
describe('the review counts', () => {
  it('pins the mixes', () => {
    const { lightLocal, darkLocal } = themes(reviewCss)
    expect(lightLocal.get('review-add-fg')).toBe(
      'color-mix(in srgb, var(--dsw-static-green-500) 45%, var(--dsw-static-green-900))',
    )
    expect(lightLocal.get('review-del-fg')).toBe(
      'color-mix(in srgb, var(--dsw-static-red-600) 85%, var(--dsw-static-red-900))',
    )
    expect(darkLocal.get('review-add-fg')).toBe('var(--dsw-alias-state-success-primary)')
    expect(darkLocal.get('review-del-fg')).toBe(
      'color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-100))',
    )
  })

  it('reuses the inks DiffView mixes for its rows', () => {
    const review = themes(reviewCss)
    const diff = themes(diffCss)
    for (const [theme, reviewLocal, diffLocal] of [
      ['light', review.lightLocal, diff.lightLocal],
      ['dark', review.darkLocal, diff.darkLocal],
    ] as const) {
      expect(reviewLocal.get('review-add-fg'), `${theme} added ink`).toBe(diffLocal.get('diff-add-fg'))
      expect(reviewLocal.get('review-del-fg'), `${theme} removed ink`).toBe(diffLocal.get('diff-del-fg'))
    }
  })
})

// P4 for the review tab: the diff it draws is the chat's DiffView, whose
// added and removed rows carry an ink on the wash each row paints. The chat
// pins the same pairs; the review tab is a second reader of those rules, and
// the control inks (the focus ring) are the tab's own non-text signals.
describe('the review diff', () => {
  pinned('the diff rows', diffCss, [
    ['diff-add-fg', 'diff-add-bg'],
    ['diff-del-fg', 'diff-del-bg'],
  ])

  it('paints the added rows on the card and the removed ones on a red wash', () => {
    const { lightLocal, darkLocal } = themes(diffCss)
    expect(lightLocal.get('diff-add-bg')).toBe('var(--dsw-alias-bg-layer-1)')
    expect(lightLocal.get('diff-del-bg')).toBe(
      'color-mix(in srgb, var(--dsw-static-red-400) 12%, var(--dsw-alias-bg-layer-2))',
    )
    expect(darkLocal.get('diff-add-bg')).toBe('var(--dsw-alias-bg-layer-1)')
    expect(darkLocal.get('diff-del-bg')).toBe(
      'color-mix(in srgb, var(--dsw-static-red-400) 12%, var(--dsw-alias-bg-layer-2))',
    )
  })

  // The focus ring marks a control without words: WCAG 1.4.11 asks 3:1 of
  // it, and the ring stands on the tab's own surface.
  it('rings the tab’s controls at 3:1 in both themes', () => {
    for (const selector of ['.tool:focus-visible', '.selector:focus-visible', '.retry:focus-visible']) {
      expect(rule(reviewCss, selector, 'outline')).toBe('2px solid var(--dsw-alias-state-business-primary)')
    }
    const { lightLocal, darkLocal } = themes(reviewCss)
    for (const [theme, sheet, local] of [
      ['light', lightSheet, lightLocal],
      ['dark', darkSheet, darkLocal],
    ] as const) {
      const surface = rgbOf(local.get('review-surface') ?? '', sheet)
      expect(
        contrast(rgbOf('var(--dsw-alias-state-business-primary)', sheet), surface),
        `${theme} focus ring`,
      ).toBeGreaterThanOrEqual(3)
    }
  })
})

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
