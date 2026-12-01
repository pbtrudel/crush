import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ApiClient } from '../api/http'
import { HttpError } from '../api/http'
import { bootstrapSchema, type ParsedFrame, type SessionRow as SessionRowData } from '../api/wire'
import { memoryStorage } from '../app/storage'
import { ToastContext, createToasts } from '../app/toasts'
import { extrasMarker } from '../composer/editor/extras'
import { createPending } from '../composer/pending'
import { pressKey, typeText } from '../composer/testing'
import { createAppStore, emptySessionData, type AppState, type SessionData, type WireMessage } from '../store/app'
import { stubLayout } from '../test/layout'
import ConversationContainer, { holdRetryUntilSettled, retryHoldMs } from './ConversationContainer'

// jsdom reports a zero-height log, and the virtualizer renders no row in
// an empty viewport. The stub gives it one, so every row is in view.
let restore: () => void = () => undefined

beforeEach(() => {
  restore = stubLayout({ viewport: 600, row: 60 })
})

afterEach(() => {
  restore()
})

function row(overrides: Partial<SessionRowData> = {}): SessionRowData {
  return {
    id: 's1',
    parent_session_id: '',
    title: 'Port the parser',
    message_count: 2,
    updated_at: 10,
    status: 'idle',
    ...overrides,
  }
}

function message(id: string, value: string, role = 'assistant', sessionID = 's1'): WireMessage {
  return {
    id,
    role,
    session_id: sessionID,
    parts: [{ type: 'text', data: { text: value } }],
    created_at: 1,
    updated_at: 2,
  }
}

function data(messages: WireMessage[], hasMore = false, snapshotSeq = 0): SessionData {
  return { ...emptySessionData, messages, hasMore, snapshotSeq }
}

const bootstrap = bootstrapSchema.parse({
  version: '0.1',
  working_dir: '/home/me/src/crush',
  branch: 'main',
  current_session_id: 's1',
  sessions: [row()],
  model: { id: 'm1', name: 'Model', provider: 'fake', context_window: 1, agent_ready: true },
  agent_ready: true,
  config_stale: false,
  permission_mode: 'ask',
  input_mode: 'code',
  lsp: {},
  mcp: {},
  agent_runs: [],
})

function snapshotFrame(sessionID: string, messages: WireMessage[], hasMore = true): ParsedFrame {
  return {
    seq: 1,
    type: 'session_snapshot',
    sessionId: sessionID,
    payload: { session_id: sessionID, messages, has_more: hasMore, busy: false, queued: [], files: [] },
  }
}

function createdFrame(next: WireMessage): ParsedFrame {
  return { seq: 2, type: 'message', sessionId: next.session_id, payload: { type: 'created', payload: next } }
}

type Get = (path: string) => Promise<unknown>

function setup(seed: Partial<AppState>, get: Get = async () => ({ messages: [], has_more: false })) {
  const store = createAppStore(memoryStorage())
  store.set(seed)
  const client = { get: vi.fn(get) } as unknown as ApiClient
  const view = render(
    <ConversationContainer client={client} store={store} storage={memoryStorage()} />,
  )
  return { store, client, view }
}

// retrySetup opens s1 with one user prompt, and by default the session's
// own prompt_failed error, so the end-of-turn rows are on screen. The
// client records the routes the retry and the composer drive.
interface RetrySetup {
  messages?: WireMessage[]
  storage?: Storage
  get?: (path: string) => Promise<unknown>
  sendForm?: (path: string, form: FormData) => Promise<unknown>
  send?: (method: string, path: string, body?: unknown) => Promise<unknown>
  error?: boolean
}

// triggerAnswers is what the / menu's gateway sources read in these tests:
// empty groups, so the Crush actions are the only entries.
async function triggerAnswers(path: string): Promise<unknown> {
  if (path === '/api/commands') {
    return { commands: [] }
  }
  if (path === '/api/mcp/prompts') {
    return { prompts: [] }
  }
  if (path === '/api/skills') {
    return { skills: [] }
  }
  if (path.startsWith('/api/complete/files')) {
    return { files: [] }
  }
  return {}
}

function retrySetup({
  messages = [message('u1', 'Port the parser', 'user')],
  storage = memoryStorage(),
  get = triggerAnswers,
  sendForm = async () => ({ accepted: true }),
  send = async () => undefined,
  error = true,
}: RetrySetup = {}) {
  const getMock = vi.fn(get)
  const sendFormMock = vi.fn(sendForm)
  const sendMock = vi.fn(send)
  const client = { get: getMock, send: sendMock, sendForm: sendFormMock } as unknown as ApiClient
  const store = createAppStore(memoryStorage())
  store.applyBootstrap(bootstrap)
  act(() => store.selectSession('s1'))
  store.applyFrame(snapshotFrame('s1', messages))
  if (error) {
    store.applyFrame({
      seq: 9,
      type: 'web_error',
      payload: { session_id: 's1', code: 'prompt_failed', error: 'The prompt could not run.' },
    })
  }
  const toasts = createToasts()
  const view = render(
    <ToastContext.Provider value={toasts}>
      <ConversationContainer client={client} store={store} storage={storage} />
    </ToastContext.Provider>,
  )
  return { client, store, toasts, get: getMock, sendForm: sendFormMock, send: sendMock, view }
}

