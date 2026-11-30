import type { Page } from '@playwright/test'

import {
  childError,
  doneChild,
  failPanelChild,
  failedChild,
  openPanelSession,
  openSession,
  openSettings,
  panelTitle,
  panelToggle,
  runningChild,
  s1Title,
  sessionPanel,
  subagentRow,
} from './support/panels'
import { expect, test } from './support/webfake'

// This spec tests the panel, so it does not call hideSessionPanel: the panel
// docks by default (Ruling R6).

// watchCsp collects every content security policy report the page makes, so
// a settings change that writes a refused style fails the case that made it.
async function watchCsp(page: Page): Promise<string[]> {
  const violations: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) {
      violations.push(message.text())
    }
  })
  await page.addInitScript(() => {
    window.addEventListener('securitypolicyviolation', (event) => {
      console.error(
        `Content Security Policy: ${event.violatedDirective} blocked ${event.blockedURI || 'inline'}`,
      )
    })
  })
  return violations
}

// pastReflex waits out the sign-in dialog's reflex window (Ruling M19): an
// Escape inside it belongs to the control that opened the dialog, so the
// press that closes it comes after. The page's own clock decides, so the
// wait is as short as the window.
async function pastReflex(page: Page): Promise<void> {
  const until = await page.evaluate(() => performance.now() + 650)
  await page.waitForFunction((at) => performance.now() >= at, until)
}

// endGutter answers whether any row in the conversation keeps the docked
// panel's end gutter (Ruling R6a).
async function endGutter(page: Page): Promise<boolean> {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="conversation-log"] *')].some(
      (node) => getComputedStyle(node).paddingRight === '348px',
    ),
  )
}

// conversationRow is the newest message in the log: the row the gutter has
// to keep clear of the docked panel, and the one on screen while the log is
// pinned to its end.
function conversationRow(page: Page) {
  return page.getByTestId('conversation-log').locator('article').last()
}

// rowClearsPanel measures the gutter where it matters: the newest row's
// right edge against the docked panel's left edge.
async function rowClearsPanel(page: Page): Promise<boolean> {
  const row = await conversationRow(page).boundingBox()
  const panel = await sessionPanel(page).boundingBox()
  return row !== null && panel !== null && row.x + row.width <= panel.x
}

// rowReachesEdge measures a conversation with no panel: the newest row spans
// to the log's edge, less the log's own 12 px padding.
async function rowReachesEdge(page: Page): Promise<boolean> {
  const row = await conversationRow(page).boundingBox()
  const log = await page.getByTestId('conversation-log').boundingBox()
  return row !== null && log !== null && log.x + log.width - (row.x + row.width) <= 24
}

test('docks the session panel beside a wide conversation, and remembers hiding it', async ({
  page,
  panelApp,
}) => {
  await openPanelSession(page, panelApp)
  const panel = sessionPanel(page)
  await expect(panel).toHaveAttribute('data-session-panel', 'docked')

  const subagents = panel.getByRole('region', { name: 'Subagents' })
  await expect(subagents).toContainText(runningChild)
  await expect(subagents).toContainText('Running')
  await expect(subagents).toContainText(failedChild)
  await expect(subagents).toContainText(doneChild)

  // The board's four states, as the seed wrote them: one task each.
  const team = panel.getByRole('region', { name: 'Shared tasks' })
  await expect(team.getByRole('button', { name: 'Port the tokenizer, In progress' })).toBeVisible()
  await expect(team.getByRole('button', { name: 'Write parser tests, Pending' })).toBeVisible()
  await expect(team.getByRole('button', { name: 'Map the parser, Completed' })).toBeVisible()
  await expect(team.getByRole('button', { name: 'Benchmark the tokenizer, Blocked' })).toBeVisible()
  await expect(team.getByRole('button', { name: 'Message alice' })).toBeVisible()

  // A running job and a failed one; another session's job stays out.
  const jobs = panel.getByRole('region', { name: 'Background jobs' })
  await expect(jobs.getByRole('button', { name: 'dev server, Running' })).toBeVisible()
  await expect(jobs.getByRole('button', { name: 'go test ./internal/parser/..., Exited 1' })).toBeVisible()
  await expect(jobs).not.toContainText('sleep 600')

  // The docked panel takes the conversation's end gutter, and the row stops
  // short of its box (Ruling R6a). Both are measured once layout settles.
  await expect
    .poll(() => endGutter(page), { message: 'a docked non-empty panel pads the rows' })
    .toBe(true)
  await expect
    .poll(() => rowClearsPanel(page), { message: 'the newest row ends before the docked panel' })
    .toBe(true)

  await panelToggle(page).click()
  await expect(panel).toHaveCount(0)
  await page.reload()
  await openSession(page, panelTitle)
  await expect(panel, 'hiding is remembered').toHaveCount(0)
  await panelToggle(page).click()
  await expect(panel).toHaveAttribute('data-session-panel', 'docked')
})

