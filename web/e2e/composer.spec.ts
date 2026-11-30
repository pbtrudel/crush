import type { Locator, Page } from '@playwright/test'

import { expect, hideSessionPanel, test as base } from './support/webfake'

// CspWatch is the violations one page reported: the browser's console
// message for each refusal, whether it came from a real console report or
// from the securitypolicyviolation listener installed below.
interface CspWatch {
  violations: string[]
}

// watchCsp listens before the page's own scripts run. Chrome reports a
// refused inline style, eval or image on the console and fires
// securitypolicyviolation; the listener feeds the same console channel so
// one list carries both. The editor, the chips, the menus, the pickers and
// the attachment thumbnails all have to stay inside the policy: the
// virtualizer and the editor write geometry through the CSSOM, and a blob:
// URL is what img-src allows, so a violation here is a real bug.
async function watchCsp(page: Page): Promise<CspWatch> {
  const watch: CspWatch = { violations: [] }
  page.on('console', (message) => {
    if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) {
      watch.violations.push(`console: ${message.text()}`)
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
  return watch
}

// Every composer spec fails on a CSP violation, even when the body's own
// assertions passed. It runs on every test, so no composer surface goes
// unchecked.
const test = base.extend<{ csp: CspWatch }>({
  csp: [
    async ({ page }, use) => {
      const watch = await watchCsp(page)
      await use(watch)
      expect(watch.violations, 'the composer page broke the content security policy').toEqual([])
    },
    { auto: true },
  ],
})

function editor(page: Page): Locator {
  return page.getByRole('textbox', { name: 'Message' })
}

function log(page: Page): Locator {
  return page.getByTestId('conversation-log')
}

function toasts(page: Page): Locator {
  return page.getByRole('region', { name: 'Notifications' })
}

function commands(page: Page): Locator {
  return page.getByRole('listbox', { name: 'Commands' })
}

function files(page: Page): Locator {
  return page.getByRole('listbox', { name: 'Files' })
}

// fileReady waits until the selected Files row names the file and is
// live. Rows from the previous query stay on screen, disabled, while a
// refined query loads, and Enter is only taken by a live row.
async function fileReady(page: Page, name: string): Promise<void> {
  const selected = files(page).getByRole('option', { selected: true })
  await expect(selected).toContainText(name)
  await expect(selected).not.toHaveAttribute('aria-disabled', 'true')
}

function replyStatus(page: Page): Locator {
  return page.getByRole('status', { name: 'Reply status' })
}

async function openSession(page: Page, title: string) {
  await page.getByRole('navigation', { name: 'Sessions' }).getByText(title, { exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
}

async function type(page: Page, text: string) {
  await editor(page).click()
  await page.keyboard.type(text)
}

// clearDraft empties the editor through the editor's own edit path, so the
// next case starts from a draft the person made.
async function clearDraft(page: Page) {
  await editor(page).click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  await expect(editor(page)).toHaveText('')
}

// draftText is what the editor shows, chips included: the chip label is
// real text, which is what copy and the screen reader read.
function draftText(page: Page): Promise<string> {
  return editor(page).evaluate((element) => element.textContent ?? '')
}

async function send(page: Page, text: string) {
  await type(page, text)
  await page.keyboard.press('Enter')
}

test.beforeEach(({ page }) => hideSessionPanel(page))

test('sends a prompt, follows the reply and announces its end', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await send(page, 'Port the lexer')
  await expect(log(page).getByText('Signal received. Port the lexer')).toBeVisible()
  await expect(editor(page)).toHaveText('')
  await expect(replyStatus(page)).toHaveText('Reply finished.')
})

// Shift+Enter is a line break, not a send. The second Enter sends the whole
// two-line prompt once, so a request count of one proves the first key did
// not send.
test('inserts a newline with Shift+Enter instead of sending', async ({ page, composerApp }) => {
  const prompts: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/prompt')) {
      prompts.push(request.postData() ?? '')
    }
  })
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await editor(page).click()
  await page.keyboard.type('first line')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('second line')
  await expect(editor(page).locator('br')).toHaveCount(1)
  expect(await editor(page).innerText()).toContain('first line\nsecond line')
  expect(prompts, 'Shift+Enter sent the prompt').toEqual([])

  await page.keyboard.press('Enter')
  await expect.poll(() => prompts.length).toBe(1)
})

