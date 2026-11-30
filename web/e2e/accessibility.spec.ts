import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { writeFileSync } from 'node:fs'

import { openPanelSession, runningChild, sessionPanel } from './support/panels'
import { expect, hideSessionPanel, test } from './support/webfake'

test.beforeEach(({ page }) => hideSessionPanel(page))

test('the shell has no serious accessibility violations', async ({ page, app }) => {
  await page.goto(app.launchUrl)
  await expect(page.getByRole('navigation', { name: 'Sessions' })).toBeVisible()
  await page.getByText('Port the parser').click()
  await expect(page.getByText('Port the tokenizer')).toBeVisible()

  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  const serious = results.violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical',
  )
  // Name the rules and their targets in the failure: an empty array says
  // nothing about what to fix.
  expect(
    serious.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      targets: violation.nodes.map((node) => node.target),
    })),
  ).toEqual([])
})

// The settings dialog is the shell's own wide Modal standing over an inert
// shell: its title names it, General holds the theme and the sizes, and the
// scan runs in both themes (Task 11, Task 12 carry).
test('the settings dialog has no serious accessibility violations', async ({ page, app }) => {
  await page.goto(app.launchUrl)
  await page.getByRole('button', { name: 'Settings' }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await expect(dialog.getByRole('radio', { name: 'System' })).toBeVisible()
  expect(await seriousViolations(page)).toEqual([])
})

test('the settings dialog has no serious accessibility violations in the dark theme', async ({ page, app }) => {
  await page.goto(app.launchUrl)
  await page.getByRole('button', { name: 'Settings' }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.getByRole('radio', { name: 'Dark' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-ds-theme', 'dark')
  expect(await seriousViolations(page)).toEqual([])
})

// The narrow shell has no banner either (Task 17): a bare top bar carries
// the sidebar opener, and the drawer it opens scans clean. The dark pass
// writes the preference before the load, because Settings sits behind the
// drawer below the breakpoint.
test('the narrow shell has no serious accessibility violations', async ({ page, app }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(app.launchUrl)
  // Below the breakpoint the session list waits behind the drawer, so the
  // bar itself is the shell's ready signal.
  const bar = page.locator('[data-topbar]')
  await expect(bar).toBeVisible()
  const opener = bar.getByRole('button', { name: 'Open sidebar' })
  await expect(opener).toBeVisible()
  expect(await seriousViolations(page)).toEqual([])
  await opener.click()
  await expect(page.getByRole('dialog', { name: 'Sessions' })).toBeVisible()
  expect(await seriousViolations(page)).toEqual([])
})

test('the narrow shell has no serious accessibility violations in the dark theme', async ({
  page,
  app,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => {
    window.localStorage.setItem('crush.theme', 'dark')
  })
  await page.goto(app.launchUrl)
  await expect(page.locator('html')).toHaveAttribute('data-ds-theme', 'dark')
  await expect(page.locator('[data-topbar]')).toBeVisible()
  expect(await seriousViolations(page)).toEqual([])
})

// The reference is the tab's own dialog: Mod+/ opens it from anywhere, and
// the scan runs in both themes (Task 16).
test('the shortcuts reference has no serious accessibility violations', async ({ page, app }) => {
  await page.goto(app.launchUrl)
  // The key belongs to the shell: wait until it has mounted.
  await expect(page.getByRole('navigation', { name: 'Sessions' })).toBeVisible()
  await page.keyboard.press('Control+/')
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(dialog.getByRole('searchbox', { name: 'Search shortcuts' })).toBeVisible()
  await expect(dialog.getByRole('region', { name: 'Anywhere' })).toContainText(
    'Show the keyboard shortcuts',
  )
  expect(await seriousViolations(page)).toEqual([])
})

test('the shortcuts reference has no serious accessibility violations in the dark theme', async ({
  page,
  app,
}) => {
  await page.goto(app.launchUrl)
  await expect(page.getByRole('navigation', { name: 'Sessions' })).toBeVisible()
  await darkTheme(page)
  await page.keyboard.press('Control+/')
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(dialog.getByRole('searchbox', { name: 'Search shortcuts' })).toBeVisible()
  expect(await seriousViolations(page)).toEqual([])
})

// seriousViolations names the rules and their targets: an empty array says
// nothing about what to fix.
async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  return results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      targets: violation.nodes.map((node) => node.target),
    }))
}

