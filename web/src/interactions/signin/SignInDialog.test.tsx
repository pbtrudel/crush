import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode, useRef, useSyncExternalStore } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../../api/http'
import type { SignInState } from '../../api/wire'
import { memoryStorage } from '../../app/storage'
import { ToastContext, createToasts } from '../../app/toasts'
import { createAppStore } from '../../store/app'
import type { InteractionApi, KeySignInResult, SignInTarget } from '../api'
import { resetSignInCompletion, signedInText } from './completion'
import { createSignInLauncher, type SignInLauncher, type SignInRequest } from './launcher'
import { startFlow } from './OAuthFlow'
import SignInDialog from './SignInDialog'
import SignInWatch from './SignInWatch'

// inert is the attribute React 18 types do not know; App passes it the same
// way.
const inert = { inert: '' }

const targets: SignInTarget[] = [
  { id: 'anthropic', name: 'Anthropic', configured: true, methods: ['api_key'], oauth_kind: '' },
  { id: 'openrouter', name: 'OpenRouter', configured: false, methods: ['api_key'], oauth_kind: '' },
  { id: 'copilot', name: 'GitHub Copilot', configured: false, methods: ['oauth'], oauth_kind: 'device' },
  { id: 'openai', name: 'OpenAI', configured: false, methods: ['oauth', 'api_key'], oauth_kind: 'browser' },
]

// The dialog waits out the reflex window before Escape or a Close click
// (Ruling M19). The clock is mocked, so no test sleeps through it.
let clock = 0
function tick(ms: number): void {
  clock += ms
}

