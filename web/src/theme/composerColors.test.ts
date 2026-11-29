import { describe, expect, it } from 'vitest'

import markdownCss from '../chat/markdown/Markdown.module.css?raw'
import attachmentsCss from '../composer/Attachments.module.css?raw'
import composerCss from '../composer/Composer.module.css?raw'
import editorCss from '../composer/editor/Editor.module.css?raw'
import pickerCss from '../composer/Picker.module.css?raw'
import menuCss from '../composer/triggers/TriggerMenu.module.css?raw'
import { contrast, rgbOf, vars } from './contrast'
import app from './app.css?raw'
import design from './design-platform.css?raw'

const light = new Map([...vars(design, 'light'), ...vars(app, 'light')])
const dark = new Map([...vars(design, 'dark'), ...vars(app, 'dark')])

// pairs is every ink the composer draws on its surface, by custom
// property, for both themes.
function below(
  sheet: Map<string, string>,
  local: Map<string, string>,
  pairs: [string, string][],
) {
  return pairs
    .map(([ink, surface]) => {
      const ratio = contrast(
        rgbOf(local.get(ink) ?? ink, sheet),
        rgbOf(local.get(surface) ?? surface, sheet),
      )
      return { ink, surface, ratio: Number(ratio.toFixed(2)) }
    })
    .filter((entry) => entry.ratio < 4.5)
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

describe('composer colours', () => {
  const pairs: [string, string][] = [
    ['chip-fg', 'chip-bg'],
    ['placeholder-fg', 'var(--dsw-alias-bg-layer-1)'],
  ]
  // The sheet's light block declares the properties; a dark block may
  // override them, so the dark view is the light block under the dark one.
  const lightLocal = vars(editorCss, 'light')
  const darkLocal = new Map([...lightLocal, ...vars(editorCss, 'dark')])

  it('keeps the chip and the placeholder at 4.5:1 in the light theme', () => {
    expect(below(light, lightLocal, pairs)).toEqual([])
  })

  it('keeps them at 4.5:1 in the dark theme', () => {
    expect(below(dark, darkLocal, pairs)).toEqual([])
  })

  // The chip's pale business pair is 3.60:1 light and 4.39:1 dark before
  // the mix, so the exact values are pinned: a token change that takes the
  // mix below AA fails here even if it still compiles.
  it('pins the chip ink to a mix toward higher contrast in each theme', () => {
    expect(lightLocal.get('chip-fg')).toBe(
      'color-mix(in srgb, var(--dsw-static-deepseek-500) 70%, var(--dsw-static-deepseek-900))',
    )
    expect(darkLocal.get('chip-fg')).toBe(
      'color-mix(in srgb, var(--dsw-static-deepseek-400) 70%, var(--dsw-static-deepseek-100))',
    )
    expect(lightLocal.get('chip-bg')).toBe('var(--dsw-alias-state-business-tertiary)')
    expect(darkLocal.get('chip-bg')).toBe('var(--dsw-alias-state-business-tertiary)')
    const lightInk = rgbOf(lightLocal.get('chip-fg') ?? '', light)
    const lightSurface = rgbOf(lightLocal.get('chip-bg') ?? '', light)
    const darkInk = rgbOf(darkLocal.get('chip-fg') ?? '', dark)
    const darkSurface = rgbOf(darkLocal.get('chip-bg') ?? '', dark)
    expect(contrast(lightInk, lightSurface)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(darkInk, darkSurface)).toBeGreaterThanOrEqual(4.5)
  })
})

describe('composer toolbar colours', () => {
  // The sheet's light block declares the properties; a dark block may
  // override them, so the dark view is the light block under the dark one.
  const local = vars(composerCss, 'light')
  const localDark = new Map([...local, ...vars(composerCss, 'dark')])
  const pairs: [string, string][] = [
    ['send-fg', 'send-bg'],
    ['hint-fg', 'var(--dsw-alias-bg-base)'],
    ['queue-fg', 'var(--dsw-alias-bg-layer-2)'],
    ['drop-border', 'var(--dsw-alias-bg-layer-1)'],
  ]

  it('keeps the Send label, the hint, the queue and the drop border at 4.5:1 in the light theme', () => {
    expect(below(light, local, pairs)).toEqual([])
  })

  it('keeps them at 4.5:1 in the dark theme', () => {
    expect(below(dark, localDark, pairs)).toEqual([])
  })

  // The plain brand pair is 4.23:1 light and 2.33:1 dark with a white
  // label, so the exact mixes are pinned: a token change that takes the
  // button below AA fails here even if it still compiles.
  it('pins the Send pair to higher contrast in each theme', () => {
    expect(local.get('send-bg')).toBe(
      'color-mix(in srgb, var(--dsw-static-deepseek-500) 70%, var(--dsw-static-deepseek-900))',
    )
    expect(local.get('send-fg')).toBe('#ffffff')
    expect(localDark.get('send-bg')).toBe('var(--dsw-alias-state-business-primary)')
    expect(localDark.get('send-fg')).toBe(
      'color-mix(in srgb, var(--dsw-static-deepseek-800) 50%, var(--dsw-static-deepseek-900))',
    )
    const lightInk = rgbOf(local.get('send-fg') ?? '', light)
    const lightSurface = rgbOf(local.get('send-bg') ?? '', light)
    const darkInk = rgbOf(localDark.get('send-fg') ?? '', dark)
    const darkSurface = rgbOf(localDark.get('send-bg') ?? '', dark)
    expect(contrast(lightInk, lightSurface)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(darkInk, darkSurface)).toBeGreaterThanOrEqual(4.5)
  })

  // The plain business colour is 4.23:1 on the light card, so the drop
  // border mixes toward the deep end of its own ramp; the dark theme's
  // pale business step already clears AA on the card. Both are pinned so a
  // token change that drops the highlight under AA fails here.
  it('pins the drop border to the card in each theme', () => {
    expect(local.get('drop-border')).toBe(
      'color-mix(in srgb, var(--dsw-alias-state-business-primary) 70%, var(--dsw-static-deepseek-900))',
    )
    expect(localDark.get('drop-border')).toBe('var(--dsw-alias-state-business-primary)')
    const lightInk = rgbOf(local.get('drop-border') ?? '', light)
    const lightSurface = rgbOf('var(--dsw-alias-bg-layer-1)', light)
    const darkInk = rgbOf(localDark.get('drop-border') ?? '', dark)
    const darkSurface = rgbOf('var(--dsw-alias-bg-layer-1)', dark)
    expect(contrast(lightInk, lightSurface)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(darkInk, darkSurface)).toBeGreaterThanOrEqual(4.5)
  })

  // The focused card draws the brand border with a pseudo-class, so a bare
  // .dropping rule would lose to it while the editor has the focus the drop
  // is about to leave. The drop state is the compound .card.dropping and
  // comes after the focused rule.
  it('lets the drop state outrank the focused card', () => {
    const sheetText = composerCss.replace(/\/\*[\s\S]*?\*\//g, '')
    const focused = sheetText.indexOf('.card:focus-within')
    const dropping = sheetText.indexOf('.card.dropping')
    expect(focused).toBeGreaterThanOrEqual(0)
    expect(dropping).toBeGreaterThan(focused)
    const rule = /\.card\.dropping\s*\{([^}]*)\}/.exec(sheetText)
    expect(rule?.[1]).toContain('border-color: var(--drop-border)')
  })

  // Shell mode draws its own border with the same specificity, so the drop
  // rule stands after it as well: a file dragged over a ! draft shows the
  // drop cue, not the shell edge.
  it('lets the drop state outrank shell mode', () => {
    const sheetText = composerCss.replace(/\/\*[\s\S]*?\*\//g, '')
    const shell = sheetText.indexOf('.card.shell')
    const dropping = sheetText.indexOf('.card.dropping')
    expect(shell).toBeGreaterThanOrEqual(0)
    expect(dropping).toBeGreaterThan(shell)
  })
})

describe('trigger menu colours', () => {
  // The sheet's light block declares the properties; a dark block may
  // override them, so the dark view is the light block under the dark one.
  const local = vars(menuCss, 'light')
  const localDark = new Map([...local, ...vars(menuCss, 'dark')])
  // The item ink has to clear AA on the menu surface and on the highlight
  // it sits on, and so does the detail ink.
  const pairs: [string, string][] = [
    ['item-fg', 'menu-surface'],
    ['item-fg', 'menu-highlight'],
    ['menu-detail-fg', 'menu-surface'],
    ['menu-detail-fg', 'menu-highlight'],
  ]

  it('keeps the item, the highlight and the detail at 4.5:1 in the light theme', () => {
    expect(below(light, local, pairs)).toEqual([])
  })

  it('keeps them at 4.5:1 in the dark theme', () => {
    expect(below(dark, localDark, pairs)).toEqual([])
  })

  // The token sheet's --dsw-specific-menu is a translucent rgba, so the
  // menu cannot use it: the surface and its highlight are opaque tokens,
  // and the detail ink is the pinned mix toward the primary ink.
  it('pins the menu to opaque surface tokens and a mixed detail ink', () => {
    expect(local.get('menu-surface')).toBe('var(--dsw-alias-bg-layer-2)')
    expect(localDark.get('menu-surface')).toBe('var(--dsw-alias-bg-layer-2)')
    expect(local.get('menu-highlight')).toBe('var(--dsw-alias-interactive-bg-hover-solid)')
    expect(localDark.get('menu-highlight')).toBe('var(--dsw-alias-interactive-bg-hover-solid)')
    expect(local.get('item-fg')).toBe('var(--dsw-alias-label-primary)')
    expect(localDark.get('item-fg')).toBe('var(--dsw-alias-label-primary)')
    expect(local.get('menu-detail-fg')).toBe(
      'color-mix(in srgb, var(--dsw-alias-label-tertiary) 75%, var(--dsw-alias-label-primary))',
    )
    expect(menuCss.replace(/\/\*[\s\S]*?\*\//g, '')).not.toContain('--dsw-specific-menu')
  })
})

describe('argument form colours', () => {
  // The sheet's light block declares the properties; a dark block may
  // override them, so the dark view is the light block under the dark one.
  const local = vars(composerCss, 'light')
  const localDark = new Map([...local, ...vars(composerCss, 'dark')])
  // The hint reads --hint-fg, which the composer sheet declares in terms of
  // the token sheet: merge the local declarations under the tokens so the
  // alias resolves the way the browser resolves it.
  const sheet = new Map([...light, ...local])
  const sheetDark = new Map([...dark, ...localDark])
  // The field text sits in the input, which has its own fill; the hint and
  // the error sit on the panel.
  const pairs: [string, string][] = [
    ['field-fg', 'field-bg'],
    ['field-hint-fg', 'card-above'],
    ['field-error-fg', 'card-above'],
  ]

  it('keeps the field text, the hints and the error at 4.5:1 in the light theme', () => {
    expect(below(sheet, local, pairs)).toEqual([])
  })

  it('keeps them at 4.5:1 in the dark theme', () => {
    expect(below(sheetDark, localDark, pairs)).toEqual([])
  })

  // The panel must be opaque: the editor and the log sit behind it. The
  // token sheet's error red is 4.50:1 on the light panel, just under AA, and
  // 4.77:1 on the dark one, so the mix is pinned as well.
  it('pins the panel to an opaque surface and a mixed error ink', () => {
    expect(local.get('card-above')).toBe('var(--dsw-alias-bg-layer-1)')
    expect(localDark.get('card-above')).toBe('var(--dsw-alias-bg-layer-1)')
    expect(local.get('field-bg')).toBe('var(--dsw-alias-bg-base)')
    expect(local.get('field-fg')).toBe('var(--dsw-alias-label-primary)')
    expect(local.get('field-hint-fg')).toBe('var(--hint-fg)')
    expect(local.get('field-error-fg')).toBe(
      'color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-900))',
    )
    expect(localDark.get('field-error-fg')).toBe(
      'color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--dsw-static-red-100))',
    )
    const lightInk = rgbOf(local.get('field-error-fg') ?? '', light)
    const lightSurface = rgbOf(local.get('card-above') ?? '', light)
    const darkInk = rgbOf(localDark.get('field-error-fg') ?? '', dark)
    const darkSurface = rgbOf(localDark.get('card-above') ?? '', dark)
    expect(contrast(lightInk, lightSurface)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(darkInk, darkSurface)).toBeGreaterThanOrEqual(4.5)
  })
})

describe('composer card colours', () => {
  // The side answer sits on the same opaque panel as the argument form;
  // its question, its Close button and its Markdown inherit the panel ink.
  // The goal strip is the queue's surface and ink, one row high. The
  // Markdown sheet supplies the link ink and the blockquote ink the answer
  // renders with, so both are measured on the card's own panel.
  const markdownLight = vars(markdownCss, 'light')
  const markdownDark = new Map([...markdownLight, ...vars(markdownCss, 'dark')])
  const local = new Map([...vars(composerCss, 'light'), ...markdownLight])
  const localDark = new Map([...local, ...markdownDark, ...vars(composerCss, 'dark')])
  const sheet = new Map([...light, ...local])
  const sheetDark = new Map([...dark, ...localDark])
  const pairs: [string, string][] = [
    ['field-fg', 'card-above'],
    ['queue-fg', 'var(--dsw-alias-bg-layer-2)'],
    ['markdown-link', 'card-above'],
    ['var(--dsw-alias-label-secondary)', 'card-above'],
  ]

  it('keeps the side answer and the goal strip at 4.5:1 in the light theme', () => {
    expect(below(sheet, local, pairs)).toEqual([])
  })

  it('keeps them at 4.5:1 in the dark theme', () => {
    expect(below(sheetDark, localDark, pairs)).toEqual([])
  })

  // Both cards sit over the editor and the log, so neither may show them
  // through. The goal strip's surface is the opaque layer-2 token; a
  // translucent token would let the text below change its contrast.
  it('pins both cards to opaque surfaces', () => {
    expect(local.get('card-above')).toBe('var(--dsw-alias-bg-layer-1)')
    expect(localDark.get('card-above')).toBe('var(--dsw-alias-bg-layer-1)')
    const sheetText = composerCss.replace(/\/\*[\s\S]*?\*\//g, '')
    const goal = /\.goal\s*\{([^}]*)\}/.exec(sheetText)
    expect(goal?.[1]).toContain('background: var(--dsw-alias-bg-layer-2)')
    expect(sheetText).not.toMatch(/rgba?\(/)
  })
})

describe('plan handoff colours', () => {
  // The handoff is the argument form's card over the editor: an opaque
  // panel with the primary ink, the Send pair for Start coding, the Stop
  // pair for auto-approve and the underlined link for Keep planning. The
  // sheet's light block declares the properties; a dark block may override
  // them, so the dark view is the light block under the dark one.
  const local = vars(composerCss, 'light')
  const localDark = new Map([...local, ...vars(composerCss, 'dark')])
  // The permission note under Start coding reads --field-hint-fg, which is
  // the composer's --hint-fg; merge the local declarations under the tokens
  // so the alias resolves the way the browser resolves it.
  const sheet = new Map([...light, ...local])
  const sheetDark = new Map([...dark, ...localDark])
  const pairs: [string, string][] = [
    ['field-fg', 'card-above'],
    ['send-fg', 'send-bg'],
    ['var(--dsw-alias-label-primary)', 'card-above'],
    ['field-hint-fg', 'card-above'],
  ]

  it('keeps the handoff text, hint and buttons at 4.5:1 in the light theme', () => {
    expect(below(sheet, local, pairs)).toEqual([])
  })

  it('keeps them at 4.5:1 in the dark theme', () => {
    expect(below(sheetDark, localDark, pairs)).toEqual([])
  })

  // The card must not let the editor under it read through, and each
  // button must use a pinned ink rather than the browser's default.
  it('pins the card to the opaque panel and its buttons to its inks', () => {
    expect(local.get('card-above')).toBe('var(--dsw-alias-bg-layer-1)')
    expect(localDark.get('card-above')).toBe('var(--dsw-alias-bg-layer-1)')
    const sheetText = composerCss.replace(/\/\*[\s\S]*?\*\//g, '')
    const card = /\.cardAbove\s*\{([^}]*)\}/.exec(sheetText)
    expect(card?.[1]).toContain('background: var(--card-above)')
    // The first .stop match is the shared .send, .stop rule; the pin is the
    // standalone one that gives the button its ink.
    const stop = [...sheetText.matchAll(/\.stop\s*\{([^}]*)\}/g)]
      .map((match) => match[1])
      .find((body) => body.includes('color:'))
    expect(stop).toContain('color: var(--dsw-alias-label-primary)')
    const link = /\.link\s*\{([^}]*)\}/.exec(sheetText)
    expect(link?.[1]).toContain('color: inherit')
  })
})

describe('attachment colours', () => {
  // The sheet's light block declares the properties; a dark block may
  // override them, so the dark view is the light block under the dark one.
  const local = vars(attachmentsCss, 'light')
  const localDark = new Map([...local, ...vars(attachmentsCss, 'dark')])
  // The file name and the Remove label are the primary ink; the size is the
  // muted one, and all three sit on the rail's layer-2 chip.
  const pairs: [string, string][] = [
    ['attachment-size-fg', 'var(--dsw-alias-bg-layer-2)'],
    ['var(--dsw-alias-label-primary)', 'var(--dsw-alias-bg-layer-2)'],
  ]

  it('keeps the file size at 4.5:1 on the rail in the light theme', () => {
    expect(below(light, local, pairs)).toEqual([])
  })

  it('keeps the file size at 4.5:1 on the rail in the dark theme', () => {
    expect(below(dark, localDark, pairs)).toEqual([])
  })

  // The plain tertiary ink is 3.71:1 on the light chip, so the size mixes
  // toward the primary ink; the exact value is pinned so a token change
  // that drops it under AA fails here even if it still compiles.
  it('pins the size ink to a mix toward higher contrast in each theme', () => {
    expect(local.get('attachment-size-fg')).toBe(
      'color-mix(in srgb, var(--dsw-alias-label-tertiary) 75%, var(--dsw-alias-label-primary))',
    )
    expect(localDark.get('attachment-size-fg')).toBe(local.get('attachment-size-fg'))
    const lightInk = rgbOf(local.get('attachment-size-fg') ?? '', light)
    const lightSurface = rgbOf('var(--dsw-alias-bg-layer-2)', light)
    const darkInk = rgbOf(localDark.get('attachment-size-fg') ?? '', dark)
    const darkSurface = rgbOf('var(--dsw-alias-bg-layer-2)', dark)
    expect(contrast(lightInk, lightSurface)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(darkInk, darkSurface)).toBeGreaterThanOrEqual(4.5)
  })
})

describe('picker colours', () => {
  // The picker panel sits over the composer card, so it needs an opaque
  // surface. The sheet's light block declares the properties; a dark block
  // may override them, so the dark view is the light block under the dark
  // one, as P4 asks.
  const local = vars(pickerCss, 'light')
  const localDark = new Map([...local, ...vars(pickerCss, 'dark')])
  // The option ink is the primary one; a row can be highlighted by a hover
  // or tinted because its radio is checked, and the note ink can sit inside
  // an option (Task 16's detail) as well as beside the list.
  const pairs: [string, string][] = [
    ['picker-option-fg', 'picker-surface'],
    ['picker-option-fg', 'picker-highlight'],
    ['picker-option-fg', 'picker-checked-bg'],
    ['picker-note-fg', 'picker-surface'],
    ['picker-note-fg', 'picker-highlight'],
    ['picker-note-fg', 'picker-checked-bg'],
    ['picker-trigger-fg', 'var(--dsw-alias-bg-layer-1)'],
    ['picker-trigger-fg', 'picker-highlight'],
    ['picker-pressed-fg', 'var(--dsw-alias-bg-layer-1)'],
    ['picker-pressed-fg', 'picker-highlight'],
  ]

  it('keeps the option, the legend, the note and the trigger at 4.5:1 in the light theme', () => {
    expect(below(light, local, pairs)).toEqual([])
  })

  it('keeps them at 4.5:1 in the dark theme', () => {
    expect(below(dark, localDark, pairs)).toEqual([])
  })

  // The token sheet's --dsw-specific-menu is a translucent rgba, so the
  // panel cannot use it: the surface is an opaque token and the note mixes
  // toward the primary ink, as the trigger menu's detail does.
  it('pins the panel to an opaque surface and the note ink to a mix', () => {
    expect(local.get('picker-surface')).toBe('var(--dsw-alias-bg-layer-2)')
    expect(localDark.get('picker-surface')).toBe('var(--dsw-alias-bg-layer-2)')
    expect(local.get('picker-highlight')).toBe('var(--dsw-alias-interactive-bg-hover-solid)')
    expect(localDark.get('picker-highlight')).toBe('var(--dsw-alias-interactive-bg-hover-solid)')
    expect(local.get('picker-checked-bg')).toBe('var(--dsw-alias-state-business-tertiary)')
    expect(localDark.get('picker-checked-bg')).toBe('var(--dsw-alias-state-business-tertiary)')
    expect(local.get('picker-option-fg')).toBe('var(--dsw-alias-label-primary)')
    expect(localDark.get('picker-option-fg')).toBe('var(--dsw-alias-label-primary)')
    expect(local.get('picker-trigger-fg')).toBe('var(--dsw-alias-label-primary)')
    expect(localDark.get('picker-trigger-fg')).toBe('var(--dsw-alias-label-primary)')
    // The pressed chip the Plan mode toggle reuses (Task 16) is 4.23:1 with
    // the plain business colour on the light card, so both themes pin a mix
    // toward the higher-contrast end of their ramp.
    expect(local.get('picker-pressed-fg')).toBe(
      'color-mix(in srgb, var(--dsw-static-deepseek-500) 70%, var(--dsw-static-deepseek-900))',
    )
    expect(localDark.get('picker-pressed-fg')).toBe(
      'color-mix(in srgb, var(--dsw-static-deepseek-400) 75%, var(--dsw-static-deepseek-100))',
    )
    const pressedLight = contrast(
      rgbOf(local.get('picker-pressed-fg') ?? '', light),
      rgbOf('var(--dsw-alias-bg-layer-1)', light),
    )
    const pressedDark = contrast(
      rgbOf(localDark.get('picker-pressed-fg') ?? '', dark),
      rgbOf('var(--dsw-alias-bg-layer-1)', dark),
    )
    expect(pressedLight).toBeGreaterThanOrEqual(4.5)
    expect(pressedDark).toBeGreaterThanOrEqual(4.5)
    expect(local.get('picker-note-fg')).toBe(
      'color-mix(in srgb, var(--dsw-alias-label-tertiary) 75%, var(--dsw-alias-label-primary))',
    )
    expect(localDark.get('picker-note-fg')).toBe(local.get('picker-note-fg'))
    expect(pickerCss.replace(/\/\*[\s\S]*?\*\//g, '')).not.toContain('--dsw-specific-menu')
  })

  // The panel opens up from the picker it is anchored to; the caps keep it
  // inside the centre column and the viewport, and below the composer on a
  // short window.
  it('caps the panel to the viewport and the centre column', () => {
    const sheet = pickerCss.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(sheet).toContain('max-width: min(320px, calc(100vw - 32px));')
    expect(sheet).toContain('max-height: min(360px, 50dvh);')
  })

  // The sign-in row the model picker offers spends the panel's option ink
  // on the panel surface, which the pairs above pin in both themes.
  it('paints the sign-in row in the option ink on the panel surface', () => {
    expect(rule(pickerCss, '.footer', 'color')).toBe('var(--picker-option-fg)')
    expect(rule(pickerCss, '.footer', 'background')).toBe('transparent')
  })
})