test('the chat has no serious accessibility violations', async ({ page, chatApp }) => {
  await page.goto(chatApp.launchUrl)
  await page.getByRole('navigation', { name: 'Sessions' }).getByText('Render the chat', { exact: true }).click()
  const log = page.getByTestId('conversation-log')
  await log.locator('[data-tool="edit"]').getByRole('button').first().click()
  await expect(log.locator('[data-kind="add"]').first()).toBeVisible()
  await expect(log.locator('pre code [class*="tok-"]').first()).toBeVisible()
  expect(await seriousViolations(page)).toEqual([])

  // The first pass sees the open tool rows. The Markdown row sits above
  // them, so bring its link into the viewport and scan again: the light
  // link colour is only checked while it is on screen.
  const link = log.getByRole('link', { name: 'Charm' }).first()
  await link.scrollIntoViewIfNeeded()
  await expect(link).toBeInViewport()
  expect(await seriousViolations(page)).toEqual([])
})

// watchCsp fails a composer scan that broke the content security policy,
// the same way the composer spec's own listener does: the menu and the
// picker are surfaces Task 19 has to prove stay inside the policy. The
// securitypolicyviolation listener feeds the console channel Chrome
// already uses, so one list carries both.
async function watchCsp(page: Page): Promise<string[]> {
  const violations: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) {
      violations.push(`console: ${message.text()}`)
    }
  })
  await page.addInitScript(() => {
    window.addEventListener('securitypolicyviolation', (event) => {
      const blocked = event.blockedURI === '' ? 'inline' : event.blockedURI
      console.error(
        `Content Security Policy: ${event.violatedDirective} blocked ${blocked}` +
          ` at ${event.sourceFile}:${event.lineNumber}`,
      )
    })
  })
  return violations
}

