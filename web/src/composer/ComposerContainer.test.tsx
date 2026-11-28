import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { $getRoot } from 'lexical'
import { Profiler } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { ApiClient } from '../api/http'
import type { Bootstrap, ParsedFrame, WireMessage } from '../api/wire'
import { memoryStorage } from '../app/storage'
import { ToastContext, createToasts } from '../app/toasts'
import { createAppStore } from '../store/app'
import { useStore } from '../store/store'
import ComposerContainer from './ComposerContainer'
import { emptyDraft, textDraft } from './draft'
import { extrasMarker } from './editor/extras'
import { readDraft } from './editor/editor'
import { loadDraft, saveDraft } from './drafts'
import { editorIn, pressKey, typeText } from './testing'

const bootstrap = {
  version: 't',
  working_dir: '/repo',
  current_session_id: 's1',
  sessions: [{ id: 's1', parent_session_id: '', title: 'One', message_count: 0, updated_at: 1, status: 'idle' }],
  model: { id: 'm', name: 'M', provider: 'p', context_window: 1, agent_ready: true },
  agent_ready: true,
  permission_mode: 'normal',
  input_mode: 'code',
  lsp: {},
  mcp: {},
  agent_runs: [],
} as unknown as Bootstrap

function setup(answers: Record<string, Response> = {}) {
  const calls: { method: string; path: string; body: unknown }[] = []
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input)
    const method = init?.method ?? 'GET'
    calls.push({ method, path, body: init?.body })
    return answers[`${method} ${path}`] ?? new Response(JSON.stringify({ accepted: true }), { status: 202 })
  })
  const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl })
  const store = createAppStore(memoryStorage())
  store.applyBootstrap(bootstrap)
  const toasts = createToasts()
  return { client, store, toasts, calls }
}

// scripted answers every create with a fresh id (s9, s10, ...) and refuses
// every prompt: two first sends can only share a session by reusing one.
function scripted() {
  const calls: { method: string; path: string; body: unknown }[] = []
  let next = 9
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input)
    const method = init?.method ?? 'GET'
    calls.push({ method, path, body: init?.body })
    if (method === 'POST' && path === '/api/sessions') {
      const id = `s${next}`
      next += 1
      return new Response(JSON.stringify({ id, title: 'New Session' }), { status: 201 })
    }
    if (path.endsWith('/prompt')) {
      return new Response(
        JSON.stringify({ code: 'agent_starting', error: 'Crush is still starting' }),
        { status: 503 },
      )
    }
    return new Response(JSON.stringify({ accepted: true }), { status: 202 })
  })
  const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl })
  const store = createAppStore(memoryStorage())
  store.applyBootstrap(bootstrap)
  const toasts = createToasts()
  return { client, store, toasts, calls }
}

// gated is setup with a hold on the named routes: the request is recorded
// and its answer waits until the matching release is called. It is how a
// test keeps a run in flight while it presses another key.
function gated(answers: Record<string, Response>, held: string[]) {
  const calls: { method: string; path: string; body: unknown }[] = []
  const gates = new Map<string, { promise: Promise<void>; release: () => void }>()
  for (const route of held) {
    let release: () => void = () => undefined
    const promise = new Promise<void>((resolve) => {
      release = resolve
    })
    gates.set(route, { promise, release })
  }
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input)
    const method = init?.method ?? 'GET'
    calls.push({ method, path, body: init?.body })
    await gates.get(`${method} ${path}`)?.promise
    return answers[`${method} ${path}`] ?? new Response(JSON.stringify({ accepted: true }), { status: 202 })
  })
  const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl })
  const store = createAppStore(memoryStorage())
  store.applyBootstrap(bootstrap)
  const toasts = createToasts()
  return { client, store, toasts, calls, gates }
}

function createdFrame(id: string): ParsedFrame {
  return {
    seq: 9,
    type: 'session',
    payload: {
      type: 'created',
      payload: { id, parent_session_id: '', title: 'New Session', message_count: 0, updated_at: 2, status: 'idle' },
    },
  }
}

