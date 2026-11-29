import { describe, expect, it } from 'vitest'

import composerCss from '../composer/Composer.module.css?raw'
import approvalCss from '../interactions/ApprovalCard.module.css?raw'
import noticesCss from '../interactions/GlobalNotices.module.css?raw'
import modalCss from '../interactions/Modal.module.css?raw'
import questionCss from '../interactions/QuestionCard.module.css?raw'
import signInCss from '../interactions/signin/SignInDialog.module.css?raw'
import liveShellCss from '../conversation/LiveShell.module.css?raw'
import diffCss from '../tools/DiffView.module.css?raw'
import { contrast, rgbOf, vars } from './contrast'
import app from './app.css?raw'
import design from './design-platform.css?raw'

const light = new Map([...vars(design, 'light'), ...vars(app, 'light')])
const dark = new Map([...vars(design, 'dark'), ...vars(app, 'dark')])

// below answers every ink of pairs under 4.5:1 on its surface. A pair names
// custom properties of the local sheet or a literal token.
export function below(sheet: Map<string, string>, local: Map<string, string>, pairs: [string, string][]) {
  return pairs
    .map(([ink, surface]) => {
      const ratio = contrast(rgbOf(local.get(ink) ?? ink, sheet), rgbOf(local.get(surface) ?? surface, sheet))
      return { ink, surface, ratio: Number(ratio.toFixed(2)) }
    })
    .filter((entry) => entry.ratio < 4.5)
}

// themes reads a sheet's light block, and its dark block on top of it.
export function themes(css: string) {
  const lightLocal = vars(css, 'light')
  return { lightLocal, darkLocal: new Map([...lightLocal, ...vars(css, 'dark')]) }
}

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

describe('approval card colours', () => {
  const pairs: [string, string][] = [
    ['approval-fg', 'approval-surface'],
    ['approval-detail-fg', 'approval-surface'],
    ['approval-strip-fg', 'approval-strip-bg'],
    ['approval-danger-fg', 'approval-surface'],
    ['approval-allow-fg', 'approval-allow-bg'],
  ]
  const { lightLocal, darkLocal } = themes(approvalCss)

  it('keeps every ink at 4.5:1 in the light theme', () => {
    expect(below(light, lightLocal, pairs)).toEqual([])
  })

  it('keeps every ink at 4.5:1 in the dark theme', () => {
    expect(below(dark, darkLocal, pairs)).toEqual([])
  })

  // The warning token is 1.99:1 on its own tint in the light theme, so the
  // strip ink is mixed halfway toward the deep end of the amber ramp
  // (5.02:1); the dark theme's amber-500 is 7.20:1 on amber-900 as it is.
  it('pins the strip and danger inks', () => {
    expect(lightLocal.get('approval-strip-fg')).toBe(
      'color-mix(in srgb, var(--dsw-static-amber-500) 50%, var(--dsw-static-amber-900))',
    )
    expect(darkLocal.get('approval-strip-fg')).toBe('var(--dsw-static-amber-500)')
    expect(lightLocal.get('approval-danger-fg')).toBe(
      'color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-900))',
    )
    expect(darkLocal.get('approval-danger-fg')).toBe(
      'color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-100))',
    )
  })

  // A card is only legible if nothing behind it shows through, in either
  // theme. The token itself is the theme's input surface, never a tint.
  it('paints the card on an opaque surface', () => {
    expect(lightLocal.get('approval-surface')).toBe('var(--dsw-specific-input-major)')
    expect(rgbOf(lightLocal.get('approval-surface') ?? '', light)).toEqual([255, 255, 255])
    expect(rgbOf(darkLocal.get('approval-surface') ?? '', dark)).toEqual([44, 44, 46])
  })

  // A flagged request denies on Enter and paints its approving buttons in
  // the error ink: the surface pair above is what the transparent button
  // shows through.
  it('paints the approving buttons of a flagged request in the error ink', () => {
    expect(rule(approvalCss, '.danger .approve', 'color')).toBe('var(--approval-danger-fg)')
    expect(rule(approvalCss, '.danger .approve', 'background')).toBe('transparent')
  })
})