test('keeps a draft per session across a switch and a reload', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await type(page, 'half a thought')
  await openSession(page, 'Plan the parser')
  await expect(editor(page)).toHaveText('')
  await openSession(page, 'Compose a prompt')
  await expect(editor(page)).toHaveText('half a thought')
  await page.reload()
  await openSession(page, 'Compose a prompt')
  await expect(editor(page)).toHaveText('half a thought')
})

test('recalls the previous prompt with ArrowUp', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await editor(page).click()
  await page.keyboard.press('ArrowUp')
  await expect(editor(page)).toHaveText('Read the parser package')
})

// Two prompts sent from the browser are two entries the walk steps back
// through, one per press, newest first.
test('walks back one prompt per ArrowUp press after two sends', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await send(page, 'first ask')
  await expect(log(page).getByText('Signal received. first ask')).toBeVisible()
  await send(page, 'second ask')
  await expect(log(page).getByText('Signal received. second ask')).toBeVisible()
  await expect(editor(page)).toHaveText('')

  await editor(page).click()
  await page.keyboard.press('ArrowUp')
  await expect(editor(page)).toHaveText('second ask')
  await page.keyboard.press('ArrowUp')
  await expect(editor(page)).toHaveText('first ask')
  await page.keyboard.press('ArrowUp')
  await expect(editor(page)).toHaveText('Read the parser package')
})

test('runs /note from a leading chip and toasts it', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await type(page, '/no')
  // The /note action and the notes:summary MCP prompt both answer "no".
  await expect(commands(page).getByRole('option', { name: /^\/note,/ })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(editor(page).locator('[data-chip="command"]')).toHaveText('/note')
  await page.keyboard.type('buy milk')
  await page.keyboard.press('Enter')
  await expect(toasts(page).getByText('Note added.')).toBeVisible()
  await expect(editor(page)).toHaveText('')
})

// /compact and /export run without the agent. Each toast is read by its
// presence; the export toast names the file it wrote, so it must carry the
// Markdown extension.
test('compacts the session and exports it to a Markdown file', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await type(page, '/compact')
  await expect(commands(page).getByRole('option', { name: /^\/compact,/ })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(toasts(page).getByText('Compacting the session.')).toBeVisible()

  await type(page, '/export')
  await expect(commands(page).getByRole('option', { name: /^\/export,/ })).toBeVisible()
  await page.keyboard.press('Enter')
  const exported = toasts(page).getByText(/^Exported to /)
  await expect(exported).toBeVisible()
  await expect(exported).toContainText('.md')
})

// The whole / menu names its groups. Skills is its own group, seeded with
// the go-tests skill the composer e2e uses.
test('lists the Skills group with go-tests in the slash menu', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await type(page, '/')
  const skills = commands(page).getByRole('group', { name: 'Skills' })
  await expect(skills).toBeVisible()
  await expect(skills.getByRole('option', { name: /^\/go-tests,/ })).toBeVisible()
  await expect(skills.getByRole('option', { name: /Run the Go tests/ })).toBeVisible()
})

// The menu's listbox is in the tab order for Axe's
// scrollable-region-focusable rule; a Tab that lands on it hands the focus
// straight back to the editor, where the keys and the caret live.
test('hands a tabbed-in focus back to the editor', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await type(page, '/no')
  const menu = commands(page)
  const note = menu.getByRole('option', { name: /^\/note,/ })
  await expect(note).toBeVisible()
  await expect(note).toHaveAttribute('aria-selected', 'true')

  // The log's last button is the step before the composer in the page's tab
  // order, so its Tab lands on the menu's listbox.
  await log(page).getByRole('button', { name: 'Copy message' }).last().focus()
  await page.keyboard.press('Tab')
  await expect(editor(page)).toBeFocused()

  // The menu keys still work: the highlight moves from the editor.
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('option', { name: /notes:summary/ })).toHaveAttribute('aria-selected', 'true')
})

test('asks for a command argument, then runs it', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await type(page, '/user:fix')
  // Enter picks only a ready row; wait for the command group to answer.
  await expect(commands(page).getByRole('option', { name: /\/user:fix/ })).toBeVisible()
  await page.keyboard.press('Enter')
  const form = page.getByRole('form', { name: 'Arguments for /user:fix' })
  await expect(form.getByRole('textbox', { name: 'File (required)' })).toBeFocused()
  await page.keyboard.type('parser.go')
  await form.getByRole('button', { name: 'Run' }).click()
  await expect(log(page).getByText('Fix parser.go and make sure the tests still pass.').first()).toBeVisible()
  await expect(editor(page)).toHaveText('')
})

