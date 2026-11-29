import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode, useRef, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import type { SecurePrompt } from '../api/wire'
import { memoryStorage } from '../app/storage'
import { ToastContext, createToasts } from '../app/toasts'
import { createAppStore } from '../store/app'
import type { InteractionApi } from './api'
import SecurePromptDialog, { secretLabel, secureExpiredText } from './SecurePromptDialog'

const gpg: SecurePrompt = {
  source: 'pinentry',
  id: 'g1',
  kind: 'passphrase',
  title: 'GPG passphrase',
  message: 'Please enter the passphrase for your GPG key:',
  details: ['Key: ABCDEF0123456789', 'Holder: <img src=x onerror=alert(1)>'],
  retry: '',
}

// The dialog ignores a submit for 600 ms after it appears (Ruling M4). The
// clock is mocked, so no test sleeps through a window.
let clock = 0
function tick(ms: number): void {
  clock += ms
}

beforeEach(() => {
  clock = 0
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
})

afterEach(() => {
  vi.restoreAllMocks()
})

function deferred() {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>((yes) => {
    resolve = yes
  })
  return { promise, resolve }
}

function setup(prompt: SecurePrompt, api: Partial<InteractionApi>) {
  const storage = memoryStorage()
  const store = createAppStore(storage)
  store.set({ securePrompts: [prompt] })
  const toasts = createToasts()
  const view = render(
    <ToastContext.Provider value={toasts}>
      <SecurePromptDialog prompt={prompt} api={api as InteractionApi} store={store} />
    </ToastContext.Provider>,
  )
  return { store, storage, toasts, view }
}

// setupFromEditor mounts the dialog from a text entry, the way a secure
// prompt arrives over the composer: the Modal, not the dialog, decides
// where the focus goes (Ruling M4).
function setupFromEditor(prompt: SecurePrompt) {
  const store = createAppStore(memoryStorage())
  store.set({ securePrompts: [prompt] })
  const toasts = createToasts()
  function Harness() {
    const [open, setOpen] = useState(false)
    const editor = useRef<HTMLInputElement>(null)
    return (
      <ToastContext.Provider value={toasts}>
        <input aria-label="Editor" ref={editor} />
        <button
          type="button"
          onClick={() => {
            editor.current?.focus()
            setOpen(true)
          }}
        >
          Open
        </button>
        {open ? <SecurePromptDialog prompt={prompt} api={{} as InteractionApi} store={store} /> : null}
      </ToastContext.Provider>
    )
  }
  render(<Harness />)
  return { store, toasts }
}

// noTrace answers Ruling M10: the secret is nowhere in the page's text,
// in an input's value, in the store, in a toast or in the tab's storage.
function noTrace(secret: string, store: { get(): unknown }, toasts: { get(): unknown }, storage: Storage): void {
  expect(document.body.textContent).not.toContain(secret)
  for (const input of [...document.querySelectorAll('input')]) {
    expect(input.value).not.toContain(secret)
  }
  expect(JSON.stringify(store.get())).not.toContain(secret)
  expect(JSON.stringify(toasts.get())).not.toContain(secret)
  const stored = Array.from({ length: storage.length }, (_, index) => storage.getItem(storage.key(index) ?? '') ?? '')
  expect(stored.join('')).not.toContain(secret)
}