// compose waits for the composer's lazy key binding and answers its
// textbox.
async function composerBox(): Promise<HTMLElement> {
  const textbox = screen.getByRole('textbox', { name: 'Message' })
  await waitFor(() => expect(textbox).toHaveAttribute('data-extras', extrasMarker))
  return textbox
}

// runActionWithArgument picks the / menu action matching query, types its
// argument after the chip and dispatches it.
async function runActionWithArgument(
  textbox: HTMLElement,
  query: string,
  argument: string,
): Promise<void> {
  typeText(textbox, query)
  const list = await screen.findByRole('listbox', { name: 'Commands' })
  await within(list).findAllByRole('option')
  pressKey(textbox, 'Enter')
  await waitFor(() => expect(screen.queryByRole('listbox', { name: 'Commands' })).toBeNull())
  typeText(textbox, argument)
  pressKey(textbox, 'Enter')
}

// canceledTurn is a user prompt then the assistant turn it started, which
// the person stopped.
function canceledTurn(): WireMessage[] {
  return [
    message('u1', 'Port the parser', 'user'),
    {
      ...message('m2', 'half'),
      parts: [
        { type: 'text', data: { text: 'half' } },
        { type: 'finish', data: { reason: 'canceled', time: 2 } },
      ],
    },
  ]
}

