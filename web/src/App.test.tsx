import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import App from './App'
import type { ApiClient } from './api/http'
import type { StreamClient } from './api/stream'
import type { SecurePrompt, SessionRow } from './api/wire'
import { useGateway, type Gateway } from './app/useGateway'
import { createAppStore } from './store/app'
import { memoryStorage } from './app/storage'
import { setMediaQueryMatches } from './test/mediaQueries'

vi.mock('./app/useGateway', () => ({ useGateway: vi.fn() }))

const narrowQuery = '(max-width: 767px)'

const gpgPrompt: SecurePrompt = {
  source: 'pinentry',
  id: 'g1',
  kind: 'passphrase',
  title: 'GPG passphrase',
  message: 'Unlock',
  details: [],
  retry: '',
}

const touchPrompt: SecurePrompt = {
  source: 'ssh',
  id: 't1',
  kind: 'touch',
  title: 'Security key',
  message: 'Confirm user presence for key ED25519-SK',
  details: [],
  retry: '',
}

function gateway(overrides: Partial<Gateway> = {}): Gateway {
  return {
    state: 'ready',
    error: null,
    client: { send: vi.fn(), get: vi.fn() } as unknown as ApiClient,
    stream: {} as StreamClient,
    store: createAppStore(memoryStorage()),
    ...overrides,
  }
}

function sessionRow(overrides: Partial<SessionRow> = {}): SessionRow {
  return {
    id: 's1',
    parent_session_id: '',
    title: 'Port the parser',
    message_count: 0,
    updated_at: 1,
    status: 'idle',
    ...overrides,
  }
}