describe('question card colours', () => {
  // Every ink the card paints: the question and its description, the option
  // labels and descriptions on the plain, hovered and checked rows, the
  // pager and the confirm copy, and the buttons, including the primary pair.
  const pairs: [string, string][] = [
    ['question-fg', 'question-surface'],
    ['question-secondary-fg', 'question-surface'],
    ['question-fg', 'question-hover-bg'],
    ['question-secondary-fg', 'question-hover-bg'],
    ['question-fg', 'question-selected-bg'],
    ['question-secondary-fg', 'question-selected-bg'],
    ['question-primary-fg', 'question-primary-bg'],
  ]
  const { lightLocal, darkLocal } = themes(questionCss)

  it('keeps every ink at 4.5:1 in the light theme', () => {
    expect(below(light, lightLocal, pairs)).toEqual([])
  })

  it('keeps every ink at 4.5:1 in the dark theme', () => {
    expect(below(dark, darkLocal, pairs)).toEqual([])
  })

  // A card is only legible if nothing behind it shows through, in either
  // theme. The token itself is the theme's input surface, never a tint.
  it('paints the card on an opaque surface', () => {
    expect(lightLocal.get('question-surface')).toBe('var(--dsw-specific-input-major)')
    expect(rgbOf(lightLocal.get('question-surface') ?? '', light)).toEqual([255, 255, 255])
    expect(rgbOf(darkLocal.get('question-surface') ?? '', dark)).toEqual([44, 44, 46])
  })

  // The checked and hovered rows paint their own surface, so the inks above
  // are measured on these too.
  it('pins the checked and hovered rows', () => {
    expect(lightLocal.get('question-selected-bg')).toBe('var(--dsw-alias-bg-base)')
    expect(darkLocal.get('question-selected-bg')).toBe('var(--dsw-alias-bg-layer-1)')
    expect(lightLocal.get('question-hover-bg')).toBe('var(--dsw-static-neutral-bluish-75)')
    expect(darkLocal.get('question-hover-bg')).toBe('var(--dsw-static-neutral-bluish-800)')
  })

  // Both primary pairs are the theme's brand button: a 70/30 mix in the
  // light theme and the business alias in the dark theme, each with the
  // ink the other theme's ramp end allows.
  it('pins the primary button inks', () => {
    expect(lightLocal.get('question-primary-bg')).toBe(
      'color-mix(in srgb, var(--dsw-static-deepseek-500) 70%, var(--dsw-static-deepseek-900))',
    )
    expect(darkLocal.get('question-primary-bg')).toBe('var(--dsw-alias-state-business-primary)')
    expect(lightLocal.get('question-primary-fg')).toBe('#ffffff')
    expect(darkLocal.get('question-primary-fg')).toBe(
      'color-mix(in srgb, var(--dsw-static-deepseek-800) 50%, var(--dsw-static-deepseek-900))',
    )
  })
})

describe('the diff inside a card', () => {
  // DiffView paints its own layer-2 rows, so the sheet it shares with the
  // log is the one to measure. The light deletion ink is mixed toward
  // red-900 (4.62 on its wash); in the dark theme the error token is
  // 3.65:1 on the red wash, so it mixes toward red-100 (4.60).
  const pairs: [string, string][] = [
    ['diff-add-fg', 'diff-add-bg'],
    ['diff-del-fg', 'diff-del-bg'],
  ]
  const { lightLocal, darkLocal } = themes(diffCss)

  it('keeps the additions and deletions at 4.5:1 in both themes', () => {
    expect(below(light, lightLocal, pairs)).toEqual([])
    expect(below(dark, darkLocal, pairs)).toEqual([])
  })

  it('pins the dark deletion ink', () => {
    expect(darkLocal.get('diff-del-fg')).toBe(
      'color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-100))',
    )
  })
})