test('mentions a nested file and the file with a space with @', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  // The query names one file exactly, so the first option is known.
  await type(page, 'Fix @parser.go')
  await fileReady(page, 'parser.go')
  await page.keyboard.press('Enter')
  const mention = editor(page).locator('[data-chip="mention"]')
  await expect(mention).toHaveText('@internal/parser/parser.go')
  // "notes" is only in docs/parser notes.md, the name with a space.
  await page.keyboard.type(' and @notes')
  await fileReady(page, 'parser notes.md')
  await page.keyboard.press('Enter')
  await expect(editor(page).locator('[data-chip="mention"]')).toHaveCount(2)
  await expect(editor(page).locator('[data-chip="mention"]').last()).toHaveText('@docs/parser notes.md')
  await page.keyboard.press('Enter')
  await expect(log(page).getByText('Signal received. Fix @internal/parser/parser.go and @docs/parser notes.md')).toBeVisible()
})

test('attaches a file, shows it, and sends it with the prompt', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await page.getByLabel('Attach files').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('the parser notes'),
  })
  const rail = page.getByRole('list', { name: 'Attachments' })
  await expect(rail).toContainText('notes.txt')
  await send(page, 'Read the notes')
  await expect(rail).toHaveCount(0)
  await expect(log(page).getByText('Signal received. Read the notes')).toBeVisible()
})

// A one-pixel PNG: a real image the browser has to decode through its blob:
// URL, so img-src 'self' data: blob: is exercised rather than assumed.
const onePixelPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

// The client refuses a file over the 5 MiB per-file cap before any request:
// an info toast names it and nothing reaches the rail.
test('refuses a file over the 5 MiB cap and keeps the rail empty', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await page.getByLabel('Attach files').setInputFiles({
    name: 'huge.bin',
    mimeType: 'application/octet-stream',
    buffer: Buffer.alloc(6 * 1024 * 1024),
  })
  await expect(toasts(page).getByText('huge.bin is over the 5 MB file limit.')).toBeVisible()
  await expect(page.getByRole('list', { name: 'Attachments' })).toHaveCount(0)
})

test('shows an image thumbnail from a blob URL and removes it', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await page.getByLabel('Attach files').setInputFiles({
    name: 'pixel.png',
    mimeType: 'image/png',
    buffer: onePixelPng,
  })
  const rail = page.getByRole('list', { name: 'Attachments' })
  await expect(rail).toContainText('pixel.png')
  const thumb = page.getByRole('img', { name: 'Preview of pixel.png' })
  await expect(thumb).toBeVisible()
  // naturalWidth stays 0 until the image decoded, so this is the proof the
  // blob: URL loaded instead of being refused.
  await expect.poll(() => thumb.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1)
  await page.getByRole('button', { name: 'Remove pixel.png' }).click()
  await expect(rail).toHaveCount(0)
})

test('queues behind a running turn, clears the queue and stops', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await send(page, 'Write it slowly')
  await expect(log(page).getByText('Write it slowly', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible()
  await type(page, 'and then the tests')
  await page.getByRole('button', { name: 'Queue' }).click()
  const queue = page.getByRole('region', { name: 'Queued prompts' })
  await expect(queue).toContainText('1 prompt queued')
  await expect(queue).toContainText('and then the tests')
  await queue.getByRole('button', { name: 'Clear queue' }).click()
  await expect(queue).toHaveCount(0)

  // A prompt queued behind the turn is dropped by Stop, not only by the
  // strip's own button.
  await type(page, 'and then the parser')
  await page.getByRole('button', { name: 'Queue' }).click()
  await expect(queue).toContainText('and then the parser')
  await page.getByRole('button', { name: 'Stop' }).click()
  await expect(queue).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Stop' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
  // Only a "slowly" turn is stopped here, so the canceled notice is this
  // stop's and not an earlier turn's.
  await expect(log(page).getByRole('note').filter({ hasText: 'Canceled.' })).toBeVisible()
})

test('switches the reasoning effort and the permission mode', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  // The reasoning menu sits beside the model menu, so the effort is one
  // click away instead of buried in the model list. The gateway reports no
  // effort for a fresh model, so the trigger names the control alone.
  await page.getByRole('button', { name: 'Effort', exact: true }).click()
  const reasoning = page.getByRole('dialog', { name: 'Reasoning' })
  await reasoning.getByRole('radio', { name: 'high' }).check()
  await expect(page.getByRole('button', { name: 'Effort: high' })).toBeVisible()
  // The reasoning menu stays open on its answer; the press on the
  // permissions button closes it and opens the next menu.
  await page.getByRole('button', { name: 'Permissions: Ask' }).click()
  // The permission picker closes on the answer, so Playwright's check()
  // post-condition can race the unmount. A click plus the trigger label is
  // the deterministic check; the optimistic radio still draws the click.
  await page.getByRole('radio', { name: /Auto-approve/ }).click()
  await expect(page.getByRole('button', { name: 'Permissions: Auto-approve' })).toBeVisible()
})