describe('App', () => {
  beforeEach(() => {
    vi.mocked(useGateway).mockReturnValue(gateway())
  })

  it('shows the preview banner once the tab is ready', () => {
    render(<App />)
    expect(screen.getByText('Preview: the new web UI is incomplete')).toBeInTheDocument()
  })

  it('offers the session sidebar once the tab is ready', () => {
    render(<App />)
    expect(screen.getByRole('navigation', { name: 'Sessions' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New Session' })).toBeInTheDocument()
  })

  it('asks for a session in the conversation slot', () => {
    render(<App />)
    // The conversation is the frame's other child: with no selection it asks
    // for one instead of rendering an empty log.
    expect(screen.getByText('Select a session')).toBeInTheDocument()
  })

  it('shows the connection row while the stream is reconnecting', () => {
    const store = createAppStore(memoryStorage())
    store.setConnection('reconnecting')
    vi.mocked(useGateway).mockReturnValue(gateway({ store }))
    render(<App />)
    // The toaster keeps an empty status region on screen, so the row is found
    // by its sentence, not by its role.
    expect(screen.getByText('Reconnecting…')).toBeInTheDocument()
  })

  it('shows a global gateway error as a toast', () => {
    const store = createAppStore(memoryStorage())
    vi.mocked(useGateway).mockReturnValue(gateway({ store }))
    render(<App />)
    act(() => {
      store.applyFrame({ seq: 1, type: 'web_error', payload: { session_id: '', code: 'x', error: 'Crush is shutting down' } })
    })
    expect(within(screen.getByRole('region', { name: 'Notifications' })).getByRole('alert')).toHaveTextContent(
      'Crush is shutting down',
    )
  })

  it('shows the connecting line while the tab authenticates', () => {
    vi.mocked(useGateway).mockReturnValue(gateway({ state: 'authenticating' }))
    render(<App />)
    expect(screen.getByText(/connecting to crush/i)).toBeInTheDocument()
  })

  it('shows the unauthorized screen without a token', () => {
    vi.mocked(useGateway).mockReturnValue(gateway({ state: 'unauthorized', error: 'This tab has no token.' }))
    render(<App />)
    expect(screen.getByText(/no valid token/i)).toBeInTheDocument()
    expect(screen.getByText('/web')).toBeInTheDocument()
  })

  it('shows the unreachable screen with the reason the gateway gave', () => {
    vi.mocked(useGateway).mockReturnValue(gateway({ state: 'unreachable', error: 'fetch failed' }))
    render(<App />)
    expect(screen.getByText('Crush is not answering')).toBeInTheDocument()
    expect(screen.getByText('fetch failed')).toBeInTheDocument()
    // The launch token is gone from the address bar by now, so the only way
    // back is a fresh link from the terminal.
    expect(screen.getByText('/web')).toBeInTheDocument()
  })

  it('no longer draws the M1 alert row', () => {
    render(<App />)
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()
  })

  // P11: the open session's own error is the log's last row now, not a row
  // of the shell above the conversation.
  it('renders a session error as the end-of-log row', () => {
    const store = createAppStore(memoryStorage())
    store.set({ sessions: [sessionRow()], selectedSessionId: 's1' })
    store.applyFrame({
      seq: 1,
      type: 'web_error',
      payload: { session_id: 's1', code: 'prompt_failed', error: 'The prompt could not run.' },
    })
    vi.mocked(useGateway).mockReturnValue(gateway({ store }))
    render(<App />)
    const log = screen.getByTestId('conversation-log')
    expect(within(log).getByRole('alert')).toHaveTextContent('The prompt could not run.')
    const dismiss = within(log).getByRole('button', { name: 'Dismiss' })
    // One Dismiss for the row, and it is the log's: no shell alert draws a
    // second one above the conversation.
    expect(screen.getAllByRole('button', { name: 'Dismiss' })).toEqual([dismiss])
  })

  it('puts the shell behind an open secure prompt', () => {
    const store = createAppStore(memoryStorage())
    vi.mocked(useGateway).mockReturnValue(gateway({ store }))
    render(<App />)
    act(() => {
      store.applyFrame({ seq: 1, type: 'secure_prompt', payload: { prompts: [gpgPrompt] } })
    })
    expect(screen.getByRole('dialog', { name: 'GPG passphrase' })).toBeInTheDocument()
    expect(screen.getByTestId('app-frame').closest('[data-shell]')).toHaveAttribute('inert')
    // The toasts stay outside the inert shell, so their region keeps
    // speaking while the dialog stands.
    expect(screen.getByRole('region', { name: 'Notifications' }).closest('[inert]')).toBeNull()
  })

  it('gives the focus back to the opener when the dialog closes', async () => {
    const store = createAppStore(memoryStorage())
    vi.mocked(useGateway).mockReturnValue(gateway({ store }))
    render(<App />)
    const opener = screen.getByRole('button', { name: 'New Session' })
    opener.focus()
    expect(document.activeElement).toBe(opener)
    act(() => {
      store.applyFrame({ seq: 1, type: 'secure_prompt', payload: { prompts: [gpgPrompt] } })
    })
    // A button opener leaves the focus free for the field.
    const field = screen.getByLabelText('Passphrase')
    expect(document.activeElement).toBe(field)
    // The terminal answers it: the empty set closes the dialog.
    act(() => {
      store.applyFrame({ seq: 2, type: 'secure_prompt', payload: { prompts: [] } })
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    await vi.waitFor(() => expect(document.activeElement).toBe(opener))
  })

  // Ruling M7: a dialog takes the focus out of the drawer, so the drawer
  // closes rather than keeping a key trap of its own behind it.
  it('closes the mobile drawer when a dialog opens', async () => {
    setMediaQueryMatches(narrowQuery, true)
    const store = createAppStore(memoryStorage())
    vi.mocked(useGateway).mockReturnValue(gateway({ store }))
    render(<App />)
    const frame = screen.getByTestId('app-frame')
    await userEvent.click(screen.getByRole('button', { name: 'Open sidebar' }))
    expect(frame).toHaveAttribute('data-drawer', 'true')
    act(() => {
      store.applyFrame({ seq: 1, type: 'secure_prompt', payload: { prompts: [gpgPrompt] } })
    })
    expect(screen.getByRole('dialog', { name: 'GPG passphrase' })).toBeInTheDocument()
    expect(frame).toHaveAttribute('data-drawer', 'false')
  })

  // A touch frame is unrelated to the passphrase beside it: the half-typed
  // secret stays in its field (Task 9 carry).
  it('keeps a half-typed passphrase when a touch frame arrives', async () => {
    const store = createAppStore(memoryStorage())
    vi.mocked(useGateway).mockReturnValue(gateway({ store }))
    render(<App />)
    act(() => {
      store.applyFrame({ seq: 1, type: 'secure_prompt', payload: { prompts: [gpgPrompt] } })
    })
    const field = screen.getByLabelText('Passphrase') as HTMLInputElement
    await userEvent.type(field, 'half')
    act(() => {
      store.applyFrame({ seq: 2, type: 'secure_prompt', payload: { prompts: [{ ...gpgPrompt }, touchPrompt] } })
    })
    expect(field.value).toBe('half')
    expect(screen.getByRole('region', { name: 'Security key' })).toHaveTextContent(
      'Confirm user presence for key ED25519-SK',
    )
  })
})

// sign-in is the model picker's foot in the door: a dialog over the shell
// that takes a provider key. The clock is mocked so no test sleeps through
// the reflex windows the dialog and its key form keep (Rulings M4, M19).
describe('sign-in', () => {
  let clock = 0
  beforeEach(() => {
    clock = 0
    vi.spyOn(performance, 'now').mockImplementation(() => clock)
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })
  function tick(ms: number): void {
    clock += ms
  }

  // readyStore is the shell's bootstrap: a tab needs a model for the
  // composer to carry its model picker.
  function readyStore() {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap({
      version: 't',
      working_dir: '/w',
      current_session_id: '',
      sessions: [],
      model: {
        id: 'm',
        name: 'Model One',
        provider: 'p',
        context_window: 1,
        agent_ready: true,
        can_reason: false,
        effort_levels: [],
        reasoning_effort: '',
        think: false,
      },
      agent_ready: true,
      permission_mode: 'normal',
      input_mode: 'code',
      plan_ready_session_id: '',
      lsp: {},
      mcp: {},
      agent_runs: [],
    } as unknown as Parameters<typeof store.applyBootstrap>[0])
    return store
  }

  async function openSignIn() {
    await userEvent.click(screen.getByRole('button', { name: /^Model:/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in to a provider…' }))
  }

  it('opens the sign-in dialog from the model picker, over an inert shell', async () => {
    const store = readyStore()
    const get = vi.fn(async (path: string) =>
      path === '/api/auth/providers' ? { providers: [] } : path === '/api/providers' ? { choices: [] } : {},
    )
    vi.mocked(useGateway).mockReturnValue(gateway({ store, client: { get, send: vi.fn() } as unknown as ApiClient }))
    render(<App />)
    await openSignIn()
    expect(screen.getByRole('dialog', { name: 'Sign in to a provider' })).toBeInTheDocument()
    expect(screen.getByTestId('app-frame').closest('[data-shell]')).toHaveAttribute('inert')
  })

  it('signs in and the picker lists the provider it configured', async () => {
    const store = readyStore()
    let signedIn = false
    const providers = () => [
      ...(signedIn
        ? [
            {
              provider: 'anthropic',
              provider_name: 'Anthropic',
              id: 'claude',
              name: 'Claude',
              context_window: 200000,
              can_reason: false,
              effort_levels: [],
              default_effort: '',
            },
          ]
        : []),
    ]
    const get = vi.fn(async (path: string) =>
      path === '/api/auth/providers'
        ? {
            providers: [
              { id: 'anthropic', name: 'Anthropic', configured: signedIn, methods: ['api_key'], oauth_kind: '' },
            ],
          }
        : path === '/api/providers'
          ? { choices: providers() }
          : {},
    )
    const send = vi.fn(async (_method: string, path: string) => {
      if (path === '/api/auth/provider/key') {
        signedIn = true
        return { signed_in: true, model_applied: false, reason: '' }
      }
      return {}
    })
    vi.mocked(useGateway).mockReturnValue(
      gateway({ store, client: { get, send } as unknown as ApiClient }),
    )
    render(<App />)
    const trigger = screen.getByRole('button', { name: /^Model:/ })
    await openSignIn()
    await userEvent.click(await screen.findByRole('button', { name: 'Anthropic' }))
    const field = screen.getByLabelText('API key')
    await userEvent.type(field, 'sk-ant-1')
    tick(600)
    await userEvent.keyboard('{Enter}')
    await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: /^Sign in to/ })).toBeNull())
    // Ruling M15: the key route is asked for the provider's key alone.
    expect(send).toHaveBeenCalledWith(
      'POST',
      '/api/auth/provider/key',
      { provider: 'anthropic', api_key: 'sk-ant-1' },
      expect.anything(),
    )
    const notifications = screen.getByRole('region', { name: 'Notifications' })
    expect(within(notifications).getByText('Signed in to Anthropic.')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('sk-ant-1')
    for (const input of [...document.querySelectorAll('input')]) {
      expect(input.value).not.toContain('sk-ant-1')
    }
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger))
    // The picker reads its choices afresh on every open: the provider the
    // key just configured is there.
    await userEvent.click(trigger)
    expect(await screen.findByRole('group', { name: 'Anthropic' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Claude' })).toBeInTheDocument()
  })

  it('puts a secure prompt over the sign-in dialog, which goes inert under it', async () => {
    const store = readyStore()
    const get = vi.fn(async (path: string) =>
      path === '/api/auth/providers' ? { providers: [] } : path === '/api/providers' ? { choices: [] } : {},
    )
    vi.mocked(useGateway).mockReturnValue(gateway({ store, client: { get, send: vi.fn() } as unknown as ApiClient }))
    render(<App />)
    const trigger = screen.getByRole('button', { name: /^Model:/ })
    await openSignIn()
    const signIn = screen.getByRole('dialog', { name: 'Sign in to a provider' })
    act(() => {
      store.applyFrame({ seq: 1, type: 'secure_prompt', payload: { prompts: [gpgPrompt] } })
    })
    const secure = screen.getByRole('dialog', { name: 'GPG passphrase' })
    const covered = signIn.closest('[inert]')
    expect(covered).not.toBeNull()
    expect(secure.closest('[inert]')).toBeNull()
    // The secure prompt's layer follows the sign-in dialog's, so it paints
    // over it.
    expect(covered instanceof Element ? covered.compareDocumentPosition(secure) : 0).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(document.activeElement).toBe(screen.getByLabelText('Passphrase'))
    act(() => {
      store.applyFrame({ seq: 2, type: 'secure_prompt', payload: { prompts: [] } })
    })
    expect(screen.queryByRole('dialog', { name: 'GPG passphrase' })).toBeNull()
    // Both layers give the focus back: the secure prompt to the sign-in
    // dialog, and the sign-in dialog to the picker button.
    await vi.waitFor(() => expect(document.activeElement).toBe(signIn))
    await userEvent.keyboard('{Escape}')
    expect(screen.getByRole('dialog', { name: 'Sign in to a provider' })).toBeInTheDocument()
    tick(600)
    await userEvent.keyboard('{Escape}')
    await vi.waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Sign in to a provider' })).toBeNull(),
    )
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger))
  })
})
