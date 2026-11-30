import { utimesSync, writeFileSync } from 'node:fs'

import type { Page } from '@playwright/test'

import { expect, type PanelWebfake } from './webfake'

// The m6 fixture's own names, so a spec never spells one twice.
export const panelTitle = 'Run the parser team'
export const runningChild = 'Map the tokenizer'
export const failedChild = 'Read the grammar'
export const doneChild = 'Collect the parser todos'
export const s1Title = 'Holodeck test'
// childError is the gateway's own sentence for a refused prompt: the child's
// row shows it after the "Failed" word.
export const childError = 'Failed: The prompt could not run. The terminal log has the details.'

// sessionPanel is the panel's box: an aside named for its landmark.
export function sessionPanel(page: Page) {
  return page.getByRole('complementary', { name: 'Session panel' })
}

// subagentRow is one subagent's row button in the Subagents section. Its
// name is its visible text: the agent's name then its state, so a prefix
// match finds it whatever state the run reports.
export function subagentRow(page: Page, name: string) {
  return sessionPanel(page)
    .getByRole('region', { name: 'Subagents' })
    .getByRole('button', { name: new RegExp(`^${name}`) })
}

// panelToggle is the conversation header's toggle. Its name carries the
// count of running subagents while the panel is hidden, so it is matched by
// its start.
export function panelToggle(page: Page) {
  return page.getByRole('button', { name: /^Session panel/ })
}

// openSession opens one session from the sidebar.
export async function openSession(page: Page, title: string) {
  await page.getByRole('navigation', { name: 'Sessions' }).getByText(title, { exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
}

// openPanelSession loads the fake and opens the panel session a panel case
// starts from. The window is wide unless a case asks for a narrow one.
export async function openPanelSession(page: Page, app: PanelWebfake, width = 1440) {
  await page.setViewportSize({ width, height: 900 })
  await page.goto(app.launchUrl)
  await openSession(page, panelTitle)
}

// openSettings opens Settings on its first section, or on the one named.
export async function openSettings(page: Page, section?: string) {
  await page.getByRole('button', { name: 'Settings' }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await expect(dialog).toBeVisible()
  if (section !== undefined) {
    await dialog.getByRole('button', { name: section, exact: true }).click()
  }
  return dialog
}

// failPanelChild fails the failed subagent's prompt once its row is on
// screen. The error the row reads is a frame, not a bootstrap field, so the
// gateway has to publish it to a tab that is already open (Task 19): the
// helper waits for the row, then changes the file's time, which the fake
// reads as a new touch. Every call is a touch of its own, so a second page
// load can ask for the error again.
let touches = 0

export async function failPanelChild(page: Page, app: PanelWebfake) {
  await expect(sessionPanel(page).getByText(failedChild, { exact: false })).toBeVisible()
  touches += 1
  writeFileSync(app.failChildFile, `fail: ${touches}`)
  // A write and a read can share a millisecond; a time of its own keeps the
  // touch visible to the fake's watcher.
  const at = new Date(Date.now() + touches * 1000)
  utimesSync(app.failChildFile, at, at)
  await expect(sessionPanel(page)).toContainText(childError)
}
