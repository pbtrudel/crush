import type { Locator, Page } from '@playwright/test'
import { writeFileSync } from 'node:fs'

import { expect, hideSessionPanel, test } from './support/webfake'

const reviewTitle = 'Review the parser edit'

// row matches a tree row by its name. The name comes from the repository,
// so every regular-expression character in it is escaped.
function row(tree: Locator, name: string) {
  return tree.getByRole('treeitem', { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) })
}

// openSession opens a session by its sidebar row.
async function openSession(page: Page, title: string) {
  await page.getByRole('navigation', { name: 'Sessions' }).getByText(title, { exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
}

async function openPanel(page: Page) {
  await page.getByRole('button', { name: 'Side panel' }).click()
  await expect(page.getByRole('complementary', { name: 'Side panel' })).toBeVisible()
}

// showFiles brings the Files tab forward, from the guide or its own tab.
async function showFiles(page: Page) {
  const tab = page.getByRole('tab', { name: 'Files' })
  if ((await tab.count()) === 0) {
    await page.getByRole('list', { name: 'Open a tab' }).getByRole('button', { name: /^Files/ }).click()
  } else {
    await tab.click()
  }
  await expect(page.getByRole('tree', { name: 'Workspace files' })).toBeVisible()
}

// openFromTree walks the tree by row names and opens the last one.
async function openFromTree(page: Page, ...names: string[]) {
  await showFiles(page)
  const tree = page.getByRole('tree', { name: 'Workspace files' })
  for (const name of names) {
    const entry = row(tree, name)
    const expanded = await entry.getAttribute('aria-expanded')
    if (expanded !== 'true') {
      await entry.click()
    }
  }
}

// watchCsp collects every content security policy report the page makes.
async function watchCsp(page: Page): Promise<string[]> {
  const violations: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) {
      violations.push(message.text())
    }
  })
  await page.addInitScript(() => {
    window.addEventListener('securitypolicyviolation', (event) => {
      console.error(`Content Security Policy: ${event.violatedDirective} blocked ${event.blockedURI || 'inline'}`)
    })
  })
  return violations
}

test.beforeEach(({ page }) => hideSessionPanel(page))