async function openComposer(page: Page, launchUrl: string) {
  await page.goto(launchUrl)
  await page.getByRole('navigation', { name: 'Sessions' }).getByText('Compose a prompt', { exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Compose a prompt' })).toBeVisible()
}

test('the composer has no serious accessibility violations, menu open', async ({ page, composerApp }) => {
  const violations = await watchCsp(page)
  await openComposer(page, composerApp.launchUrl)
  await page.getByRole('textbox', { name: 'Message' }).click()
  await page.keyboard.type('/')
  const menu = page.getByRole('listbox', { name: 'Commands' })
  await expect(menu).toBeVisible()
  // The scan needs the answered rows, not the loading state.
  await expect(menu.getByRole('option').first()).toBeVisible()
  await page.getByRole('button', { name: /^Model:/ }).focus()

  expect(await seriousViolations(page)).toEqual([])
  expect(violations, 'the composer menu broke the content security policy').toEqual([])
})

test('the composer has no serious accessibility violations, model picker open', async ({ page, composerApp }) => {
  const violations = await watchCsp(page)
  await openComposer(page, composerApp.launchUrl)
  await page.getByRole('button', { name: /^Model:/ }).click()
  const panel = page.getByRole('dialog', { name: 'Model' })
  await expect(panel.getByRole('radio', { name: 'Model One', exact: true })).toBeVisible()

  expect(await seriousViolations(page)).toEqual([])
  expect(violations, 'the model picker broke the content security policy').toEqual([])
})

test('the composer has no serious accessibility violations, reasoning menu open', async ({ page, composerApp }) => {
  const violations = await watchCsp(page)
  await openComposer(page, composerApp.launchUrl)
  await page.getByRole('button', { name: 'Effort', exact: true }).click()
  const panel = page.getByRole('dialog', { name: 'Reasoning' })
  await expect(panel.getByRole('radio', { name: 'high' })).toBeVisible()

  expect(await seriousViolations(page)).toEqual([])
  expect(violations, 'the reasoning menu broke the content security policy').toEqual([])
})

test('the filtered model menu has no serious accessibility violations', async ({ page, composerApp }) => {
  const violations = await watchCsp(page)
  await openComposer(page, composerApp.launchUrl)
  await page.getByRole('button', { name: /^Model:/ }).click()
  const panel = page.getByRole('dialog', { name: 'Model' })
  await panel.getByRole('searchbox', { name: 'Search models' }).fill('one')
  await expect(panel.getByRole('radio', { name: 'Model One', exact: true })).toBeVisible()
  await expect(panel.getByRole('group', { name: 'Recent' })).toBeVisible()

  expect(await seriousViolations(page)).toEqual([])
  expect(violations, 'the filtered model menu broke the content security policy').toEqual([])
})

// darkTheme switches through Settings > General, the app's own control, so
// the scan runs on the tokens the app paints, with no rule exclusions. It
// closes Settings again, so it runs before any other dialog is opened.
async function darkTheme(page: Page) {
  await page.getByRole('button', { name: 'Settings' }).click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await settings.getByRole('radio', { name: 'Dark' }).check()
  await page.keyboard.press('Escape')
  await expect(settings).toHaveCount(0)
  await expect(page.locator('html')).toHaveAttribute('data-ds-theme', 'dark')
}

test('the composer menu has no serious violations in the dark theme', async ({ page, composerApp }) => {
  const violations = await watchCsp(page)
  await openComposer(page, composerApp.launchUrl)
  await darkTheme(page)
  await page.getByRole('textbox', { name: 'Message' }).click()
  await page.keyboard.type('/')
  const menu = page.getByRole('listbox', { name: 'Commands' })
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('option').first()).toBeVisible()
  await page.getByRole('button', { name: /^Model:/ }).focus()

  expect(await seriousViolations(page)).toEqual([])
  expect(violations, 'the dark composer menu broke the content security policy').toEqual([])
})

test('the model picker has no serious violations in the dark theme', async ({ page, composerApp }) => {
  const violations = await watchCsp(page)
  await openComposer(page, composerApp.launchUrl)
  await darkTheme(page)
  await page.getByRole('button', { name: /^Model:/ }).click()
  const panel = page.getByRole('dialog', { name: 'Model' })
  await expect(panel.getByRole('radio', { name: 'Model One', exact: true })).toBeVisible()

  expect(await seriousViolations(page)).toEqual([])
  expect(violations, 'the dark model picker broke the content security policy').toEqual([])
})

test('the filtered model menu has no serious violations in the dark theme', async ({ page, composerApp }) => {
  const violations = await watchCsp(page)
  await openComposer(page, composerApp.launchUrl)
  await darkTheme(page)
  await page.getByRole('button', { name: /^Model:/ }).click()
  const panel = page.getByRole('dialog', { name: 'Model' })
  await panel.getByRole('searchbox', { name: 'Search models' }).fill('one')
  await expect(panel.getByRole('radio', { name: 'Model One', exact: true })).toBeVisible()
  await expect(panel.getByRole('group', { name: 'Recent' })).toBeVisible()

  expect(await seriousViolations(page)).toEqual([])
  expect(violations, 'the dark filtered model menu broke the content security policy').toEqual([])
})

test('the reasoning menu has no serious violations in the dark theme', async ({ page, composerApp }) => {
  const violations = await watchCsp(page)
  await openComposer(page, composerApp.launchUrl)
  await darkTheme(page)
  await page.getByRole('button', { name: 'Effort', exact: true }).click()
  const panel = page.getByRole('dialog', { name: 'Reasoning' })
  await expect(panel.getByRole('radio', { name: 'high' })).toBeVisible()

  expect(await seriousViolations(page)).toEqual([])
  expect(violations, 'the dark reasoning menu broke the content security policy').toEqual([])
})

// The M4 surfaces are scanned in both themes with no rule exclusions. The
// theme switches first wherever a modal stands: a modal makes the Settings
// trigger inert, so it could not be reached afterwards.
async function openM4Session(page: Page, title: string) {
  await page.getByRole('navigation', { name: 'Sessions' }).getByText(title, { exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
}

async function openM4SignIn(page: Page) {
  await page.getByRole('button', { name: /^Model:/ }).click()
  await page.getByRole('button', { name: 'Sign in to a provider…' }).click()
  await expect(page.getByRole('dialog', { name: 'Sign in to a provider' })).toBeVisible()
}

// m4Scan checks the surface and the policy together: a serious rule
// violation names its rule and target, and a refused style, eval or image
// fails the test that caused it.
async function m4Scan(page: Page, violations: string[], surface: string) {
  expect(await seriousViolations(page)).toEqual([])
  expect(violations, `the ${surface} broke the content security policy`).toEqual([])
}

// m4Trigger is a per-test file the fake watches, so a scan can decide when
// a one-shot event lands.
function m4Trigger(name: string): string {
  return test.info().outputPath(name)
}

for (const theme of ['light', 'dark'] as const) {
  test(`the approval card with a long diff has no serious violations (${theme})`, async ({
    page,
    launchInteractions,
  }) => {
    const violations = await watchCsp(page)
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    if (theme === 'dark') {
      await darkTheme(page)
    }
    await openM4Session(page, 'Review an edit')
    const card = page.getByRole('region', { name: 'Allow Edit to write?' })
    await expect(card.locator('[data-kind="add"]').first()).toBeVisible()
    // The diff is long enough to be a scroll area of its own: the scan has
    // to cover the nested region, not only the card around it.
    const diff = card.locator('pre')
    await expect.poll(() => diff.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(0)
    await m4Scan(page, violations, `${theme} approval card`)
  })

  test(`the question card has no serious violations (${theme})`, async ({ page, launchInteractions }) => {
    const violations = await watchCsp(page)
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    if (theme === 'dark') {
      await darkTheme(page)
    }
    await openM4Session(page, 'Answer questions')
    await page.getByRole('checkbox', { name: 'lexer' }).check()
    await m4Scan(page, violations, `${theme} question card`)
  })

  test(`the secure prompt has no serious violations (${theme})`, async ({ page, launchInteractions }) => {
    const violations = await watchCsp(page)
    const promptFile = m4Trigger('prompt-open')
    const app = await launchInteractions({
      env: { WEBFAKE_SECURE_PROMPT: 'pin', WEBFAKE_PROMPT_ON_FILE: promptFile },
    })
    await page.goto(app.launchUrl)
    if (theme === 'dark') {
      await darkTheme(page)
    }
    // The session proves the tab's stream is live before the file releases
    // the prompt: the theme switches before a modal makes the Settings
    // trigger inert.
    await openM4Session(page, 'Compose a prompt')
    writeFileSync(promptFile, 'open')
    const dialog = page.getByRole('dialog', { name: 'Security key PIN' })
    await expect(dialog).toBeVisible()
    // The composer holds the focus on load, so the dialog takes it rather
    // than the field it put under it (Ruling M4).
    await expect(dialog).toBeFocused()
    await m4Scan(page, violations, `${theme} secure prompt`)
  })

  test(`the sign-in dialog has no serious violations (${theme})`, async ({ page, launchInteractions }) => {
    const violations = await watchCsp(page)
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    if (theme === 'dark') {
      await darkTheme(page)
    }
    await openM4Session(page, 'Compose a prompt')
    await openM4SignIn(page)
    await expect(page.getByRole('button', { name: /^Anthropic/ })).toBeVisible()
    await m4Scan(page, violations, `${theme} sign-in list`)

    await page.getByRole('button', { name: /^Anthropic/ }).click()
    await expect(page.getByLabel('API key')).toBeFocused()
    await expect(page.getByRole('dialog', { name: 'Sign in to Anthropic' })).toBeVisible()
    await m4Scan(page, violations, `${theme} sign-in key form`)

    await page.getByRole('button', { name: 'Back' }).click()
    await expect(page.getByRole('button', { name: /^GitHub Copilot/ })).toBeVisible()
    await page.getByRole('button', { name: /^GitHub Copilot/ }).click()
    // The device code waits for the person: the flow stays on its waiting
    // view, which is the one to scan.
    await expect(page.getByText('WDJB-MJHT')).toBeVisible()
    await m4Scan(page, violations, `${theme} sign-in OAuth view`)
  })

  test(`the AWS card has no serious violations (${theme})`, async ({ page, launchInteractions }) => {
    const violations = await watchCsp(page)
    const app = await launchInteractions({ env: { WEBFAKE_AWS_SSO: '1' } })
    await page.goto(app.launchUrl)
    const card = page.getByRole('region', { name: 'Refreshing AWS credentials' })
    await expect(card.getByRole('link', { name: 'Open the AWS sign-in page' })).toBeVisible()
    if (theme === 'dark') {
      await darkTheme(page)
    }
    await m4Scan(page, violations, `${theme} AWS card`)
  })

  test(`the live shell card has no serious violations (${theme})`, async ({ page, launchInteractions }) => {
    const violations = await watchCsp(page)
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openM4Session(page, 'Compose a prompt')
    if (theme === 'dark') {
      await darkTheme(page)
    }
    await page.getByRole('textbox', { name: 'Message' }).click()
    await page.keyboard.type('!slow loop')
    await page.keyboard.press('Enter')
    const live = page.getByRole('region', { name: 'Shell command' })
    await expect(live).toContainText('tick')
    // The followed output is a scroll area of its own once it fills: the
    // scan runs on that state, not on the first line.
    const output = live.locator('pre')
    await expect.poll(() => output.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(0)
    await m4Scan(page, violations, `${theme} live shell card`)
    await live.getByRole('button', { name: 'Stop the command' }).click()
    await expect(live).toBeHidden()
  })

  test(`the re-auth toast has no serious violations (${theme})`, async ({ page, launchInteractions }) => {
    const violations = await watchCsp(page)
    const reauthFile = m4Trigger('reauth')
    const app = await launchInteractions({ env: { WEBFAKE_REAUTH_ON_FILE: reauthFile } })
    await page.goto(app.launchUrl)
    if (theme === 'dark') {
      await darkTheme(page)
    }
    // The session proves the tab's stream is live: a re-authentication
    // notice is one frame, and a page still connecting would miss it.
    await openM4Session(page, 'Compose a prompt')
    writeFileSync(reauthFile, 'open')
    // The provider's display name is the one the tab has read from the
    // sign-in list; the toast is an error toast and stays for the scan.
    await expect(page.getByRole('region', { name: 'Notifications' })).toContainText(/asked you to sign in again\./)
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
    await m4Scan(page, violations, `${theme} re-auth toast`)
  })
}

// openRightSession opens the m5 review session, whose side panel browses
// the fixture workspace.
async function openRightSession(page: Page, launchUrl: string) {
  await page.goto(launchUrl)
  await page.getByRole('navigation', { name: 'Sessions' }).getByText('Review the parser edit', { exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Review the parser edit' })).toBeVisible()
}

// openRightPanel opens the panel on the guide, which every scan starts
// from.
async function openRightPanel(page: Page) {
  await page.getByRole('button', { name: 'Side panel' }).click()
  await expect(page.getByRole('list', { name: 'Open a tab' })).toBeVisible()
}

for (const theme of ['light', 'dark'] as const) {
  test(`the side panel’s tree, search and previews have no serious violations (${theme})`, async ({
    page,
    rightApp,
  }) => {
    const violations = await watchCsp(page)
    await openRightSession(page, rightApp.launchUrl)
    if (theme === 'dark') {
      await darkTheme(page)
    }
    await openRightPanel(page)
    expect(await seriousViolations(page)).toEqual([])

    await page.getByRole('list', { name: 'Open a tab' }).getByRole('button', { name: /^Files/ }).click()
    const tree = page.getByRole('tree', { name: 'Workspace files' })
    await tree.getByRole('treeitem', { name: /^internal$/ }).click()
    await tree.getByRole('treeitem', { name: /^parser$/ }).click()
    await expect(tree.getByRole('treeitem', { name: /^parser\.go$/ })).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])

    await page.getByRole('searchbox', { name: 'Search files' }).fill('guide')
    const results = page.getByRole('tree', { name: 'Search results' })
    await expect(results.getByRole('treeitem', { name: /^guide\.md$/ })).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])

    await page.getByRole('button', { name: 'Split the side panel' }).click()
    await page.getByRole('tab', { name: 'Files' }).click()
    await results.getByRole('treeitem', { name: /^guide\.md$/ }).click()
    await expect(page.getByRole('group', { name: 'Rendered guide.md' })).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])

    await page.getByRole('searchbox', { name: 'Search files' }).fill('')
    await tree.getByRole('treeitem', { name: /^parser\.go$/ }).click()
    await expect(page.getByRole('group', { name: 'Contents of parser.go' })).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])

    await tree.getByRole('treeitem', { name: /^assets$/ }).click()
    await tree.getByRole('treeitem', { name: /^logo\.png$/ }).click()
    await expect(page.getByRole('img', { name: 'logo.png' })).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])
    expect(violations, `the ${theme} side panel broke the content security policy`).toEqual([])
  })

  test(`the review tab has no serious violations (${theme})`, async ({ page, rightApp }) => {
    const violations = await watchCsp(page)
    await openRightSession(page, rightApp.launchUrl)
    if (theme === 'dark') {
      await darkTheme(page)
    }
    await openRightPanel(page)
    await page.getByRole('list', { name: 'Open a tab' }).getByRole('button', { name: /^Review/ }).click()
    await expect(page.getByRole('combobox', { name: 'Changed file' })).toBeVisible()
    await expect(page.locator('[data-kind="del"]').first()).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])
    await page.getByRole('button', { name: 'Wrap lines' }).click()
    expect(await seriousViolations(page)).toEqual([])
    expect(violations, `the ${theme} review tab broke the content security policy`).toEqual([])
  })

  test(`a zoomed image preview has no serious violations (${theme})`, async ({ page, rightApp }) => {
    const violations = await watchCsp(page)
    await openRightSession(page, rightApp.launchUrl)
    if (theme === 'dark') {
      await darkTheme(page)
    }
    await openRightPanel(page)
    await page.getByRole('list', { name: 'Open a tab' }).getByRole('button', { name: /^Files/ }).click()
    const tree = page.getByRole('tree', { name: 'Workspace files' })
    await tree.getByRole('treeitem', { name: /^assets$/ }).click()
    await tree.getByRole('treeitem', { name: /^wide\.png$/ }).click()
    const image = page.getByRole('img', { name: 'wide.png' })
    await expect(image).toBeVisible()
    await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(4000)

    // Zoom at the image's middle, then drag it: both write the width and
    // the scroll through a custom property and pointer listeners, never a
    // style attribute the page's policy refuses.
    const box = await image.boundingBox()
    if (box === null) {
      throw new Error('the image has no box')
    }
    const x = Math.round(box.x + box.width / 2)
    const y = Math.round(box.y + box.height / 2)
    await page.mouse.move(x, y)
    await page.keyboard.down('Control')
    for (let step = 0; step < 3; step++) {
      await page.mouse.wheel(0, -120)
    }
    await page.keyboard.up('Control')
    await expect(image).toHaveAttribute('data-fit', 'false')
    // The zoom wrote the width; the drag has to move the scrollport, or a
    // refused pointer listener would pass the scan unnoticed.
    const port = page.locator('[data-document-zoom-scrollport]')
    const before = await port.evaluate((element) => element.scrollLeft)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x - 60, y - 40, { steps: 4 })
    await page.mouse.up()
    await expect
      .poll(() => port.evaluate((element) => element.scrollLeft), 'the drag panned the image')
      .not.toBe(before)

    await expect.poll(() => image.evaluate((element) => element.style.getPropertyValue('--image-zoom-width'))).not.toBe('')
    expect(await seriousViolations(page)).toEqual([])
    expect(violations, `the ${theme} zoomed image broke the content security policy`).toEqual([])
  })
}

