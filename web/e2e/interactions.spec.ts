import { writeFileSync } from 'node:fs'

import type { Locator, Page } from '@playwright/test'

import { expect, hideSessionPanel, test as base } from './support/webfake'

// The CSP listener runs before the page's own scripts; a refused inline
// style, eval or image in any interaction surface fails the test that
// caused it.
const test = base.extend<{ csp: string[] }>({
  csp: [
    async ({ page }, use) => {
      const violations: string[] = []
      page.on('console', (message) => {
        if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) {
          violations.push(message.text())
        }
      })
      await page.addInitScript(() => {
        window.addEventListener('securitypolicyviolation', (event) => {
          const blocked = event.blockedURI === '' ? 'inline' : event.blockedURI
          console.error(`Content Security Policy: ${event.violatedDirective} blocked ${blocked}`)
        })
      })
      await use(violations)
      expect(violations, 'an interaction broke the content security policy').toEqual([])
    },
    { auto: true },
  ],
})

async function openSession(page: Page, title: string): Promise<void> {
  await page.getByRole('navigation', { name: 'Sessions' }).getByText(title, { exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
}

function editor(page: Page): Locator {
  return page.getByRole('textbox', { name: 'Message' })
}

function toasts(page: Page): Locator {
  return page.getByRole('region', { name: 'Notifications' })
}

function composer(page: Page): Locator {
  return page.locator('[data-composer]')
}

// draft is the editor's text even while a card conceals it: a role query
// skips a display:none element, and the point of these checks is the text
// the hidden editor kept.
function draft(page: Page): Locator {
  return page.locator('[data-composer] [contenteditable="true"]')
}

// pastReflex waits out the 600 ms guard the cards and dialogs hold from
// their mount (Rulings M4, M16, M17 and M19). Every window starts at or
// before the element the test just saw appear, so waiting one window from
// here is always enough. The wait is a condition on the page's own clock,
// never a fixed sleep: it returns the moment the window has passed.
async function pastReflex(page: Page): Promise<void> {
  const until = await page.evaluate(() => performance.now() + 650)
  await page.waitForFunction((at) => performance.now() >= at, until)
}

// holdEnter dispatches the keydowns a held Enter sends: Chromium marks each
// repeat, and no keyup arrives until the key is let go. The page's own key
// handler must ignore them all.
async function holdEnter(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page)
  try {
    for (let press = 0; press < 6; press += 1) {
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'Enter',
        code: 'Enter',
        windowsVirtualKeyCode: 13,
        nativeVirtualKeyCode: 13,
        autoRepeat: true,
      })
    }
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Enter',
      code: 'Enter',
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
    })
  } finally {
    await cdp.detach()
  }
}

// scrollOutput puts the followed output where a person's scroll would and
// tells the card through the same event the browser fires, so the follow
// state is settled before the next chunk arrives.
async function scrollOutput(output: Locator, edge: 'start' | 'end'): Promise<void> {
  await output.evaluate((node, where) => {
    node.scrollTop = where === 'start' ? 0 : node.scrollHeight
    node.dispatchEvent(new Event('scroll'))
  }, edge)
}

// pageHolds reports whether a secret survived anywhere the page keeps text:
// the rendered text, every field's value and both storages (Ruling M10).
async function pageHolds(page: Page, secret: string): Promise<boolean> {
  const text = await page.evaluate(() => document.body.textContent ?? '')
  const fields = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')].map((field) => field.value),
  )
  const stored = await page.evaluate(
    () => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }),
  )
  return text.includes(secret) || fields.some((value) => value.includes(secret)) || stored.includes(secret)
}

async function openSignIn(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Model:/ }).click()
  await page.getByRole('button', { name: 'Sign in to a provider…' }).click()
  await expect(page.getByRole('dialog', { name: 'Sign in to a provider' })).toBeVisible()
}

// triggerPath is a per-test file a webfake watches: the spec writes it once
// the page is ready, so a one-shot event cannot race the connection.
function triggerPath(name: string): string {
  return test.info().outputPath(name)
}

test.beforeEach(({ page }) => hideSessionPanel(page))