describe('dialog and notice colours', () => {
  const sheets: [string, string, [string, string][]][] = [
    [
      'modal',
      modalCss,
      [
        ['modal-fg', 'modal-surface'],
        ['modal-secondary-fg', 'modal-surface'],
        ['modal-error-fg', 'modal-surface'],
        ['modal-primary-fg', 'modal-primary-bg'],
      ],
    ],
    [
      'notices',
      noticesCss,
      [
        ['notice-fg', 'notice-surface'],
        ['notice-secondary-fg', 'notice-surface'],
      ],
    ],
  ]
  for (const [name, css, pairs] of sheets) {
    const { lightLocal, darkLocal } = themes(css)
    it(`keeps the ${name} inks at 4.5:1 in both themes`, () => {
      expect(below(light, lightLocal, pairs)).toEqual([])
      expect(below(dark, darkLocal, pairs)).toEqual([])
    })
  }

  // A dialog and a notice are only legible if nothing behind them shows
  // through, in either theme: both paint the theme's own layer token.
  it('paints the dialog and the notices on opaque surfaces', () => {
    const modal = themes(modalCss)
    expect(modal.lightLocal.get('modal-surface')).toBe('var(--dsw-alias-bg-layer-1)')
    expect(rgbOf(modal.lightLocal.get('modal-surface') ?? '', light)).toEqual([255, 255, 255])
    expect(modal.darkLocal.get('modal-surface')).toBe('var(--dsw-alias-bg-layer-2)')
    expect(rgbOf(modal.darkLocal.get('modal-surface') ?? '', dark)).toEqual([44, 44, 46])
    const notices = themes(noticesCss)
    expect(notices.lightLocal.get('notice-surface')).toBe('var(--dsw-alias-bg-layer-1)')
    expect(rgbOf(notices.lightLocal.get('notice-surface') ?? '', light)).toEqual([255, 255, 255])
    expect(notices.darkLocal.get('notice-surface')).toBe('var(--dsw-alias-bg-layer-2)')
    expect(rgbOf(notices.darkLocal.get('notice-surface') ?? '', dark)).toEqual([44, 44, 46])
  })

  // The AWS card spends the notice's own inks: the command, the link, the
  // page's host and an address that is not a web page all read on the
  // opaque surface, and none of them declares a colour of its own.
  it('spends the pinned notice inks on the AWS card', () => {
    const notices = themes(noticesCss)
    expect([...notices.lightLocal.keys()]).toEqual(['notice-surface', 'notice-fg', 'notice-secondary-fg'])
    expect([...notices.darkLocal.keys()]).toEqual(['notice-surface', 'notice-fg', 'notice-secondary-fg'])
    expect(rule(noticesCss, '.command', 'color')).toBeNull()
    expect(rule(noticesCss, '.link', 'color')).toBe('var(--notice-fg)')
    expect(rule(noticesCss, '.button', 'color')).toBe('var(--notice-fg)')
    expect(rule(noticesCss, '.host', 'color')).toBe('var(--notice-secondary-fg)')
    expect(rule(noticesCss, '.address', 'color')).toBe('var(--notice-secondary-fg)')
  })
})

describe('sign-in dialog colours', () => {
  // The sign-in dialog draws on the modal's sheet: its provider rows and
  // its signed-in note spend the modal inks, and the sheet declares no
  // surface of its own, so the dialog's opaque one shows through. The
  // flow's code and link spend the dialog's own inks, and its host and
  // copy button reuse the pinned label tokens.
  const modal = themes(modalCss)
  const pairs: [string, string][] = [
    ['modal-fg', 'modal-surface'],
    ['modal-secondary-fg', 'modal-surface'],
    ['var(--dsw-alias-label-primary)', 'modal-surface'],
  ]

  it('keeps the provider row, the flow and the signed-in note at 4.5:1 in both themes', () => {
    expect(below(light, modal.lightLocal, pairs)).toEqual([])
    expect(below(dark, modal.darkLocal, pairs)).toEqual([])
  })

  it('spends the pinned modal inks on the opaque dialog surface', () => {
    expect(rule(signInCss, '.provider', 'color')).toBe('var(--modal-fg)')
    expect(rule(signInCss, '.provider', 'background')).toBe('transparent')
    expect(rule(signInCss, '.status', 'color')).toBe('var(--modal-secondary-fg)')
    expect(rule(signInCss, '.code', 'color')).toBe('var(--modal-fg)')
    expect(rule(signInCss, '.link', 'color')).toBe('var(--modal-fg)')
    expect(rule(signInCss, '.host', 'color')).toBe('var(--modal-secondary-fg)')
    // No ink of its own: a local colour here would escape the modal's pins.
    expect(vars(signInCss, 'light').size).toBe(0)
    expect(rgbOf(modal.lightLocal.get('modal-surface') ?? '', light)).toEqual([255, 255, 255])
    expect(rgbOf(modal.darkLocal.get('modal-surface') ?? '', dark)).toEqual([44, 44, 46])
  })
})

