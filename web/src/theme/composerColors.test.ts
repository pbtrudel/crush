import { describe, expect, it } from 'vitest'

import composerCss from '../composer/Composer.module.css?raw'
import editorCss from '../composer/editor/Editor.module.css?raw'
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
  ]

  it('keeps the Send label, the hint and the queue at 4.5:1 in the light theme', () => {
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
})