test.describe('approval card', () => {
  test('approves a command with Enter and gives the composer back', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Approve a command')
    const card = page.getByRole('region', { name: 'Allow Bash to execute?' })
    await expect(card).toContainText('$ go test ./...')
    await expect(card).toContainText('Run the test suite')
    await expect(editor(page)).toBeHidden()
    await card.focus()
    await pastReflex(page)
    await page.keyboard.press('Enter')
    await expect(card).toBeHidden()
    await expect(editor(page)).toBeVisible()
  })

  // A held Enter auto-repeats; the card must answer none of the repeats,
  // then answer the one press that is not a repeat.
  test('ignores a held Enter and answers one press', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Approve a command')
    const card = page.getByRole('region', { name: 'Allow Bash to execute?' })
    await card.focus()
    await pastReflex(page)
    await holdEnter(page)
    await expect(card).toBeVisible()
    await expect(page.getByText('That request was already answered.')).toHaveCount(0)
    await page.keyboard.press('Enter')
    await expect(card).toBeHidden()
  })

  // The request waits for a file the spec writes, so it lands while the
  // composer holds a real draft, an attachment and its undo history.
  test('a card keeps the draft, the file and the undo history', async ({ page, launchInteractions }) => {
    const app = await launchInteractions({ laterOnFile: true })
    await page.goto(app.launchUrl)
    await openSession(page, 'Approve later')
    const prompts: string[] = []
    page.on('request', (request) => {
      if (request.url().endsWith('/prompt')) {
        prompts.push(request.postData() ?? '')
      }
    })
    await editor(page).click()
    await page.keyboard.type('keep this thought')
    await page.getByLabel('Attach files').setInputFiles({
      name: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('notes'),
    })
    await expect(page.getByRole('button', { name: 'Remove notes.txt' })).toBeVisible()

    const pending = app.pendingFile
    expect(pending, 'the fake did not get a permission file').not.toBeNull()
    writeFileSync(pending ?? '', 'open')
    const card = page.getByRole('region', { name: 'Allow Bash to execute?' })
    await expect(card).toContainText('$ ls build')
    // The card takes the focus the composer held, and its root is what it
    // focuses: a keystroke on the way in lands on nothing that writes.
    await expect(card).toBeFocused()
    await expect(editor(page)).toBeHidden()
    await page.keyboard.type('junk')
    await expect(draft(page)).toHaveText('keep this thought')
    expect(prompts, 'a keystroke beside the card sent the draft').toEqual([])

    // Escape denies the request and hands the composer back with everything
    // it held. The printable keys above restarted the card's window, so the
    // wait is measured after them.
    await pastReflex(page)
    await page.keyboard.press('Escape')
    await expect(card).toBeHidden()
    await expect(editor(page)).toBeFocused()
    await expect(editor(page)).toHaveText('keep this thought')
    await expect(page.getByRole('button', { name: 'Remove notes.txt' })).toBeVisible()
    await page.keyboard.press('Control+z')
    await expect(editor(page)).not.toHaveText('keep this thought')
  })

  test('denies a flagged command on Enter', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Run a risky command')
    const card = page.getByRole('region', { name: 'Allow Bash to execute?' })
    await expect(card).toContainText('Potentially dangerous: Deletes files outside the working directory')
    await expect(card).toContainText('Enter or Escape denies')
    await card.focus()
    await pastReflex(page)
    await page.keyboard.press('Enter')
    await expect(card).toBeHidden()
    await expect(editor(page)).toBeVisible()
  })

  test('shows an edit as a diff and walks the requests behind it', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Review an edit')
    const edit = page.getByRole('region', { name: 'Allow Edit to write?' })
    await expect(edit).toContainText('Waiting for approval · 1 of 2')
    await expect(edit.locator('[data-kind="add"]').first()).toBeVisible()
    await pastReflex(page)
    await edit.getByRole('button', { name: 'Allow for session' }).click()
    await expect(page.getByRole('region', { name: 'Allow Write to write?' })).toBeVisible()
  })

  test("shows a subagent's request on its parent", async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Delegate the lexer')
    await expect(page.getByText('A subagent is waiting for approval')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Allow Bash to execute?' })).toContainText('go vet ./internal/lexer')
  })

  test('approves a request the agent raises mid-run', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    await editor(page).click()
    await page.keyboard.type('run the permission check')
    await page.keyboard.press('Enter')
    const card = page.getByRole('region', { name: 'Allow Bash to execute?' })
    await expect(card).toBeVisible()
    await expect(editor(page)).toBeHidden()
    await pastReflex(page)
    await card.getByRole('button', { name: 'Allow', exact: true }).click()
    await expect(page.getByTestId('conversation-log')).toContainText('Permission granted, continuing.')
  })

  // The composer's own Stop is hidden with it, so the dock carries one for
  // the turn the card stands in front of.
  test("stops the turn from the dock's Stop", async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    await editor(page).click()
    await page.keyboard.type('run the permission check')
    await page.keyboard.press('Enter')
    const card = page.getByRole('region', { name: 'Allow Bash to execute?' })
    await expect(card).toBeVisible()
    const stop = page.getByRole('button', { name: 'Stop', exact: true })
    await expect(stop).toBeVisible()
    await stop.click()
    await expect(card).toBeHidden()
    await expect(stop).toHaveCount(0)
    await expect(editor(page)).toBeVisible()
    await expect(editor(page)).toBeFocused()
  })
})

