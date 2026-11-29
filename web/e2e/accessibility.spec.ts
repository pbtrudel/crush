import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'

import { expect, test } from './support/webfake'

test('the shell has no serious accessibility violations', async ({ page, app }) => {
  await page.goto(app.launchUrl)
  await expect(page.getByText('Preview: the new web UI is incomplete')).toBeVisible()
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
  await expect(panel.getByRole('radio', { name: 'Model One' })).toBeVisible()

  expect(await seriousViolations(page)).toEqual([])
  expect(violations, 'the model picker broke the content security policy').toEqual([])
})

// darkTheme switches through the banner's own control, so the scan runs on
// the tokens the app paints, with no rule exclusions.
async function darkTheme(page: Page) {
  await page.getByRole('combobox', { name: 'Theme' }).selectOption('dark')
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
  await expect(panel.getByRole('radio', { name: 'Model One' })).toBeVisible()

  expect(await seriousViolations(page)).toEqual([])
  expect(violations, 'the dark model picker broke the content security policy').toEqual([])
})
