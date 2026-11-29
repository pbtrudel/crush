import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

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
