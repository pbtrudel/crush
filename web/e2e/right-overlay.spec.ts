import type { Page } from '@playwright/test'

import { expect, hideSessionPanel, test } from './support/webfake'

// The side panel lays over the conversation on a window too narrow for the
// sidebar, the conversation's 400 px, the panel's 320 px and the rules
// (Ruling R15). Above the drawer breakpoint it starts at the sidebar's
// right edge and leaves the sidebar usable (Ruling R16); below it, it
// covers everything. Only a browser can say where it starts and whether
// the sidebar beside it still takes a click.

const reviewTitle = 'Review the parser edit'

async function openSession(page: Page) {
  await page.getByRole('navigation', { name: 'Sessions' }).getByText(reviewTitle, { exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: reviewTitle })).toBeVisible()
}

async function openPanel(page: Page) {
  await page.getByRole('button', { name: 'Side panel' }).click()
  await expect(page.getByRole('complementary', { name: 'Side panel' })).toBeVisible()
}

test.beforeEach(({ page }) => hideSessionPanel(page))

test('keeps the sidebar usable beside the wide overlay', async ({ page, rightApp }) => {
  await page.setViewportSize({ width: 940, height: 800 })
  await page.goto(rightApp.launchUrl)
  await openSession(page)
  await openPanel(page)
  const frame = page.getByTestId('app-frame')
  const sidebar = page.getByTestId('sidebar-panel')
  const panel = page.getByRole('complementary', { name: 'Side panel' })

  // 940 px cannot hold 280 + 400 + 320 and the two rules, so the panel
  // overlays; it starts at the sidebar's right edge, and the conversation
  // behind it is the only inert part.
  await expect(frame).toHaveAttribute('data-right-overlay', 'true')
  await expect(page.locator('main')).toHaveAttribute('inert', '')
  await expect(sidebar).not.toHaveAttribute('inert', '')
  const sidebarBox = await sidebar.boundingBox()
  const panelBox = await panel.boundingBox()
  expect(sidebarBox?.width).toBe(280)
  expect(panelBox?.x, 'the overlay starts where the sidebar ends').toBe(
    sidebarBox === null ? -1 : sidebarBox.x + sidebarBox.width,
  )
  expect(panelBox === null ? -1 : Math.round(panelBox.width)).toBe(660)
  // The overlay begins on the sidebar's own resizer, so the sidebar cannot
  // be dragged while it stands; its collapse button still takes a click.
  const covered = await page.evaluate(() => {
    const handle = document.querySelector('[aria-label="Resize sidebar"]')
    if (handle === null) {
      return false
    }
    const box = handle.getBoundingClientRect()
    const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
    return top?.closest('[aria-label="Side panel"]') !== null
  })
  expect(covered, 'the overlay covers the sidebar resizer').toBe(true)

  // A real pointer click: Playwright fails when another element would take
  // the event, which is exactly the bug this pins.
  await page.getByRole('button', { name: 'Collapse sidebar' }).click()
  await expect(frame).toHaveAttribute('data-collapsed', 'true')
  await expect(frame).toHaveAttribute('data-right-overlay', 'false')
  await expect(panel).toHaveCSS('position', 'static')
  const collapsedBox = await sidebar.boundingBox()
  expect(collapsedBox?.width).toBe(56)
  const sideBox = await panel.boundingBox()
  expect(
    sideBox === null || collapsedBox === null ? false : sideBox.x > collapsedBox.x + collapsedBox.width,
  ).toBe(true)
})

test('covers everything below the drawer breakpoint', async ({ page, rightApp }) => {
  await page.setViewportSize({ width: 767, height: 800 })
  await page.goto(rightApp.launchUrl)
  // The sidebar is a closed drawer here, so the session is picked in it.
  await page.getByRole('button', { name: 'Open sidebar' }).click()
  await openSession(page)
  await openPanel(page)
  const frame = page.getByTestId('app-frame')
  const panel = page.getByRole('complementary', { name: 'Side panel' })
  await expect(frame).toHaveAttribute('data-right-overlay', 'true')
  await expect(page.getByTestId('sidebar-panel')).toBeHidden()
  const box = await panel.boundingBox()
  expect(box === null ? -1 : Math.round(box.x)).toBe(0)
  expect(box === null ? -1 : Math.round(box.width)).toBe(767)
})

test('starts the overlay at the rail when the sidebar collapses under it', async ({ page, rightApp }) => {
  await page.setViewportSize({ width: 768, height: 800 })
  await page.goto(rightApp.launchUrl)
  await openSession(page)
  await openPanel(page)
  const frame = page.getByTestId('app-frame')
  const panel = page.getByRole('complementary', { name: 'Side panel' })
  await expect(frame).toHaveAttribute('data-right-overlay', 'true')
  await page.getByRole('button', { name: 'Collapse sidebar' }).click()
  // 768 px cannot hold the rail's 56 + 400 + 320 and the rules either, so
  // the panel keeps overlaying, now from the rail's right edge.
  await expect(frame).toHaveAttribute('data-collapsed', 'true')
  await expect(frame).toHaveAttribute('data-right-overlay', 'true')
  const sidebarBox = await page.getByTestId('sidebar-panel').boundingBox()
  const panelBox = await panel.boundingBox()
  expect(sidebarBox?.width).toBe(56)
  expect(panelBox?.x, 'the overlay starts where the rail ends').toBe(
    sidebarBox === null ? -1 : sidebarBox.x + sidebarBox.width,
  )
})