// The effort used to live in the model menu; it has its own menu now, and a
// model that cannot reason has no menu to open.
test('hides the reasoning menu for a model that cannot reason', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await expect(page.getByRole('button', { name: 'Effort', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Model: Model One' })).toBeVisible()
  await page.getByRole('button', { name: 'Model: Model One' }).click()
  await page.getByRole('radio', { name: 'Model Two', exact: true }).check()
  await expect(page.getByRole('button', { name: 'Model: Model Two' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Effort|^Thinking/ })).toHaveCount(0)
})

// The model menu lists the recent models first and filters as the search
// box fills.
test('filters the model menu by typing and picks a recent model', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await page.getByRole('button', { name: 'Model: Model One' }).click()
  const search = page.getByRole('searchbox', { name: 'Search models' })
  await expect(search).toBeVisible()
  await expect(search).toBeFocused()
  await expect(search).toHaveValue('')
  await search.fill('two')
  const recent = page.getByRole('group', { name: 'Recent' })
  const recentTwo = recent.getByRole('radio', { name: 'Model Two (Provider One)' })
  await expect(recentTwo).toBeVisible()
  await expect(page.getByRole('radio', { name: 'Model One', exact: true })).toHaveCount(0)
  await expect(page.getByText('No model matches.')).toHaveCount(0)
  await recentTwo.click()
  await expect(page.getByRole('button', { name: 'Model: Model Two' })).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Model' })).toHaveCount(0)
})

// Enter in the search box picks the first row the menu draws.
test('picks the first model the search matches with Enter', async ({ page, composerApp }) => {
  const selects: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/models/select')) {
      selects.push(request.postData() ?? '')
    }
  })
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await page.getByRole('button', { name: 'Model: Model One' }).click()
  const search = page.getByRole('searchbox', { name: 'Search models' })
  await search.fill('two')
  await search.press('Enter')
  await expect(page.getByRole('button', { name: 'Model: Model Two' })).toBeVisible()
  expect(selects, 'Enter did not switch the model').toHaveLength(1)
  expect(JSON.parse(selects[0])).toEqual({ type: 'main', provider: 'p1', model: 'm2' })
})

// An arrow moves a native radio group without choosing it: the picker only
// previews, and the model the tab holds does not move until Enter.
test('previews a model with the arrows and switches with Enter', async ({ page, composerApp }) => {
  const selects: string[] = []
  const frames: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/models/select')) {
      selects.push(request.postData() ?? '')
    }
  })
  // The stream is the truth: a preview must publish no model_changed, and a
  // switch must. The listener is installed before the page connects.
  page.on('websocket', (socket) => {
    socket.on('framereceived', (frame) => frames.push(String(frame.payload)))
  })
  const modelFrames = () => frames.filter((frame) => frame.includes('"type":"model_changed"'))
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await page.getByRole('button', { name: 'Model: Model One' }).click()
  const panel = page.getByRole('dialog', { name: 'Model' })
  const modelOne = panel.getByRole('radio', { name: 'Model One', exact: true })
  const modelTwo = panel.getByRole('radio', { name: 'Model Two', exact: true })
  await expect(modelOne).toBeVisible()
  await modelOne.focus()
  await expect(modelOne).toBeChecked()

  await page.keyboard.press('ArrowDown')
  await expect(modelTwo).toBeChecked()
  // Hold a short settle window before reading the negatives: a stray
  // request or frame has time to land, and the poll is not a fixed sleep.
  const pressed = Date.now()
  await expect
    .poll(() => Date.now() - pressed, { timeout: 2_000, intervals: [50] })
    .toBeGreaterThanOrEqual(300)
  expect({ selects: selects.length, frames: modelFrames().length }, 'an arrow switched the model').toEqual({
    selects: 0,
    frames: 0,
  })
  await expect(page.getByRole('button', { name: 'Model: Model One' })).toBeVisible()

  await page.keyboard.press('Enter')
  await expect(panel).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Model: Model Two' })).toBeVisible()
  expect(selects, 'Enter did not switch the model').toHaveLength(1)
  expect(modelFrames(), 'Enter published no model_changed').toHaveLength(1)
})

