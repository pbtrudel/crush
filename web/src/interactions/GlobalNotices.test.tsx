import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { describe, expect, it, vi } from 'vitest'

import type { Bootstrap, SecurePrompt } from '../api/wire'
import { memoryStorage } from '../app/storage'
import { ToastContext, createToasts } from '../app/toasts'
import { createAppStore } from '../store/app'
import GlobalNotices, { awsArrivalText, touchArrivalText } from './GlobalNotices'

const touch: SecurePrompt = {
  source: 'ssh',
  id: 't1',
  kind: 'touch',
  title: 'Security key',
  message: 'Confirm user presence for key ED25519-SK',
  details: [],
  retry: '',
}

// bootstrap carries what a reconnect re-applies: the fields the store
// reads, with a refresh still running as the card to restore.
const bootstrap = {
  version: 'test',
  working_dir: '/repo',
  current_session_id: '',
  sessions: [],
  model: {
    id: 'm',
    name: 'M',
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
  lsp: {},
  mcp: {},
  agent_runs: [],
  permissions: [],
  questions: [],
  secure_prompts: [],
  aws_sso: { command: 'aws sso login --profile dev', url: '' },
} as unknown as Bootstrap

function awsAuth(store: ReturnType<typeof createAppStore>, payload: Record<string, unknown>, seq: number): void {
  store.applyFrame({
    seq,
    type: 'agent_event',
    payload: { type: 'created', payload: { type: 'aws_sso_auth', ...payload } },
  })
}

function awsResult(store: ReturnType<typeof createAppStore>, error: string, seq: number): void {
  store.applyFrame({
    seq,
    type: 'agent_event',
    payload: { type: 'created', payload: { type: 'aws_sso_auth_result', error } },
  })
}

function setup() {
  const store = createAppStore(memoryStorage())
  const toasts = createToasts()
  const view = render(
    <ToastContext.Provider value={toasts}>
      <GlobalNotices store={store} />
    </ToastContext.Provider>,
  )
  return { store, toasts, view }
}

describe('GlobalNotices', () => {
  it('shows a security key touch and says so once', () => {
    const { store, toasts } = setup()
    act(() => store.applyFrame({ seq: 1, type: 'secure_prompt', payload: { prompts: [touch] } }))
    expect(screen.getByRole('region', { name: 'Security key' })).toHaveTextContent(
      'Confirm user presence for key ED25519-SK',
    )
    // The key answers it: there is nothing here to press.
    expect(screen.queryByRole('button')).toBeNull()
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: touchArrivalText }])
    act(() => store.applyFrame({ seq: 2, type: 'secure_prompt', payload: { prompts: [] } }))
    expect(screen.queryByRole('region', { name: 'Security key' })).toBeNull()
  })

  // One touch is one announcement, however many frames replace its object.
  it('announces a touch once per id', () => {
    const { store, toasts } = setup()
    act(() => store.applyFrame({ seq: 1, type: 'secure_prompt', payload: { prompts: [touch] } }))
    expect(toasts.get()).toHaveLength(1)
    act(() => toasts.dismiss(toasts.get()[0].id))
    act(() => store.applyFrame({ seq: 2, type: 'secure_prompt', payload: { prompts: [{ ...touch }] } }))
    expect(toasts.get()).toEqual([])
  })

  // The notice is a region in the conversation column, never a dialog and
  // never a live region of its own.
  it('adds no dialog and no live region', () => {
    const { store, view } = setup()
    act(() => store.applyFrame({ seq: 1, type: 'secure_prompt', payload: { prompts: [touch] } }))
    act(() => awsAuth(store, { aws_sso_command: 'aws sso login' }, 2))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(view.container.querySelector('[aria-live]')).toBeNull()
  })

  // The card and the composer it hands the focus back to. The composer
  // stands first, as it does in the column.
  function renderNotices() {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    render(
      <ToastContext.Provider value={toasts}>
        <div data-composer="" data-concealed="false">
          <div role="textbox" contentEditable="true" aria-label="Message" />
        </div>
        <GlobalNotices store={store} />
      </ToastContext.Provider>,
    )
    const event = (payload: Record<string, unknown>, seq: number) => awsAuth(store, payload, seq)
    return { store, toasts, event }
  }

  it('follows an AWS SSO refresh and links its page', () => {
    const { store, toasts, event } = renderNotices()
    act(() => event({ aws_sso_command: 'aws sso login --profile dev' }, 1))
    const card = screen.getByRole('region', { name: 'Refreshing AWS credentials' })
    expect(card).toHaveTextContent('aws sso login --profile dev')
    expect(card).toHaveTextContent('Waiting for the sign-in address…')
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: awsArrivalText }])
    act(() => event({ aws_sso_url: 'https://device.sso.us-east-1.amazonaws.com/?user_code=ABCD' }, 2))
    const link = screen.getByRole('link', { name: 'Open the AWS sign-in page' })
    expect(link).toHaveAttribute('href', 'https://device.sso.us-east-1.amazonaws.com/?user_code=ABCD')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    // The page is named, not only linked: a reader sees where the link goes.
    expect(card).toHaveTextContent('device.sso.us-east-1.amazonaws.com')
    act(() =>
      store.applyFrame({
        seq: 3,
        type: 'agent_event',
        payload: { type: 'created', payload: { type: 'aws_sso_auth_result', error: '' } },
      }),
    )
    expect(screen.queryByRole('region', { name: 'Refreshing AWS credentials' })).toBeNull()
  })

  it('never links an address that is not a web page', () => {
    const { event } = renderNotices()
    act(() => event({ aws_sso_command: 'aws sso login', aws_sso_url: 'javascript:alert(1)' }, 1))
    expect(screen.queryByRole('link')).toBeNull()
    // It stays text a reader can read, never an address the tab follows.
    expect(screen.getByText('javascript:alert(1)')).toBeInTheDocument()
  })

  // A command is text the card shows: never markup, never a link. The
  // refresh runs in the terminal, not from here.
  it('shows the command as plain text', () => {
    const { event } = renderNotices()
    act(() => event({ aws_sso_command: 'aws sso login <b>&</b> https://example.com/x' }, 1))
    const card = screen.getByRole('region', { name: 'Refreshing AWS credentials' })
    expect(card).toHaveTextContent('aws sso login <b>&</b> https://example.com/x')
    expect(card.querySelector('b')).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
  })

  // The coordinator sends the same refresh command every time and the
  // gateway clears its refresh on the result, so Hide closes the refresh
  // it closed, not the text it carried (Ruling M23).
  it('hides the card for this refresh only', async () => {
    const { store, event } = renderNotices()
    act(() => event({ aws_sso_command: 'aws sso login' }, 1))
    await userEvent.click(screen.getByRole('button', { name: 'Hide' }))
    expect(screen.queryByRole('region', { name: 'Refreshing AWS credentials' })).toBeNull()
    act(() => awsResult(store, '', 2))
    act(() => event({ aws_sso_command: 'aws sso login' }, 3))
    expect(screen.getByRole('region', { name: 'Refreshing AWS credentials' })).toBeInTheDocument()
  })

  // A second refresh is new news even though its command is the same one,
  // and the toast stack's dedup of a repeated line is not the count.
  it('announces each refresh, even with the same command', () => {
    const { store, toasts, event } = renderNotices()
    const push = vi.spyOn(toasts, 'push')
    act(() => event({ aws_sso_command: 'aws sso login' }, 1))
    act(() => awsResult(store, '', 2))
    act(() => event({ aws_sso_command: 'aws sso login' }, 3))
    const arrivals = push.mock.calls.filter(([tone, text]) => tone === 'info' && text === awsArrivalText)
    expect(arrivals).toHaveLength(2)
  })

  // The Hide button goes with the card: the focus it held must not fall to
  // the body, so the editor takes it back.
  it('hands the focus to the editor when Hide takes the button away', async () => {
    const { event } = renderNotices()
    act(() => event({ aws_sso_command: 'aws sso login' }, 1))
    const hide = screen.getByRole('button', { name: 'Hide' })
    hide.focus()
    expect(document.activeElement).toBe(hide)
    await userEvent.keyboard('{Enter}')
    expect(screen.queryByRole('region', { name: 'Refreshing AWS credentials' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Message' }))
  })

  // A result can take the card away while its link holds the focus: the
  // focus goes back to the composer, not to the body (Ruling M6).
  it('hands the focus to the editor when the result takes the card away', () => {
    const { store, event } = renderNotices()
    act(() =>
      event({ aws_sso_command: 'aws sso login', aws_sso_url: 'https://device.sso.example/?code=AB' }, 1),
    )
    const link = screen.getByRole('link', { name: 'Open the AWS sign-in page' })
    link.focus()
    expect(document.activeElement).toBe(link)
    act(() => awsResult(store, '', 2))
    expect(screen.queryByRole('region', { name: 'Refreshing AWS credentials' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Message' }))
  })

  // StrictMode runs every effect twice: the announcement is once, not the
  // toast stack's dedup of the repeated line.
  it('announces a refresh once when StrictMode mounts it twice', () => {
    const store = createAppStore(memoryStorage())
    act(() => awsAuth(store, { aws_sso_command: 'aws sso login' }, 1))
    const toasts = createToasts()
    const push = vi.spyOn(toasts, 'push')
    render(
      <StrictMode>
        <ToastContext.Provider value={toasts}>
          <GlobalNotices store={store} />
        </ToastContext.Provider>
      </StrictMode>,
    )
    expect(push.mock.calls).toEqual([['info', awsArrivalText]])
  })

  // A reload restores the card from the bootstrap. A bootstrap applied
  // again while the gateway still holds the refresh is the same refresh
  // and repeats no news; one that brings a refresh back after the result
  // cleared it is a refresh this tab never saw, and it is announced
  // (Ruling M23).
  it('restores the card from a bootstrap and announces a new refresh', () => {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    store.applyBootstrap(bootstrap)
    render(
      <ToastContext.Provider value={toasts}>
        <GlobalNotices store={store} />
      </ToastContext.Provider>,
    )
    expect(screen.getByRole('region', { name: 'Refreshing AWS credentials' })).toHaveTextContent(
      'aws sso login --profile dev',
    )
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: awsArrivalText }])
    const push = vi.spyOn(toasts, 'push')
    const arrivals = () =>
      push.mock.calls.filter(([tone, text]) => tone === 'info' && text === awsArrivalText)
    act(() => store.applyBootstrap(bootstrap))
    expect(toasts.get()).toHaveLength(1)
    expect(arrivals()).toHaveLength(0)
    act(() => awsResult(store, '', 2))
    act(() => store.applyBootstrap(bootstrap))
    expect(screen.getByRole('region', { name: 'Refreshing AWS credentials' })).toBeInTheDocument()
    expect(arrivals()).toHaveLength(1)
  })

  // A card that stands while an approval conceals the composer hands the
  // focus to the conversation instead: the hidden editor cannot take it.
  it('hands the focus to the conversation when the composer is concealed', async () => {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    render(
      <ToastContext.Provider value={toasts}>
        <div data-composer="" data-concealed="true">
          <div role="textbox" contentEditable="true" aria-label="Message" />
        </div>
        <div role="log" aria-label="Conversation log" tabIndex={-1} />
        <GlobalNotices store={store} />
      </ToastContext.Provider>,
    )
    act(() => awsAuth(store, { aws_sso_command: 'aws sso login' }, 1))
    await userEvent.click(screen.getByRole('button', { name: 'Hide' }))
    expect(screen.queryByRole('region', { name: 'Refreshing AWS credentials' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('log', { name: 'Conversation log' }))
  })
})