describe('SecurePromptDialog', () => {
  it('leaves no trace of the passphrase once it is sent', async () => {
    const pending = deferred()
    // The field is empty before the request leaves: the value is read from
    // the DOM at the moment the answer is sent, never kept beside it.
    const atRequest: string[] = []
    const answerSecure = vi.fn(async () => {
      atRequest.push((screen.getByLabelText('Passphrase') as HTMLInputElement).value)
      await pending.promise
    })
    const { store, storage, toasts } = setup(gpg, { answerSecure })
    const field = screen.getByLabelText('Passphrase') as HTMLInputElement
    expect(document.activeElement).toBe(field)
    expect(field).toHaveAttribute('type', 'password')
    expect(field).toHaveAttribute('autocomplete', 'off')
    await userEvent.type(field, 'hunter2')
    tick(600)
    await userEvent.keyboard('{Enter}')
    expect(answerSecure).toHaveBeenCalledWith('pinentry', 'g1', 'hunter2')
    expect(atRequest).toEqual([''])
    expect(field.value).toBe('')
    noTrace('hunter2', store, toasts, storage)
    await act(async () => {
      pending.resolve()
    })
    expect(store.get().securePrompts).toEqual([])
    noTrace('hunter2', store, toasts, storage)
  })

  it('ignores a submit for 600 ms after it appears', async () => {
    const answerSecure = vi.fn(async () => undefined)
    setup(gpg, { answerSecure })
    const field = screen.getByLabelText('Passphrase') as HTMLInputElement
    await userEvent.type(field, 'hunter2{Enter}')
    expect(answerSecure).not.toHaveBeenCalled()
    expect(field.value).toBe('hunter2')
    await userEvent.click(screen.getByRole('button', { name: 'Unlock' }))
    expect(answerSecure).not.toHaveBeenCalled()
    tick(600)
    await userEvent.click(screen.getByRole('button', { name: 'Unlock' }))
    expect(answerSecure).toHaveBeenCalledWith('pinentry', 'g1', 'hunter2')
  })

  it('never submits an Enter that ends a composition', async () => {
    const answerSecure = vi.fn(async () => undefined)
    setup(gpg, { answerSecure })
    const field = screen.getByLabelText('Passphrase') as HTMLInputElement
    await userEvent.type(field, 'hunter2')
    tick(600)
    fireEvent.compositionEnd(field)
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true })
    fireEvent.keyDown(field, { key: 'Enter', keyCode: 229 })
    // Safari sends the committing Enter as a plain keydown after
    // compositionend.
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(answerSecure).not.toHaveBeenCalled()
    expect(field.value).toBe('hunter2')
    tick(10)
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(answerSecure).toHaveBeenCalledWith('pinentry', 'g1', 'hunter2')
  })

  // A focused button answers its own Enter, and Chromium fires a click per
  // auto-repeat keydown: the dialog swallows that default action while a
  // held key, an IME commit or the reflex window says the press was not
  // meant for it (Ruling M16).
  it('swallows a held, composed or reflex Enter on a dialog button', () => {
    const answerSecure = vi.fn(async () => undefined)
    setup({ ...gpg, kind: 'confirm', title: 'SSH', message: 'Continue connecting?' }, { answerSecure })
    const yes = screen.getByRole('button', { name: 'Yes' })
    expect(fireEvent.keyDown(yes, { key: 'Enter', repeat: true })).toBe(false)
    expect(fireEvent.keyDown(yes, { key: 'Enter', isComposing: true })).toBe(false)
    expect(fireEvent.keyDown(yes, { key: ' ' , repeat: true })).toBe(false)
    expect(fireEvent.keyDown(yes, { key: 'Enter' })).toBe(false)
    expect(answerSecure).not.toHaveBeenCalled()
    tick(600)
    expect(fireEvent.keyDown(yes, { key: 'Enter' })).toBe(true)
    expect(answerSecure).not.toHaveBeenCalled()
  })

  it('submits on Shift+Enter like Enter', async () => {
    const answerSecure = vi.fn(async () => undefined)
    setup(gpg, { answerSecure })
    const field = screen.getByLabelText('Passphrase') as HTMLInputElement
    await userEvent.type(field, 'hunter2')
    tick(600)
    expect(fireEvent.keyDown(field, { key: 'Enter', shiftKey: true })).toBe(false)
    expect(answerSecure).toHaveBeenCalledTimes(1)
    expect(answerSecure).toHaveBeenCalledWith('pinentry', 'g1', 'hunter2')
    expect(field.value).toBe('')
  })

  // A retry comes back with a fresh id, so the dialog mounts anew: the
  // Modal's M4 choice for a text-entry opener stands, and the dialog's own
  // description carries the retry line it would read.
  it('lets the Modal decide the focus on a retry that mounts fresh', async () => {
    setupFromEditor({ ...gpg, retry: 'Bad GPG passphrase' })
    await userEvent.click(screen.getByRole('button', { name: 'Open' }))
    const dialog = screen.getByRole('dialog', { name: 'GPG passphrase' })
    expect(document.activeElement).toBe(dialog)
    expect(document.activeElement).not.toBe(screen.getByLabelText('Passphrase'))
    expect(dialog).toHaveAccessibleDescription(/Bad GPG passphrase/)
  })

  it('moves the focus to the field when the retry line changes on the dialog', async () => {
    const { store, toasts, view } = setup(gpg, {})
    screen.getByRole('button', { name: 'Unlock' }).focus()
    expect(document.activeElement).not.toBe(screen.getByLabelText('Passphrase'))
    view.rerender(
      <ToastContext.Provider value={toasts}>
        <SecurePromptDialog prompt={{ ...gpg, retry: 'Bad PIN (try 2 of 3)' }} api={{} as InteractionApi} store={store} />
      </ToastContext.Provider>,
    )
    expect(document.activeElement).toBe(screen.getByLabelText('Passphrase'))
  })

  // Ruling M19: an Escape or a Cancel that may have been aimed at the
  // composer cannot cancel the GPG or SSH operation in the dialog's first
  // moment.
  it('waits out the reflex window before Escape or a Cancel click', async () => {
    const cancelSecure = vi.fn(async () => undefined)
    const { store } = setup(gpg, { cancelSecure })
    const field = screen.getByLabelText('Passphrase') as HTMLInputElement
    await userEvent.type(field, 'half')
    await userEvent.keyboard('{Escape}')
    expect(cancelSecure).not.toHaveBeenCalled()
    expect(field.value).toBe('half')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(cancelSecure).not.toHaveBeenCalled()
    expect(store.get().securePrompts).toHaveLength(1)
    tick(600)
    await userEvent.keyboard('{Escape}')
    expect(cancelSecure).toHaveBeenCalledWith('pinentry', 'g1')
    expect(field.value).toBe('')
  })

  it('keeps password managers off the secret field', () => {
    setup(gpg, {})
    const field = screen.getByLabelText('Passphrase')
    expect(field).toHaveAttribute('autocomplete', 'off')
    expect(field).toHaveAttribute('data-1p-ignore')
    expect(field).toHaveAttribute('data-lpignore', 'true')
    expect(field).toHaveAttribute('data-bwignore')
    expect(field).toHaveAttribute('data-form-type', 'other')
  })


  it('answers once under StrictMode', async () => {
    const answerSecure = vi.fn(async () => undefined)
    const store = createAppStore(memoryStorage())
    store.set({ securePrompts: [gpg] })
    const toasts = createToasts()
    render(
      <StrictMode>
        <ToastContext.Provider value={toasts}>
          <SecurePromptDialog prompt={gpg} api={{ answerSecure } as unknown as InteractionApi} store={store} />
        </ToastContext.Provider>
      </StrictMode>,
    )
    const field = screen.getByLabelText('Passphrase') as HTMLInputElement
    expect(document.activeElement).toBe(field)
    await userEvent.type(field, 'hunter2')
    tick(600)
    await userEvent.keyboard('{Enter}')
    expect(answerSecure).toHaveBeenCalledTimes(1)
    expect(answerSecure).toHaveBeenCalledWith('pinentry', 'g1', 'hunter2')
    expect(field.value).toBe('')
  })

  it('sends once however many times Enter or Unlock is pressed', async () => {
    const pending = deferred()
    const answerSecure = vi.fn(async () => {
      await pending.promise
    })
    setup(gpg, { answerSecure })
    const field = screen.getByLabelText('Passphrase') as HTMLInputElement
    await userEvent.type(field, 'hunter2')
    tick(600)
    await userEvent.keyboard('{Enter}')
    await userEvent.keyboard('{Enter}')
    await userEvent.click(screen.getByRole('button', { name: 'Unlock' }))
    expect(answerSecure).toHaveBeenCalledTimes(1)
    await act(async () => {
      pending.resolve()
    })
  })

  it('keeps the field empty and the dialog open after a failure', async () => {
    const { store, storage, toasts } = setup(gpg, {
      answerSecure: async () => {
        throw new TypeError('Failed to fetch')
      },
    })
    const field = screen.getByLabelText('Passphrase') as HTMLInputElement
    await userEvent.type(field, 'hunter2')
    tick(600)
    await userEvent.keyboard('{Enter}')
    expect(field.value).toBe('')
    expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'Crush could not be reached. Try again.' }])
    expect(store.get().securePrompts).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Unlock' })).toHaveAttribute('aria-disabled', 'false')
    noTrace('hunter2', store, toasts, storage)
  })

  it('closes a prompt answered in the terminal with a note', async () => {
    const { store, toasts } = setup(gpg, {
      answerSecure: async () => {
        throw new HttpError(409, 'not_pending', secureExpiredText)
      },
    })
    await userEvent.type(screen.getByLabelText('Passphrase'), 'x')
    tick(600)
    await userEvent.keyboard('{Enter}')
    expect(store.get().securePrompts).toEqual([])
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: secureExpiredText }])
  })

  it('cancels on Escape and empties the field', async () => {
    const cancelSecure = vi.fn(async () => undefined)
    const { store, storage, toasts } = setup(gpg, { cancelSecure })
    const field = screen.getByLabelText('Passphrase') as HTMLInputElement
    await userEvent.type(field, 'half')
    tick(600)
    await userEvent.keyboard('{Escape}')
    expect(cancelSecure).toHaveBeenCalledWith('pinentry', 'g1')
    expect(field.value).toBe('')
    expect(store.get().securePrompts).toEqual([])
    noTrace('half', store, toasts, storage)
  })

  it('answers a host confirmation without a field', async () => {
    const answerSecure = vi.fn(async () => undefined)
    setup(
      { ...gpg, source: 'ssh', id: 'c1', kind: 'confirm', title: 'SSH', message: 'Continue connecting?', details: [] },
      { answerSecure },
    )
    expect(screen.queryByLabelText('Passphrase')).toBeNull()
    tick(600)
    await userEvent.click(screen.getByRole('button', { name: 'Yes' }))
    expect(answerSecure).toHaveBeenCalledWith('ssh', 'c1', null)
  })

  it('names the field by kind', () => {
    expect(secretLabel('pin')).toBe('PIN')
    expect(secretLabel('password')).toBe('Password')
    expect(secretLabel('passphrase')).toBe('Passphrase')
    expect(secretLabel('anything')).toBe('Passphrase')
  })

  it('ties a retry line to the field and names the field by kind', () => {
    setup({ ...gpg, kind: 'pin', retry: 'Bad PIN (try 2 of 3)' }, {})
    const field = screen.getByLabelText('PIN')
    expect(field).toHaveAccessibleDescription('Bad PIN (try 2 of 3)')
    expect(document.activeElement).toBe(field)
  })

  it('renders the key details as text', () => {
    const { view } = setup(gpg, {})
    expect(screen.getByText('Holder: <img src=x onerror=alert(1)>')).toBeInTheDocument()
    expect(view.container.querySelector('img')).toBeNull()
  })

  // An unrelated frame (a touch beside the passphrase, say) rebuilds the
  // prompt object; the dialog keys its reset on the source and id, so the
  // half-typed secret stays (Task 9 carry).
  it('keeps a half-typed passphrase when a frame replaces the prompt object', async () => {
    const { store, toasts, view } = setup(gpg, {})
    const field = screen.getByLabelText('Passphrase') as HTMLInputElement
    await userEvent.type(field, 'half')
    view.rerender(
      <ToastContext.Provider value={toasts}>
        <SecurePromptDialog prompt={{ ...gpg }} api={{} as InteractionApi} store={store} />
      </ToastContext.Provider>,
    )
    expect(field.value).toBe('half')
  })

  it('empties the field when it closes', async () => {
    const { view } = setup(gpg, {})
    const field = screen.getByLabelText('Passphrase') as HTMLInputElement
    await userEvent.type(field, 'half')
    view.unmount()
    expect(field.value).toBe('')
  })
})
