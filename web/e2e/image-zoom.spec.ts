import { expect, test, type Locator } from '@playwright/test'

// The image harness mounts the real ImagePreview over a 4000x3000 image on
// the Vite dev server (playwright.config.ts starts it). A zoom at the cursor
// has to keep the natural pixel under the pointer, and only a browser lays
// the image out: jsdom has no box to measure, no scroll to clamp and no
// frame padding.
const harness = 'http://127.0.0.1:5199/e2e/harness/image.html'

interface Box {
  left: number
  top: number
  width: number
  height: number
}

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox()
  if (box === null) {
    throw new Error('the element has no box')
  }
  return { left: box.x, top: box.y, width: box.width, height: box.height }
}

test('keeps the natural pixel under the cursor through six zoom steps', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 })
  await page.goto(harness)
  const image = page.getByRole('img', { name: 'wide.svg' })
  await expect(image).toBeVisible()
  await expect(image).toHaveJSProperty('complete', true)

  const natural = await image.evaluate((element) => {
    const picture = element as HTMLImageElement
    return { width: picture.naturalWidth, height: picture.naturalHeight }
  })
  expect(natural, 'the image’s own size').toEqual({ width: 4000, height: 3000 })

  // A point well inside the fitted image, away from its edges.
  const fitted = await boxOf(image)
  const x = Math.round(fitted.left + fitted.width * 0.4)
  const y = Math.round(fitted.top + fitted.height * 0.45)
  const fraction = { x: (x - fitted.left) / fitted.width, y: (y - fitted.top) / fitted.height }

  await page.mouse.move(x, y)
  await page.keyboard.down('Control')
  for (let step = 0; step < 6; step++) {
    await page.mouse.wheel(0, -120)
  }
  await page.keyboard.up('Control')

  const zoomed = await image.evaluate((element) => {
    const style = element.style.getPropertyValue('--image-zoom-width')
    return { fit: element.getAttribute('data-fit'), width: Number.parseFloat(style) }
  })
  expect(zoomed.fit, 'the zoom left the fit').toBe('false')
  expect(zoomed.width, 'six steps zoom past four times the fit').toBeGreaterThan(fitted.width * 4)

  // The point under the cursor is the same natural pixel as before the zoom,
  // within two of the image's own pixels.
  const after = await boxOf(image)
  const naturalAfter = {
    x: ((x - after.left) / after.width) * natural.width,
    y: ((y - after.top) / after.height) * natural.height,
  }
  expect(Math.abs(naturalAfter.x - fraction.x * natural.width), 'the pixel across').toBeLessThanOrEqual(2)
  expect(Math.abs(naturalAfter.y - fraction.y * natural.height), 'the pixel down').toBeLessThanOrEqual(2)
})

test('zooms a viewBox-only SVG from the size the pane draws it at', async ({ page }) => {
  // A pane narrow enough that the SVG's fit stays under four times its
  // natural width: the ceiling is what keeps a fit above four from shrinking.
  await page.setViewportSize({ width: 600, height: 500 })
  await page.goto(`${harness}?box`)
  const image = page.getByRole('img', { name: 'box.svg' })
  await expect(image).toBeVisible()
  await expect(image).toHaveJSProperty('complete', true)
  const natural = await image.evaluate((element) => (element as HTMLImageElement).naturalWidth)
  expect(natural, 'a natural width of its own, not the pane’s').toBeGreaterThan(0)

  // The pane draws the SVG wider than that 300 px: the fit is that scale,
  // and a step from it must never shrink the image.
  const fitted = await boxOf(image)
  expect(fitted.width, 'the pane draws the SVG at its own width').toBeGreaterThan(natural)
  const x = Math.round(fitted.left + fitted.width * 0.4)
  const y = Math.round(fitted.top + fitted.height * 0.45)
  const fraction = { x: (x - fitted.left) / fitted.width, y: (y - fitted.top) / fitted.height }

  await page.mouse.move(x, y)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -120)
  await page.keyboard.up('Control')

  const zoomed = await boxOf(image)
  expect(zoomed.width, 'the zoom in grew the drawn image').toBeGreaterThan(fitted.width + 1)
  // The point under the cursor is the same natural pixel, within two.
  expect(Math.abs(((x - zoomed.left) / zoomed.width - fraction.x) * natural), 'the pixel across').toBeLessThanOrEqual(2)
  expect(Math.abs(((y - zoomed.top) / zoomed.height - fraction.y) * natural), 'the pixel down').toBeLessThanOrEqual(2)
})
