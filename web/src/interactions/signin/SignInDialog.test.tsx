import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode, useRef, useSyncExternalStore } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../../api/http'
import { memoryStorage } from '../../app/storage'
import { ToastContext, createToasts } from '../../app/toasts'
import { createAppStore } from '../../store/app'
import type { InteractionApi, KeySignInResult, SignInTarget } from '../api'
import { createSignInLauncher, type SignInRequest } from './launcher'
import SignInDialog, { signedInText } from './SignInDialog'

// inert is the attribute React 18 types do not know; App passes it the same
// way.
const inert = { inert: '' }

const targets: SignInTarget[] = [
  { id: 'anthropic', name: 'Anthropic', configured: true, methods: ['api_key'], oauth_kind: '' },
  { id: 'openrouter', name: 'OpenRouter', configured: false, methods: ['api_key'], oauth_kind: '' },
]

// The dialog waits out the reflex window before Escape or a Close click
// (Ruling M19). The clock is mocked, so no test sleeps through it.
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
  let resolve: (value: KeySignInResult) => void = () => undefined
  const promise = new Promise<KeySignInResult>((yes) => {
    resolve = yes
  })
  return { promise, resolve }
}

function setup(api: Partial<InteractionApi>, provider: string | null = null) {
  const store = createAppStore(memoryStorage())
  const toasts = createToasts()
  const launcher = createSignInLauncher()
  launcher.open(provider)
  // The request is the launcher's own object, which is what App hands the
  // dialog: the identity is how a late answer knows which dialog asked.
  const request = launcher.get() as SignInRequest
  const view = render(
    <ToastContext.Provider value={toasts}>
      <SignInDialog
        api={{ signInProviders: async () => targets, ...api } as InteractionApi}
        store={store}
        launcher={launcher}
        request={request}
      />
    </ToastContext.Provider>,
  )
  return { toasts, launcher, store, view }
}

// setupFromEditor mounts the dialog from a text entry, the way a frame can
// open it over the composer: the Modal, not the dialog, decides where the
// focus goes (Ruling M4).
function setupFromEditor(provider: string | null) {
  const store = createAppStore(memoryStorage())
  const toasts = createToasts()
  const launcher = createSignInLauncher()
  function Harness() {
    const editor = useRef<HTMLInputElement>(null)
    const request = useSyncExternalStore(launcher.subscribe, launcher.get)
    return (
      <ToastContext.Provider value={toasts}>
        <input aria-label="Editor" ref={editor} />
        <button
          type="button"
          onClick={() => {
            editor.current?.focus()
            launcher.open(provider)
          }}
        >
          Open
        </button>
        {request === null ? null : (
          <SignInDialog
            api={{ signInProviders: async () => targets } as InteractionApi}
            store={store}
            launcher={launcher}
            request={request}
          />
        )}
      </ToastContext.Provider>
    )
  }
  render(<Harness />)
  return { launcher, toasts }
}

// setupReopening mounts the dialog the way App does: it unmounts when the
// launcher closes and mounts afresh when the person opens it again.
function setupReopening(signInKey: InteractionApi['signInKey']) {
  const store = createAppStore(memoryStorage())
  const toasts = createToasts()
  const launcher = createSignInLauncher()
  launcher.open('openrouter')
  function Harness() {
    const request = useSyncExternalStore(launcher.subscribe, launcher.get)
    return (
      <ToastContext.Provider value={toasts}>
        {request === null ? null : (
          <SignInDialog
            api={{ signInProviders: async () => targets, signInKey } as InteractionApi}
            store={store}
            launcher={launcher}
            request={request}
          />
        )}
      </ToastContext.Provider>
    )
  }
  render(<Harness />)
  return { launcher, toasts }
}