test('opens the file tree from the guide and previews code', async ({ page, rightApp }) => {
  await page.goto(rightApp.launchUrl)
  await openSession(page, reviewTitle)
  await openPanel(page)
  await expect(page.getByRole('tab', { name: 'New tab' })).toBeFocused()
  await showFiles(page)
  const tree = page.getByRole('tree', { name: 'Workspace files' })
  // A link out of the working directory is listed and never opened (R13),
  // and an ignored folder is listed greyed (R4).
  await expect(row(tree, 'elsewhere')).toHaveAttribute('aria-disabled', 'true')
  const build = row(tree, 'build')
  await expect(build).toBeVisible()
  await expect(build).not.toHaveAttribute('aria-disabled', 'true')
  const buildInk = await build.evaluate((element) => getComputedStyle(element).color)
  const docsInk = await row(tree, 'docs').evaluate((element) => getComputedStyle(element).color)
  expect(buildInk, 'the ignored folder is drawn greyed').not.toBe(docsInk)
  if (process.platform !== 'win32') {
    // A name Windows reads as a path is legal here and refused (R9/R13): a
    // click neither previews the file nor expands the folder (R18).
    // Playwright will not click an aria-disabled row by itself, so the
    // pointer skips that wait and lands on the row as a person's would.
    const tabs = page.getByRole('tab')
    const tabCount = await tabs.count()
    await expect(row(tree, 'C:notes.txt')).toHaveAttribute('aria-disabled', 'true')
    await row(tree, 'C:notes.txt').click({ force: true })
    await expect(tabs, 'a refused file opens no tab').toHaveCount(tabCount)
    await expect(page.getByRole('group', { name: 'Contents of C:notes.txt' })).toHaveCount(0)

    await row(tree, 'docs').click()
    const refusedFolder = row(tree, 'old\\drafts')
    await expect(refusedFolder).toHaveAttribute('aria-disabled', 'true')
    await refusedFolder.click({ force: true })
    await expect(refusedFolder, 'a refused folder does not expand').not.toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await expect(tree.getByRole('treeitem', { name: 'a.md' })).toHaveCount(0)
  }

  // The keyboard walks and opens the tree.
  const internal = row(tree, 'internal')
  await internal.focus()
  await page.keyboard.press('ArrowRight')
  await expect(internal).toHaveAttribute('aria-expanded', 'true')
  const parser = row(tree, 'parser')
  await expect(parser).toBeVisible()
  // Right moves into a level only once it is read, and Down walks it.
  await page.keyboard.press('ArrowRight')
  await expect(row(tree, 'config')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(parser).toBeFocused()
  await page.keyboard.press('Enter')
  const file = row(tree, 'parser.go')
  await expect(file).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await expect(row(tree, 'token'), 'the first child is the token folder').toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(file).toBeFocused()
  await page.keyboard.press('Enter')

  await expect(page.getByRole('tab', { name: 'parser.go' })).toHaveAttribute('aria-selected', 'true')
  const contents = page.getByRole('group', { name: 'Contents of parser.go' })
  await expect(contents).toContainText('package parser')
  // The file on disk is the review's latest version, not the composer
  // fixture the session started from.
  await expect(contents).toContainText('func Parse() error { return nil }')
})

test('searches by name, marks the match and reveals a folder', async ({ page, rightApp }) => {
  await page.goto(rightApp.launchUrl)
  await openSession(page, reviewTitle)
  await openPanel(page)
  await showFiles(page)
  const tree = page.getByRole('tree', { name: 'Workspace files' })
  const field = page.getByRole('searchbox', { name: 'Search files' })
  await field.fill('guide')
  const results = page.getByRole('tree', { name: 'Search results' })
  await expect(row(results, 'guide.md').locator('mark')).toHaveText('guide')
  await expect(page.getByText(/^1 match$/)).toBeVisible()

  // A folder in the results is shown where it lives: the search clears,
  // the tree opens down to it and its row takes the keyboard (R20).
  await field.fill('parser')
  await expect(row(results, 'parser')).toBeVisible()
  await row(results, 'parser').click()
  await expect(field).toHaveValue('')
  const revealed = row(tree, 'parser')
  await expect(revealed).toHaveAttribute('aria-expanded', 'true')
  await expect(revealed).toBeFocused()

  // The arrow keys only move in the results: they never reveal a folder
  // in the tree and never clear the search (R20).
  await field.fill('parser')
  await expect(row(results, 'parser')).toBeVisible()
  await row(results, 'parser').focus()
  await page.keyboard.press('ArrowRight')
  await expect(row(results, 'parser.go'), 'Right moves to the first child').toBeFocused()
  await expect(field, 'the arrows leave the query alone').toHaveValue('parser')
  await expect(results).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await expect(row(results, 'parser_test.go'), 'Down moves to the next result').toBeFocused()
  await expect(field).toHaveValue('parser')

  // A search past the gateway's 200-match cap says what it shows.
  await field.fill('match-')
  await expect(page.getByText('First 200 matches')).toBeVisible()
  await expect(row(results, 'fixtures')).toBeVisible()

  // Opening a result renders the file; Markdown gets a rendered view and
  // its source.
  await field.fill('guide')
  await expect(row(results, 'guide.md')).toBeVisible()
  await row(results, 'guide.md').click()
  await expect(page.getByRole('group', { name: 'Rendered guide.md' }).getByRole('heading', { name: 'Guide' })).toBeVisible()
  await page.getByRole('button', { name: 'Show source' }).click()
  await expect(page.getByRole('group', { name: 'Source of guide.md' })).toContainText('# Guide')
})

test('previews images and keeps an SVG inert', async ({ page, rightApp }) => {
  const violations = await watchCsp(page)
  await page.goto(rightApp.launchUrl)
  await openSession(page, reviewTitle)
  const title = await page.title()
  await openPanel(page)
  await openFromTree(page, 'assets', 'logo.png')
  const png = page.getByRole('img', { name: 'logo.png' })
  await expect.poll(() => png.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1)
  // The bytes come from the gateway behind the token, so the image is an
  // object URL and never the route itself.
  await expect(png).toHaveAttribute('src', /^blob:/)

  // An SVG whose file carries a script renders as an image source: the
  // route's attachment disposition and sandbox policy do not stop the
  // preview, and the script never runs.
  await openFromTree(page, 'assets', 'logo.svg')
  const svg = page.getByRole('img', { name: 'logo.svg' })
  await expect.poll(() => svg.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(64)
  await expect(svg).toHaveAttribute('src', /^blob:/)
  await page.getByRole('button', { name: 'Actual size' }).click()
  await expect(page.getByRole('button', { name: 'Actual size' })).toHaveAttribute('aria-pressed', 'true')
  expect(await page.title()).toBe(title)
  expect(await page.locator('svg script').count()).toBe(0)
  expect(violations).toEqual([])
})

test('refuses big, huge, binary and cut files the way it says', async ({ page, rightApp }) => {
  await page.goto(rightApp.launchUrl)
  await openSession(page, reviewTitle)
  await openPanel(page)
  await openFromTree(page, 'logs', 'big.log')
  await expect(page.getByText('Showing the first 5,000 lines.')).toBeVisible()
  await openFromTree(page, 'logs', 'huge.log')
  await expect(page.getByText('This file is over 32 MiB, too large to preview.')).toBeVisible()
  await openFromTree(page, 'assets', 'data.bin')
  await expect(page.getByText('This file is binary and has no preview.')).toBeVisible()
  // Text that is not UTF-8 reads as binary (Ruling R21).
  await openFromTree(page, 'docs', 'latin1.txt')
  await expect(page.getByText('This file is binary and has no preview.')).toBeVisible()
  // A document past the renderer's 32 KiB cap formats its head and says
  // where the formatting stops (Ruling R21).
  await openFromTree(page, 'docs', 'handbook.md')
  await expect(page.getByText('Formatting stops near 32 KiB; the rest is shown as plain text.')).toBeVisible()
})

test('the gateway refuses paths outside the working directory', async ({ page, rightApp }) => {
  await page.goto(rightApp.launchUrl)
  await expect(page.getByRole('navigation', { name: 'Sessions' })).toBeVisible()
  const statuses = await page.evaluate(async () => {
    const token = sessionStorage.getItem('crush.token')
    const ask = async (url: string) => (await fetch(url, { headers: { Authorization: `Bearer ${token}` } })).status
    const file = (path: string) => `/api/workspace/file?path=${encodeURIComponent(path)}`
    const search = await fetch('/api/workspace/search?q=passwd', { headers: { Authorization: `Bearer ${token}` } })
    return {
      climb: await ask(file('../../etc/passwd')),
      absolute: await ask(file('/etc/passwd')),
      throughLink: await ask(file('elsewhere/etc')),
      listLink: await ask('/api/workspace/files?path=elsewhere'),
      searchMatches: ((await search.json()) as { matches: unknown[] }).matches.length,
      noToken: (await fetch(file('docs/guide.md'))).status,
    }
  })
  expect(statuses).toEqual({ climb: 403, absolute: 403, throughLink: 403, listLink: 403, searchMatches: 0, noToken: 401 })
})

test('reviews the session’s changes from the chat and follows a new edit', async ({ page, rightApp }) => {
  await page.goto(rightApp.launchUrl)
  await openSession(page, reviewTitle)
  const log = page.getByTestId('conversation-log')
  await log.locator('[data-tool="edit"]').getByRole('button').first().click()

  // The chat's own preview of the edited file reads what the review diffs.
  await log.getByRole('button', { name: 'Open in the side panel: parser.go' }).click()
  await expect(page.getByRole('tab', { name: 'parser.go' })).toBeFocused()
  await expect(page.getByRole('group', { name: 'Contents of parser.go' })).toContainText(
    'func Parse() error { return nil }',
  )

  await log.getByRole('button', { name: 'Review the changes: parser.go' }).click()
  await expect(page.getByRole('tab', { name: 'Review' })).toBeFocused()
  const select = page.getByRole('combobox', { name: 'Changed file' })
  await expect(select).toHaveValue(/internal\/parser\/parser\.go$/)
  await expect(select.locator('option:checked')).toHaveText(/\+1 −1$/)
  const panel = page.getByRole('complementary', { name: 'Side panel' })
  await expect(panel.locator('[data-kind="add"]').first()).toContainText('func Parse() error')

  // The session's next edit arrives while the tab is open.
  writeFileSync(rightApp.editFile, '')
  await expect(select.locator('option:checked')).toHaveText(/\+3 −1$/)
  await expect(panel.locator('[data-kind="add"]', { hasText: 'func tokenize' })).toBeVisible()

  // The file the session created is over the 1 MiB diff cap, and the
  // answer says its unified text is cut.
  await select.selectOption({ index: 3 })
  await expect(page.getByText('The diff is cut at 1 MiB.')).toBeVisible()
  await expect(panel.locator('[data-kind="add"]', { hasText: 'generated 00000:' }).first()).toBeVisible()

  // A file outside the working directory is listed but offers no preview.
  await select.selectOption({ index: 2 })
  await expect(page.getByRole('button', { name: 'Open notes.md' })).toHaveAttribute('aria-disabled', 'true')

  // The preview reads the file on disk, and the fake's edit wrote it.
  await select.selectOption({ index: 0 })
  await page.getByRole('button', { name: 'Open parser.go' }).click()
  const contents = page.getByRole('group', { name: 'Contents of parser.go' })
  await expect(contents).toContainText('func Parse() error { return nil }')
  await page.getByRole('button', { name: 'Reload the file' }).click()
  await expect(contents).toContainText('func tokenize')
})

test('reads the tree again when the session’s files move', async ({ page, rightApp }) => {
  await page.goto(rightApp.launchUrl)
  await openSession(page, reviewTitle)
  await openPanel(page)
  await showFiles(page)
  const tree = page.getByRole('tree', { name: 'Workspace files' })
  await row(tree, 'internal').click()
  await row(tree, 'parser').click()
  await expect(row(tree, 'parser.go')).toBeVisible()

  // The edit's file event reads the tree's levels again: the listing is
  // the observable the tab has, since the new content is a size it does
  // not draw.
  const reread = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/workspace/files')
  writeFileSync(rightApp.editFile, '')
  await reread
  // The tree lists the edited file still, and a preview of it reads the
  // content the edit wrote to disk.
  await row(tree, 'parser.go').click()
  await expect(page.getByRole('group', { name: 'Contents of parser.go' })).toContainText('func tokenize')
})

test('the layout survives a reload, per session', async ({ page, rightApp }) => {
  await page.goto(rightApp.launchUrl)
  await openSession(page, reviewTitle)
  await openPanel(page)
  await showFiles(page)
  await page.getByRole('button', { name: 'Split the side panel' }).click()
  await expect(page.getByRole('tablist', { name: 'Right pane tabs' })).toBeVisible()

  await page.reload()
  await openSession(page, reviewTitle)
  await expect(page.getByRole('tablist', { name: 'Left pane tabs' })).toContainText('Files')
  await expect(page.getByRole('tablist', { name: 'Right pane tabs' })).toContainText('New tab')

  await openSession(page, 'Compose a prompt')
  await expect(page.getByRole('button', { name: 'Side panel' })).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByRole('complementary', { name: 'Side panel' })).toHaveCount(0)
  await openSession(page, reviewTitle)
  await expect(page.getByRole('tablist', { name: 'Left pane tabs' })).toBeVisible()
})

test('closing a tab with Delete hands the focus to the next tab', async ({ page, rightApp }) => {
  await page.goto(rightApp.launchUrl)
  await openSession(page, reviewTitle)
  await openPanel(page)
  await openFromTree(page, 'docs', 'guide.md')
  await page.getByRole('tab', { name: 'guide.md' }).focus()
  await page.keyboard.press('Delete')
  await expect(page.getByRole('tab', { name: 'guide.md' })).toHaveCount(0)
  await expect(page.getByRole('tab', { name: 'Files' })).toBeFocused()
})

test('a narrow window lays the panel over the conversation, and Escape hands the focus back', async ({ page, rightApp }) => {
  await page.setViewportSize({ width: 700, height: 900 })
  await page.goto(rightApp.launchUrl)
  await page.getByRole('button', { name: 'Open sidebar' }).click()
  await openSession(page, reviewTitle)
  await openPanel(page)
  await expect(page.locator('main')).toHaveAttribute('inert', '')
  await expect(page.getByRole('tab', { name: 'New tab' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('complementary', { name: 'Side panel' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Side panel' })).toBeFocused()
})