test('toggles the Plan chip through input_mode_changed', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  const chip = page.getByRole('button', { name: 'Plan mode' })
  await expect(chip).toHaveAttribute('aria-pressed', 'true')
  await chip.click()
  await expect(chip).toHaveAttribute('aria-pressed', 'false')
  await chip.click()
  await expect(chip).toHaveAttribute('aria-pressed', 'true')
})

test('hands a ready plan off to code mode, and Keep planning hides it', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Plan the parser')
  const card = page.getByRole('region', { name: 'Plan ready' })
  await expect(card).toBeVisible()
  await expect(page.getByRole('button', { name: 'Plan mode' })).toHaveAttribute('aria-pressed', 'true')

  const handoffs: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/plan/handoff')) {
      handoffs.push(request.postData() ?? '')
    }
  })
  await card.getByRole('button', { name: 'Keep planning' }).click()
  await expect(card).toHaveCount(0)
  expect(handoffs, 'Keep planning handed the plan off').toEqual([])

  // A bootstrap forgets a kept plan, so the card is back after a reload.
  await page.reload()
  await openSession(page, 'Plan the parser')
  await expect(card).toBeVisible()
  await card.getByRole('button', { name: 'Start coding', exact: true }).click()
  await expect(card).toHaveCount(0)
  // Start coding leaves plan mode, and only input_mode_changed moves the
  // chip.
  await expect(page.getByRole('button', { name: 'Plan mode' })).toHaveAttribute('aria-pressed', 'false')
  expect(handoffs).toHaveLength(1)
})

test('answers a side question in its own card', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await type(page, '/ask')
  await expect(commands(page).getByRole('option', { name: /\/ask/ })).toBeVisible()
  await page.keyboard.press('Enter')
  await page.keyboard.type('How does the parser work?')
  await page.keyboard.press('Enter')
  const card = page.getByRole('region', { name: 'Side question' })
  await expect(card).toContainText('The parser uses a recursive descent.')
  await expect(log(page).getByText('How does the parser work?')).toHaveCount(0)
})

test('jumps to a turn from the rail', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await send(page, 'Port the lexer')
  await expect(log(page).getByText('Signal received. Port the lexer')).toBeVisible()
  await page.getByRole('button', { name: 'Turn 1: Read the parser package' }).click()
  await expect(log(page).getByText('Read the parser package', { exact: true })).toBeInViewport()
})

// The automation replies are the terminal's, with state this browser cannot
// see: only their presence and the prefix the TUI pins are asserted.
test('sets a goal and shows the terminal answer', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await type(page, '/goal')
  await expect(commands(page).getByRole('option', { name: /\/goal/ })).toBeVisible()
  await page.keyboard.press('Enter')
  await page.keyboard.type('ship the parser')
  await page.keyboard.press('Enter')
  const goal = page.getByRole('region', { name: 'Goal' })
  await expect(goal).toBeVisible()
  // The terminal's reply carries state this browser cannot see: only its
  // presence and the prefix are pinned.
  await expect(goal.locator('p')).toHaveText(/^Goal set: /)
})

test('refuses /loop in plan mode and runs it after leaving plan mode', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  const chip = page.getByRole('button', { name: 'Plan mode' })
  await expect(chip).toHaveAttribute('aria-pressed', 'true')

  await type(page, '/loop')
  await expect(commands(page).getByRole('option', { name: /\/loop/ })).toBeVisible()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(toasts(page).getByText(/Loops cannot start in plan mode/)).toBeVisible()

  // The TUI refuses /loop in plan mode; leaving it through the chip is what
  // input_mode_changed has to report before the loop can start.
  await chip.click()
  await expect(chip).toHaveAttribute('aria-pressed', 'false')
  await type(page, '/loop')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(toasts(page).getByText(/^Loop started/)).toBeVisible()
})

test('retries a stopped slowly turn', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await send(page, 'Write it slowly')
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible()
  await page.getByRole('button', { name: 'Stop' }).click()
  await expect(log(page).getByRole('note').filter({ hasText: 'Canceled.' })).toBeVisible()
  const retry = page.getByRole('button', { name: 'Retry the last prompt' })
  await expect(retry).toBeVisible()
  await retry.click()
  // The retry sends the same "slowly" prompt, so its turn holds again and
  // this test stops it instead of waiting out the fake's timer.
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible()
  await page.getByRole('button', { name: 'Stop' }).click()
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
})