describe('SignInDialog', () => {
  it('lists the providers and says which are configured', async () => {
    setup({})
    expect(screen.getByRole('dialog', { name: 'Sign in to a provider' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Anthropic Configured' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'OpenRouter' })).toBeInTheDocument()
  })

  // Ruling M20: the answer belongs to the dialog that asked. A person who
  // closed the dialog while the check was out and opened it again keeps the
  // new one; the late answer only toasts.
  it('keeps a reopened dialog open when a late key answer lands', async () => {
    const pending = deferred()
    const signInKey = vi.fn(async () => pending.promise)
    const { launcher, toasts } = setupReopening(signInKey)
    const field = await screen.findByLabelText('API key')
    await userEvent.type(field, 'sk-or-1')
    tick(600)
    await userEvent.keyboard('{Enter}')
    expect(signInKey).toHaveBeenCalledWith('openrouter', 'sk-or-1')
    expect(screen.getByRole('button', { name: 'Checking…' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(launcher.get()).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
    await act(async () => {
      launcher.open('openrouter')
    })
    expect(await screen.findByRole('dialog', { name: 'Sign in to OpenRouter' })).toBeInTheDocument()
    await act(async () => {
      pending.resolve({ signed_in: true, model_applied: false, reason: '' })
    })
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: signedInText('OpenRouter') }])
    expect(launcher.get()).not.toBeNull()
    expect(screen.getByRole('dialog', { name: 'Sign in to OpenRouter' })).toBeInTheDocument()
  })

  it('signs in with a key, then closes and says so', async () => {
    const signInKey = vi.fn(async () => ({ signed_in: true, model_applied: false, reason: '' }))
    const { toasts, launcher, store } = setup({ signInKey })
    await userEvent.click(await screen.findByRole('button', { name: 'OpenRouter' }))
    expect(screen.getByRole('dialog', { name: 'Sign in to OpenRouter' })).toBeInTheDocument()
    const field = screen.getByLabelText('API key')
    await userEvent.type(field, 'sk-or-1')
    tick(600)
    await userEvent.keyboard('{Enter}')
    await vi.waitFor(() => expect(launcher.get()).toBeNull())
    expect(signInKey).toHaveBeenCalledWith('openrouter', 'sk-or-1')
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: signedInText('OpenRouter') }])
    // Ruling M10: the key is nowhere in the page, its fields, the store or
    // the toasts.
    expect(document.body.textContent).not.toContain('sk-or-1')
    for (const input of [...document.querySelectorAll('input')]) {
      expect(input.value).not.toContain('sk-or-1')
    }
    expect(JSON.stringify(store.get())).not.toContain('sk-or-1')
    expect(JSON.stringify(toasts.get())).not.toContain('sk-or-1')
  })

  it('stays open on a refused key and ties the sentence to the field', async () => {
    const signInKey = vi.fn(async () => {
      throw new HttpError(422, 'key_rejected', 'The provider did not accept this key.')
    })
    const { toasts, launcher } = setup({ signInKey })
    await userEvent.click(await screen.findByRole('button', { name: 'OpenRouter' }))
    const field = screen.getByLabelText('API key')
    await userEvent.type(field, 'sk-bad')
    tick(600)
    await userEvent.keyboard('{Enter}')
    await vi.waitFor(() => expect(field).toHaveAccessibleDescription('The provider did not accept this key.'))
    expect(field).toHaveValue('')
    expect(document.activeElement).toBe(field)
    expect(launcher.get()).not.toBeNull()
    expect(toasts.get()).toEqual([])
    expect(document.body.textContent).not.toContain('sk-bad')
  })

  it('opens on the provider it was asked for', async () => {
    setup({}, 'anthropic')
    expect(await screen.findByRole('heading', { name: 'Sign in to Anthropic' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('button', { name: 'OpenRouter' })).toBeInTheDocument()
  })

  it('lands in the key field when it opens on a provider from a button', async () => {
    setup({}, 'anthropic')
    const field = await screen.findByLabelText('API key')
    expect(document.activeElement).toBe(field)
  })

  it('lists only the providers it can sign in to', async () => {
    setup({
      signInProviders: async () => [
        ...targets,
        { id: 'bedrock', name: 'Bedrock', configured: false, methods: ['oauth'], oauth_kind: 'device' },
      ],
    })
    await screen.findByRole('button', { name: 'OpenRouter' })
    expect(screen.queryByRole('button', { name: 'Bedrock' })).toBeNull()
  })

  it('says when the list is not available', async () => {
    setup({
      signInProviders: async () => {
        throw new HttpError(502, 'providers_unavailable', 'The provider list is not available yet.')
      },
    })
    expect(await screen.findByText('The provider list is not available yet.')).toBeInTheDocument()
  })

  it('says when no provider can be signed in to here', async () => {
    setup({ signInProviders: async () => [] })
    expect(await screen.findByText('No provider can be signed in to here.')).toBeInTheDocument()
  })

  it('closes on Escape once the reflex window has passed', async () => {
    const { launcher } = setup({})
    await screen.findByRole('button', { name: 'OpenRouter' })
    await userEvent.keyboard('{Escape}')
    expect(launcher.get()).not.toBeNull()
    tick(600)
    await userEvent.keyboard('{Escape}')
    expect(launcher.get()).toBeNull()
  })

  it('closes from its Close button once the reflex window has passed', async () => {
    const { launcher } = setup({})
    const close = await screen.findByRole('button', { name: 'Close' })
    await userEvent.click(close)
    expect(launcher.get()).not.toBeNull()
    tick(600)
    await userEvent.click(close)
    expect(launcher.get()).toBeNull()
  })

  // A focused button answers its own Enter, and Chromium fires a click per
  // auto-repeat keydown: a held or IME Enter never picks a provider or
  // closes the dialog (Ruling M16).
  it('swallows a held, composed or reflex Enter on a provider row', async () => {
    const { launcher } = setup({})
    const row = await screen.findByRole('button', { name: 'OpenRouter' })
    expect(fireEvent.keyDown(row, { key: 'Enter', repeat: true })).toBe(false)
    expect(fireEvent.keyDown(row, { key: 'Enter', isComposing: true })).toBe(false)
    expect(fireEvent.keyDown(row, { key: ' ', repeat: true })).toBe(false)
    expect(fireEvent.keyDown(row, { key: 'Enter' })).toBe(false)
    expect(screen.queryByRole('heading', { name: 'Sign in to OpenRouter' })).toBeNull()
    tick(600)
    expect(fireEvent.keyDown(row, { key: 'Enter' })).toBe(true)
    expect(launcher.get()).not.toBeNull()
  })

  it('swallows a held Enter on the Close button', async () => {
    const { launcher } = setup({})
    const close = await screen.findByRole('button', { name: 'Close' })
    expect(fireEvent.keyDown(close, { key: 'Enter', repeat: true })).toBe(false)
    expect(fireEvent.keyDown(close, { key: ' ', repeat: true })).toBe(false)
    tick(600)
    expect(fireEvent.keyDown(close, { key: 'Enter' })).toBe(true)
    expect(launcher.get()).not.toBeNull()
  })

  it('moves the focus into the key form after a provider is picked', async () => {
    setup({})
    await userEvent.click(await screen.findByRole('button', { name: 'OpenRouter' }))
    const field = screen.getByLabelText('API key')
    expect(document.activeElement).toBe(field)
  })

  // Ruling M4: a key typed on the way in must not land in the key field.
  it('keeps the focus on the dialog when the opener writes text', async () => {
    const { launcher } = setupFromEditor('anthropic')
    await userEvent.click(screen.getByRole('button', { name: 'Open' }))
    const dialog = screen.getByRole('dialog')
    expect(document.activeElement).toBe(dialog)
    const field = await screen.findByLabelText('API key')
    expect(screen.getByRole('dialog', { name: 'Sign in to Anthropic' })).toBe(dialog)
    expect(document.activeElement).toBe(dialog)
    expect(document.activeElement).not.toBe(field)
    // The dialog's own first moment is still a reflex window.
    await userEvent.keyboard('{Escape}')
    expect(launcher.get()).not.toBeNull()
    tick(600)
    await userEvent.keyboard('{Escape}')
    expect(launcher.get()).toBeNull()
  })

  // A secure prompt that arrives over the dialog owns the focus: the key
  // form under it must not take it back when the list resolves.
  it('takes no focus while a dialog stands over it', async () => {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const launcher = createSignInLauncher()
    launcher.open('anthropic')
    const request = launcher.get() as SignInRequest
    render(
      <div {...inert}>
        <ToastContext.Provider value={toasts}>
          <SignInDialog
            api={{ signInProviders: async () => targets } as InteractionApi}
            store={store}
            launcher={launcher}
            request={request}
          />
        </ToastContext.Provider>
      </div>,
    )
    const field = await screen.findByLabelText('API key')
    expect(document.activeElement).not.toBe(field)
  })

  it('adds no live region of its own', async () => {
    const { view } = setup({})
    await screen.findByRole('button', { name: 'OpenRouter' })
    expect(view.container.querySelector('[aria-live]')).toBeNull()
  })

  it('lists one copy of a provider under StrictMode', async () => {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const launcher = createSignInLauncher()
    launcher.open(null)
    const request = launcher.get() as SignInRequest
    render(
      <StrictMode>
        <ToastContext.Provider value={toasts}>
          <SignInDialog
            api={{ signInProviders: async () => targets } as InteractionApi}
            store={store}
            launcher={launcher}
            request={request}
          />
        </ToastContext.Provider>
      </StrictMode>,
    )
    expect(await screen.findAllByRole('button', { name: 'OpenRouter' })).toHaveLength(1)
  })
})
