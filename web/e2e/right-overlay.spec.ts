import { expect, test } from '@playwright/test'

// The harness mounts the real AppFrame with a side panel on the Vite dev
// server (playwright.config.ts starts it). Above the drawer breakpoint the
// panel can lay over the conversation without covering the sidebar, and
// only a browser can say whether the collapse button still takes a click
// (Ruling R16).
const harness = 'http://127.0.0.1:5199/e2e/harness/frame.html'

test('keeps the sidebar usable beside the wide overlay', async ({ page }) => {
  await page.setViewportSize({ width: 940, height: 800 })
  await page.goto(harness)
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
    sideBox === null || collapsedBox === null
      ? false
      : sideBox.x > collapsedBox.x + collapsedBox.width,
  ).toBe(true)
})

test('covers everything below the drawer breakpoint', async ({ page }) => {
  await page.setViewportSize({ width: 767, height: 800 })
  await page.goto(harness)
  const frame = page.getByTestId('app-frame')
  const panel = page.getByRole('complementary', { name: 'Side panel' })
  await expect(frame).toHaveAttribute('data-right-overlay', 'true')
  await expect(page.getByTestId('sidebar-panel')).toBeHidden()
  const box = await panel.boundingBox()
  expect(box === null ? -1 : Math.round(box.x)).toBe(0)
  expect(box === null ? -1 : Math.round(box.width)).toBe(767)
})

test('starts the overlay at the rail when the sidebar collapses under it', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 800 })
  await page.goto(harness)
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