// The M6 surfaces are scanned in both themes with no rule exclusions. This
// file saves the panel hidden before every load (Task 6), so the panel scans
// press the toggle once to dock it at a wide width, or to lay it over a
// narrow one.
for (const theme of ['light', 'dark'] as const) {
  test(`the session panel has no serious violations (${theme})`, async ({ page, panelApp }) => {
    const violations = await watchCsp(page)
    await openPanelSession(page, panelApp)
    if (theme === 'dark') {
      await darkTheme(page)
    }
    await page.getByRole('button', { name: /^Session panel/ }).click()
    const panel = sessionPanel(page)
    await expect(panel).toHaveAttribute('data-session-panel', 'docked')
    await expect(panel.getByRole('region', { name: 'Background jobs' })).toContainText('dev server')
    expect(await seriousViolations(page)).toEqual([])

    // The open states a scan has to cover: a task's details, a job's
    // output and a teammate's message form.
    await panel.getByRole('button', { name: 'Port the tokenizer, In progress' }).click()
    await panel.getByRole('button', { name: 'go test ./internal/parser/..., Exited 1' }).click()
    await expect(panel.getByRole('group', { name: 'Command output' })).toBeVisible()
    await panel.getByRole('button', { name: 'Message alice' }).click()
    await expect(panel.getByRole('textbox', { name: 'Message to alice' })).toBeFocused()
    await panel.getByRole('button', { name: 'Stop dev server' }).click()
    await expect(panel.getByRole('button', { name: 'Confirm stopping dev server' })).toBeFocused()
    expect(await seriousViolations(page)).toEqual([])
    expect(violations, `the ${theme} session panel broke the content security policy`).toEqual([])
  })

  test(`the session panel overlay has no serious violations (${theme})`, async ({ page, panelApp }) => {
    const violations = await watchCsp(page)
    await openPanelSession(page, panelApp, 1000)
    if (theme === 'dark') {
      await darkTheme(page)
    }
    await page.getByRole('button', { name: /^Session panel/ }).click()
    const panel = sessionPanel(page)
    await expect(panel).toHaveAttribute('data-session-panel', 'overlay')
    await expect(panel).toContainText('Map the tokenizer')
    expect(await seriousViolations(page)).toEqual([])
    expect(violations, `the ${theme} session panel overlay broke the content security policy`).toEqual([])
  })

  test(`the agent viewer has no serious violations (${theme})`, async ({ page, panelApp }) => {
    const violations = await watchCsp(page)
    await openPanelSession(page, panelApp)
    if (theme === 'dark') {
      await darkTheme(page)
    }
    await page.getByRole('button', { name: /^Session panel/ }).click()
    const panel = sessionPanel(page)
    await panel.getByRole('button', { name: `View ${runningChild}` }).click()
    const viewer = page.getByRole('dialog', { name: runningChild })
    await expect(viewer.getByText('Scanning lexer.go for the entry points.')).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])

    // A teammate's viewer carries its status and model in the header.
    await page.keyboard.press('Escape')
    await panel.getByRole('button', { name: 'View alice' }).click()
    const teammate = page.getByRole('dialog', { name: 'alice' })
    await expect(teammate.getByText('Porting Parse onto the token stream.')).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])
    expect(violations, `the ${theme} agent viewer broke the content security policy`).toEqual([])
  })

  test(`every Settings section and the shortcuts reference have no serious violations (${theme})`, async ({
    page,
    panelApp,
  }) => {
    const violations = await watchCsp(page)
    await openPanelSession(page, panelApp)
    if (theme === 'dark') {
      await darkTheme(page)
    }
    await page.getByRole('button', { name: 'Settings' }).click()
    const settings = page.getByRole('dialog', { name: 'Settings' })
    for (const section of ['General', 'Models and providers', 'Systems', 'Config', 'Keyboard shortcuts']) {
      await settings.getByRole('button', { name: section, exact: true }).click()
      await expect(settings.getByRole('region', { name: section })).toBeVisible()
      // A section that reads the gateway draws its rows before the scan.
      await expect(settings.getByText(/^Reading /)).toHaveCount(0)
      expect(await seriousViolations(page), section).toEqual([])
    }
    await settings.getByRole('button', { name: 'Search the shortcuts' }).click()
    const reference = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
    await expect(reference.getByRole('region', { name: 'Anywhere' })).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])
    expect(violations, `the ${theme} settings broke the content security policy`).toEqual([])
  })

  test(`the narrow top bar has no serious violations (${theme})`, async ({ page, panelApp }) => {
    await page.setViewportSize({ width: 700, height: 900 })
    await page.goto(panelApp.launchUrl)
    if (theme === 'dark') {
      await page.getByRole('button', { name: 'Open sidebar' }).click()
      await darkTheme(page)
    }
    const bar = page.locator('[data-topbar]')
    await expect(bar.getByRole('button', { name: 'Open sidebar' })).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])
  })
}