// gated holds the answer of one route until the test releases it.
function gated(): { promise: Promise<void>; release: () => void } {
  let release: () => void = () => undefined
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

// articles is the log's message list in the order it renders. The copy
// action belongs to the message's frame, not to the text it draws, so its
// caption is taken out before the text is read.
function articles(): string[] {
  return screen.getAllByRole('article').map((element) => {
    const copy = element.cloneNode(true) as HTMLElement
    for (const node of copy.querySelectorAll('button[aria-label="Copy message"], [data-working]')) {
      node.remove()
    }
    return copy.textContent ?? ''
  })
}

describe('ConversationContainer', () => {
  it("renders the selected session's title and messages", () => {
    setup({
      sessions: [row()],
      selectedSessionId: 's1',
      sessionData: { s1: data([message('m1', 'hello', 'user'), message('m2', 'hi there')]) },
    })
    expect(screen.getByRole('heading', { name: 'Port the parser' })).toBeInTheDocument()
    expect(articles()).toEqual(['hello', 'hi there'])
  })

  it('asks the gateway for the page before the oldest message on screen', async () => {
    const { client } = setup(
      { sessions: [row()], selectedSessionId: 's1', sessionData: { s1: data([message('m2', 'hi there')], true) } },
      async (path) => {
        if (path === '/api/sessions/s1/messages?before=m2&limit=100') {
          return { messages: [message('m1', 'hello', 'user')], has_more: false }
        }
        throw new Error(`unexpected request ${path}`)
      },
    )
    await userEvent.click(screen.getByRole('button', { name: 'Load older messages' }))
    expect(await screen.findByText('hello')).toBeInTheDocument()
    expect(client.get).toHaveBeenCalledWith('/api/sessions/s1/messages?before=m2&limit=100')
    expect(articles()).toEqual(['hello', 'hi there'])
    // The page said the history starts there, so the control goes.
    expect(screen.queryByRole('button', { name: 'Load older messages' })).toBeNull()
  })

  it('pages further back from the oldest message it just loaded', async () => {
    const { client } = setup(
      { sessions: [row()], selectedSessionId: 's1', sessionData: { s1: data([message('m2', 'hi there')], true) } },
      async (path) => {
        if (path.endsWith('before=m2&limit=100')) {
          return { messages: [message('m1', 'hello', 'user')], has_more: true }
        }
        if (path.endsWith('before=m1&limit=100')) {
          return { messages: [message('m0', 'first words', 'user')], has_more: false }
        }
        throw new Error(`unexpected request ${path}`)
      },
    )
    await userEvent.click(screen.getByRole('button', { name: 'Load older messages' }))
    await screen.findByText('hello')
    await userEvent.click(screen.getByRole('button', { name: 'Load older messages' }))
    await screen.findByText('first words')
    expect(client.get).toHaveBeenLastCalledWith('/api/sessions/s1/messages?before=m1&limit=100')
    expect(articles()).toEqual(['first words', 'hello', 'hi there'])
  })

  it('does not show a message twice when a page overlaps the snapshot', async () => {
    setup(
      {
        sessions: [row()],
        selectedSessionId: 's1',
        sessionData: { s1: data([message('m1', 'hello', 'user'), message('m2', 'hi there')], true) },
      },
      async () => ({ messages: [message('m1', 'hello', 'user'), message('m2', 'hi there')], has_more: false }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Load older messages' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Loading…' })).toBeNull())
    expect(articles()).toEqual(['hello', 'hi there'])
  })

  it('hides the control when the snapshot is the whole history', () => {
    setup({ sessions: [row()], selectedSessionId: 's1', sessionData: { s1: data([message('m1', 'hello', 'user')]) } })
    expect(screen.queryByRole('button', { name: 'Load older messages' })).toBeNull()
  })

  it('disables the control while a page is in flight', async () => {
    let answer: ((page: unknown) => void) | undefined
    setup(
      { sessions: [row()], selectedSessionId: 's1', sessionData: { s1: data([message('m2', 'hi there')], true) } },
      () => new Promise((resolve) => (answer = resolve)),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Load older messages' }))
    expect(screen.getByRole('button', { name: 'Loading…' })).toBeDisabled()
    await act(async () => {
      answer?.({ messages: [message('m1', 'hello', 'user')], has_more: true })
    })
    expect(await screen.findByRole('button', { name: 'Load older messages' })).toBeEnabled()
  })

  it('shows the reason a page failed and keeps what is on screen', async () => {
    setup(
      { sessions: [row()], selectedSessionId: 's1', sessionData: { s1: data([message('m2', 'hi there')], true) } },
      async () => {
        throw new HttpError(404, 'unknown_message', 'the session has no such message')
      },
    )
    await userEvent.click(screen.getByRole('button', { name: 'Load older messages' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('the session has no such message')
    expect(articles()).toEqual(['hi there'])
    expect(screen.getByRole('button', { name: 'Load older messages' })).toBeEnabled()
  })

  it('drops the loaded pages when a snapshot arrives for the session', async () => {
    const { store } = setup(
      { sessions: [row()], selectedSessionId: 's1', sessionData: { s1: data([message('m2', 'hi there')], true) } },
      async () => ({ messages: [message('m1', 'hello', 'user')], has_more: true }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Load older messages' }))
    await screen.findByText('hello')
    act(() => {
      store.applyFrame(snapshotFrame('s1', [message('m2', 'hi there'), message('m3', 'later')]))
    })
    await waitFor(() => expect(screen.queryByText('hello')).toBeNull())
    expect(articles()).toEqual(['hi there', 'later'])
    expect(screen.getByRole('button', { name: 'Load older messages' })).toBeInTheDocument()
  })

  // The header's usage is the session row's tokens and cost against the
  // window of the model the bootstrap carries.
  it('reads the usage from the session row and the model window', () => {
    const { store } = setup({
      bootstrap: { ...bootstrap, model: { ...bootstrap.model, context_window: 200000 } },
      sessions: [row({ prompt_tokens: 42000, completion_tokens: 1800, cost: 0.1234 })],
      selectedSessionId: 's1',
      sessionData: { s1: data([message('m2', 'hi there')]) },
    })
    const summary = screen.getByTestId('usage-summary')
    expect(summary).toHaveTextContent('43.8K tokens')
    expect(summary).toHaveTextContent('22% of 200K')
    expect(summary).toHaveTextContent('$0.12')

    // A usage write arrives as the session row again, and the header follows.
    act(() => {
      store.applyFrame({
        seq: 3,
        type: 'session',
        payload: { type: 'updated', payload: row({ prompt_tokens: 1000, completion_tokens: 0, cost: 0.5 }) },
      })
    })
    expect(screen.getByTestId('usage-summary')).toHaveTextContent('$0.50')
  })

  it('drops the loaded pages when a resync replaces the bootstrap', async () => {
    const { store } = setup(
      { sessions: [row()], selectedSessionId: 's1', sessionData: { s1: data([message('m2', 'hi there')], true) } },
      async () => ({ messages: [message('m1', 'hello', 'user')], has_more: true }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Load older messages' }))
    await screen.findByText('hello')
    act(() => {
      store.applyBootstrap(bootstrap)
    })
    await waitFor(() => expect(screen.queryByText('hello')).toBeNull())
    expect(articles()).toEqual(['hi there'])
    expect(screen.getByRole('button', { name: 'Load older messages' })).toBeInTheDocument()
  })

  it('drops the loaded pages when the snapshot counter moves for the same messages', async () => {
    // A resubscribe can answer the very same page: the message list is
    // identical, so only the snapshot counter says the history was rebuilt.
    const { store } = setup(
      { sessions: [row()], selectedSessionId: 's1', sessionData: { s1: data([message('m2', 'hi there')], true) } },
      async () => ({ messages: [message('m1', 'hello', 'user')], has_more: true }),
    )
    const frame = snapshotFrame('s1', [message('m2', 'hi there')])
    act(() => {
      store.applyFrame(frame)
    })
    await userEvent.click(screen.getByRole('button', { name: 'Load older messages' }))
    await screen.findByText('hello')
    act(() => {
      store.applyFrame(frame)
    })
    await waitFor(() => expect(screen.queryByText('hello')).toBeNull())
    expect(articles()).toEqual(['hi there'])
  })

  it('keeps the loaded pages when a live message frame arrives', async () => {
    const { store } = setup(
      { sessions: [row()], selectedSessionId: 's1', sessionData: { s1: data([message('m2', 'hi there')], true) } },
      async () => ({ messages: [message('m1', 'hello', 'user')], has_more: true }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Load older messages' }))
    await screen.findByText('hello')
    act(() => {
      store.applyFrame(createdFrame(message('m3', 'later')))
    })
    expect(articles()).toEqual(['hello', 'hi there', 'later'])
  })

  it('brings an idle session the tab stops following back without its pages', async () => {
    const { store } = setup(
      {
        sessions: [row(), row({ id: 's2', title: 'Other session' })],
        selectedSessionId: 's1',
        sessionData: { s1: data([message('m2', 'hi there')], true), s2: data([message('m4', 'elsewhere', 'user', 's2')]) },
      },
      async () => ({ messages: [message('m1', 'hello', 'user')], has_more: true }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Load older messages' }))
    await screen.findByText('hello')
    // The store keeps a session's pages in its entry, so what drops them is
    // the app releasing the session it unsubscribes, not the selection
    // itself: useGateway does both when the selection moves.
    act(() => {
      store.selectSession('s2')
      store.releaseSession('s1')
    })
    expect(await screen.findByText('elsewhere')).toBeInTheDocument()
    expect(screen.queryByText('hello')).toBeNull()
    act(() => {
      store.selectSession('s1')
      // The resubscribe answers a fresh snapshot, which is what puts the
      // session's messages back without the page that was loaded.
      store.applyFrame(snapshotFrame('s1', [message('m2', 'hi there')]))
    })
    expect(await screen.findByText('hi there')).toBeInTheDocument()
    expect(screen.queryByText('hello')).toBeNull()
    expect(screen.getByRole('button', { name: 'Load older messages' })).toBeInTheDocument()
  })

  it('drops a page that answers after the selection changed', async () => {
    let answer: ((page: unknown) => void) | undefined
    const { store } = setup(
      {
        sessions: [row(), row({ id: 's2', title: 'Other session' })],
        selectedSessionId: 's1',
        sessionData: { s1: data([message('m2', 'hi there')], true), s2: data([message('m4', 'elsewhere', 'user', 's2')]) },
      },
      () => new Promise((resolve) => (answer = resolve)),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Load older messages' }))
    act(() => {
      store.selectSession('s2')
    })
    await act(async () => {
      answer?.({ messages: [message('m1', 'hello', 'user')], has_more: false })
    })
    expect(screen.queryByText('hello')).toBeNull()
    expect(articles()).toEqual(['elsewhere'])
  })

  it('shows a live edit to a message from a loaded older page', async () => {
    const page = { messages: [message('m0', 'first words')], has_more: false }
    const { store } = setup(
      { selectedSessionId: 's1', sessions: [row()], sessionData: { s1: data([message('m1', 'hello')], true) } },
      async () => page,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Load older messages' }))
    await screen.findByText('first words')
    act(() =>
      store.applyFrame({
        seq: 9,
        type: 'message',
        sessionId: 's1',
        payload: { type: 'updated', payload: message('m0', 'first words, edited') },
      }),
    )
    expect(screen.getByText('first words, edited')).toBeInTheDocument()
    expect(articles()).toHaveLength(2)
  })

  it('drops a page that answers after a resync, before the new snapshot', async () => {
    let answer: (value: unknown) => void = () => undefined
    const { store } = setup(
      { selectedSessionId: 's1', sessions: [row()], sessionData: { s1: data([message('m1', 'hello')], true) } },
      () => new Promise((resolve) => (answer = resolve)),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Load older messages' }))
    act(() => store.applyBootstrap(bootstrap))
    await act(async () => answer({ messages: [message('m0', 'stale page')], has_more: false }))
    expect(screen.queryByText('stale page')).toBeNull()
  })

  it('keeps the pages of a session that stays subscribed across a selection change', async () => {
    const { store } = setup(
      {
        // A running session stays subscribed, so the app releases nothing
        // when the selection moves: its entry, pages and all, is kept.
        sessions: [row({ status: 'running' }), row({ id: 's2', title: 'Other session' })],
        selectedSessionId: 's1',
        sessionData: { s1: data([message('m2', 'hi there')], true), s2: data([message('m4', 'elsewhere', 'user', 's2')]) },
      },
      async () => ({ messages: [message('m1', 'hello', 'user')], has_more: true }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Load older messages' }))
    await screen.findByText('hello')
    act(() => {
      store.selectSession('s2')
    })
    expect(await screen.findByText('elsewhere')).toBeInTheDocument()
    expect(screen.queryByText('hello')).toBeNull()
    act(() =>
      store.applyFrame({
        seq: 9,
        type: 'message',
        sessionId: 's1',
        payload: { type: 'updated', payload: message('m1', 'hello, edited', 'user') },
      }),
    )
    act(() => {
      store.selectSession('s1')
    })
    expect(await screen.findByText('hi there')).toBeInTheDocument()
    // The page is still there, with the edit that arrived while it was off
    // screen written into it.
    expect(screen.getByText('hello, edited')).toBeInTheDocument()
    expect(articles()).toEqual(['hello, edited', 'hi there'])
  })

  it('drops a page that answers after the app released and reopened the session', async () => {
    let answer: (value: unknown) => void = () => undefined
    const { store } = setup(
      { selectedSessionId: 's1', sessions: [row(), row({ id: 's2', title: 'Other session' })], sessionData: {} },
      () => new Promise((resolve) => (answer = resolve)),
    )
    // The store opens the entry, so the generation the page is asked under
    // is one the store itself handed out.
    act(() => store.applyFrame(snapshotFrame('s1', [message('m1', 'hello')])))
    await userEvent.click(screen.getByRole('button', { name: 'Load older messages' }))
    act(() => {
      // useGateway unsubscribes the session the selection left and releases
      // it, then the resubscribe opens a new entry for the same session.
      store.selectSession('s2')
      store.releaseSession('s1')
      store.applyFrame(snapshotFrame('s1', [message('m1', 'hello')]))
      store.selectSession('s1')
    })
    await act(async () => answer({ messages: [message('m0', 'stale page')], has_more: false }))
    expect(screen.queryByText('stale page')).toBeNull()
    expect(store.get().sessionData.s1.older).toEqual([])
  })

  it('renders the pane for a session the list does not carry yet', () => {
    setup({ sessions: [], selectedSessionId: 's9', sessionData: {} })
    expect(screen.getByRole('region', { name: 'Conversation' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Untitled session' })).toBeInTheDocument()
    expect(screen.queryByText('Select a session')).toBeNull()
    expect(screen.queryAllByRole('article')).toHaveLength(0)
  })

  it('shows the open session error at the end of the log and retries the last prompt', async () => {
    const { store, sendForm } = retrySetup()
    const log = screen.getByTestId('conversation-log')
    expect(within(log).getByRole('alert')).toHaveTextContent('The prompt could not run.')
    await userEvent.click(screen.getByRole('button', { name: 'Retry the last prompt' }))
    const [path, form] = sendForm.mock.calls[0]
    expect(path).toBe('/api/sessions/s1/prompt')
    expect(form.get('prompt')).toBe('Port the parser')
    // Retry resends text only: no attachment and no mention rides along.
    expect(form.getAll('attachments')).toEqual([])
    expect(form.getAll('mentions')).toEqual([])
    await waitFor(() => expect(store.get().error).toBeNull())
    expect(within(log).queryByRole('alert')).toBeNull()
  })

  it('retries the prompt the composer last sent for the session', async () => {
    const { sendForm } = retrySetup()
    const textbox = await composerBox()
    typeText(textbox, 'Try the other parser')
    pressKey(textbox, 'Enter')
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(textbox).toHaveTextContent(''))
    await userEvent.click(screen.getByRole('button', { name: 'Retry the last prompt' }))
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(2))
    expect(sendForm.mock.calls[1][1].get('prompt')).toBe('Try the other parser')
  })

  // The last sent prompt belongs to the session it went to: a send in one
  // session is not offered to the next one's retry.
  it('retries the session’s own prompt after a switch', async () => {
    const { store, sendForm } = retrySetup()
    const textbox = await composerBox()
    typeText(textbox, 'For the first session')
    pressKey(textbox, 'Enter')
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(1))
    act(() => store.set({ sessions: [...store.get().sessions, row({ id: 's2', title: 'Other session' })] }))
    act(() => store.selectSession('s2'))
    store.applyFrame(snapshotFrame('s2', [message('u9', 'Other work', 'user', 's2')]))
    store.applyFrame({
      seq: 10,
      type: 'web_error',
      payload: { session_id: 's2', code: 'prompt_failed', error: 'The prompt could not run.' },
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Retry the last prompt' }))
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(2))
    expect(sendForm.mock.calls[1][0]).toBe('/api/sessions/s2/prompt')
    expect(sendForm.mock.calls[1][1].get('prompt')).toBe('Other work')
  })

  it('retries once when Retry is clicked twice', async () => {
    const gate = gated()
    const { store, sendForm } = retrySetup({
      sendForm: async () => {
        await gate.promise
        return { accepted: true }
      },
    })
    const retry = screen.getByRole('button', { name: 'Retry the last prompt' })
    await userEvent.click(retry)
    await userEvent.click(retry)
    expect(sendForm).toHaveBeenCalledTimes(1)
    await act(async () => {
      gate.release()
      await gate.promise
    })
    await waitFor(() => expect(store.get().error).toBeNull())
  })

  // Task 11/12 guard: a prompt from the composer owns the session until it
  // settles, so a Retry click meanwhile sends nothing.
  it('refuses a retry while a prompt from the composer is in flight', async () => {
    const gate = gated()
    const { sendForm } = retrySetup({
      sendForm: async () => {
        await gate.promise
        return { accepted: true }
      },
    })
    const textbox = await composerBox()
    typeText(textbox, 'One at a time')
    pressKey(textbox, 'Enter')
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(1))
    await userEvent.click(screen.getByRole('button', { name: 'Retry the last prompt' }))
    expect(sendForm).toHaveBeenCalledTimes(1)
    await act(async () => {
      gate.release()
      await gate.promise
    })
  })

  // The same guard covers a picked command or action, which never sends a
  // prompt of its own.
  it('refuses a retry while a command run is in flight', async () => {
    const gate = gated()
    const { sendForm, send } = retrySetup({
      storage: memoryStorage({
        'crush.drafts': JSON.stringify({
          s1: [{ kind: 'command', id: 'note', label: '/note' }, { kind: 'text', text: 'buy milk' }],
        }),
      }),
      send: async () => {
        await gate.promise
      },
    })
    const textbox = await composerBox()
    pressKey(textbox, 'Enter')
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    await userEvent.click(screen.getByRole('button', { name: 'Retry the last prompt' }))
    expect(sendForm).not.toHaveBeenCalled()
    await act(async () => {
      gate.release()
      await gate.promise
    })
  })

  it('keeps the error row and toasts the reason when its retry fails', async () => {
    const { toasts, sendForm } = retrySetup({
      sendForm: async () => {
        throw new HttpError(503, 'agent_starting', 'Crush is still starting')
      },
    })
    await userEvent.click(screen.getByRole('button', { name: 'Retry the last prompt' }))
    await waitFor(() => expect(toasts.get()).toHaveLength(1))
    expect(toasts.get()[0]).toMatchObject({ tone: 'error', text: 'Crush is still starting' })
    expect(sendForm).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('alert')).toHaveTextContent('The prompt could not run.')
    expect(screen.getByRole('button', { name: 'Retry the last prompt' })).toBeInTheDocument()
  })

  it('keeps the retry row and toasts the reason when the retry fails', async () => {
    const { toasts, sendForm } = retrySetup({
      messages: canceledTurn(),
      error: false,
      sendForm: async () => {
        throw new HttpError(503, 'agent_starting', 'Crush is still starting')
      },
    })
    await userEvent.click(screen.getByRole('button', { name: 'Retry the last prompt' }))
    await waitFor(() => expect(toasts.get()).toHaveLength(1))
    expect(toasts.get()[0]).toMatchObject({ tone: 'error', text: 'Crush is still starting' })
    expect(sendForm).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Retry the last prompt' })).toBeInTheDocument()
  })

  it('leaves the person’s draft alone when it retries', async () => {
    const { sendForm } = retrySetup()
    const textbox = await composerBox()
    typeText(textbox, 'my own words')
    await userEvent.click(screen.getByRole('button', { name: 'Retry the last prompt' }))
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(1))
    expect(textbox).toHaveTextContent('my own words')
  })

  it('forgets the last sent prompt when a command run starts', async () => {
    const { send, sendForm } = retrySetup({ messages: [] })
    const textbox = await composerBox()
    typeText(textbox, 'Prompt A')
    pressKey(textbox, 'Enter')
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(textbox).toHaveTextContent(''))
    // Until the run starts, the browser's text is the session's last
    // prompt.
    expect(screen.getByRole('button', { name: 'Retry the last prompt' })).toBeInTheDocument()
    typeText(textbox, '/comp')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    await within(list).findAllByRole('option')
    pressKey(textbox, 'Enter')
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    // A command is a prompt the gateway runs too: the tab's text is no
    // longer the last prompt, and no user message is left to retry.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry the last prompt' })).toBeNull())
  })

  it('retries a newer prompt from the terminal over the last sent one', async () => {
    const { store, sendForm } = retrySetup()
    const textbox = await composerBox()
    typeText(textbox, 'Sent from the browser')
    pressKey(textbox, 'Enter')
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(textbox).toHaveTextContent(''))
    act(() => {
      store.applyFrame(createdFrame(message('u2', 'Typed in the terminal', 'user')))
    })
    await userEvent.click(screen.getByRole('button', { name: 'Retry the last prompt' }))
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(2))
    expect(sendForm.mock.calls[1][1].get('prompt')).toBe('Typed in the terminal')
  })

  it('does not retry an already-answered prompt after a turn-starting run', async () => {
    const { store, send, sendForm } = retrySetup()
    const textbox = await composerBox()
    typeText(textbox, 'Prompt A')
    pressKey(textbox, 'Enter')
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(textbox).toHaveTextContent(''))
    typeText(textbox, '/comp')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    await within(list).findAllByRole('option')
    pressKey(textbox, 'Enter')
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    // The run starts a turn and knows only where the log stood: it does
    // not fall back to the last user prompt, which the first send already
    // answered.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry the last prompt' })).toBeNull())
    // A prompt newer than the run's start is the one to offer.
    act(() => {
      store.applyFrame(createdFrame(message('u2', 'A newer terminal prompt', 'user')))
    })
    await userEvent.click(screen.getByRole('button', { name: 'Retry the last prompt' }))
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(2))
    expect(sendForm.mock.calls[1][1].get('prompt')).toBe('A newer terminal prompt')
  })

  it('keeps the last sent prompt when a no-turn action starts', async () => {
    const { send, sendForm } = retrySetup({
      messages: [],
      send: async (_method: string, path: string) =>
        path.endsWith('/export') ? { path: '/repo/session.md' } : undefined,
    })
    const textbox = await composerBox()
    typeText(textbox, 'Prompt A')
    pressKey(textbox, 'Enter')
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(textbox).toHaveTextContent(''))
    typeText(textbox, '/exp')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    await within(list).findAllByRole('option')
    pressKey(textbox, 'Enter')
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    // /export does not start a turn: the prompt that failed is still the
    // one to retry.
    await userEvent.click(screen.getByRole('button', { name: 'Retry the last prompt' }))
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(2))
    expect(sendForm.mock.calls[1][1].get('prompt')).toBe('Prompt A')
  })

  it('keeps the last sent prompt when a goal only reports its status', async () => {
    const { send, sendForm } = retrySetup({ send: async () => ({ reply: 'No goal set' }) })
    const textbox = await composerBox()
    typeText(textbox, 'Prompt A')
    pressKey(textbox, 'Enter')
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(textbox).toHaveTextContent(''))
    await runActionWithArgument(textbox, '/goa', 'status')
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    // /goal status only reports: it starts no turn, so the failed prompt
    // is still the one to retry.
    await userEvent.click(screen.getByRole('button', { name: 'Retry the last prompt' }))
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(2))
    expect(sendForm.mock.calls[1][1].get('prompt')).toBe('Prompt A')
  })

  it('keeps the last sent prompt when a loop only cancels a task', async () => {
    const { send, sendForm } = retrySetup({ send: async () => ({ reply: 'Loop cancelled' }) })
    const textbox = await composerBox()
    typeText(textbox, 'Prompt A')
    pressKey(textbox, 'Enter')
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(textbox).toHaveTextContent(''))
    await runActionWithArgument(textbox, '/loo', 'cancel 12')
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    // /loop cancel stops a scheduled task: it starts no turn, so the
    // failed prompt is still the one to retry.
    await userEvent.click(screen.getByRole('button', { name: 'Retry the last prompt' }))
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(2))
    expect(sendForm.mock.calls[1][1].get('prompt')).toBe('Prompt A')
  })

  it('hides the retry after a goal sets off a turn', async () => {
    const { send } = retrySetup({ send: async () => ({ reply: 'Goal set' }) })
    const textbox = await composerBox()
    typeText(textbox, 'Prompt A')
    pressKey(textbox, 'Enter')
    await waitFor(() => expect(textbox).toHaveTextContent(''))
    await runActionWithArgument(textbox, '/goa', 'ship it')
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    // The goal starts a turn: the tab's text is not the prompt it runs,
    // and the failed prompt the log holds is already answered.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry the last prompt' })).toBeNull())
  })

  it('keeps the last sent prompt when a turn-starting run fails at the gateway', async () => {
    const { send, sendForm } = retrySetup({
      send: async () => {
        throw new HttpError(500, 'summarize_failed', 'the session could not be compacted')
      },
    })
    const textbox = await composerBox()
    typeText(textbox, 'Prompt A')
    pressKey(textbox, 'Enter')
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(textbox).toHaveTextContent(''))
    typeText(textbox, '/comp')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    await within(list).findAllByRole('option')
    pressKey(textbox, 'Enter')
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    // The run never started: it never touched the last sent prompt, so the
    // failed prompt is still the one to retry.
    await userEvent.click(screen.getByRole('button', { name: 'Retry the last prompt' }))
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(2))
    expect(sendForm.mock.calls[1][1].get('prompt')).toBe('Prompt A')
  })

  it('holds an accepted retry until the turn shows, so a second click sends once', async () => {
    const { store, sendForm } = retrySetup({ messages: canceledTurn(), error: false })
    await userEvent.click(screen.getByRole('button', { name: 'Retry the last prompt' }))
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(1))
    const form = screen.getByRole('form', { name: 'Composer' })
    await waitFor(() => expect(form).toHaveAttribute('aria-busy', 'true'))
    // The 202 has landed while the status is still idle: the row stays
    // clickable and the held session refuses the second POST.
    await userEvent.click(screen.getByRole('button', { name: 'Retry the last prompt' }))
    expect(sendForm).toHaveBeenCalledTimes(1)
    act(() => {
      store.applyFrame({ seq: 11, type: 'session_status', payload: { session_id: 's1', status: 'running' } })
    })
    await waitFor(() => expect(form).toHaveAttribute('aria-busy', 'false'))
  })

  it('lets a held retry go when a session error lands after the 202', async () => {
    const { store, sendForm } = retrySetup({ messages: canceledTurn(), error: false })
    const textbox = await composerBox()
    typeText(textbox, 'a draft to send later')
    await userEvent.click(screen.getByRole('button', { name: 'Retry the last prompt' }))
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(1))
    const form = screen.getByRole('form', { name: 'Composer' })
    await waitFor(() => expect(form).toHaveAttribute('aria-busy', 'true'))
    act(() => {
      store.applyFrame({
        seq: 11,
        type: 'web_error',
        payload: { session_id: 's1', code: 'agent_starting', error: 'Crush is still starting' },
      })
    })
    // The turn never showed, but the failure did: the session is free
    // again, and the new row's Retry is not blocked by the hold.
    await waitFor(() => expect(form).toHaveAttribute('aria-busy', 'false'))
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: 'Retry the last prompt' }))
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(2))
  })

  // A failure that lands after the tab moved on is a notice for the toaster,
  // not the error slot, so the hold has to hear about it on its own: the
  // session's guard lets go at once instead of waiting the fallback out.
  it('lets a held retry go when the failed session is off screen', async () => {
    const { store, sendForm } = retrySetup({ messages: canceledTurn(), error: false })
    await userEvent.click(screen.getByRole('button', { name: 'Retry the last prompt' }))
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByRole('form', { name: 'Composer' })).toHaveAttribute('aria-busy', 'true'))
    act(() => store.set({ sessions: [...store.get().sessions, row({ id: 's2', title: 'Tests', updated_at: 5 })] }))
    act(() => store.selectSession('s2'))
    act(() => {
      store.applyFrame({
        seq: 11,
        type: 'web_error',
        payload: { session_id: 's1', code: 'prompt_failed', error: 'The prompt could not run.' },
      })
    })
    act(() => store.selectSession('s1'))
    // The 202's hold is gone already, so the row's Retry sends a second time
    // rather than being refused by the held session.
    await waitFor(() => expect(screen.getByRole('form', { name: 'Composer' })).toHaveAttribute('aria-busy', 'false'))
    await userEvent.click(screen.getByRole('button', { name: 'Retry the last prompt' }))
    await waitFor(() => expect(sendForm).toHaveBeenCalledTimes(2))
  })

  it('lets a held retry go after the fallback timeout', () => {
    vi.useFakeTimers()
    try {
      const pending = createPending()
      const store = createAppStore(memoryStorage())
      pending.hold('s1')
      holdRetryUntilSettled('s1', '', store, pending)
      expect(pending.busy('s1')).toBe(true)
      vi.advanceTimersByTime(retryHoldMs)
      expect(pending.busy('s1')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('hides the canceled turn retry behind a summarize failure until it is dismissed', async () => {
    const { store } = retrySetup({ messages: canceledTurn(), error: false })
    act(() => {
      store.applyFrame({
        seq: 11,
        type: 'web_error',
        payload: { session_id: 's1', code: 'summarize_failed', error: 'The session could not be compacted.' },
      })
    })
    expect(screen.getByRole('alert')).toHaveTextContent('The session could not be compacted.')
    // The error row stands in front of the canceled turn's row; a
    // compaction failure is not a prompt to retry.
    expect(screen.queryByRole('button', { name: 'Retry the last prompt' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.getByRole('button', { name: 'Retry the last prompt' })).toBeInTheDocument()
  })

  // The row's button is about to unmount, so the focus goes to the editor
  // first instead of falling to the body.
  it('gives the editor the focus when the error row is dismissed', async () => {
    const { store } = retrySetup()
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(store.get().error).toBeNull()
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveFocus()
  })
  // The live run stands between the log and the cards below it: a permission
  // request is not modal, and neither is the shell card.
  it('draws the running shell command between the log and the dock, and stops it', async () => {
    const { store, send } = retrySetup({ error: false })
    act(() => store.startShellRun('r1', 's1', 'go test ./...'))
    const card = screen.getByRole('region', { name: 'Shell command' })
    expect(card).toHaveTextContent('go test ./...')
    const log = screen.getByTestId('conversation-log')
    const dock = document.querySelector('[data-interactions]')
    expect(dock).not.toBeNull()
    expect(log.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(card.compareDocumentPosition(dock as Element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Stop the command' }))
    expect(send).toHaveBeenCalledWith('DELETE', '/api/shell/r1', undefined, expect.anything())
  })

  // The run's end takes the card, and the button that held the focus with
  // it: the editor takes the focus instead of the body (Ruling M6).
  it('gives the editor the focus when the live shell card ends under it', () => {
    const { store } = retrySetup({ error: false })
    act(() => store.startShellRun('r1', 's1', 'go test ./...'))
    screen.getByRole('button', { name: 'Stop the command' }).focus()
    act(() => {
      store.applyFrame({
        seq: 12,
        type: 'shell_output',
        sessionId: 's1',
        payload: { run_id: 'r1', session_id: 's1', done: true, exit_code: 130 },
      })
    })
    expect(screen.queryByRole('region', { name: 'Shell command' })).toBeNull()
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveFocus()
  })
})