describe('live shell colours', () => {
  const { lightLocal, darkLocal } = themes(liveShellCss)
  // The status line and the Stop button are what sits on the card's own
  // surface; the terminal inside carries the inks Terminal.module.css pins.
  const pairs: [string, string][] = [
    ['shell-status-fg', 'shell-surface'],
    ['var(--dsw-alias-label-primary)', 'shell-surface'],
  ]

  it('keeps the status and the stop button at 4.5:1 in both themes', () => {
    expect(below(light, lightLocal, pairs)).toEqual([])
    expect(below(dark, darkLocal, pairs)).toEqual([])
  })

  // The card stands over the log, so nothing behind it may show through.
  it('paints the card on an opaque surface', () => {
    expect(lightLocal.get('shell-surface')).toBe('var(--dsw-alias-bg-layer-1)')
    expect(rgbOf(lightLocal.get('shell-surface') ?? '', light)).toEqual([255, 255, 255])
    expect(darkLocal.get('shell-surface')).toBe('var(--dsw-alias-bg-layer-2)')
    expect(rgbOf(darkLocal.get('shell-surface') ?? '', dark)).toEqual([44, 44, 46])
  })
})

// Shell mode reuses the composer's Send pair and hint ink; the badge and
// the card's border are the only inks it adds. The warn amber ramp is the
// one the TUI's bang prompt evokes: amber-500 is 1.99:1 on its tint, so the
// badge ink mixes halfway toward amber-900, as the approval strip does.
describe('the shell mode of the composer', () => {
  const { lightLocal, darkLocal } = themes(composerCss)
  const pairs: [string, string][] = [
    ['shell-badge-fg', 'shell-badge-bg'],
    ['send-fg', 'send-bg'],
    ['hint-fg', 'var(--dsw-alias-bg-base)'],
  ]

  it('keeps the badge, the Run label and the shell hint at 4.5:1 in both themes', () => {
    expect(below(light, lightLocal, pairs)).toEqual([])
    expect(below(dark, darkLocal, pairs)).toEqual([])
  })

  // The border is the card's edge, a non-text boundary: 3:1 against the
  // card is the bar (WCAG 1.4.11). The warn amber-400 is 1.91:1 on the
  // light card, so the light border mixes toward the deep end of its ramp;
  // the dark card takes amber-400 as it is (8.21:1).
  it('keeps the shell border at 3:1 on the card in both themes', () => {
    for (const [sheet, local] of [
      [light, lightLocal],
      [dark, darkLocal],
    ] as const) {
      const ratio = contrast(
        rgbOf(local.get('shell-border') ?? '', sheet),
        rgbOf('var(--dsw-alias-bg-layer-1)', sheet),
      )
      expect(ratio).toBeGreaterThanOrEqual(3)
    }
  })

  // A token change that takes either mix below its bar fails here even if
  // it still compiles: the exact values are pinned.
  it('pins the badge and border inks and the rules that spend them', () => {
    expect(lightLocal.get('shell-badge-bg')).toBe('var(--dsw-alias-state-warn-tertiary)')
    expect(lightLocal.get('shell-badge-fg')).toBe(
      'color-mix(in srgb, var(--dsw-static-amber-500) 50%, var(--dsw-static-amber-900))',
    )
    expect(darkLocal.get('shell-badge-fg')).toBe('var(--dsw-static-amber-500)')
    expect(lightLocal.get('shell-border')).toBe(
      'color-mix(in srgb, var(--dsw-static-amber-500) 50%, var(--dsw-static-amber-900))',
    )
    expect(darkLocal.get('shell-border')).toBe('var(--dsw-alias-state-warn-secondary)')
    expect(rule(composerCss, '.card.shell', 'border-color')).toBe('var(--shell-border)')
    expect(rule(composerCss, '.shellBadge', 'background')).toBe('var(--shell-badge-bg)')
    expect(rule(composerCss, '.shellBadge', 'color')).toBe('var(--shell-badge-fg)')
  })
})