// A hand-back that names an element the composer's concealment hides leaves
// the keyboard on the page itself: Chrome moves the focus to the body when
// the element it was on is removed, and a display:none element cannot take
// it back. Every one of these lands on the card that stands (Ruling M27).
test.describe('focus hand-backs', () => {
  // The model picker sits in the composer the waiting card conceals, so the
  // sign-in open from it has a hidden opener by the time it closes.
  test('lands the focus on the waiting card when the sign-in closes over it', async ({ page, launchInteractions }) => {
    const app = await launchInteractions({ laterOnFile: true })
    await page.goto(app.launchUrl)
    await openSession(page, 'Approve later')
    await openSignIn(page)
    const signIn = page.getByRole('dialog', { name: 'Sign in to a provider' })
    await expect(signIn).toBeVisible()

    // The request lands while the dialog stands, so the composer holding
    // the dialog's opener is concealed under the card.
    const pending = app.pendingFile
    expect(pending, 'the fake got no permission file').not.toBeNull()
    writeFileSync(pending ?? '', 'open')
    const card = page.getByRole('region', { name: 'Allow Bash to execute?' })
    await expect(card).toBeVisible()
    await expect(composer(page)).toBeHidden()

    await pastReflex(page)
    await page.keyboard.press('Escape')
    await expect(signIn).toHaveCount(0)
    await expect(card).toBeFocused()

    // Escape still reaches the card, and the composer comes back with the
    // focus once the card goes.
    await pastReflex(page)
    await page.keyboard.press('Escape')
    await expect(card).toBeHidden()
    await expect(editor(page)).toBeFocused()
  })

  // The live card's Stop can be pressed while a waiting card conceals the
  // composer: the card under the focus goes, and the card that stands takes
  // the keyboard.
  test('lands the focus on the waiting card when the live card goes', async ({ page, launchInteractions }) => {
    const app = await launchInteractions({ laterOnFile: true })
    await page.goto(app.launchUrl)
    await openSession(page, 'Approve later')
    await editor(page).click()
    await page.keyboard.type('!slow loop')
    await page.keyboard.press('Enter')
    const live = page.getByRole('region', { name: 'Shell command' })
    await expect(live).toContainText('tick')

    const pending = app.pendingFile
    expect(pending, 'the fake got no permission file').not.toBeNull()
    writeFileSync(pending ?? '', 'open')
    const card = page.getByRole('region', { name: 'Allow Bash to execute?' })
    await expect(card).toBeVisible()
    await expect(composer(page)).toBeHidden()

    await pastReflex(page)
    await live.getByRole('button', { name: 'Stop the command' }).focus()
    await page.keyboard.press('Enter')
    await expect(live).toHaveCount(0)
    await expect(card).toBeFocused()

    // Enter still reaches the card once the composer is back.
    await pastReflex(page)
    await page.keyboard.press('Enter')
    await expect(card).toBeHidden()
    await expect(editor(page)).toBeFocused()
  })
})