function deletedFrame(id: string): ParsedFrame {
  return {
    seq: 10,
    type: 'session',
    payload: {
      type: 'deleted',
      payload: { id, parent_session_id: '', title: 'New Session', message_count: 0, updated_at: 2, status: 'idle' },
    },
  }
}

function box(): HTMLElement {
  return screen.getByRole('textbox', { name: 'Message' })
}

function wireMessage(role: 'user' | 'assistant', id: string, text: string, sessionId = 's1'): WireMessage {
  return {
    id,
    role,
    session_id: sessionId,
    parts: [{ type: 'text', data: { text } }],
    created_at: 1,
    updated_at: 1,
  }
}

// snapshotFrame opens a session's page, which is what lets message frames
// reach it.
function snapshotFrame(sessionId: string, messages: WireMessage[]): ParsedFrame {
  return {
    seq: 1,
    type: 'session_snapshot',
    sessionId,
    payload: {
      session_id: sessionId,
      session: {
        id: sessionId,
        parent_session_id: '',
        title: sessionId,
        message_count: messages.length,
        updated_at: 1,
        status: 'idle',
      },
      messages,
      has_more: false,
      files: [],
      busy: false,
      queued: [],
    },
  }
}

function messageFrame(type: 'created' | 'updated', message: WireMessage): ParsedFrame {
  return { seq: 2, type: 'message', sessionId: message.session_id, payload: { type, payload: message } }
}

// Bound follows the store's selection the way the shell does: the composer
// receives the new session id, it is not remounted.
function Bound({
  client,
  store,
  storage,
}: {
  client: ApiClient
  store: ReturnType<typeof createAppStore>
  storage: Storage
}) {
  const sessionId = useStore(store, (state) => state.selectedSessionId)
  return <ComposerContainer sessionId={sessionId} client={client} store={store} storage={storage} />
}