test('keeps a mention chip whole under edits', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  const chip = editor(page).locator('[data-chip="mention"]')
  const label = '@internal/parser/parser.go'

  // pickMention leaves one mention chip and the blank that follows it in
  // the draft, the caret after both, as a picked mention leaves them.
  const pickMention = async () => {
    await clearDraft(page)
    await page.keyboard.type('@parser.go')
    await fileReady(page, 'parser.go')
    await page.keyboard.press('Enter')
    await expect(chip).toHaveText(label)
    await expect(chip).toHaveAttribute('spellcheck', 'false')
    await expect(editor(page)).toHaveText(`${label} `)
  }

  // Backspace with the caret right after the chip removes it whole: no
  // part of the label stays behind.
  await pickMention()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.type('B')
  await expect(editor(page)).toHaveText(`${label}B`)
  await page.keyboard.press('Backspace')
  await expect(editor(page)).toHaveText(label)
  await page.keyboard.press('Backspace')
  await expect(chip).toHaveCount(0)
  expect((await draftText(page)).trim()).toBe('')

  // Delete with the caret right before the chip removes it whole.
  await pickMention()
  await page.keyboard.press('Home')
  await page.keyboard.press('Delete')
  await expect(chip).toHaveCount(0)
  expect((await draftText(page)).trim()).toBe('')

  // Typing at either edge of the chip lands outside it.
  await pickMention()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.type('A')
  await expect(chip).toHaveText(label)
  await expect(editor(page)).toHaveText(`${label}A `)
  await page.keyboard.press('Home')
  await page.keyboard.type('B')
  await expect(chip).toHaveText(label)
  await expect(editor(page)).toHaveText(`B${label}A `)

  // An arrow steps over the chip whole: from just after it, one left arrow
  // lands before it, and from before it, one right arrow lands after it.
  await pickMention()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.type('B')
  await expect(chip).toHaveText(label)
  await expect(editor(page)).toHaveText(`B${label} `)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.type('A')
  await expect(chip).toHaveText(label)
  await expect(editor(page)).toHaveText(`B${label}A `)

  // A click inside the chip snaps the caret to its nearer edge, so the next
  // keystroke edits beside it instead of replacing it.
  const clickChip = async (fraction: number) => {
    const spot = await chip.boundingBox()
    if (spot === null) {
      throw new Error('the chip has no box')
    }
    await page.mouse.click(spot.x + spot.width * fraction, spot.y + spot.height / 2)
  }
  await pickMention()
  await clickChip(0.25)
  await page.keyboard.type('X')
  await expect(chip).toHaveText(label)
  expect(await draftText(page)).toBe(`X${label} `)
  await pickMention()
  await clickChip(0.75)
  await page.keyboard.type('Y')
  await expect(chip).toHaveText(label)
  expect(await draftText(page)).toBe(`${label}Y `)

  // A selection that covers only the right half of the chip still removes
  // the whole chip, never half its label. The drag starts just after the
  // chip, so no collapsed caret ever sits inside it and snaps.
  await pickMention()
  const box = await chip.boundingBox()
  if (box === null) {
    throw new Error('the chip has no box')
  }
  const middle = box.y + box.height / 2
  await page.mouse.move(box.x + box.width + 3, middle)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, middle)
  await page.mouse.up()
  const selected = await page.evaluate(() => window.getSelection()?.toString() ?? '')
  const covered = selected.trimEnd()
  expect(covered.length, 'the drag selected nothing').toBeGreaterThan(0)
  expect(label.endsWith(covered), `the drag selected "${selected}", not a tail of the chip`).toBe(true)
  expect(covered.length, `the drag selected the whole chip: ${selected}`).toBeLessThan(label.length)
  await page.keyboard.press('Backspace')
  await expect(chip).toHaveCount(0)
  expect((await draftText(page)).trim()).toBe('')

  // A Shift selection that covers one character of the chip deletes it
  // whole too: a range is never snapped.
  await pickMention()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Shift+ArrowLeft')
  const shiftSelected = await page.evaluate(() => window.getSelection()?.toString() ?? '')
  expect(shiftSelected.length, 'the shift move selected nothing').toBeGreaterThan(0)
  expect(label.endsWith(shiftSelected.trimEnd()), `the shift move selected "${shiftSelected}"`).toBe(true)
  await page.keyboard.press('Backspace')
  await expect(chip).toHaveCount(0)
  expect((await draftText(page)).trim()).toBe('')
})