test.describe('question card', () => {
  test('answers a batch through Review and Submit', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Answer questions')
    // The card is keyed by its batch: its accessible name changes per page.
    const card = page.locator('[data-question="q-ask"]')
    await expect(page.getByRole('region', { name: 'Which packages should the port cover?' })).toBeVisible()
    await card.getByRole('checkbox', { name: 'lexer' }).check()
    await card.getByRole('checkbox', { name: 'parser' }).check()
    await card.getByRole('button', { name: 'Next' }).click()
    await expect(page.getByRole('region', { name: 'Port the tests too?' })).toBeVisible()
    await page.getByRole('radio', { name: 'Yes' }).check()
    await page.getByRole('button', { name: 'Next' }).click()
    await expect(page.getByRole('region', { name: 'What should the agent keep in mind?' })).toBeVisible()
    await page.getByRole('textbox', { name: 'Your answer' }).fill('Keep the public API')
    // The field's Enter honours the card's mount window (Ruling M17), and
    // the whole walk above can happen inside it.
    await pastReflex(page)
    await page.keyboard.press('Enter')

    const confirm = page.getByRole('region', { name: 'Send the answers?' })
    await expect(confirm).toContainText('The agent plans the port with them.')
    await expect(confirm).toContainText('lexer, parser')
    await expect(confirm).toContainText('Keep the public API')
    // The review restarts the submit's click window.
    await pastReflex(page)
    await confirm.getByRole('button', { name: 'Submit' }).click()
    await expect(confirm).toBeHidden()
    await expect(editor(page)).toBeVisible()
  })

  test('answers a question the agent asks mid-run', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    await editor(page).click()
    await page.keyboard.type('ask me a question')
    await page.keyboard.press('Enter')
    const card = page.getByRole('region', { name: 'Which theme should the hologram use?' })
    await expect(card).toBeVisible()
    await card.getByRole('radio', { name: 'Magenta' }).check()
    await pastReflex(page)
    await card.getByRole('button', { name: 'Submit' }).click()
    await expect(page.getByTestId('conversation-log')).toContainText('You chose magenta.')
  })
})

