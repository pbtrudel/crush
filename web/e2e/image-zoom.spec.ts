import type { Locator, Page } from '@playwright/test'

import { expect, hideSessionPanel, test } from './support/webfake'

// A zoom at the cursor has to keep the natural pixel under the pointer, and
// only a browser lays the image out: jsdom has no box to measure, no scroll
// to clamp and no frame padding. The preview lives in the real side panel,
// over the m5 fixtures' images.

const reviewTitle = 'Review the parser edit'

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

// openImage previews a fixture from the Files tab.
async function openImage(page: Page, launchUrl: string, folder: string, name: string) {
  await page.goto(launchUrl)
  await page.getByRole('navigation', { name: 'Sessions' }).getByText(reviewTitle, { exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: reviewTitle })).toBeVisible()
  await page.getByRole('button', { name: 'Side panel' }).click()
  await page.getByRole('list', { name: 'Open a tab' }).getByRole('button', { name: /^Files/ }).click()
  const tree = page.getByRole('tree', { name: 'Workspace files' })
  await expect(tree).toBeVisible()
  await tree.getByRole('treeitem', { name: new RegExp(`^${folder}$`) }).click()
  await tree.getByRole('treeitem', { name: new RegExp(`^${name.replace('.', '\\.')}$`) }).click()
}

// naturalSize reads the image's own pixels.
async function naturalSize(image: Locator): Promise<{ width: number; height: number }> {
  await expect(image).toBeVisible()
  await expect(image).toHaveJSProperty('complete', true)
  return image.evaluate((element) => {
    const picture = element as HTMLImageElement
    return { width: picture.naturalWidth, height: picture.naturalHeight }
  })
}

test.beforeEach(({ page }) => hideSessionPanel(page))

test('keeps the natural pixel under the cursor through six zoom steps', async ({ page, rightApp }) => {
  // Wide enough for the panel to take a column instead of the overlay, and
  // short enough that the fitted image is taller than the scrollport: an
  // image that fits vertically has nowhere to scroll, so its point could
  // not be kept.
  await page.setViewportSize({ width: 1400, height: 420 })
  await openImage(page, rightApp.launchUrl, 'assets', 'wide.png')
  const image = page.getByRole('img', { name: 'wide.png' })
  const natural = await naturalSize(image)
  expect(natural, 'the image’s own size').toEqual({ width: 4000, height: 2000 })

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

test('zooms a viewBox-only SVG from the size the pane draws it at', async ({ page, rightApp }) => {
  // A pane narrower than four times the SVG's own width: the ceiling is
  // what keeps a fit above four from shrinking the image. The short window
  // leaves the fitted SVG taller than its scrollport, as above.
  await page.setViewportSize({ width: 1100, height: 420 })
  await openImage(page, rightApp.launchUrl, 'assets', 'mark.svg')
  const image = page.getByRole('img', { name: 'mark.svg' })
  const natural = await naturalSize(image)
  expect(natural.width, 'a natural width of its own, not the pane’s').toBeGreaterThan(0)

  // The pane draws the SVG wider than that: the fit is that scale, and a
  // step from it must never shrink the image.
  const fitted = await boxOf(image)
  expect(fitted.width, 'the pane draws the SVG at its own width').toBeGreaterThan(natural.width)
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
  expect(
    Math.abs(((x - zoomed.left) / zoomed.width - fraction.x) * natural.width),
    'the pixel across',
  ).toBeLessThanOrEqual(2)
  expect(
    Math.abs(((y - zoomed.top) / zoomed.height - fraction.y) * natural.height),
    'the pixel down',
  ).toBeLessThanOrEqual(2)
})