// A click right after a keyboard move to a chip edge must snap to the edge
// nearest the click, not to the far edge the keyboard came from.
test('snaps a clicked caret to the chip edge nearest the click', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  const chip = editor(page).locator('[data-chip="mention"]')
  const label = '@internal/parser/parser.go'
  const caret = () =>
    page.evaluate(() => {
      const selection = window.getSelection()
      if (selection === null || selection.rangeCount === 0) {
        return { chip: false, offset: -1 }
      }
      const range = selection.getRangeAt(0)
      const node = range.startContainer
      const chip = node.nodeType === Node.TEXT_NODE ? node.parentElement?.closest('[data-chip]') : null
      return { chip: chip !== null, offset: range.startOffset }
    })
  // Every selection change arrives on its own task; wait for it to land
  // outside the label before the next step.
  const settle = async () => {
    await expect
      .poll(
        async () => {
          const at = await caret()
          return at.chip && at.offset > 0 && at.offset < label.length ? 'inside' : 'settled'
        },
        { timeout: 2_000 },
      )
      .toBe('settled')
  }
  const wordLeft = async () => {
    await page.keyboard.press('Control+ArrowLeft')
    await settle()
  }
  const build = async () => {
    await clearDraft(page)
    await page.keyboard.type('ab @parser.go')
    await fileReady(page, 'parser.go')
    await page.keyboard.press('Enter')
    await page.keyboard.type('cd')
    await expect(editor(page)).toHaveText(`ab ${label} cd`)
  }
  const clickChip = async (fraction: number) => {
    const box = await chip.boundingBox()
    if (box === null) {
      throw new Error('the chip has no box')
    }
    await page.mouse.click(box.x + box.width * fraction, box.y + box.height / 2)
  }

  // A word move parks the caret at the chip's right edge; a click in the
  // right half keeps it there.
  await build()
  await wordLeft()
  await wordLeft()
  await expect.poll(caret, { timeout: 2_000 }).toMatchObject({ chip: true, offset: label.length })
  await clickChip(0.85)
  await expect.poll(caret, { timeout: 2_000 }).toMatchObject({ chip: true, offset: label.length })
  await page.keyboard.type('R')
  await expect(chip).toHaveText(label)
  await expect(editor(page)).toHaveText(`ab ${label}R cd`)

  // The same at the left edge: a click in the left half keeps the left
  // edge, and typing lands before the chip.
  await build()
  await wordLeft()
  await wordLeft()
  await wordLeft()
  await expect.poll(caret, { timeout: 2_000 }).toMatchObject({ chip: true, offset: 0 })
  await clickChip(0.15)
  await expect.poll(caret, { timeout: 2_000 }).toMatchObject({ chip: true, offset: 0 })
  await page.keyboard.type('L')
  await expect(chip).toHaveText(label)
  await expect(editor(page)).toHaveText(`ab L${label} cd`)
})

// A word move (Ctrl on Linux and Windows, Alt/Option on macOS) crosses a
// chip like a plain arrow. The browser's own word move stops inside the
// label, where the nearest-edge snap would send it straight back.
test('moves a word across a chip', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  const chip = editor(page).locator('[data-chip]')
  const label = '@internal/parser/parser.go'

  // ab @chip cd, the caret after "cd".
  const build = async () => {
    await clearDraft(page)
    await page.keyboard.type('ab @parser.go')
    await fileReady(page, 'parser.go')
    await page.keyboard.press('Enter')
    await page.keyboard.type('cd')
    await expect(editor(page)).toHaveText(`ab ${label} cd`)
  }
  // The word move's selection arrives on its own task; wait for it to settle
  // outside the label before the next key, as a person's presses do.
  const settle = async () => {
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const selection = window.getSelection()
            if (selection === null || selection.rangeCount === 0) {
              return 'settled'
            }
            const range = selection.getRangeAt(0)
            const node = range.startContainer
            const insideChip = node.nodeType === Node.TEXT_NODE && node.parentElement?.closest('[data-chip]') !== null
            const size = (node.textContent ?? '').length
            const inside = insideChip && range.startOffset > 0 && range.startOffset < size
            return inside ? 'inside the chip' : 'settled'
          }),
        { timeout: 2_000 },
      )
      .toBe('settled')
  }
  const wordMove = async (key: 'Control+ArrowLeft' | 'Control+ArrowRight') => {
    await page.keyboard.press(key)
    await settle()
  }

  // Three word moves left cross the chip to its start; typing there lands
  // before the chip, and the chip stays whole.
  await build()
  await wordMove('Control+ArrowLeft')
  await wordMove('Control+ArrowLeft')
  await wordMove('Control+ArrowLeft')
  await page.keyboard.type('L')
  await expect(chip).toHaveAttribute('data-chip', 'mention')
  await expect(chip).toHaveText(label)
  await expect(editor(page)).toHaveText(`ab L${label} cd`)

  // From the chip's start, one word move right crosses to its end.
  await build()
  await wordMove('Control+ArrowLeft')
  await wordMove('Control+ArrowLeft')
  await wordMove('Control+ArrowLeft')
  await wordMove('Control+ArrowRight')
  await page.keyboard.type('R')
  await expect(chip).toHaveAttribute('data-chip', 'mention')
  await expect(chip).toHaveText(label)
  await expect(editor(page)).toHaveText(`ab ${label}R cd`)
})