test.describe('secure prompts', () => {
  test('unlocks a GPG key and leaves no trace of the passphrase', async ({ page, launchInteractions }) => {
    const app = await launchInteractions({ env: { WEBFAKE_SECURE_PROMPT: 'pinentry' } })
    await page.goto(app.launchUrl)
    const dialog = page.getByRole('dialog', { name: 'GPG passphrase' })
    await expect(dialog).toBeVisible()
    // The composer holds the focus when the prompt arrives, so the dialog
    // takes it itself instead of the field it put under it (Ruling M4).
    await expect(dialog).toBeFocused()
    await page.getByRole('textbox', { name: 'Passphrase' }).focus()
    await page.keyboard.type('hunter2-secret')
    await pastReflex(page)
    await page.keyboard.press('Enter')
    await expect(dialog).toBeHidden()
    await expect(page.locator('[data-shell]')).not.toHaveAttribute('inert')
    expect(await pageHolds(page, 'hunter2-secret')).toBe(false)
  })

  test('answers an SSH host confirmation', async ({ page, launchInteractions }) => {
    const app = await launchInteractions({ env: { WEBFAKE_SECURE_PROMPT: 'confirm' } })
    await page.goto(app.launchUrl)
    // sshaskpass.Describe rewrites OpenSSH's raw text into its own copy, so
    // the dialog is found by its role and its answer, not by the wording.
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('textbox')).toHaveCount(0)
    await expect(dialog).toBeFocused()
    await pastReflex(page)
    await dialog.getByRole('button', { name: 'Yes' }).click()
    await expect(dialog).toBeHidden()
  })

  test('shows a security key touch as a notice', async ({ page, launchInteractions }) => {
    const app = await launchInteractions({ env: { WEBFAKE_SECURE_PROMPT: 'touch' } })
    await page.goto(app.launchUrl)
    await expect(toasts(page)).toContainText('Touch your security key to continue.')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    // The notice has no control: only the key answers it.
    const notice = page.locator('[data-notice="touch"]')
    await expect(notice).toBeVisible()
    await expect(notice.getByRole('button')).toHaveCount(0)
  })

  // The dialog keeps the keyboard: the shell behind it is inert, and the
  // toaster stays live outside it. The Tab walk must never leave for the
  // toast's own action, and the opener gets the focus back after the answer.
  test('traps the focus and gives it back to the opener', async ({ page, launchInteractions }) => {
    const promptFile = triggerPath('prompt-open')
    const reauthFile = triggerPath('reauth')
    const app = await launchInteractions({
      env: { WEBFAKE_PROMPT_ON_FILE: promptFile, WEBFAKE_SECURE_PROMPT: 'pinentry', WEBFAKE_REAUTH_ON_FILE: reauthFile },
    })
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    await editor(page).click()
    writeFileSync(promptFile, 'open')
    writeFileSync(reauthFile, 'open')
    const dialog = page.getByRole('dialog', { name: 'GPG passphrase' })
    await expect(dialog).toBeVisible()
    await expect(page.locator('[data-shell]')).toHaveAttribute('inert', '')
    // The opener writes text, so the dialog takes the focus itself and not
    // its field (Ruling M4).
    await expect(dialog).toBeFocused()
    const signIn = toasts(page).getByRole('button', { name: 'Sign in' })
    await expect(signIn).toBeVisible()

    // Shift+Tab from the dialog lands on its last control, and the Tab walk
    // wraps inside it: the toast's action sits outside and is never reached.
    await page.keyboard.press('Shift+Tab')
    await expect(dialog.getByRole('button', { name: 'Unlock' })).toBeFocused()
    for (let press = 0; press < 6; press += 1) {
      await page.keyboard.press('Tab')
      const inside = await page.evaluate(
        () => document.activeElement?.closest('[role="dialog"][aria-modal="true"]') !== null,
      )
      expect(inside, 'Tab left the dialog').toBe(true)
    }
    await expect(dialog.getByRole('button', { name: 'Unlock' })).toBeFocused()

    await page.getByRole('textbox', { name: 'Passphrase' }).focus()
    await page.keyboard.type('hunter2-secret')
    await pastReflex(page)
    await page.keyboard.press('Enter')
    await expect(dialog).toBeHidden()
    await expect(page.locator('[data-shell]')).not.toHaveAttribute('inert')
    await expect(editor(page)).toBeFocused()
  })

  test('stacks over the sign-in and hands the focus back to it', async ({ page, launchInteractions }) => {
    const promptFile = triggerPath('prompt-open')
    const app = await launchInteractions({
      env: { WEBFAKE_PROMPT_ON_FILE: promptFile, WEBFAKE_SECURE_PROMPT: 'pin' },
    })
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    await openSignIn(page)
    const signIn = page.getByRole('dialog', { name: 'Sign in to a provider' })
    await expect(signIn).toBeVisible()

    writeFileSync(promptFile, 'open')
    const prompt = page.getByRole('dialog', { name: 'Security key PIN' })
    await expect(prompt).toBeVisible()
    // The sign-in dialog stands under the prompt, inert and without the
    // focus it had.
    expect(await signIn.evaluate((node) => node.closest('[inert]') !== null)).toBe(true)
    await expect(prompt.getByRole('textbox', { name: 'PIN' })).toBeFocused()

    // Escape closes only the dialog on top (its own window first).
    await pastReflex(page)
    await page.keyboard.press('Escape')
    await expect(prompt).toBeHidden()
    await expect(signIn).toBeVisible()
    // The modal hands the focus to the top live dialog, not to the body.
    await expect(signIn).toBeFocused()

    // The sign-in is usable again: the list still answers a pick.
    await pastReflex(page)
    await page.getByRole('button', { name: /^Anthropic/ }).click()
    await expect(page.getByRole('dialog', { name: 'Sign in to Anthropic' })).toBeVisible()
    await expect(page.getByLabel('API key')).toBeFocused()
  })
})