describe('ComposerContainer', () => {
  it('posts the prompt to the open session', async () => {
    const { client, store, calls } = setup()
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    typeText(box(), 'Port the parser')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0].path).toBe('/api/sessions/s1/prompt')
    expect((calls[0].body as FormData).get('prompt')).toBe('Port the parser')
  })

  it('creates a session first when none is open, and opens it', async () => {
    const { client, store, calls } = setup({
      'POST /api/sessions': new Response(JSON.stringify({ id: 's9', title: 'New Session' }), { status: 201 }),
    })
    render(<ComposerContainer sessionId={null} client={client} store={store} storage={memoryStorage()} />)
    typeText(box(), 'Start here')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s9'))
    expect(calls.map((call) => call.path)).toEqual(['/api/sessions', '/api/sessions/s9/prompt'])
  })

  it('toasts a refused send and keeps the draft', async () => {
    const { client, store, toasts } = setup({
      'POST /api/sessions/s1/prompt': new Response(
        JSON.stringify({ code: 'bad_form', error: 'prompt must be multipart form data under 32 MiB' }),
        { status: 400 },
      ),
    })
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />
      </ToastContext.Provider>,
    )
    const textbox = box()
    typeText(textbox, 'too big')
    pressKey(textbox, 'Enter')
    await waitFor(() => expect(toasts.get()).toHaveLength(1))
    expect(toasts.get()[0]).toMatchObject({ tone: 'error', text: 'prompt must be multipart form data under 32 MiB' })
    expect(textbox).toHaveTextContent('too big')
  })

  it('keeps the new draft when the first send fails', async () => {
    const storage = memoryStorage()
    const { client, store, toasts } = setup({
      'POST /api/sessions': new Response(JSON.stringify({ id: 's9', title: 'New Session' }), { status: 201 }),
      'POST /api/sessions/s9/prompt': new Response(
        JSON.stringify({ code: 'agent_starting', error: 'Crush is still starting' }),
        { status: 503 },
      ),
    })
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId={null} client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    const textbox = box()
    typeText(textbox, 'keep the draft')
    pressKey(textbox, 'Enter')
    await waitFor(() => expect(toasts.get()).toHaveLength(1))
    expect(store.get().selectedSessionId).toBe('s1')
    expect(textbox).toHaveTextContent('keep the draft')
    // The autosave is debounced; unloading flushes it, as a closed tab does.
    cleanup()
    expect(loadDraft(storage, null)).toEqual(textDraft('keep the draft'))
  })

  it('clears the new draft once the send goes through', async () => {
    const storage = memoryStorage()
    const { client, store } = setup({
      'POST /api/sessions': new Response(JSON.stringify({ id: 's9', title: 'New Session' }), { status: 201 }),
    })
    store.set({ selectedSessionId: null })
    render(<Bound client={client} store={store} storage={storage} />)
    typeText(box(), 'Start here')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s9'))
    await waitFor(() => expect(loadDraft(storage, null)).toEqual(emptyDraft))
  })

  it('reuses the session it created when a first send is retried', async () => {
    const storage = memoryStorage()
    const { client, store, calls } = setup({
      'POST /api/sessions': new Response(JSON.stringify({ id: 's9', title: 'New Session' }), { status: 201 }),
      'POST /api/sessions/s9/prompt': new Response(
        JSON.stringify({ code: 'agent_starting', error: 'Crush is still starting' }),
        { status: 503 },
      ),
    })
    render(<ComposerContainer sessionId={null} client={client} store={store} storage={storage} />)
    const prompts = () => calls.filter((call) => call.path === '/api/sessions/s9/prompt')
    typeText(box(), 'try again')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(prompts()).toHaveLength(1))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled())
    pressKey(box(), 'Enter')
    await waitFor(() => expect(prompts()).toHaveLength(2))
    expect(calls.filter((call) => call.path === '/api/sessions')).toHaveLength(1)
  })

  it('does not open the new session after the user picked another', async () => {
    const storage = memoryStorage()
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const calls: string[] = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      calls.push(`${init?.method ?? 'GET'} ${path}`)
      if (path === '/api/sessions') {
        return new Response(JSON.stringify({ id: 's9', title: 'New Session' }), { status: 201 })
      }
      if (path === '/api/sessions/s9/prompt') {
        await gate
        return new Response(JSON.stringify({ accepted: true }), { status: 202 })
      }
      return new Response(JSON.stringify({ accepted: true }), { status: 202 })
    })
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl })
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    store.set({ selectedSessionId: null })
    render(<Bound client={client} store={store} storage={storage} />)
    typeText(box(), 'Start here')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(calls).toContain('POST /api/sessions/s9/prompt'))
    act(() => store.selectSession('s1'))
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s1'))
    await act(async () => {
      release()
      await gate
    })
    expect(store.get().selectedSessionId).toBe('s1')
    await waitFor(() => expect(loadDraft(storage, null)).toEqual(emptyDraft))
  })

  it('starts a new session after leaving a failed new session', async () => {
    const storage = memoryStorage()
    const { client, store, calls } = scripted()
    store.set({ selectedSessionId: null })
    render(<Bound client={client} store={store} storage={storage} />)
    const prompts = (id: string) =>
      calls.filter((call) => call.path === `/api/sessions/${id}/prompt`)
    typeText(box(), 'try once')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(prompts('s9')).toHaveLength(1))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled())
    act(() => store.selectSession('s1'))
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s1'))
    act(() => store.set({ selectedSessionId: null }))
    await waitFor(() => expect(box()).toHaveTextContent('try once'))
    pressKey(box(), 'Enter')
    await waitFor(() => expect(prompts('s10')).toHaveLength(1))
    expect(calls.filter((call) => call.path === '/api/sessions')).toHaveLength(2)
  })

  it('starts a new session after the failed one is deleted', async () => {
    const storage = memoryStorage()
    const { client, store, calls } = scripted()
    store.set({ selectedSessionId: null })
    render(<Bound client={client} store={store} storage={storage} />)
    const prompts = (id: string) =>
      calls.filter((call) => call.path === `/api/sessions/${id}/prompt`)
    typeText(box(), 'gone soon')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(prompts('s9')).toHaveLength(1))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled())
    act(() => store.applyFrame(createdFrame('s9')))
    await waitFor(() => expect(store.get().sessions.some((row) => row.id === 's9')).toBe(true))
    act(() => store.applyFrame(deletedFrame('s9')))
    await waitFor(() => expect(store.get().sessions.some((row) => row.id === 's9')).toBe(false))
    pressKey(box(), 'Enter')
    await waitFor(() => expect(prompts('s10')).toHaveLength(1))
    expect(calls.filter((call) => call.path === '/api/sessions')).toHaveLength(2)
  })

  it('starts a new session when the stream announced it before the create answered', async () => {
    const storage = memoryStorage()
    const calls: string[] = []
    let next = 9
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      const method = init?.method ?? 'GET'
      calls.push(`${method} ${path}`)
      if (method === 'POST' && path === '/api/sessions') {
        const id = `s${next}`
        next += 1
        if (id === 's9') {
          // The gateway announces the session before answering the POST.
          store.applyFrame(createdFrame('s9'))
          await gate
        }
        return new Response(JSON.stringify({ id, title: 'New Session' }), { status: 201 })
      }
      if (path.endsWith('/prompt')) {
        return new Response(
          JSON.stringify({ code: 'agent_starting', error: 'Crush is still starting' }),
          { status: 503 },
        )
      }
      return new Response(JSON.stringify({ accepted: true }), { status: 202 })
    })
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl })
    store.set({ selectedSessionId: null })
    render(<Bound client={client} store={store} storage={storage} />)
    const prompts = (id: string) =>
      calls.filter((call) => call === `POST /api/sessions/${id}/prompt`)
    typeText(box(), 'announced early')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(store.get().sessions.some((row) => row.id === 's9')).toBe(true))
    // The sessions effect has seen the announcement while `created` was
    // still null; the create answer must read the live list itself.
    await act(async () => undefined)
    await act(async () => {
      release()
      await gate
    })
    await waitFor(() => expect(prompts('s9')).toHaveLength(1))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled())
    act(() => store.applyFrame(deletedFrame('s9')))
    await waitFor(() => expect(store.get().sessions.some((row) => row.id === 's9')).toBe(false))
    pressKey(box(), 'Enter')
    await waitFor(() => expect(prompts('s10')).toHaveLength(1))
    expect(calls.filter((call) => call === 'POST /api/sessions')).toHaveLength(2)
  })

  it('starts a new session when the only session was the failed one', async () => {
    const storage = memoryStorage()
    const { client, store, calls } = scripted()
    store.set({ selectedSessionId: null, sessions: [] })
    render(<Bound client={client} store={store} storage={storage} />)
    const prompts = (id: string) =>
      calls.filter((call) => call.path === `/api/sessions/${id}/prompt`)
    typeText(box(), 'the only one')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(prompts('s9')).toHaveLength(1))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled())
    act(() => store.applyFrame(createdFrame('s9')))
    await waitFor(() => expect(store.get().sessions.some((row) => row.id === 's9')).toBe(true))
    act(() => store.applyFrame(deletedFrame('s9')))
    await waitFor(() => expect(store.get().sessions).toEqual([]))
    pressKey(box(), 'Enter')
    await waitFor(() => expect(prompts('s10')).toHaveLength(1))
    expect(calls.filter((call) => call.path === '/api/sessions')).toHaveLength(2)
  })

  it('keeps the selected session draft before its row arrives', () => {
    const storage = memoryStorage()
    saveDraft(storage, 's2', textDraft('open'))
    saveDraft(storage, 's3', textDraft('stale'))
    const { client, store } = setup()
    render(<ComposerContainer sessionId="s2" client={client} store={store} storage={storage} />)
    expect(loadDraft(storage, 's2')).toEqual(textDraft('open'))
    expect(loadDraft(storage, 's3')).toEqual(emptyDraft)
  })

  it('stops and clears the queue of the open session', async () => {
    const { client, store, calls } = setup()
    store.applyFrame({
      seq: 1,
      type: 'session_snapshot',
      sessionId: 's1',
      payload: { session_id: 's1', messages: [], has_more: false, files: [], busy: true, queued: ['later'] },
    })
    store.applyFrame({ seq: 2, type: 'session_status', payload: { session_id: 's1', status: 'running' } })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    await act(async () => screen.getByRole('button', { name: 'Stop' }).click())
    await act(async () => screen.getByRole('button', { name: 'Clear queue' }).click())
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'POST /api/sessions/s1/cancel',
      'DELETE /api/sessions/s1/queue',
    ])
  })

  it('recalls the prompts of the session the log holds', () => {
    const { client, store } = setup()
    store.applyFrame(
      snapshotFrame('s1', [
        wireMessage('user', 'm1', 'first prompt'),
        wireMessage('assistant', 'm2', 'a reply'),
        wireMessage('user', 'm3', 'second prompt'),
      ]),
    )
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    typeText(box(), 'a draft')
    act(() => editorIn(box()).update(() => $getRoot().selectStart(), { discrete: true }))
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('second prompt'))
    act(() => editorIn(box()).update(() => $getRoot().selectStart(), { discrete: true }))
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('first prompt'))
    act(() => editorIn(box()).update(() => $getRoot().selectEnd(), { discrete: true }))
    pressKey(box(), 'ArrowDown')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('second prompt'))
    pressKey(box(), 'ArrowDown')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('a draft'))
  })

  it('does not re-render the composer for a streamed assistant delta', async () => {
    const { client, store } = setup()
    const prompt = wireMessage('user', 'm1', 'first prompt')
    const reply = wireMessage('assistant', 'm2', 'a rep')
    store.applyFrame(snapshotFrame('s1', [prompt, reply]))
    const commits: string[] = []
    render(
      <Profiler id="composer" onRender={() => commits.push('commit')}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />
      </Profiler>,
    )
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    commits.length = 0
    // A token lands on the assistant message: a new message object and a new
    // messages array, but the user's prompts did not change.
    act(() => {
      store.applyFrame(messageFrame('updated', wireMessage('assistant', 'm2', 'a reply')))
    })
    expect(commits).toEqual([])
  })

  it('switches the recall list with the session', () => {
    const { client, store } = setup()
    store.applyFrame(snapshotFrame('s1', [wireMessage('user', 'm1', 'from one')]))
    store.applyFrame(snapshotFrame('s2', [wireMessage('user', 'm2', 'from two', 's2')]))
    const view = render(
      <ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />,
    )
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('from one'))
    view.rerender(
      <ComposerContainer sessionId="s2" client={client} store={store} storage={memoryStorage()} />,
    )
    act(() => editorIn(box()).update(() => $getRoot().selectStart(), { discrete: true }))
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('from two'))
    act(() => editorIn(box()).update(() => $getRoot().selectEnd(), { discrete: true }))
    pressKey(box(), 'ArrowDown')
    expect(readDraft(editorIn(box())).parts).toEqual([])
  })

  it('attaches a skill chip as Markdown when the prompt is sent', async () => {
    const { client, store, calls } = setup({
      'POST /api/skills/go-tests/attach': new Response(
        JSON.stringify({ attachment: { name: 'go-tests.md', mime_type: 'text/markdown', content: '# Go tests' } }),
        { status: 200 },
      ),
    })
    const storage = memoryStorage({ 'crush.drafts': JSON.stringify({ s1: [{ kind: 'skill', name: 'go-tests' }, { kind: 'text', text: ' run them' }] }) })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />)
    pressKey(screen.getByRole('textbox', { name: 'Message' }), 'Enter')
    await waitFor(() => expect(calls.some((call) => call.path === '/api/sessions/s1/prompt')).toBe(true))
    const form = calls.find((call) => call.path === '/api/sessions/s1/prompt')?.body as FormData
    expect(form.get('prompt')).toBe('run them')
    expect((form.getAll('attachments')[0] as File).name).toBe('go-tests.md')
  })

  it('keeps the draft and sends nothing when a skill cannot be attached', async () => {
    const { client, store, toasts, calls } = setup({
      'POST /api/skills/go-tests/attach': new Response(
        JSON.stringify({ code: 'unknown_skill', error: 'no such skill' }),
        { status: 404 },
      ),
    })
    const storage = memoryStorage({ 'crush.drafts': JSON.stringify({ s1: [{ kind: 'skill', name: 'go-tests' }, { kind: 'text', text: ' run them' }] }) })
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    pressKey(box(), 'Enter')
    await waitFor(() => expect(toasts.get()).toHaveLength(1))
    expect(toasts.get()[0]).toMatchObject({ tone: 'error', text: 'no such skill' })
    expect(calls.some((call) => call.path === '/api/sessions/s1/prompt')).toBe(false)
    expect(box()).toHaveTextContent('run them')
  })

  const fixCommand = {
    id: 'user:fix',
    title: 'user:fix',
    description: '',
    kind: 'custom',
    args: [{ id: 'FILE', title: 'File', description: 'The file to fix', required: true }],
  }
  const helloCommand = { id: 'user:hello', title: 'user:hello', description: '', kind: 'custom', args: [] }

  // commandSetup answers the command list the menu reads; the composer
  // still has to be rendered by the test itself.
  function commandSetup(commands: object[], extra: Record<string, Response> = {}) {
    return setup({
      'GET /api/commands': new Response(JSON.stringify({ commands }), { status: 200 }),
      ...extra,
    })
  }

  it('asks for a command argument over the editor and runs it', async () => {
    const { client, store, calls } = commandSetup([fixCommand])
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/fix')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    await within(list).findAllByRole('option')
    pressKey(box(), 'Enter')
    const file = await screen.findByRole('textbox', { name: 'File (required)' })
    await userEvent.type(file, 'parser.go{Enter}')
    await waitFor(() => expect(calls.some((call) => call.path === '/api/commands/run')).toBe(true))
    const call = calls.find((entry) => entry.path === '/api/commands/run')
    expect(call?.method).toBe('POST')
    expect(JSON.parse(String(call?.body))).toEqual({
      session_id: 's1',
      id: 'user:fix',
      args: { FILE: 'parser.go' },
    })
    await waitFor(() => expect(readDraft(editorIn(box()))).toEqual(emptyDraft))
    expect(screen.queryByRole('form', { name: 'Arguments for /user:fix' })).toBeNull()
  })

  it('cancels the argument form on Escape and gives the focus back', async () => {
    const { client, store, calls } = commandSetup([fixCommand])
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/fix')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    await within(list).findAllByRole('option')
    pressKey(box(), 'Enter')
    const form = await screen.findByRole('form', { name: 'Arguments for /user:fix' })
    expect(form).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('form', { name: 'Arguments for /user:fix' })).toBeNull()
    await waitFor(() => expect(box()).toHaveFocus())
    // The token was latched when it was picked: giving the focus back must
    // not reopen the menu on it again.
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(readDraft(editorIn(box()))).toEqual(textDraft('/fix'))
    expect(calls.some((call) => call.path === '/api/commands/run')).toBe(false)
  })

  it('opens the session a first pick created once the run went through', async () => {
    const storage = memoryStorage()
    const { client, store, calls } = commandSetup([helloCommand], {
      'POST /api/sessions': new Response(JSON.stringify({ id: 's9', title: 'New Session' }), { status: 201 }),
    })
    store.set({ selectedSessionId: null })
    render(<Bound client={client} store={store} storage={storage} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/hello')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    await within(list).findAllByRole('option')
    // The ~new draft is really stored before the pick, so the clear below is
    // the run's doing and not an empty storage that never held it.
    await waitFor(() => expect(loadDraft(storage, null)).toEqual(textDraft('/hello')))
    pressKey(box(), 'Enter')
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s9'))
    const run = calls.find((call) => call.path === '/api/commands/run')
    expect(JSON.parse(String(run?.body)).session_id).toBe('s9')
    await waitFor(() => expect(loadDraft(storage, null)).toEqual(emptyDraft))
  })

  it('keeps the new-session view and the draft when the first run fails', async () => {
    const storage = memoryStorage()
    const { client, store, toasts, calls } = commandSetup([helloCommand], {
      'POST /api/sessions': new Response(JSON.stringify({ id: 's9', title: 'New Session' }), { status: 201 }),
      'POST /api/commands/run': new Response(
        JSON.stringify({ code: 'agent_starting', error: 'Crush is still starting' }),
        { status: 503 },
      ),
    })
    store.set({ selectedSessionId: null })
    render(
      <ToastContext.Provider value={toasts}>
        <Bound client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/hello')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    await within(list).findAllByRole('option')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(toasts.get()).toHaveLength(1))
    expect(toasts.get()[0]).toMatchObject({ tone: 'error', text: 'Crush is still starting' })
    expect(store.get().selectedSessionId).toBeNull()
    expect(readDraft(editorIn(box()))).toEqual(textDraft('/hello'))
    cleanup()
    expect(loadDraft(storage, null)).toEqual(textDraft('/hello'))
    expect(calls.some((call) => call.path === '/api/commands/run')).toBe(true)
  })

  it('starts one run and sends no prompt while the run is pending', async () => {
    const { client, store, calls, gates } = gated(
      { 'GET /api/commands': new Response(JSON.stringify({ commands: [helloCommand] }), { status: 200 }) },
      ['POST /api/commands/run'],
    )
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/hello')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    await within(list).findAllByRole('option')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(calls.filter((call) => call.path === '/api/commands/run')).toHaveLength(1))
    // A second Enter while the run is pending must not turn the picked
    // trigger into a prompt and must not start another run.
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(calls.filter((call) => call.path.endsWith('/prompt'))).toHaveLength(0)
    expect(calls.filter((call) => call.path === '/api/commands/run')).toHaveLength(1)
    expect(screen.queryByRole('listbox')).toBeNull()
    // The run owns the session while it is in flight: the composer says it
    // is busy and its Send waits.
    expect(screen.getByRole('form', { name: 'Composer' })).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    await act(async () => {
      gates.get('POST /api/commands/run')?.release()
    })
    await waitFor(() => expect(screen.getByRole('form', { name: 'Composer' })).toHaveAttribute('aria-busy', 'false'))
  })

  it('reads the run guard from the container, not the last render', async () => {
    const { client, store, calls, gates } = gated(
      { 'GET /api/commands': new Response(JSON.stringify({ commands: [helloCommand] }), { status: 200 }) },
      ['POST /api/commands/run'],
    )
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/hello')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    await within(list).findAllByRole('option')
    pressKey(box(), 'Enter')
    // Let the pick start the run. The render that would mirror the pending
    // state has not happened yet.
    await Promise.resolve()
    await Promise.resolve()
    // A raw keydown, with no act to flush a render first: the guard has to
    // read the container's run state, not a value the last render left.
    box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await act(async () => undefined)
    expect(calls.filter((call) => call.path.endsWith('/prompt'))).toHaveLength(0)
    expect(calls.filter((call) => call.path === '/api/commands/run')).toHaveLength(1)
    await act(async () => {
      gates.get('POST /api/commands/run')?.release()
    })
  })

  it('creates one session for a first pick pressed twice while it starts', async () => {
    const storage = memoryStorage()
    const { client, store, calls, gates } = gated(
      {
        'GET /api/commands': new Response(JSON.stringify({ commands: [helloCommand] }), { status: 200 }),
        'POST /api/sessions': new Response(JSON.stringify({ id: 's9', title: 'New Session' }), { status: 201 }),
      },
      ['POST /api/sessions'],
    )
    store.set({ selectedSessionId: null })
    render(<Bound client={client} store={store} storage={storage} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/hello')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    await within(list).findAllByRole('option')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(calls.filter((call) => call.path === '/api/sessions')).toHaveLength(1))
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    // The second press joins the first attempt: no second session and no
    // prompt while the pick owns the new-session view.
    expect(calls.filter((call) => call.path === '/api/sessions')).toHaveLength(1)
    expect(calls.filter((call) => call.path === '/api/commands/run')).toHaveLength(0)
    expect(calls.filter((call) => call.path.endsWith('/prompt'))).toHaveLength(0)
    expect(screen.getByRole('form', { name: 'Composer' })).toHaveAttribute('aria-busy', 'true')
    await act(async () => {
      gates.get('POST /api/sessions')?.release()
    })
    await waitFor(() => expect(calls.filter((call) => call.path === '/api/commands/run')).toHaveLength(1))
    expect(calls.filter((call) => call.path === '/api/sessions')).toHaveLength(1)
    expect(calls.filter((call) => call.path.endsWith('/prompt'))).toHaveLength(0)
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s9'))
  })

  it('keeps the token shut after Run and starts nothing else while it is pending', async () => {
    const { client, store, calls, gates } = gated(
      { 'GET /api/commands': new Response(JSON.stringify({ commands: [fixCommand] }), { status: 200 }) },
      ['POST /api/commands/run'],
    )
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/fix')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    await within(list).findAllByRole('option')
    pressKey(box(), 'Enter')
    const file = await screen.findByRole('textbox', { name: 'File (required)' })
    await userEvent.type(file, 'parser.go')
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    await waitFor(() => expect(calls.filter((call) => call.path === '/api/commands/run')).toHaveLength(1))
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Arguments for /user:fix' })).toBeNull())
    await waitFor(() => expect(box()).toHaveFocus())
    // The focus return must not reopen the menu on the token it came from.
    expect(screen.queryByRole('listbox')).toBeNull()
    // A second Enter while the run is pending brings nothing back and sends
    // no prompt: the trigger is not a prompt, it is the run's own text.
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(screen.queryByRole('form', { name: 'Arguments for /user:fix' })).toBeNull()
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(calls.filter((call) => call.path.endsWith('/prompt'))).toHaveLength(0)
    expect(calls.filter((call) => call.path === '/api/commands/run')).toHaveLength(1)
    await act(async () => {
      gates.get('POST /api/commands/run')?.release()
    })
    await waitFor(() => expect(readDraft(editorIn(box()))).toEqual(emptyDraft))
  })

  it('closes the argument form when the session changes', async () => {
    const { client, store, calls } = commandSetup([fixCommand])
    render(<Bound client={client} store={store} storage={memoryStorage()} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/fix')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    await within(list).findAllByRole('option')
    pressKey(box(), 'Enter')
    expect(await screen.findByRole('form', { name: 'Arguments for /user:fix' })).toBeInTheDocument()
    act(() => store.selectSession('s2'))
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s2'))
    expect(screen.queryByRole('form', { name: 'Arguments for /user:fix' })).toBeNull()
    expect(calls.some((call) => call.path === '/api/commands/run')).toBe(false)
  })

  it('never brings a refused argument form back into another session', async () => {
    const { client, store, toasts, calls, gates } = gated(
      {
        'GET /api/commands': new Response(JSON.stringify({ commands: [fixCommand] }), { status: 200 }),
        'POST /api/commands/run': new Response(
          JSON.stringify({ code: 'agent_starting', error: 'Crush is still starting' }),
          { status: 503 },
        ),
      },
      ['POST /api/commands/run'],
    )
    render(
      <ToastContext.Provider value={toasts}>
        <Bound client={client} store={store} storage={memoryStorage()} />
      </ToastContext.Provider>,
    )
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/fix')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    await within(list).findAllByRole('option')
    pressKey(box(), 'Enter')
    const file = await screen.findByRole('textbox', { name: 'File (required)' })
    await userEvent.type(file, 'parser.go')
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    await waitFor(() => expect(calls.filter((call) => call.path === '/api/commands/run')).toHaveLength(1))
    act(() => store.selectSession('s2'))
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s2'))
    await act(async () => {
      gates.get('POST /api/commands/run')?.release()
    })
    await waitFor(() => expect(toasts.get()).toHaveLength(1))
    expect(screen.queryByRole('form', { name: 'Arguments for /user:fix' })).toBeNull()
  })

  it('brings the argument form back with the values a refused run typed', async () => {
    const { client, store, toasts, calls } = commandSetup([fixCommand], {
      'POST /api/commands/run': new Response(
        JSON.stringify({ code: 'agent_starting', error: 'Crush is still starting' }),
        { status: 503 },
      ),
    })
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />
      </ToastContext.Provider>,
    )
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/fix')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    await within(list).findAllByRole('option')
    pressKey(box(), 'Enter')
    const file = await screen.findByRole('textbox', { name: 'File (required)' })
    await userEvent.type(file, 'parser.go')
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    await waitFor(() => expect(toasts.get()).toHaveLength(1))
    expect(await screen.findByRole('form', { name: 'Arguments for /user:fix' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'File (required)' })).toHaveValue('parser.go')
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    await waitFor(() => expect(calls.filter((call) => call.path === '/api/commands/run')).toHaveLength(2))
  })
})