// A chip exposes only its label inside the textbox: no aria-label, no kind
// word. The accessibility tree is recorded so the report can say what a
// screen reader really gets; the kind announcement is deferred.
test('records what a chip exposes inside the textbox', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  const snapshots: string[] = []
  const labels = ['@internal/parser/parser.go', '/go-tests', '/note']

  await type(page, '@parser.go')
  await expect(files(page).getByRole('option').first()).toBeVisible()
  await page.keyboard.press('Enter')
  const mention = editor(page).locator('[data-chip="mention"]')
  await expect(mention).toHaveText(labels[0])
  await expect(mention).not.toHaveAttribute('aria-label')
  snapshots.push(`mention:\n${await editor(page).ariaSnapshot()}`)

  await clearDraft(page)
  await page.keyboard.type('/go-tests')
  await expect(commands(page).getByRole('option', { name: /\/go-tests/ })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(editor(page).locator('[data-chip="skill"]')).toHaveText('/go-tests')
  await expect(editor(page).locator('[data-chip="skill"]')).not.toHaveAttribute('aria-label')
  snapshots.push(`skill:\n${await editor(page).ariaSnapshot()}`)

  await clearDraft(page)
  await page.keyboard.type('/note')
  await expect(commands(page).getByRole('option', { name: /^\/note,/ })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(editor(page).locator('[data-chip="command"]')).toHaveText('/note')
  await expect(editor(page).locator('[data-chip="command"]')).not.toHaveAttribute('aria-label')
  snapshots.push(`command:\n${await editor(page).ariaSnapshot()}`)

  test.info().annotations.push({
    type: 'chip accessibility',
    description: 'the chip exposes its label text only; there is no kind word in the textbox tree.\n\n' + snapshots.join('\n\n'),
  })
  for (const [index, snapshot] of snapshots.entries()) {
    expect(snapshot).toContain('- textbox "Message"')
    expect(snapshot).toContain(labels[index])
  }
})

test('keeps a chip while an IME composes beside it', async ({ page, composerApp }) => {
  await page.goto(composerApp.launchUrl)
  await openSession(page, 'Compose a prompt')
  await editor(page).click()
  await page.keyboard.type('@parser.go')
  await fileReady(page, 'parser.go')
  await page.keyboard.press('Enter')
  const chip = editor(page).locator('[data-chip="mention"]')
  await expect(chip).toHaveText('@internal/parser/parser.go')

  // Beside the chip: the picked mention leaves a blank after the chip, so
  // one step left puts the caret between the two.
  await page.keyboard.press('ArrowLeft')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition', { text: 'にほん', selectionStart: 3, selectionEnd: 3 })
  await expect(editor(page)).toContainText('にほん')
  await expect(chip).toHaveText('@internal/parser/parser.go')
  // Committing the composition must leave the chip untouched and the text
  // outside it.
  await cdp.send('Input.insertText', { text: '日本' })
  await expect(editor(page)).toContainText('日本')
  await expect(chip).toHaveText('@internal/parser/parser.go')
  expect(await draftText(page)).not.toContain('にほん')
  await page.keyboard.type('!')
  await expect(chip).toHaveText('@internal/parser/parser.go')
  expect(await draftText(page)).toBe('@internal/parser/parser.go日本! ')
})