test.describe('sign-in', () => {
  test('signs in with an API key and keeps no copy of it', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    await openSignIn(page)
    await page.getByRole('button', { name: /^Anthropic/ }).click()
    const field = page.getByLabel('API key')
    await expect(field).toBeFocused()
    await pastReflex(page)
    await field.fill('sk-bad-key')
    await page.keyboard.press('Enter')
    await expect(page.getByLabel('API key')).toHaveAccessibleDescription('The provider did not accept this key.')
    await page.getByLabel('API key').fill('sk-valid')
    await page.keyboard.press('Enter')
    await expect(toasts(page)).toContainText('Signed in to Anthropic.')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await pageHolds(page, 'sk-bad-key')).toBe(false)
    expect(await pageHolds(page, 'sk-valid')).toBe(false)
  })

  test('runs a device code flow to the end', async ({ page, launchInteractions }) => {
    const app = await launchInteractions({ env: { WEBFAKE_SIGNIN_MS: '1500' } })
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    await openSignIn(page)
    await page.getByRole('button', { name: /^GitHub Copilot/ }).click()
    await expect(page.getByRole('dialog', { name: 'Sign in to GitHub Copilot' })).toBeVisible()
    await expect(page.getByText('WDJB-MJHT')).toBeVisible()
    const link = page.getByRole('link', { name: 'Open github.com' })
    await expect(link).toHaveAttribute('href', 'https://github.com/login/device')
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    await expect(toasts(page)).toContainText('Signed in to GitHub Copilot.')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('takes a code pasted back from the provider page', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    await openSignIn(page)
    await page.getByRole('button', { name: /^xAI/ }).click()
    await expect(page.getByRole('link', { name: 'Open the sign-in page' })).toBeVisible()
    await pastReflex(page)
    await page.getByLabel('Code from the page').fill('good-code')
    await page.keyboard.press('Enter')
    await expect(toasts(page)).toContainText('Signed in to Grok.')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await pageHolds(page, 'good-code')).toBe(false)
  })

  test('cancels an OAuth flow and goes back to the list', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    await openSignIn(page)
    await page.getByRole('button', { name: /^xAI/ }).click()
    await expect(page.getByRole('link', { name: 'Open the sign-in page' })).toBeVisible()
    await pastReflex(page)
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('dialog', { name: 'Sign in to a provider' })).toBeVisible()
    // The list hands the focus back to the provider it came from, so Escape
    // still reaches the dialog the person never left.
    const row = page.getByRole('button', { name: /^xAI/ })
    await expect(row).toBeFocused()
    await pastReflex(page)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  // The toast's Sign in action starts the provider's OAuth flow from its own
  // click (Ruling M21), so the dialog opens on the waiting flow, not a Start
  // button.
  test('starts a flow from the re-auth toast', async ({ page, launchInteractions }) => {
    const reauthFile = triggerPath('reauth')
    const app = await launchInteractions({ env: { WEBFAKE_REAUTH_ON_FILE: reauthFile } })
    const starts: string[] = []
    page.on('request', (request) => {
      if (request.url().endsWith('/api/auth/provider/oauth/start')) {
        starts.push(request.postData() ?? '')
      }
    })
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    // No dialog has read the sign-in list in this tab, so the notice reads
    // it before the toast (Ruling M26): the name and the one-press start
    // both need it.
    await expect(page.getByRole('dialog')).toHaveCount(0)
    writeFileSync(reauthFile, 'open')
    await expect(toasts(page)).toContainText('OpenAI asked you to sign in again.')
    await toasts(page).getByRole('button', { name: 'Sign in' }).click()
    const dialog = page.getByRole('dialog', { name: 'Sign in to OpenAI' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('Finish the sign-in on the provider\'s page.')
    await expect(dialog.getByRole('button', { name: 'Start the sign-in' })).toHaveCount(0)
    await expect(dialog.getByRole('link', { name: 'Open the sign-in page' })).toHaveAttribute(
      'href',
      'http://127.0.0.1:9/start',
    )
    // The click started the flow; nothing else did.
    expect(starts, 'the toast click did not start exactly one flow').toHaveLength(1)
  })

  // Ruling M22: a toast clicked while its provider's flow already waits
  // resumes that flow instead of starting a second one.
  test('resumes the waiting flow from the re-auth toast', async ({ page, launchInteractions }) => {
    const reauthFile = triggerPath('reauth')
    const app = await launchInteractions({ env: { WEBFAKE_REAUTH_ON_FILE: reauthFile } })
    const starts: string[] = []
    page.on('request', (request) => {
      if (request.url().endsWith('/api/auth/provider/oauth/start')) {
        starts.push(request.postData() ?? '')
      }
    })
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    await openSignIn(page)
    await page.getByRole('button', { name: /^OpenAI/ }).click()
    const waiting = page.getByText('Finish the sign-in on the provider\'s page.')
    await expect(waiting).toBeVisible()
    expect(starts, 'the pick did not start the flow').toHaveLength(1)

    writeFileSync(reauthFile, 'open')
    await expect(toasts(page)).toContainText('OpenAI asked you to sign in again.')
    // The toast sits outside the inert shell, so the mouse reaches it while
    // the dialog stands.
    await toasts(page).getByRole('button', { name: 'Sign in' }).click()
    const dialog = page.getByRole('dialog', { name: 'Sign in to OpenAI' })
    await expect(dialog).toContainText('Finish the sign-in on the provider\'s page.')
    await expect(dialog.getByRole('button', { name: 'Start the sign-in' })).toHaveCount(0)
    expect(starts, 'the toast click replaced the waiting flow').toHaveLength(1)
  })

  test('follows an AWS SSO refresh', async ({ page, launchInteractions }) => {
    const app = await launchInteractions({ env: { WEBFAKE_AWS_SSO: '1' } })
    await page.goto(app.launchUrl)
    const card = page.getByRole('region', { name: 'Refreshing AWS credentials' })
    await expect(card).toContainText('aws sso login --profile dev')
    await expect(card.getByRole('link', { name: 'Open the AWS sign-in page' })).toHaveAttribute(
      'href',
      'https://device.sso.us-east-1.amazonaws.com/?user_code=ABCD',
    )
    await expect(card.getByRole('link', { name: 'Open the AWS sign-in page' })).toHaveAttribute(
      'rel',
      'noopener noreferrer',
    )
    await card.getByRole('button', { name: 'Hide' }).click()
    await expect(card).toHaveCount(0)
  })

  // A long command and a long host wrap inside the card instead of widening
  // the column, and Hide stays in reach.
  test('wraps a long command and address without overflowing', async ({ page, launchInteractions }) => {
    const app = await launchInteractions({ env: { WEBFAKE_AWS_SSO: '1', WEBFAKE_AWS_SSO_LONG: '1' } })
    await page.setViewportSize({ width: 900, height: 720 })
    await page.goto(app.launchUrl)
    const card = page.getByRole('region', { name: 'Refreshing AWS credentials' })
    await expect(card.getByRole('link', { name: 'Open the AWS sign-in page' })).toBeVisible()
    await expect(card.getByRole('button', { name: 'Hide' })).toBeInViewport()
    const overflow = await card.evaluate((node) => ({
      card: node.scrollWidth - node.clientWidth,
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }))
    expect(overflow, 'the AWS card widened past its column').toEqual({ card: 0, page: 0 })
    await expect(card.getByRole('button', { name: 'Hide' })).toHaveCount(1)
  })

  // A re-authentication toast raised under a secure prompt is mouse-only
  // (Ruling M22): its click opens the sign-in, whose focus lands on the
  // dialog once the prompt closes.
  test('reaches the sign-in under a secure prompt', async ({ page, launchInteractions }) => {
    const promptFile = triggerPath('prompt-open')
    const reauthFile = triggerPath('reauth')
    const app = await launchInteractions({
      env: { WEBFAKE_PROMPT_ON_FILE: promptFile, WEBFAKE_SECURE_PROMPT: 'pinentry', WEBFAKE_REAUTH_ON_FILE: reauthFile },
    })
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    // The toast's click starts the flow on one click only when the tab has
    // read the sign-in list; open and close it before the prompt stands.
    await openSignIn(page)
    await pastReflex(page)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    writeFileSync(promptFile, 'open')
    const prompt = page.getByRole('dialog', { name: 'GPG passphrase' })
    await expect(prompt).toBeVisible()
    writeFileSync(reauthFile, 'open')
    await expect(toasts(page)).toContainText('OpenAI asked you to sign in again.')

    // The toast action sits outside the inert shell and answers the mouse.
    await toasts(page).getByRole('button', { name: 'Sign in' }).click()
    const signIn = page.getByRole('dialog', { name: 'Sign in to OpenAI' })
    await expect(signIn).toHaveCount(1)
    // Under the prompt the sign-in is inert and does not take the keyboard.
    await expect(prompt).toBeFocused()

    // Closing the prompt hands the focus to the dialog that is now live.
    await pastReflex(page)
    await page.keyboard.press('Escape')
    await expect(prompt).toBeHidden()
    await expect(signIn).toBeVisible()
    await expect(signIn).toBeFocused()
    await expect(signIn).toContainText('Finish the sign-in on the provider\'s page.')
    await pastReflex(page)
    await page.keyboard.press('Escape')
    await expect(signIn).toHaveCount(0)
  })
})