beforeEach(() => {
  clock = 0
  resetSignInCompletion()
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

function deferredSignIn() {
  let resolve: (value: SignInState) => void = () => undefined
  const promise = new Promise<SignInState>((yes) => {
    resolve = yes
  })
  return { promise, resolve }
}

function setup(api: Partial<InteractionApi>, provider: string | null = null, seed: SignInState | null = null) {
  const store = createAppStore(memoryStorage())
  store.set({ signIn: seed })
  const toasts = createToasts()
  const launcher = createSignInLauncher()
  launcher.open(provider)
  // The request is the launcher's own object, which is what App hands the
  // dialog: the identity is how a late answer knows which dialog asked.
  const request = launcher.get() as SignInRequest
  const view = render(
    <ToastContext.Provider value={toasts}>
      <SignInWatch store={store} />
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

// setupLauncher mounts the dialog the way App does: it appears and goes
// with the launcher, and every open is a new request with a new id, so the
// dialog starts over (Task 12 carry A).
function setupLauncher(
  api: InteractionApi,
  open: (store: ReturnType<typeof createAppStore>, launcher: SignInLauncher) => void,
) {
  const store = createAppStore(memoryStorage())
  const toasts = createToasts()
  const launcher = createSignInLauncher()
  open(store, launcher)
  function Harness() {
    const request = useSyncExternalStore(launcher.subscribe, launcher.get)
    return (
      <ToastContext.Provider value={toasts}>
        <SignInWatch store={store} />
        {request === null ? null : (
          <SignInDialog key={request.id} api={api} store={store} launcher={launcher} request={request} />
        )}
      </ToastContext.Provider>
    )
  }
  render(<Harness />)
  return { store, toasts, launcher }
}

function targetOf(id: string): SignInTarget {
  return targets.find((target) => target.id === id) as SignInTarget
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
        { id: 'bedrock', name: 'Bedrock', configured: false, methods: ['aws_sso'], oauth_kind: '' },
      ],
    })
    await screen.findByRole('button', { name: 'OpenRouter' })
    expect(screen.getByRole('button', { name: 'GitHub Copilot' })).toBeInTheDocument()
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

  // Ruling M4: an OAuth provider the launcher opened from a text entry
  // keeps the focus on the dialog; only a pick moves it.
  it('keeps the focus on the dialog for an OAuth provider from a text entry', async () => {
    setupFromEditor('copilot')
    await userEvent.click(screen.getByRole('button', { name: 'Open' }))
    const dialog = screen.getByRole('dialog')
    const start = await screen.findByRole('button', { name: 'Start the sign-in' })
    expect(screen.getByRole('dialog', { name: 'Sign in to GitHub Copilot' })).toBe(dialog)
    expect(document.activeElement).toBe(dialog)
    expect(document.activeElement).not.toBe(start)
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

  // A Back from a form returns the list the focus, on the provider the
  // person left: otherwise it falls to the body and Escape, which the
  // dialog's own key handler owns, reaches nothing.
  it('returns the focus to the provider after Back from a key form', async () => {
    const { launcher } = setup({})
    await userEvent.click(await screen.findByRole('button', { name: 'OpenRouter' }))
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    const row = screen.getByRole('button', { name: 'OpenRouter' })
    expect(document.activeElement).toBe(row)
    tick(600)
    await userEvent.keyboard('{Escape}')
    expect(launcher.get()).toBeNull()
  })

  it('returns the focus to the provider after an OAuth cancel', async () => {
    const signInStart = vi.fn(async () => ({
      flow_id: 'f1',
      provider: 'openai',
      state: 'waiting' as const,
      kind: 'browser',
      user_code: '',
      verification_url: 'https://example.test/start',
      expires_at: 0,
      code_entry: false,
      provider_name: 'OpenAI',
      error: '',
      model_applied: false,
    }))
    const signInCancel = vi.fn(async () => undefined)
    const { launcher } = setup({ signInStart, signInCancel })
    await userEvent.click(await screen.findByRole('button', { name: 'OpenAI' }))
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument())
    tick(600)
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    const row = screen.getByRole('button', { name: 'OpenAI' })
    expect(document.activeElement).toBe(row)
    await userEvent.keyboard('{Escape}')
    expect(launcher.get()).toBeNull()
  })

  // A dialog that stands under another one is inert and cannot take the
  // keyboard back when its list reappears.
  it('leaves the focus alone while it is inert', async () => {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const launcher = createSignInLauncher()
    launcher.open(null)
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
    await userEvent.click(await screen.findByRole('button', { name: 'OpenRouter' }))
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(document.activeElement).not.toBe(screen.getByRole('button', { name: 'OpenRouter' }))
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

  it('runs an OAuth provider on its own flow', async () => {
    const signInStart = vi.fn(async () => ({
      flow_id: 'f1',
      provider: 'copilot',
      state: 'waiting',
      kind: 'device',
      user_code: 'AB-CD',
    }))
    setup({ signInStart })
    await userEvent.click(await screen.findByRole('button', { name: 'GitHub Copilot' }))
    expect(await screen.findByText('AB-CD')).toBeInTheDocument()
    expect(signInStart).toHaveBeenCalledWith('copilot')
  })

  // Ruling M9: the request leaves from the pick's click handler, so
  // StrictMode's second mount finds it already made.
  it('starts one flow per pick under StrictMode', async () => {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const launcher = createSignInLauncher()
    launcher.open(null)
    const request = launcher.get() as SignInRequest
    const signInStart = vi.fn(async () => ({
      flow_id: 'f1',
      provider: 'copilot',
      state: 'waiting',
      kind: 'device',
      user_code: 'AB-CD',
    }))
    render(
      <StrictMode>
        <ToastContext.Provider value={toasts}>
          <SignInDialog
            api={{ signInProviders: async () => targets, signInStart } as unknown as InteractionApi}
            store={store}
            launcher={launcher}
            request={request}
          />
        </ToastContext.Provider>
      </StrictMode>,
    )
    await userEvent.click(await screen.findByRole('button', { name: 'GitHub Copilot' }))
    expect(await screen.findByText('AB-CD')).toBeInTheDocument()
    expect(signInStart).toHaveBeenCalledTimes(1)
  })

  it('picks up a waiting flow instead of starting another', async () => {
    const signInStart = vi.fn()
    setup({ signInStart }, 'copilot', {
      flow_id: 'f7',
      provider: 'copilot',
      provider_name: 'GitHub Copilot',
      state: 'waiting',
      kind: 'device',
      user_code: 'WDJB-MJHT',
      verification_url: 'https://github.com/login/device',
    })
    expect(await screen.findByText('WDJB-MJHT')).toBeInTheDocument()
    expect(signInStart).not.toHaveBeenCalled()
  })

  it('leaves a waiting flow alone when it only remounts', async () => {
    const store = createAppStore(memoryStorage())
    store.set({
      signIn: {
        flow_id: 'f7',
        provider: 'copilot',
        state: 'waiting',
        kind: 'device',
        user_code: 'WDJB-MJHT',
      },
    })
    const toasts = createToasts()
    const launcher = createSignInLauncher()
    launcher.open(null)
    const request = launcher.get() as SignInRequest
    const signInCancel = vi.fn(async () => undefined)
    const view = render(
      <StrictMode>
        <ToastContext.Provider value={toasts}>
          <SignInDialog
            api={{ signInProviders: async () => targets, signInCancel } as unknown as InteractionApi}
            store={store}
            launcher={launcher}
            request={request}
          />
        </ToastContext.Provider>
      </StrictMode>,
    )
    await screen.findByText('WDJB-MJHT')
    view.unmount()
    expect(signInCancel).not.toHaveBeenCalled()
  })

  it('cancels a waiting flow when it closes on Escape', async () => {
    const signInCancel = vi.fn(async () => undefined)
    const { launcher } = setup({
      signInStart: async () => ({
        flow_id: 'f1',
        provider: 'copilot',
        state: 'waiting',
        kind: 'device',
        user_code: 'AB-CD',
      }),
      signInCancel,
    })
    await userEvent.click(await screen.findByRole('button', { name: 'GitHub Copilot' }))
    await screen.findByText('AB-CD')
    tick(600)
    await userEvent.keyboard('{Escape}')
    expect(signInCancel).toHaveBeenCalledWith('f1')
    expect(launcher.get()).toBeNull()
  })

  it('lets a provider with both methods switch to a key', async () => {
    const signInStart = vi.fn(async () => ({
      flow_id: 'f3',
      provider: 'openai',
      state: 'waiting',
      kind: 'browser',
      verification_url: 'https://auth.openai.com/x',
    }))
    const signInCancel = vi.fn(async () => undefined)
    setup({ signInStart, signInCancel })
    await userEvent.click(await screen.findByRole('button', { name: 'OpenAI' }))
    await screen.findByRole('link', { name: 'Open the sign-in page' })
    await userEvent.click(screen.getByRole('button', { name: 'Use an API key instead' }))
    expect(screen.getByLabelText('API key')).toBeInTheDocument()
    expect(signInCancel).toHaveBeenCalledWith('f3')
  })

  it('lets a provider with both methods switch back to its page', async () => {
    // The gateway gives every start a new flow id.
    const signInStart = vi
      .fn()
      .mockResolvedValueOnce({
        flow_id: 'f4',
        provider: 'openai',
        state: 'waiting',
        kind: 'browser',
        verification_url: 'https://auth.openai.com/y',
      })
      .mockResolvedValueOnce({
        flow_id: 'f5',
        provider: 'openai',
        state: 'waiting',
        kind: 'browser',
        verification_url: 'https://auth.openai.com/y',
      })
    const signInCancel = vi.fn(async () => undefined)
    const { store } = setup({ signInStart, signInCancel })
    await userEvent.click(await screen.findByRole('button', { name: 'OpenAI' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Use an API key instead' }))
    // The gateway answers the cancel with a frame; until it lands the old
    // flow still reads as waiting, so the switch back picks it up.
    act(() =>
      store.applyFrame({
        seq: 1,
        type: 'signin',
        payload: { flow_id: 'f4', provider: 'openai', state: 'cancelled', kind: 'browser' },
      }),
    )
    await userEvent.click(screen.getByRole('button', { name: "Use the provider's sign-in page instead" }))
    expect(signInStart).toHaveBeenCalledTimes(2)
    expect(await screen.findByRole('link', { name: 'Open the sign-in page' })).toBeInTheDocument()
  })

  it('offers no method switch to a provider with one method', async () => {
    setup({
      signInStart: async () => ({
        flow_id: 'f1',
        provider: 'copilot',
        state: 'waiting',
        kind: 'device',
        user_code: 'AB-CD',
      }),
    })
    await userEvent.click(await screen.findByRole('button', { name: 'GitHub Copilot' }))
    await screen.findByText('AB-CD')
    expect(screen.queryByRole('button', { name: 'Use an API key instead' })).toBeNull()
  })

  it('opens a provider on its first offered method', async () => {
    const signInStart = vi.fn(async () => ({
      flow_id: 'f1',
      provider: 'local',
      state: 'waiting',
      kind: 'device',
      user_code: 'LO-CAL',
    }))
    setup(
      {
        signInStart,
        signInProviders: async () => [
          ...targets,
          { id: 'local', name: 'Local', configured: false, methods: ['api_key', 'oauth'], oauth_kind: 'device' },
        ],
      },
      'local',
    )
    expect(await screen.findByLabelText('API key')).toBeInTheDocument()
    expect(signInStart).not.toHaveBeenCalled()
  })

  it('opens an OAuth provider on its sign-in page', async () => {
    setup({ signInStart: vi.fn() }, 'openai')
    expect(await screen.findByRole('button', { name: 'Start the sign-in' })).toBeInTheDocument()
  })

  // Ruling M21: the re-authentication toast starts the flow in its own
  // click and hands it to the dialog, so the view skips its Start button.
  it('opens on the flow the caller already started', async () => {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const launcher = createSignInLauncher()
    const signInStart = vi.fn(async () => ({
      flow_id: 'f8',
      provider: 'openai',
      state: 'waiting',
      kind: 'browser',
      verification_url: 'https://auth.openai.com/z',
    }))
    const api = { signInProviders: async () => targets, signInStart } as unknown as InteractionApi
    const openai = targets.find((target) => target.id === 'openai') as SignInTarget
    const start = startFlow(api, store, openai)
    launcher.open('openai', start)
    const request = launcher.get() as SignInRequest
    render(
      <ToastContext.Provider value={toasts}>
        <SignInWatch store={store} />
        <SignInDialog api={api} store={store} launcher={launcher} request={request} />
      </ToastContext.Provider>,
    )
    expect(await screen.findByRole('link', { name: 'Open the sign-in page' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start the sign-in' })).toBeNull()
    expect(signInStart).toHaveBeenCalledTimes(1)
  })

  // Ruling M21: the list opens on the flow that still waits, as the
  // terminal's dialog does.
  it('resumes a waiting flow when it opens on the list', async () => {
    const signInStart = vi.fn()
    setup({ signInStart }, null, {
      flow_id: 'f7',
      provider: 'copilot',
      provider_name: 'GitHub Copilot',
      state: 'waiting',
      kind: 'device',
      user_code: 'WDJB-MJHT',
    })
    expect(await screen.findByText('WDJB-MJHT')).toBeInTheDocument()
    expect(signInStart).not.toHaveBeenCalled()
  })

  it('says a start would stop the sign-in that is waiting', async () => {
    setup({}, 'openai', {
      flow_id: 'f7',
      provider: 'copilot',
      provider_name: 'GitHub Copilot',
      state: 'waiting',
      kind: 'device',
      user_code: 'WDJB-MJHT',
    })
    expect(await screen.findByRole('button', { name: 'Start the sign-in' })).toBeInTheDocument()
    expect(screen.getByText('This stops the sign-in to GitHub Copilot that is waiting.')).toBeInTheDocument()
  })

  // Ruling M21/M9: after another flow replaces the one this dialog owned,
  // closing it cancels neither the foreign flow nor the gone one.
  it('cancels nothing foreign when another flow replaced its own', async () => {
    const signInCancel = vi.fn(async () => undefined)
    const { launcher, store } = setup({ signInStart: vi.fn(), signInCancel }, null, {
      flow_id: 'f1',
      provider: 'copilot',
      state: 'waiting',
      kind: 'device',
      user_code: 'AB-CD',
    })
    expect(await screen.findByText('AB-CD')).toBeInTheDocument()
    act(() =>
      store.applyFrame({
        seq: 1,
        type: 'signin',
        payload: { flow_id: 'f9', provider: 'copilot', state: 'waiting', kind: 'device', user_code: 'EF-GH' },
      }),
    )
    expect(screen.getByText('The sign-in was replaced by another one.')).toBeInTheDocument()
    tick(600)
    await userEvent.keyboard('{Escape}')
    expect(launcher.get()).toBeNull()
    expect(signInCancel).not.toHaveBeenCalled()
    // The flow another tab started keeps waiting: nothing foreign was
    // stopped by this dialog's close.
    expect(store.get().signIn).toMatchObject({ flow_id: 'f9', state: 'waiting' })
  })

  it('follows a flow it picked up to done and closes with the toast', async () => {
    const signInStart = vi.fn()
    const { toasts, launcher, store } = setup({ signInStart }, null, {
      flow_id: 'f7',
      provider: 'copilot',
      provider_name: 'GitHub Copilot',
      state: 'waiting',
      kind: 'device',
      user_code: 'AB-CD',
    })
    expect(await screen.findByText('AB-CD')).toBeInTheDocument()
    act(() =>
      store.applyFrame({
        seq: 1,
        type: 'signin',
        payload: { flow_id: 'f7', provider: 'copilot', provider_name: 'GitHub Copilot', state: 'saving' },
      }),
    )
    expect(screen.getByText('Saving the sign-in…')).toBeInTheDocument()
    act(() =>
      store.applyFrame({
        seq: 2,
        type: 'signin',
        payload: { flow_id: 'f7', provider: 'copilot', provider_name: 'GitHub Copilot', state: 'done' },
      }),
    )
    await vi.waitFor(() => expect(launcher.get()).toBeNull())
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: signedInText('GitHub Copilot') }])
    expect(signInStart).not.toHaveBeenCalled()
  })

  // Fix round: the close intent abandons a start whose answer has not
  // landed, and that answer cancels the flow it created (never a cleanup).
  it('cancels a flow whose start answers after the dialog closed', async () => {
    const pending = deferredSignIn()
    const signInStart = vi.fn(() => pending.promise)
    const signInCancel = vi.fn(async () => undefined)
    const { launcher } = setup({ signInStart, signInCancel })
    await userEvent.click(await screen.findByRole('button', { name: 'GitHub Copilot' }))
    expect(signInStart).toHaveBeenCalledTimes(1)
    tick(600)
    await userEvent.keyboard('{Escape}')
    expect(launcher.get()).toBeNull()
    await act(async () => {
      pending.resolve({ flow_id: 'f1', provider: 'copilot', state: 'waiting', kind: 'device', user_code: 'AB-CD' })
    })
    await vi.waitFor(() => expect(signInCancel).toHaveBeenCalledWith('f1'))
  })

  it('cancels a flow whose start answers after switching to a key', async () => {
    const pending = deferredSignIn()
    const signInStart = vi.fn(() => pending.promise)
    const signInCancel = vi.fn(async () => undefined)
    setup({ signInStart, signInCancel })
    await userEvent.click(await screen.findByRole('button', { name: 'OpenAI' }))
    expect(signInStart).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getByRole('button', { name: 'Use an API key instead' }))
    await act(async () => {
      pending.resolve({
        flow_id: 'f5',
        provider: 'openai',
        state: 'waiting',
        kind: 'browser',
        verification_url: 'https://auth.openai.com/z',
      })
    })
    await vi.waitFor(() => expect(signInCancel).toHaveBeenCalledWith('f5'))
  })

  // Fix round: a flow the dialog left saving finishes after the dialog is
  // gone; the frame, not the dialog, carries the news.
  it('says the sign-in succeeded after closing while it was saving', async () => {
    const signInCancel = vi.fn(async () => undefined)
    const { toasts, launcher, store } = setup({
      signInStart: async () => ({
        flow_id: 'f1',
        provider: 'copilot',
        provider_name: 'GitHub Copilot',
        state: 'waiting',
        kind: 'device',
        user_code: 'AB-CD',
      }),
      signInCancel,
    })
    await userEvent.click(await screen.findByRole('button', { name: 'GitHub Copilot' }))
    await screen.findByText('AB-CD')
    act(() =>
      store.applyFrame({
        seq: 1,
        type: 'signin',
        payload: { flow_id: 'f1', provider: 'copilot', provider_name: 'GitHub Copilot', state: 'saving' },
      }),
    )
    expect(screen.getByText('Saving the sign-in…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull()
    tick(600)
    await userEvent.keyboard('{Escape}')
    expect(launcher.get()).toBeNull()
    expect(signInCancel).not.toHaveBeenCalled()
    act(() =>
      store.applyFrame({
        seq: 2,
        type: 'signin',
        payload: { flow_id: 'f1', provider: 'copilot', provider_name: 'GitHub Copilot', state: 'done' },
      }),
    )
    await vi.waitFor(() => expect(toasts.get()).toMatchObject([{ tone: 'info', text: signedInText('GitHub Copilot') }]))
    expect(toasts.get()).toHaveLength(1)
  })

  it('shows the list with a note when the provider it was asked for is unknown', async () => {
    setup({}, 'mystery')
    expect(await screen.findByText('Crush cannot sign in to that provider here.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'OpenRouter' })).toBeInTheDocument()
  })

  it("toasts the flow's own provider name when it finishes", async () => {
    const { toasts, launcher, store } = setup({
      signInStart: async () => ({
        flow_id: 'f1',
        provider: 'copilot',
        state: 'waiting',
        kind: 'device',
        user_code: 'AB-CD',
      }),
    })
    await userEvent.click(await screen.findByRole('button', { name: 'GitHub Copilot' }))
    await screen.findByText('AB-CD')
    act(() =>
      store.applyFrame({
        seq: 1,
        type: 'signin',
        payload: {
          flow_id: 'f1',
          provider: 'copilot',
          provider_name: 'GitHub Copilot',
          state: 'done',
          kind: 'device',
          imported: true,
        },
      }),
    )
    await vi.waitFor(() => expect(launcher.get()).toBeNull())
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: signedInText('GitHub Copilot') }])
  })

  // A re-authentication toast can open the dialog again while it stands on
  // another view; the provider it names is the one that shows.
  it('opens the provider it is asked for while it stands on another view', async () => {
    const signInStart = vi.fn(async () => ({
      flow_id: 'f1',
      provider: 'copilot',
      state: 'waiting',
      kind: 'device',
      user_code: 'AB-CD',
    }))
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const launcher = createSignInLauncher()
    launcher.open(null)
    function Harness() {
      const request = useSyncExternalStore(launcher.subscribe, launcher.get)
      return (
        <ToastContext.Provider value={toasts}>
          {request === null ? null : (
            <SignInDialog
              api={{ signInProviders: async () => targets, signInStart } as unknown as InteractionApi}
              store={store}
              launcher={launcher}
              request={request}
            />
          )}
        </ToastContext.Provider>
      )
    }
    render(<Harness />)
    await userEvent.click(await screen.findByRole('button', { name: 'OpenRouter' }))
    expect(screen.getByLabelText('API key')).toBeInTheDocument()
    await act(async () => {
      launcher.open('copilot')
    })
    expect(await screen.findByRole('button', { name: 'Start the sign-in' })).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Sign in to GitHub Copilot' })).toBeInTheDocument()
    expect(signInStart).not.toHaveBeenCalled()
  })

  // Task 12 carry A: a re-open while a key check is out must give the
  // person a working form again, not one stuck at "Checking…".
  it('gives a re-opened provider a fresh form while its key check is out', async () => {
    const pending = deferred()
    const signInKey = vi.fn(async () => pending.promise)
    const { launcher, toasts } = setupLauncher(
      { signInProviders: async () => targets, signInKey } as unknown as InteractionApi,
      (_store, opened) => opened.open('openrouter'),
    )
    const field = await screen.findByLabelText('API key')
    await userEvent.type(field, 'sk-or-1')
    tick(600)
    await userEvent.keyboard('{Enter}')
    expect(screen.getByRole('button', { name: 'Checking…' })).toBeInTheDocument()
    await act(async () => {
      launcher.open('openrouter')
    })
    expect(await screen.findByRole('button', { name: 'Save key' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Checking…' })).toBeNull()
    // The first request's answer still speaks, and it closes nothing: the
    // dialog on screen is another one (Ruling M20).
    await act(async () => {
      pending.resolve({ signed_in: true, model_applied: false, reason: '' })
    })
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: signedInText('OpenRouter') }])
    expect(launcher.get()).not.toBeNull()
  })

  // Ruling M21: the request the opener's click began wins over a flow that
  // merely waits for the same provider.
  it('opens on the flow the caller started over the one that was waiting', async () => {
    const pending = deferredSignIn()
    const signInStart = vi.fn(() => pending.promise)
    const api = { signInProviders: async () => targets, signInStart } as unknown as InteractionApi
    const copilot = targetOf('copilot')
    const { store } = setupLauncher(api, (store, launcher) => {
      store.set({
        signIn: { flow_id: 'f7', provider: 'copilot', state: 'waiting', kind: 'device', user_code: 'OLD-CODE' },
      })
      launcher.open('copilot', startFlow(api, store, copilot))
    })
    expect(await screen.findByText('Starting the sign-in…')).toBeInTheDocument()
    expect(screen.queryByText('OLD-CODE')).toBeNull()
    await act(async () => {
      pending.resolve({
        flow_id: 'f8',
        provider: 'copilot',
        state: 'waiting',
        kind: 'device',
        user_code: 'NEW-CODE',
      })
    })
    expect(await screen.findByText('NEW-CODE')).toBeInTheDocument()
    expect(signInStart).toHaveBeenCalledTimes(1)
    expect(store.get().signIn).toMatchObject({ flow_id: 'f8' })
  })

  // A start whose view never mounts still writes its flow to the store and
  // cancels it while it waits (Task 12 carry from the Task 11 re-review).
  it('cancels a start it never showed when the provider list fails', async () => {
    const pending = deferredSignIn()
    const signInStart = vi.fn(() => pending.promise)
    const signInCancel = vi.fn(async () => undefined)
    const api = {
      signInProviders: async () => {
        throw new HttpError(502, 'providers_unavailable', 'The provider list is not available yet.')
      },
      signInStart,
      signInCancel,
    } as unknown as InteractionApi
    const copilot = targetOf('copilot')
    const { toasts } = setupLauncher(api, (store, launcher) => {
      launcher.open('copilot', startFlow(api, store, copilot))
    })
    expect(await screen.findByText('The provider list is not available yet.')).toBeInTheDocument()
    await act(async () => {
      pending.resolve({ flow_id: 'f1', provider: 'copilot', state: 'waiting', kind: 'device', user_code: 'AB-CD' })
    })
    await vi.waitFor(() => expect(signInCancel).toHaveBeenCalledWith('f1'))
    expect(toasts.get()).toEqual([])
  })

  it('cancels a start for a provider it cannot sign in to', async () => {
    const pending = deferredSignIn()
    const signInStart = vi.fn(() => pending.promise)
    const signInCancel = vi.fn(async () => undefined)
    const api = {
      signInProviders: async () => targets.filter((target) => target.id !== 'copilot'),
      signInStart,
      signInCancel,
    } as unknown as InteractionApi
    const copilot = targetOf('copilot')
    setupLauncher(api, (store, launcher) => {
      launcher.open('copilot', startFlow(api, store, copilot))
    })
    expect(await screen.findByText('Crush cannot sign in to that provider here.')).toBeInTheDocument()
    await act(async () => {
      pending.resolve({ flow_id: 'f1', provider: 'copilot', state: 'waiting', kind: 'device', user_code: 'AB-CD' })
    })
    await vi.waitFor(() => expect(signInCancel).toHaveBeenCalledWith('f1'))
  })

  it('cancels a start whose dialog closed before it had a view', async () => {
    const pending = deferredSignIn()
    const signInStart = vi.fn(() => pending.promise)
    const signInCancel = vi.fn(async () => undefined)
    const listed = new Promise<SignInTarget[]>(() => undefined)
    const api = {
      signInProviders: () => listed,
      signInStart,
      signInCancel,
    } as unknown as InteractionApi
    const copilot = targetOf('copilot')
    const { launcher } = setupLauncher(api, (store, opened) => {
      opened.open('copilot', startFlow(api, store, copilot))
    })
    expect(await screen.findByText('Loading providers…')).toBeInTheDocument()
    tick(600)
    await userEvent.keyboard('{Escape}')
    expect(launcher.get()).toBeNull()
    await act(async () => {
      pending.resolve({ flow_id: 'f1', provider: 'copilot', state: 'waiting', kind: 'device', user_code: 'AB-CD' })
    })
    await vi.waitFor(() => expect(signInCancel).toHaveBeenCalledWith('f1'))
  })

  // Task 12 carry from the Task 11 re-review: an imported Copilot login
  // that answers after the close says so once, and is not cancelled.
  it('says the sign-in finished when an imported flow answers after the close', async () => {
    const pending = deferredSignIn()
    const signInStart = vi.fn(() => pending.promise)
    const signInCancel = vi.fn(async () => undefined)
    const listed = new Promise<SignInTarget[]>(() => undefined)
    const api = {
      signInProviders: () => listed,
      signInStart,
      signInCancel,
    } as unknown as InteractionApi
    const copilot = targetOf('copilot')
    const { launcher, toasts } = setupLauncher(api, (store, opened) => {
      opened.open('copilot', startFlow(api, store, copilot))
    })
    await screen.findByText('Loading providers…')
    tick(600)
    await userEvent.keyboard('{Escape}')
    expect(launcher.get()).toBeNull()
    await act(async () => {
      pending.resolve({
        flow_id: 'f1',
        provider: 'copilot',
        provider_name: 'GitHub Copilot',
        state: 'done',
        kind: 'device',
        user_code: 'AB-CD',
        imported: true,
      })
    })
    await vi.waitFor(() => expect(toasts.get()).toHaveLength(1))
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: signedInText('GitHub Copilot') }])
    expect(signInCancel).not.toHaveBeenCalled()
  })

  it('says nothing when a cancel finds no sign-in running', async () => {
    const pending = deferredSignIn()
    const signInStart = vi.fn(() => pending.promise)
    const signInCancel = vi.fn(async () => {
      throw new HttpError(404, 'no_flow', 'no such sign-in is running')
    })
    const listed = new Promise<SignInTarget[]>(() => undefined)
    const api = {
      signInProviders: () => listed,
      signInStart,
      signInCancel,
    } as unknown as InteractionApi
    const copilot = targetOf('copilot')
    const { launcher, toasts } = setupLauncher(api, (store, opened) => {
      opened.open('copilot', startFlow(api, store, copilot))
    })
    await screen.findByText('Loading providers…')
    tick(600)
    await userEvent.keyboard('{Escape}')
    expect(launcher.get()).toBeNull()
    await act(async () => {
      pending.resolve({ flow_id: 'f1', provider: 'copilot', state: 'waiting', kind: 'device', user_code: 'AB-CD' })
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(signInCancel).toHaveBeenCalledWith('f1')
    expect(toasts.get()).toEqual([])
  })

  it('follows a flow it left saving after the start answered', async () => {
    const pending = deferredSignIn()
    const signInStart = vi.fn(() => pending.promise)
    const signInCancel = vi.fn(async () => undefined)
    const listed = new Promise<SignInTarget[]>(() => undefined)
    const api = {
      signInProviders: () => listed,
      signInStart,
      signInCancel,
    } as unknown as InteractionApi
    const copilot = targetOf('copilot')
    const { launcher, store, toasts } = setupLauncher(api, (store, opened) => {
      opened.open('copilot', startFlow(api, store, copilot))
    })
    await screen.findByText('Loading providers…')
    tick(600)
    await userEvent.keyboard('{Escape}')
    expect(launcher.get()).toBeNull()
    await act(async () => {
      pending.resolve({
        flow_id: 'f1',
        provider: 'copilot',
        provider_name: 'GitHub Copilot',
        state: 'saving',
      })
    })
    await vi.waitFor(() => expect(store.get().signIn).toMatchObject({ flow_id: 'f1', state: 'saving' }))
    act(() =>
      store.applyFrame({
        seq: 1,
        type: 'signin',
        payload: { flow_id: 'f1', provider: 'copilot', provider_name: 'GitHub Copilot', state: 'done' },
      }),
    )
    await vi.waitFor(() => expect(toasts.get()).toHaveLength(1))
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: signedInText('GitHub Copilot') }])
    expect(signInCancel).not.toHaveBeenCalled()
  })
})