test('shows the failed subagent’s error once its row is on screen, and again after a reload', async ({
  page,
  panelApp,
}) => {
  await openPanelSession(page, panelApp)
  const panel = sessionPanel(page)
  const failed = panel.getByText(failedChild, { exact: false })
  await expect(failed).toBeVisible()
  // The run failed before the page opened, but its error is a frame the
  // gateway published before the tab was there, so the row has no detail.
  await expect(panel).not.toContainText(childError)

  // The file is touched only once the row is on screen (Task 19's seam).
  await failPanelChild(page, panelApp)
  await expect(panel).toContainText(childError)
  // A finished row's duration is the seeded value, however late the page
  // opened; only a running row's elapsed time moves.
  const failedRow = panel.locator('[data-session-panel-row]').filter({ hasText: failedChild })
  await expect(failedRow).toContainText('15s')

  // A fresh document starts from a bootstrap, which clears the frame: the
  // shared helper touches the file again for it.
  await page.reload()
  await openSession(page, panelTitle)
  await expect(sessionPanel(page)).toHaveAttribute('data-session-panel', 'docked')
  await expect(sessionPanel(page)).not.toContainText(childError)
  await failPanelChild(page, panelApp)
  await expect(sessionPanel(page)).toContainText(childError)
})

test('a session with nothing running draws no panel, and its overlay says so', async ({
  page,
  panelApp,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(panelApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await expect(panelToggle(page), 'the toggle always stays').toBeVisible()
  await expect(page.locator('#crush-session-panel')).toBeHidden()
  await expect(sessionPanel(page)).toHaveCount(0)
  // The conversation keeps its full width: no row keeps the docked panel's
  // 348 px gutter, and the newest row runs to the log's edge (Ruling R6a).
  await expect(conversationRow(page)).toBeVisible()
  await expect
    .poll(() => endGutter(page), { message: 'an empty docked panel leaves the full width' })
    .toBe(false)
  await expect
    .poll(() => rowReachesEdge(page), { message: 'the newest row spans the conversation' })
    .toBe(true)

  await panelToggle(page).click()
  await expect(sessionPanel(page)).toHaveAttribute('data-session-panel', 'overlay')
  await expect(sessionPanel(page)).toHaveText('Nothing is running in this session.')
})

test('lays the panel over a narrow conversation, and Escape hands the focus back', async ({
  page,
  panelApp,
}) => {
  await openPanelSession(page, panelApp, 1000)
  await panelToggle(page).click()
  const panel = sessionPanel(page)
  await expect(panel).toHaveAttribute('data-session-panel', 'overlay')
  await panel.getByRole('button', { name: 'Message alice' }).focus()
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(panelToggle(page)).toBeFocused()
})

test('views a subagent’s conversation read-only and hands the focus back on Escape', async ({
  page,
  panelApp,
}) => {
  await openPanelSession(page, panelApp)
  const panel = sessionPanel(page)
  await expect(panel).toHaveAttribute('data-session-panel', 'docked')
  const view = subagentRow(page, runningChild)
  await view.click()
  const dialog = page.getByRole('dialog', { name: runningChild })
  await expect(dialog).toBeVisible()
  // The child's own transcript, and nothing to type into.
  await expect(dialog).toContainText('Running')
  await expect(dialog.getByText('Scanning lexer.go for the entry points.')).toBeVisible()
  await expect(dialog.getByRole('textbox')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused()
  // The shell goes inert under the viewer, and comes back as it closes.
  const shell = page.locator('[data-shell]')
  await expect(shell).toHaveAttribute('inert')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(shell).not.toHaveAttribute('inert')
  await expect(view).toBeFocused()
})

test('views a teammate’s conversation from its View button', async ({ page, panelApp }) => {
  await openPanelSession(page, panelApp)
  const panel = sessionPanel(page)
  await expect(panel).toHaveAttribute('data-session-panel', 'docked')
  await panel.getByRole('button', { name: 'View alice' }).click()
  const dialog = page.getByRole('dialog', { name: 'alice' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('Running')
  await expect(dialog).toContainText('claude-sonnet')
  await expect(dialog.getByText('Porting Parse onto the token stream.')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Show the call in the chat' })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(panel.getByRole('button', { name: 'View alice' })).toBeFocused()
})

// In a narrow window the panel lays over the transcript. A press inside the
// viewer's dialog must not count as a press on the page behind it, or the
// panel would close and the viewer's Close would have no row to return to.
test('keeps the panel under the viewer in a narrow window', async ({ page, panelApp }) => {
  await openPanelSession(page, panelApp, 1000)
  await panelToggle(page).click()
  const panel = sessionPanel(page)
  await expect(panel).toHaveAttribute('data-session-panel', 'overlay')
  const row = subagentRow(page, runningChild)
  await row.click()
  const dialog = page.getByRole('dialog', { name: runningChild })
  await expect(dialog).toBeVisible()
  await dialog.getByText('Scanning lexer.go for the entry points.').click()
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(panel).toHaveAttribute('data-session-panel', 'overlay')
  await expect(row).toBeFocused()
})

test('jumps from a subagent to the call that started it', async ({ page, panelApp }) => {
  await openPanelSession(page, panelApp, 1000)
  await panelToggle(page).click()
  await subagentRow(page, runningChild).click()
  const dialog = page.getByRole('dialog', { name: runningChild })
  await dialog.getByRole('button', { name: 'Show the call in the chat' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(sessionPanel(page), 'the overlay makes way for the call').toHaveCount(0)
  const call = page.getByTestId('conversation-log').locator('[data-call-id="m6-tc-agent"] > button')
  await expect(call).toHaveAttribute('aria-expanded', 'true')
  await expect(call).toBeFocused()
})

test('jumps from an s1 subagent to the call its session id names', async ({ page, panelApp }) => {
  await page.setViewportSize({ width: 1000, height: 900 })
  await page.goto(panelApp.launchUrl)
  await openSession(page, s1Title)
  await panelToggle(page).click()
  const panel = sessionPanel(page)
  await expect(panel).toHaveAttribute('data-session-panel', 'overlay')
  // The m6 seed gives s1 a subagent named by a real call in its own log.
  await subagentRow(page, 'Map the parser').click()
  await page
    .getByRole('dialog', { name: 'Map the parser' })
    .getByRole('button', { name: 'Show the call in the chat' })
    .click()
  const call = page.getByTestId('conversation-log').locator('[data-call-id="s1-m6-tc-agent"] > button')
  await expect(call).toHaveAttribute('aria-expanded', 'true')
  await expect(call).toBeFocused()
})

test('reads a job’s output and stops a job with two presses', async ({ page, panelApp }) => {
  await openPanelSession(page, panelApp)
  const jobs = sessionPanel(page).getByRole('region', { name: 'Background jobs' })
  await jobs.getByRole('button', { name: 'go test ./internal/parser/..., Exited 1' }).click()
  await expect(jobs.getByRole('group', { name: 'Command output' })).toContainText('FAIL: TestTokenize')

  await jobs.getByRole('button', { name: 'Stop dev server' }).click()
  const confirm = jobs.getByRole('button', { name: 'Confirm stopping dev server' })
  await expect(confirm, 'the armed press keeps the keyboard').toBeFocused()
  await confirm.click()
  await expect(page.getByText('Stopped dev server.')).toBeVisible()
  await expect(jobs.getByRole('button', { name: 'dev server, Running' })).toHaveCount(0)
  await expect(jobs.getByRole('heading', { name: 'Background jobs' })).toBeFocused()
})

test('sends a teammate a message, and interrupts one with two presses', async ({ page, panelApp }) => {
  await openPanelSession(page, panelApp)
  const panel = sessionPanel(page)
  await panel.getByRole('button', { name: 'Message alice' }).click()
  const field = page.getByRole('textbox', { name: 'Message to alice' })
  await expect(field).toBeFocused()
  await field.fill('Rebase on main first')
  await panel.getByRole('button', { name: 'Send' }).click()
  await expect(page.getByText('Sent to alice.')).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Message alice' })).toBeFocused()

  await panel.getByRole('button', { name: 'Interrupt alice' }).click()
  const confirm = panel.getByRole('button', { name: 'Confirm interrupting alice' })
  await expect(confirm).toBeFocused()
  await confirm.click()
  await expect(page.getByText('Interrupted alice.')).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Interrupt alice' })).toBeFocused()
})

test('the job routes refuse another session’s job and a missing token', async ({ page, panelApp }) => {
  await page.goto(panelApp.launchUrl)
  await expect(page.getByRole('navigation', { name: 'Sessions' })).toBeVisible()
  const statuses = await page.evaluate(async () => {
    const token = sessionStorage.getItem('crush.token')
    const headers = { Authorization: `Bearer ${token ?? ''}` }
    const base = '/api/sessions/s-m6-panel/jobs'
    return {
      list: (await fetch(base, { headers })).status,
      other: (await fetch(`${base}/m6-other/output`, { headers })).status,
      otherKill: (await fetch(`${base}/m6-other/kill`, { method: 'POST', headers })).status,
      noToken: (await fetch(base)).status,
    }
  })
  expect(statuses).toEqual({ list: 200, other: 404, otherKill: 404, noToken: 401 })
})

test('Settings switches the theme and the font sizes, and closes to its trigger', async ({
  page,
  panelApp,
}) => {
  const violations = await watchCsp(page)
  await page.goto(panelApp.launchUrl)
  const trigger = page.getByRole('button', { name: 'Settings' })
  const settings = await openSettings(page)
  await expect(settings.getByRole('button', { name: 'General', exact: true })).toBeFocused()
  await settings.getByRole('radio', { name: 'Dark' }).check()
  await expect(page.locator('html')).toHaveAttribute('data-ds-theme', 'dark')
  await settings.getByRole('combobox', { name: 'Text size' }).selectOption('18')
  const size = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--crush-font-size-text'),
  )
  expect(size.trim()).toBe('18px')
  await page.keyboard.press('Escape')
  await expect(settings).toHaveCount(0)
  await expect(trigger).toBeFocused()

  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-ds-theme', 'dark')
  expect(violations).toEqual([])
})

test('Settings opens a sign-in over itself and gets the focus back', async ({ page, panelApp }) => {
  await page.goto(panelApp.launchUrl)
  const settings = await openSettings(page, 'Models and providers')
  await expect(settings.getByRole('combobox', { name: 'Main model' })).toBeVisible()
  const signIn = settings.getByRole('button', { name: 'Sign in to OpenAI' })
  await signIn.click()
  // The settings button opens the provider itself, so the dialog names it
  // rather than the list it skips.
  const dialog = page.getByRole('dialog', { name: 'Sign in to OpenAI' })
  await expect(dialog).toBeVisible()
  await pastReflex(page)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(settings).toBeVisible()
  await expect(signIn).toBeFocused()
})

test('Systems lists the servers and opens an MCP sign-in page', async ({ page, panelApp }) => {
  await page
    .context()
    .route('https://github.com/**', (route) => route.fulfill({ status: 200, body: 'signed in' }))
  await page.goto(panelApp.launchUrl)
  const settings = await openSettings(page, 'Systems')
  await expect(settings.getByRole('group', { name: 'gopls' })).toContainText('Ready · 1 error, 1 warning')
  await expect(settings.getByRole('group', { name: 'tsserver' })).toContainText('executable file not found')
  await expect(settings.getByRole('group', { name: 'old' })).toContainText('Disabled')
  const popup = page.waitForEvent('popup')
  await settings.getByRole('button', { name: 'Sign in to github' }).click()
  expect((await popup).url()).toContain('github.com/login/oauth/authorize')
  // The fake records the enable and keeps its config, so the page reads the
  // catalog as still off: the row stays, with no refusal toast.
  await settings.getByRole('button', { name: 'Enable Docker MCP' }).click()
  await expect(settings.getByRole('group', { name: 'Docker MCP catalog' })).toBeVisible()
  await expect(page.getByText(/Docker MCP is not available/)).toHaveCount(0)
})

test('Config reloads, initializes the project and stops web mode', async ({ page, panelApp }) => {
  await page.goto(panelApp.launchUrl)
  let settings = await openSettings(page, 'Config')
  await expect(settings.getByText('This project has not been initialized yet.')).toBeVisible()
  await settings.getByRole('button', { name: 'Reload configuration' }).click()
  await expect(page.getByText('Configuration reloaded.')).toBeVisible()
  await settings.getByRole('button', { name: 'Initialize project' }).click()
  await expect(settings).toHaveCount(0)
  await expect(page.getByText('Initializing the project in a new session.')).toBeVisible()

  settings = await openSettings(page, 'Config')
  await settings.getByRole('button', { name: 'Stop web mode' }).click()
  await settings.getByRole('button', { name: 'Confirm stopping web mode' }).click()
  await expect(page.getByText('Web mode is stopping. Run /web in the terminal to start it again.')).toBeVisible()
  await expect(settings).toHaveCount(0)
})

test('Mod+/ opens the shortcuts from the composer and closes back into it', async ({ page, panelApp }) => {
  await page.goto(panelApp.launchUrl)
  await openSession(page, panelTitle)
  const composer = page.getByRole('textbox', { name: 'Message' })
  await composer.click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Slash' : 'Control+Slash')
  const reference = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(reference).toBeVisible()
  await expect(reference.getByRole('searchbox', { name: 'Search shortcuts' })).toBeFocused()
  await page.keyboard.type('tab')
  await expect(reference.getByRole('region', { name: 'The / and @ menus' })).toContainText(
    'Pick the highlighted row',
  )
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Slash' : 'Control+Slash')
  await expect(reference).toHaveCount(0)
  await expect(composer).toBeFocused()
  await expect(composer, 'the chord typed nothing into the draft').toHaveText('')
})

test('the narrow top bar opens the drawer over a narrow conversation', async ({ page, panelApp }) => {
  await page.setViewportSize({ width: 700, height: 900 })
  await page.goto(panelApp.launchUrl)
  const bar = page.locator('[data-topbar]')
  await expect(bar).toBeVisible()
  const opener = bar.getByRole('button', { name: 'Open sidebar' })
  await expect(opener).toBeVisible()
  await opener.click()
  await expect(page.getByRole('dialog', { name: 'Sessions' })).toBeVisible()
  await openSession(page, panelTitle)
  // The drawer closes on the choice, and the panel's toggle waits in the
  // conversation header rather than the bar.
  await expect(page.getByRole('dialog', { name: 'Sessions' })).toHaveCount(0)
  await expect(panelToggle(page)).toBeVisible()
  await expect(bar, 'the bar is only the opener').not.toContainText(String(panelTitle))
})