test.describe('shell prefix', () => {
  test('runs a ! command and keeps its output in the log', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    await editor(page).click()
    await page.keyboard.type('!echo hi')
    await expect(page.getByText('Shell', { exact: true })).toBeVisible()
    await expect(composer(page).getByRole('button', { name: 'Run', exact: true })).toBeEnabled()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('conversation-log')).toContainText('ran echo hi')
    await expect(editor(page)).toHaveText('')
    await expect(page.getByRole('region', { name: 'Shell command' })).toHaveCount(0)
  })

  test('stops a long command from its live card', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    await editor(page).click()
    await page.keyboard.type('!slow loop')
    await page.keyboard.press('Enter')
    const live = page.getByRole('region', { name: 'Shell command' })
    await expect(live).toContainText('tick')
    await live.getByRole('button', { name: 'Stop the command' }).click()
    await expect(live).toBeHidden()
    await expect(page.getByTestId('conversation-log')).toContainText('tick')
    await expect(editor(page)).toBeFocused()
  })

  // Ruling M24: one command per session at a time from this tab. The second
  // ! is refused with a note and the draft stays for the person to retry.
  test('refuses a second ! while a run is live', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    await editor(page).click()
    await page.keyboard.type('!slow loop')
    await page.keyboard.press('Enter')
    const live = page.getByRole('region', { name: 'Shell command' })
    await expect(live).toContainText('tick')

    await page.keyboard.type('!echo again')
    await page.keyboard.press('Enter')
    await expect(toasts(page)).toContainText('A shell command is already running in this session.')
    await expect(editor(page)).toHaveText('!echo again')
    await expect(live).toContainText('slow loop')
    await expect(live).not.toContainText('echo again')
    await live.getByRole('button', { name: 'Stop the command' }).click()
    await expect(live).toBeHidden()
  })

  // The followed output stays at its newest line while the person has not
  // scrolled, and leaves the view where it was put once they have.
  test('keeps the live card pinned and leaves it when scrolled up', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.setViewportSize({ width: 900, height: 720 })
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    await editor(page).click()
    await page.keyboard.type('!slow loop')
    await page.keyboard.press('Enter')
    const live = page.getByRole('region', { name: 'Shell command' })
    const output = live.locator('pre')
    const atEnd = () =>
      output.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)
    await expect(live).toContainText('tick')
    // The card fills its capped window before the position means anything.
    await expect.poll(() => output.evaluate((node) => node.scrollHeight > node.clientHeight + 24)).toBe(true)
    await expect.poll(atEnd).toBeLessThanOrEqual(24)

    await scrollOutput(output, 'start')
    await expect.poll(() => output.evaluate((node) => node.scrollTop)).toBe(0)
    const ticks = () => output.evaluate((node) => (node.textContent ?? '').match(/tick/g)?.length ?? 0)
    const before = await ticks()
    await expect.poll(ticks).toBeGreaterThan(before + 3)
    expect(await output.evaluate((node) => node.scrollTop), 'the view jumped while scrolled up').toBe(0)

    // Back at the end it follows again.
    await scrollOutput(output, 'end')
    await expect.poll(atEnd).toBeLessThanOrEqual(24)
    const resumed = await ticks()
    await expect.poll(ticks).toBeGreaterThan(resumed + 3)
    await expect.poll(atEnd).toBeLessThanOrEqual(24)
    await live.getByRole('button', { name: 'Stop the command' }).click()
    await expect(live).toBeHidden()
  })

  // Ruling M24 caps the live output at min(480px, 40vh): on a short window
  // the card cannot push the composer's own buttons out of sight.
  test('leaves the composer in reach on a short viewport', async ({ page, launchInteractions }) => {
    const app = await launchInteractions()
    await page.setViewportSize({ width: 900, height: 720 })
    await page.goto(app.launchUrl)
    await openSession(page, 'Compose a prompt')
    await editor(page).click()
    await page.keyboard.type('!slow loop')
    await page.keyboard.press('Enter')
    const live = page.getByRole('region', { name: 'Shell command' })
    const output = live.locator('pre')
    await expect(live).toContainText('tick')
    await expect.poll(() => output.evaluate((node) => node.scrollHeight > node.clientHeight + 24)).toBe(true)
    const box = await output.boundingBox()
    expect(box, 'the live output has no box').not.toBeNull()
    // min(480px, 40vh) is 288px of content at 720 tall, plus the pre's
    // 6px padding above and below.
    expect(box?.height ?? 0, 'the live output is taller than 40vh').toBeLessThanOrEqual(300)
    await expect(live.getByRole('button', { name: 'Stop the command' })).toBeInViewport()
    await expect(page.getByRole('button', { name: 'Send' })).toBeInViewport()
    await expect(editor(page)).toBeInViewport()
    await expect(composer(page)).toBeVisible()
    await live.getByRole('button', { name: 'Stop the command' }).click()
    await expect(live).toBeHidden()
  })
})
