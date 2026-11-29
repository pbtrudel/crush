import { act, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import App from './App'
import type { ApiClient } from './api/http'
import type { StreamClient } from './api/stream'
import type { SessionRow } from './api/wire'
import { useGateway, type Gateway } from './app/useGateway'
import { createAppStore } from './store/app'
import { memoryStorage } from './app/storage'

vi.mock('./app/useGateway', () => ({ useGateway: vi.fn() }))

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
})
