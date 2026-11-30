// sheetContrast.ts is a test helper, like contrast.ts: it measures the
// local inks a CSS module declares against the token sheets, so a colour
// test pins a component's palette. Only tests import it.
import { contrast, rgbOf, vars } from './contrast'
import app from './app.css?raw'
import design from './design-platform.css?raw'

export const lightSheet = new Map([...vars(design, 'light'), ...vars(app, 'light')])
export const darkSheet = new Map([...vars(design, 'dark'), ...vars(app, 'dark')])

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
