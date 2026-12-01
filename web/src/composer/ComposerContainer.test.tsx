import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { $getRoot } from 'lexical'
import { Profiler } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { ApiClient } from '../api/http'
import type { Bootstrap, ParsedFrame, WireMessage } from '../api/wire'
import { memoryStorage } from '../app/storage'
import Toaster from '../app/Toaster'
import { ToastContext, createToasts, forwardGlobalErrors } from '../app/toasts'
import { createAppStore } from '../store/app'
import { useStore } from '../store/store'
import ComposerContainer, { shellBusyText, shellExtrasText } from './ComposerContainer'
import { composerRequestMs, runTimeoutText } from './api'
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
} as unknown as Bootstrap

function setup(answers: Record<string, Response> = {}) {
  const calls: { method: string; path: string; body: unknown }[] = []
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input)
    const method = init?.method ?? 'GET'
    calls.push({ method, path, body: init?.body })
    // A scripted answer can serve a route more than once: each request
    // reads a copy, so the same response object is never drained twice.
    return answers[`${method} ${path}`]?.clone() ?? new Response(JSON.stringify({ accepted: true }), { status: 202 })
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
  const calls: { method: string; path: string; body: unknown; signal?: AbortSignal | null }[] = []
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
    calls.push({ method, path, body: init?.body, signal: init?.signal })
    const gate = gates.get(`${method} ${path}`)
    if (gate !== undefined) {
      // A held request still honours its abort signal, the way fetch does:
      // the menu aborts a query as soon as the next character arrives.
      await new Promise<void>((resolve, reject) => {
        const signal = init?.signal
        if (signal === null || signal === undefined) {
          gate.promise.then(resolve, reject)
          return
        }
        if (signal.aborted) {
          reject(new DOMException('The operation was aborted.', 'AbortError'))
          return
        }
        signal.addEventListener(
          'abort',
          () => reject(new DOMException('The operation was aborted.', 'AbortError')),
          { once: true },
        )
        gate.promise.then(resolve, reject)
      })
    }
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

  // A ! draft is a shell command, not a prompt: the shell route starts it
  // and the store follows the run it answered. The editor clears the
  // delivered draft only once the route accepted it.
  it('runs a ! command in the open session and follows it', async () => {
    const { client, store, calls } = setup({
      'POST /api/sessions/s1/shell': new Response(JSON.stringify({ run_id: 'r1' }), { status: 202 }),
    })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    typeText(box(), '!go test ./...')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(store.get().shellRuns.r1).toMatchObject({ sessionId: 's1', command: 'go test ./...' }))
    expect(calls.map((call) => [call.method, call.path])).toEqual([['POST', '/api/sessions/s1/shell']])
    expect(JSON.parse(String(calls[0].body))).toEqual({ command: 'go test ./...' })
    await waitFor(() => expect(box().textContent).toBe(''))
    expect(readDraft(editorIn(box()))).toEqual(emptyDraft)
  })

  // Ruling M5: a mention in a ! command travels as its path, never as the
  // @ label, and the path reaches the shell as one POSIX single-quoted
  // word: a space, a quote and a $ stay literal.
  it('sends a mention in a ! command as a quoted shell word', async () => {
    const storage = memoryStorage()
    const { client, store, calls } = setup({
      'POST /api/sessions/s1/shell': new Response(JSON.stringify({ run_id: 'r1' }), { status: 202 }),
    })
    saveDraft(storage, 's1', {
      parts: [
        { kind: 'text', text: '!cat ' },
        { kind: 'mention', path: "dir/it's a $file.go" },
      ],
    })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />)
    pressKey(box(), 'Enter')
    await waitFor(() => expect(store.get().shellRuns.r1).toBeDefined())
    expect(calls.map((call) => call.path)).toEqual(['/api/sessions/s1/shell'])
    expect(JSON.parse(String(calls[0].body))).toEqual({ command: "cat 'dir/it'\\''s a $file.go'" })
    expect(store.get().shellRuns.r1?.command).toBe("cat 'dir/it'\\''s a $file.go'")
  })

  it('refuses a ! command with a skill, and keeps the draft', async () => {
    const { client, store, toasts, calls } = setup()
    const storage = memoryStorage()
    saveDraft(storage, 's1', { parts: [{ kind: 'text', text: '!ls ' }, { kind: 'skill', name: 'go-tests' }] })
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    pressKey(box(), 'Enter')
    await waitFor(() => expect(toasts.get()).toMatchObject([{ tone: 'info', text: shellExtrasText }]))
    expect(calls).toEqual([])
    expect(box()).toHaveTextContent('!ls')
  })

  it('refuses a ! command with a file, and keeps the draft', async () => {
    const { client, store, toasts, calls } = setup()
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />
      </ToastContext.Provider>,
    )
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['x'], 'notes.txt'))
    typeText(box(), '!ls')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(toasts.get()).toMatchObject([{ tone: 'info', text: shellExtrasText }]))
    expect(calls).toEqual([])
    expect(box()).toHaveTextContent('!ls')
  })

  // Ruling M24: one command per session at a time from this tab. A second
  // send is refused in words and its draft stays where it was written.
  it('refuses a second ! while a run of the session is live', async () => {
    const { client, store, toasts, calls } = setup()
    store.startShellRun('r0', 's1', 'sleep 60')
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />
      </ToastContext.Provider>,
    )
    typeText(box(), '!ls')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(toasts.get()).toMatchObject([{ tone: 'info', text: shellBusyText }]))
    expect(calls).toEqual([])
    expect(box()).toHaveTextContent('!ls')
  })

  // The refusal lasts only while the run does: an end frame frees the
  // session for the next command.
  it('runs another ! once the session\'s run ended', async () => {
    const { client, store, calls } = setup({
      'POST /api/sessions/s1/shell': new Response(JSON.stringify({ run_id: 'r2' }), { status: 202 }),
    })
    store.startShellRun('r1', 's1', 'sleep 1')
    store.applyFrame({
      seq: 4,
      type: 'shell_output',
      sessionId: 's1',
      payload: { run_id: 'r1', session_id: 's1', done: true, exit_code: 0 },
    })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    typeText(box(), '!ls')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(store.get().shellRuns.r2).toBeDefined())
    expect(calls.map((call) => call.path)).toEqual(['/api/sessions/s1/shell'])
  })

  // The TUI's bang mode runs beside the agent, and the queue is the
  // prompt's: a ! never takes a place in it.
  it('runs a ! command while a turn works, without queueing it', async () => {
    const { client, store, calls } = setup({
      'POST /api/sessions/s1/shell': new Response(JSON.stringify({ run_id: 'r1' }), { status: 202 }),
    })
    store.applyFrame({ seq: 3, type: 'session_status', payload: { session_id: 's1', status: 'running' } })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    typeText(box(), '!ls')
    expect(screen.getByRole('button', { name: 'Run' })).toBeEnabled()
    pressKey(box(), 'Enter')
    await waitFor(() => expect(store.get().shellRuns.r1).toBeDefined())
    expect(calls.map((call) => call.path)).toEqual(['/api/sessions/s1/shell'])
    expect(store.get().sessionData.s1?.queued ?? []).toEqual([])
  })

  // Plan mode is the terminal's global mode for the agent: a shell command
  // is not a prompt and runs the same way there.
  it('runs a ! command in plan mode', async () => {
    const { client, store, calls } = setup({
      'POST /api/sessions/s1/shell': new Response(JSON.stringify({ run_id: 'r1' }), { status: 202 }),
    })
    store.set({ inputMode: 'plan' })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    typeText(box(), '!ls')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(store.get().shellRuns.r1).toBeDefined())
    expect(calls.map((call) => call.path)).toEqual(['/api/sessions/s1/shell'])
  })

  it('creates and opens the session a first ! runs in', async () => {
    const storage = memoryStorage()
    const { client, store, calls } = setup({
      'POST /api/sessions': new Response(JSON.stringify({ id: 's9', title: 'New Session' }), { status: 201 }),
      'POST /api/sessions/s9/shell': new Response(JSON.stringify({ run_id: 'r1' }), { status: 202 }),
    })
    store.set({ selectedSessionId: null })
    render(<Bound client={client} store={store} storage={storage} />)
    typeText(box(), '!ls')
    // The ~new draft is really stored before the run, so the clear below is
    // the run's doing.
    await waitFor(() => expect(loadDraft(storage, null)).toEqual(textDraft('!ls')))
    pressKey(box(), 'Enter')
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s9'))
    expect(store.get().shellRuns.r1).toMatchObject({ sessionId: 's9', command: 'ls' })
    expect(calls.map((call) => call.path)).toEqual(['/api/sessions', '/api/sessions/s9/shell'])
    await waitFor(() => expect(loadDraft(storage, null)).toEqual(emptyDraft))
  })

  it('keeps the new draft and the view when a first ! fails to start', async () => {
    const storage = memoryStorage()
    const { client, store, toasts } = setup({
      'POST /api/sessions': new Response(JSON.stringify({ id: 's9', title: 'New Session' }), { status: 201 }),
      'POST /api/sessions/s9/shell': new Response(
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
    typeText(box(), '!ls')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'Crush is still starting' }]))
    expect(store.get().selectedSessionId).toBeNull()
    expect(store.get().shellRuns).toEqual({})
    expect(readDraft(editorIn(box()))).toEqual(textDraft('!ls'))
    cleanup()
    expect(loadDraft(storage, null)).toEqual(textDraft('!ls'))
  })

  // P2: a first send creates the session, opens it and clears the ~new
  // draft and the attachment rail only once the request went through.
  it('creates the session and clears the ~new draft and files after the first send', async () => {
    const storage = memoryStorage()
    const { client, store, calls } = setup({
      'POST /api/sessions': new Response(JSON.stringify({ id: 's9', title: 'New Session' }), { status: 201 }),
    })
    store.set({ selectedSessionId: null })
    render(<Bound client={client} store={store} storage={storage} />)
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['x'], 'notes.txt', { type: 'text/plain' }))
    typeText(box(), 'Start here')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s9'))
    await waitFor(() => expect(loadDraft(storage, null)).toEqual(emptyDraft))
    expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull()
    const form = calls.find((call) => call.path === '/api/sessions/s9/prompt')?.body as FormData
    expect((form.getAll('attachments')[0] as File).name).toBe('notes.txt')
  })

  it('keeps a file added while a first send is in flight in the session it opens', async () => {
    const storage = memoryStorage()
    const { client, store, calls, gates } = gated(
      { 'POST /api/sessions': new Response(JSON.stringify({ id: 's9', title: 'New Session' }), { status: 201 }) },
      ['POST /api/sessions/s9/prompt'],
    )
    store.set({ selectedSessionId: null })
    render(<Bound client={client} store={store} storage={storage} />)
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['a'], 'sent.txt'))
    typeText(box(), 'start here')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(calls.some((call) => call.path === '/api/sessions/s9/prompt')).toBe(true))
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['b'], 'later.txt'))
    // A real browser runs this continuation outside any event, and React
    // reads window.event to give an update its lane. jsdom can leave a
    // stale event there, which would put a state update in the same lane
    // as the store's sync-lane selection and hide the two-commit race this
    // test exists for. Pin window.event away for the release.
    const originalEvent = Object.getOwnPropertyDescriptor(window, 'event')
    Object.defineProperty(window, 'event', { configurable: true, get: () => undefined })
    try {
      await act(async () => {
        gates.get('POST /api/sessions/s9/prompt')?.release()
      })
    } finally {
      if (originalEvent === undefined) {
        delete (window as { event?: unknown }).event
      } else {
        Object.defineProperty(window, 'event', originalEvent)
      }
    }
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s9'))
    const rail = await screen.findByRole('list', { name: 'Attachments' })
    expect(rail).toHaveTextContent('later.txt')
    expect(rail).not.toHaveTextContent('sent.txt')
  })

  // openedByMe is the one switch whose rail carries. Leaving the session it
  // named ends it, so opening that session again by hand starts from its
  // own rail, not the files someone attached in the ~new view.
  it('does not carry the ~new rail back into a session opened by hand', async () => {
    const storage = memoryStorage()
    const { client, store } = setup({
      'POST /api/sessions': new Response(JSON.stringify({ id: 's9', title: 'New Session' }), { status: 201 }),
    })
    store.set({ selectedSessionId: null })
    render(<Bound client={client} store={store} storage={storage} />)
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['a'], 'sent.txt'))
    typeText(box(), 'start here')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s9'))
    expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull()

    act(() => store.set({ selectedSessionId: null }))
    await waitFor(() => expect(store.get().selectedSessionId).toBeNull())
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['b'], 'leak.txt'))
    expect(screen.getByRole('list', { name: 'Attachments' })).toHaveTextContent('leak.txt')

    act(() => store.selectSession('s9'))
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s9'))
    expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull()
  })

  // The ruling: after a first send succeeds, the ~new editor's remainder
  // (the text typed while the send was in flight) carries into the session
  // the send opened, beside the files added in flight. The sent prefix is
  // dropped with the ~new draft.
  it('carries text typed during a first send into the session it opens', async () => {
    const storage = memoryStorage()
    const { client, store, calls, gates } = gated(
      { 'POST /api/sessions': new Response(JSON.stringify({ id: 's9', title: 'New Session' }), { status: 201 }) },
      ['POST /api/sessions/s9/prompt'],
    )
    store.set({ selectedSessionId: null })
    render(<Bound client={client} store={store} storage={storage} />)
    typeText(box(), 'A')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(calls.some((call) => call.path === '/api/sessions/s9/prompt')).toBe(true))
    typeText(box(), ' B')
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['y'], 'Y.txt'))
    // Pin window.event away for the release, as the file carry's test does:
    // the switch must commit before the success handler reads the rail.
    const originalEvent = Object.getOwnPropertyDescriptor(window, 'event')
    Object.defineProperty(window, 'event', { configurable: true, get: () => undefined })
    try {
      await act(async () => {
        gates.get('POST /api/sessions/s9/prompt')?.release()
      })
    } finally {
      if (originalEvent === undefined) {
        delete (window as { event?: unknown }).event
      } else {
        Object.defineProperty(window, 'event', originalEvent)
      }
    }
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s9'))
    await waitFor(() => expect(readDraft(editorIn(box()))).toEqual(textDraft(' B')))
    expect(screen.getByRole('list', { name: 'Attachments' })).toHaveTextContent('Y.txt')
    expect(loadDraft(storage, null)).toEqual(emptyDraft)

    act(() => store.set({ selectedSessionId: null }))
    await waitFor(() => expect(store.get().selectedSessionId).toBeNull())
    expect(readDraft(editorIn(box()))).toEqual(emptyDraft)
    expect(loadDraft(storage, null)).toEqual(emptyDraft)
  })

  it('keeps the new-session view, the draft and the files when the first send fails', async () => {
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
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['x'], 'notes.txt', { type: 'text/plain' }))
    typeText(box(), 'keep the draft')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(toasts.get()).toHaveLength(1))
    expect(store.get().selectedSessionId).toBe('s1')
    expect(box()).toHaveTextContent('keep the draft')
    expect(screen.getByRole('list', { name: 'Attachments' })).toHaveTextContent('notes.txt')
  })

  // The 32 MiB cap covers the whole multipart body, attachments included,
  // so a combined overflow is a 400. It reaches the error toast, and the
  // composer keeps the draft and the files to trim.
  it('keeps the draft and the files when the form is over the request cap', async () => {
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
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['x'], 'notes.txt', { type: 'text/plain' }))
    typeText(box(), 'too much')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(toasts.get()).toHaveLength(1))
    expect(toasts.get()[0]).toMatchObject({ tone: 'error', text: 'prompt must be multipart form data under 32 MiB' })
    expect(box()).toHaveTextContent('too much')
    expect(screen.getByRole('list', { name: 'Attachments' })).toHaveTextContent('notes.txt')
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

  it('runs a System command from the / menu under its TUI name and clears the trigger', async () => {
    const { client, store, calls } = commandSetup([])
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/reload')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    const options = await within(list).findAllByRole('option')
    expect(options[0]).toHaveTextContent('Reload Configuration')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(calls.some((call) => call.path === '/api/config/reload')).toBe(true))
    expect(calls.find((call) => call.path === '/api/config/reload')?.method).toBe('POST')
    await waitFor(() => expect(readDraft(editorIn(box()))).toEqual(emptyDraft))
  })

  it('opens the model picker from the / menu', async () => {
    const { client, store } = commandSetup([], {
      'GET /api/providers': new Response(JSON.stringify({ choices: [] }), { status: 200 }),
    })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/model')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    await within(list).findAllByRole('option')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(screen.getByRole('searchbox', { name: 'Search models' })).toHaveFocus())
  })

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

  // The rail is the composer's, not the prompt's: a command or MCP run from
  // the ~new view opens the session it created, and the files waiting in
  // the ~new rail are still waiting there for it.
  it('carries the rail into a session a first command run creates', async () => {
    const storage = memoryStorage()
    const { client, store } = commandSetup([helloCommand], {
      'POST /api/sessions': new Response(JSON.stringify({ id: 's9', title: 'New Session' }), { status: 201 }),
    })
    store.set({ selectedSessionId: null })
    render(<Bound client={client} store={store} storage={storage} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['x'], 'notes.txt'))
    typeText(box(), '/hello')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    await within(list).findAllByRole('option')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s9'))
    expect(screen.getByRole('list', { name: 'Attachments' })).toHaveTextContent('notes.txt')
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

  // A draft with a leading command chip and the text after it.
  function chipDraft(id: string, label: string, text: string, session: string, extra: object[] = []) {
    return memoryStorage({
      'crush.drafts': JSON.stringify({
        [session]: [{ kind: 'command', id, label }, ...(text === '' ? [] : [{ kind: 'text', text }]), ...extra],
      }),
    })
  }

  function automationBodies(calls: { body: unknown }[]): unknown[] {
    return calls
      .filter((call) => String(call.body ?? '').includes('"name"'))
      .map((call) => JSON.parse(String(call.body)))
  }

  it('dispatches a leading /note chip to the notes route and toasts it', async () => {
    const { client, store, calls, toasts } = setup()
    const storage = chipDraft('note', '/note', ' buy milk', 's1')
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    pressKey(screen.getByRole('textbox', { name: 'Message' }), 'Enter')
    await waitFor(() => expect(toasts.get()).toMatchObject([{ tone: 'info', text: 'Note added.' }]))
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual(['POST /api/sessions/s1/notes'])
    expect(JSON.parse(String(calls[0].body))).toEqual({ text: 'buy milk' })
    // The dispatched chip and text leave the draft only once the note was
    // added; the request above is the success.
    await waitFor(() => expect(readDraft(editorIn(box())).parts).toEqual([]))
  })

  it('opens the side answer for /ask', async () => {
    const { client, store } = setup({
      'POST /api/sessions/s1/ask': new Response(JSON.stringify({ answer: 'Recursive descent.' }), { status: 200 }),
    })
    const storage = chipDraft('ask', '/ask', ' How?', 's1')
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />)
    pressKey(screen.getByRole('textbox', { name: 'Message' }), 'Enter')
    expect(await screen.findByRole('region', { name: 'Side question' })).toHaveTextContent('Recursive descent.')
  })

  it('closes the side answer on Escape and gives the focus back to the editor', async () => {
    const { client, store } = setup({
      'POST /api/sessions/s1/ask': new Response(JSON.stringify({ answer: 'Recursive descent.' }), { status: 200 }),
    })
    const storage = chipDraft('ask', '/ask', ' How?', 's1')
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />)
    pressKey(box(), 'Enter')
    expect(await screen.findByRole('region', { name: 'Side question' })).toBeInTheDocument()
    pressKey(box(), 'Escape')
    expect(screen.queryByRole('region', { name: 'Side question' })).toBeNull()
    await waitFor(() => expect(box()).toHaveFocus())
  })

  // An Escape the composer acts on is taken, so the session panel's
  // overlay does not close on the same press; one it does not act on is
  // left for the overlay (Ruling R11).
  it('takes an Escape that closes a card and leaves one that closes nothing', async () => {
    const { client, store } = setup({
      'POST /api/sessions/s1/ask': new Response(JSON.stringify({ answer: 'Recursive descent.' }), { status: 200 }),
    })
    const storage = chipDraft('ask', '/ask', ' How?', 's1')
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />)
    pressKey(box(), 'Enter')
    expect(await screen.findByRole('region', { name: 'Side question' })).toBeInTheDocument()
    let kept = true
    act(() => {
      kept = fireEvent.keyDown(box(), { key: 'Escape', cancelable: true })
    })
    expect(kept, 'the Escape that closed the card is taken').toBe(false)
    act(() => {
      kept = fireEvent.keyDown(box(), { key: 'Escape', cancelable: true })
    })
    expect(kept, 'an Escape with no card to close is left alone').toBe(true)
  })

  it('keeps the side answer open on Escape inside the toasts and closes it from the editor', async () => {
    const { client, store, toasts } = setup({
      'POST /api/sessions/s1/ask': new Response(JSON.stringify({ answer: 'Recursive descent.' }), { status: 200 }),
    })
    const storage = chipDraft('ask', '/ask', ' How?', 's1')
    render(
      <ToastContext.Provider value={toasts}>
        <Toaster toasts={toasts} />
        <ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    pressKey(box(), 'Enter')
    expect(await screen.findByRole('region', { name: 'Side question' })).toBeInTheDocument()
    // The toast region keeps Escape for its own dismiss gesture.
    fireEvent.keyDown(screen.getByRole('status'), { key: 'Escape' })
    expect(screen.getByRole('region', { name: 'Side question' })).toBeInTheDocument()
    pressKey(box(), 'Escape')
    expect(screen.queryByRole('region', { name: 'Side question' })).toBeNull()
  })

  // The picker's own Escape is local: the composer's card dismissal never
  // sees it.
  it('keeps the side answer open when Escape closes the model picker', async () => {
    const { client, store } = setup({
      'POST /api/sessions/s1/ask': new Response(JSON.stringify({ answer: 'Recursive descent.' }), { status: 200 }),
      'GET /api/providers': new Response(
        JSON.stringify({
          choices: [
            { provider: 'p', provider_name: 'Provider', id: 'm', name: 'M', context_window: 1, can_reason: false },
          ],
        }),
        { status: 200 },
      ),
    })
    const storage = chipDraft('ask', '/ask', ' How?', 's1')
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />)
    pressKey(box(), 'Enter')
    expect(await screen.findByRole('region', { name: 'Side question' })).toBeInTheDocument()
    const pickerTrigger = screen.getByRole('button', { name: 'Model: M' })
    await userEvent.click(pickerTrigger)
    await screen.findByRole('dialog', { name: 'Model' })
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('region', { name: 'Side question' })).toBeInTheDocument()
    expect(pickerTrigger).toHaveFocus()
    // With the picker shut, Escape on its button is the composer's again.
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('region', { name: 'Side question' })).toBeNull()
  })

  it('shows the handoff for the open session only, and hands off', async () => {
    const { client, store, calls } = setup()
    store.applyFrame({ seq: 3, type: 'plan_ready', payload: { session_id: 's1' } })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Start coding' }))
    expect(calls.at(-1)).toMatchObject({ method: 'POST', path: '/api/plan/handoff' })
    expect(JSON.parse(String(calls.at(-1)?.body))).toEqual({ session_id: 's1', action: 'code' })
    act(() => store.applyFrame({ seq: 4, type: 'plan_ready', payload: { session_id: 's2' } }))
    expect(screen.queryByRole('region', { name: 'Plan ready' })).toBeNull()
  })

  it('switches the permission mode and asks for plan mode', async () => {
    const { client, store, calls } = setup()
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Permissions: Ask' }))
    await userEvent.click(screen.getByRole('radio', { name: /Auto-approve/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Plan mode' }))
    expect(calls.map((call) => [call.path, JSON.parse(String(call.body))])).toEqual([
      ['/api/permissions/mode', { mode: 'yolo' }],
      ['/api/input-mode', { mode: 'plan' }],
    ])
  })

  // Auto-approve is the handoff's own action: the gateway sets yolo on the
  // terminal, and the tab changes no mode of its own.
  it('hands off with auto-approve without changing a mode itself', async () => {
    const { client, store, calls } = setup()
    store.applyFrame({ seq: 3, type: 'plan_ready', payload: { session_id: 's1' } })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Start coding with auto-approve' }))
    expect(calls.map((call) => [call.path, JSON.parse(String(call.body))])).toEqual([
      ['/api/plan/handoff', { session_id: 's1', action: 'code_yolo' }],
    ])
    expect(store.get().permissionMode).toBe('normal')
  })

  it('hands off once while the first handoff is in flight, and keeps the card on a failure', async () => {
    const { client, store, calls, toasts, gates } = gated(
      {
        'POST /api/plan/handoff': new Response(
          JSON.stringify({ code: 'plan_not_ready', error: 'no ready plan to hand off' }),
          { status: 409 },
        ),
      },
      ['POST /api/plan/handoff'],
    )
    store.applyFrame({ seq: 3, type: 'plan_ready', payload: { session_id: 's1' } })
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />
      </ToastContext.Provider>,
    )
    const start = screen.getByRole('button', { name: 'Start coding' })
    await userEvent.dblClick(start)
    expect(calls.filter((call) => call.path === '/api/plan/handoff')).toHaveLength(1)
    expect(start).toHaveAttribute('aria-disabled', 'true')
    await act(async () => {
      gates.get('POST /api/plan/handoff')?.release()
    })
    await waitFor(() => expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'no ready plan to hand off' }]))
    expect(screen.getByRole('region', { name: 'Plan ready' })).toBeInTheDocument()
    await waitFor(() => expect(start).not.toHaveAttribute('aria-disabled'))
  })

  // Keep planning hides the card for the plan it named, not for the tab:
  // the next plan_ready, after the terminal clears the one kept, shows it.
  it('hides the handoff for the kept plan only and shows the next one', async () => {
    const { client, store, calls } = setup()
    store.applyFrame({ seq: 3, type: 'plan_ready', payload: { session_id: 's1' } })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Keep planning' }))
    expect(screen.queryByRole('region', { name: 'Plan ready' })).toBeNull()
    expect(calls).toHaveLength(0)
    // A frame about anything else is not a new plan.
    act(() =>
      store.applyFrame({
        seq: 4,
        type: 'permission_mode_changed',
        payload: { type: 'updated', payload: { mode: 'yolo' } },
      }),
    )
    expect(screen.queryByRole('region', { name: 'Plan ready' })).toBeNull()
    // The terminal clears the kept plan, then reports a new one.
    act(() => store.applyFrame({ seq: 5, type: 'plan_ready', payload: { session_id: '' } }))
    act(() => store.applyFrame({ seq: 6, type: 'plan_ready', payload: { session_id: 's1' } }))
    expect(screen.getByRole('region', { name: 'Plan ready' })).toBeInTheDocument()
  })

  // The plan is global and the hide is tied to it, not to the view: leaving
  // the session and coming back to the same kept plan shows no card.
  it('keeps a kept plan hidden across a session switch and back', async () => {
    const { client, store } = setup()
    store.applyFrame({ seq: 3, type: 'plan_ready', payload: { session_id: 's1' } })
    render(<Bound client={client} store={store} storage={memoryStorage()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Keep planning' }))
    expect(screen.queryByRole('region', { name: 'Plan ready' })).toBeNull()
    act(() => store.selectSession('s2'))
    expect(screen.queryByRole('region', { name: 'Plan ready' })).toBeNull()
    act(() => store.selectSession('s1'))
    expect(screen.queryByRole('region', { name: 'Plan ready' })).toBeNull()
  })

  // Keep planning hides the card, but a new run in the planned session is a
  // revision: the terminal still reports the same plan id, so the run's own
  // status is what says the kept plan is being replaced. The card is not
  // "ready" while that run works, and it shows again when the run settles.
  it('shows a revised plan again after the planned session runs', async () => {
    const { client, store } = setup()
    store.applyFrame({ seq: 3, type: 'plan_ready', payload: { session_id: 's1' } })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Keep planning' }))
    expect(screen.queryByRole('region', { name: 'Plan ready' })).toBeNull()
    act(() =>
      store.applyFrame({ seq: 4, type: 'session_status', payload: { session_id: 's1', status: 'running' } }),
    )
    expect(screen.queryByRole('region', { name: 'Plan ready' })).toBeNull()
    act(() =>
      store.applyFrame({ seq: 5, type: 'session_status', payload: { session_id: 's1', status: 'idle' } }),
    )
    expect(screen.getByRole('region', { name: 'Plan ready' })).toBeInTheDocument()
  })

  // A revision can wait for a permission or a question: pending_interaction
  // is still a live run, so the card stays hidden through it and shows only
  // when the session is idle again.
  it('keeps the plan card hidden while a revision run waits for an answer', async () => {
    const { client, store } = setup()
    store.applyFrame({ seq: 3, type: 'plan_ready', payload: { session_id: 's1' } })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Keep planning' }))
    expect(screen.queryByRole('region', { name: 'Plan ready' })).toBeNull()
    act(() =>
      store.applyFrame({ seq: 4, type: 'session_status', payload: { session_id: 's1', status: 'running' } }),
    )
    expect(screen.queryByRole('region', { name: 'Plan ready' })).toBeNull()
    act(() =>
      store.applyFrame({
        seq: 5,
        type: 'session_status',
        payload: { session_id: 's1', status: 'pending_interaction' },
      }),
    )
    expect(screen.queryByRole('region', { name: 'Plan ready' })).toBeNull()
    act(() =>
      store.applyFrame({ seq: 6, type: 'session_status', payload: { session_id: 's1', status: 'idle' } }),
    )
    expect(screen.getByRole('region', { name: 'Plan ready' })).toBeInTheDocument()
  })

  it('treats a waiting run that never reported running as a revision', async () => {
    const { client, store } = setup()
    store.applyFrame({ seq: 3, type: 'plan_ready', payload: { session_id: 's1' } })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Keep planning' }))
    expect(screen.queryByRole('region', { name: 'Plan ready' })).toBeNull()
    act(() =>
      store.applyFrame({
        seq: 4,
        type: 'session_status',
        payload: { session_id: 's1', status: 'pending_interaction' },
      }),
    )
    expect(screen.queryByRole('region', { name: 'Plan ready' })).toBeNull()
    act(() =>
      store.applyFrame({ seq: 5, type: 'session_status', payload: { session_id: 's1', status: 'idle' } }),
    )
    expect(screen.getByRole('region', { name: 'Plan ready' })).toBeInTheDocument()
  })

  // A bootstrap is a full resync: a revision may have run while the tab was
  // away, so the kept plan is forgotten and the card shows again.
  it('shows a kept plan again after a bootstrap resync', async () => {
    const { client, store } = setup()
    store.applyFrame({ seq: 3, type: 'plan_ready', payload: { session_id: 's1' } })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Keep planning' }))
    expect(screen.queryByRole('region', { name: 'Plan ready' })).toBeNull()
    act(() =>
      store.applyBootstrap({
        ...bootstrap,
        plan_ready_session_id: 's1',
      } as unknown as Bootstrap),
    )
    expect(screen.getByRole('region', { name: 'Plan ready' })).toBeInTheDocument()
  })

  // The editor's Escape takes the handoff's in-flight guard, not a second
  // path around it: a failed handoff must keep the card visible.
  it('holds the editor Escape while a handoff is in flight, and keeps the card when it fails', async () => {
    const { client, store, toasts, gates } = gated(
      {
        'POST /api/sessions/s1/ask': new Response(JSON.stringify({ answer: 'Recursive descent.' }), { status: 200 }),
        'POST /api/plan/handoff': new Response(
          JSON.stringify({ code: 'plan_not_ready', error: 'no ready plan to hand off' }),
          { status: 409 },
        ),
      },
      ['POST /api/plan/handoff'],
    )
    store.applyFrame({ seq: 3, type: 'plan_ready', payload: { session_id: 's1' } })
    const storage = chipDraft('ask', '/ask', ' How?', 's1')
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    pressKey(box(), 'Enter')
    expect(await screen.findByRole('region', { name: 'Side question' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Start coding' }))
    const start = screen.getByRole('button', { name: 'Start coding' })
    expect(start).toHaveAttribute('aria-disabled', 'true')
    // One target, the topmost: the guarded handoff keeps both cards.
    pressKey(box(), 'Escape')
    expect(screen.getByRole('region', { name: 'Plan ready' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Side question' })).toBeInTheDocument()
    await act(async () => {
      gates.get('POST /api/plan/handoff')?.release()
    })
    await waitFor(() => expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'no ready plan to hand off' }]))
    expect(screen.getByRole('region', { name: 'Plan ready' })).toBeInTheDocument()
    // The guard is clear now: the next Escape hides the handoff only.
    pressKey(box(), 'Escape')
    expect(screen.queryByRole('region', { name: 'Plan ready' })).toBeNull()
    expect(screen.getByRole('region', { name: 'Side question' })).toBeInTheDocument()
  })

  // Keep planning gives the editor back even while another card stays: the
  // card above the editor hid, and the caret belongs where the person was.
  it('gives the focus back to the editor after keep planning over a side answer', async () => {
    const { client, store } = setup({
      'POST /api/sessions/s1/ask': new Response(JSON.stringify({ answer: 'Recursive descent.' }), { status: 200 }),
    })
    store.applyFrame({ seq: 3, type: 'plan_ready', payload: { session_id: 's1' } })
    const storage = chipDraft('ask', '/ask', ' How?', 's1')
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />)
    act(() => box().focus())
    pressKey(box(), 'Enter')
    expect(await screen.findByRole('region', { name: 'Side question' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Keep planning' }))
    expect(screen.getByRole('region', { name: 'Side question' })).toBeInTheDocument()
    await waitFor(() => expect(box()).toHaveFocus())
  })

  // The card says what Start coding turns off; a mode frame moves the note.
  it('notes the permission effect of Start coding for a mode that is not Ask', () => {
    const { client, store } = setup()
    store.applyFrame({ seq: 3, type: 'plan_ready', payload: { session_id: 's1' } })
    store.applyFrame({
      seq: 4,
      type: 'permission_mode_changed',
      payload: { type: 'updated', payload: { mode: 'yolo' } },
    })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    expect(screen.getByText('Turns auto-approve off.')).toBeInTheDocument()
    act(() =>
      store.applyFrame({
        seq: 5,
        type: 'permission_mode_changed',
        payload: { type: 'updated', payload: { mode: 'sysadmin' } },
      }),
    )
    expect(screen.getByText('Leaves sysadmin.')).toBeInTheDocument()
    expect(screen.queryByText('Turns auto-approve off.')).toBeNull()
  })

  // The mode is the terminal's: a press asks, a frame moves the chip.
  it('moves the Plan chip only when the terminal reports the mode', async () => {
    const { client, store, calls } = setup()
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    const chip = screen.getByRole('button', { name: 'Plan mode' })
    expect(chip).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(chip)
    expect(calls.map((call) => [call.path, JSON.parse(String(call.body))])).toEqual([
      ['/api/input-mode', { mode: 'plan' }],
    ])
    expect(chip).toHaveAttribute('aria-pressed', 'false')
    act(() => store.applyFrame({ seq: 3, type: 'input_mode_changed', payload: { mode: 'plan' } }))
    expect(chip).toHaveAttribute('aria-pressed', 'true')
  })

  it('marks the Plan chip aria-disabled while its toggle is in flight and sends once', async () => {
    const { client, store, calls, gates } = gated({}, ['POST /api/input-mode'])
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    const chip = screen.getByRole('button', { name: 'Plan mode' })
    await userEvent.dblClick(chip)
    expect(calls.filter((call) => call.path === '/api/input-mode')).toHaveLength(1)
    expect(chip).toHaveAttribute('aria-disabled', 'true')
    await act(async () => {
      gates.get('POST /api/input-mode')?.release()
    })
    await waitFor(() => expect(chip).not.toHaveAttribute('aria-disabled'))
  })

  it('follows the permission mode the terminal reports', () => {
    const { client, store } = setup()
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    expect(screen.getByRole('button', { name: 'Permissions: Ask' })).toBeInTheDocument()
    act(() =>
      store.applyFrame({
        seq: 3,
        type: 'permission_mode_changed',
        payload: { type: 'updated', payload: { mode: 'yolo' } },
      }),
    )
    expect(screen.getByRole('button', { name: 'Permissions: Auto-approve' })).toBeInTheDocument()
    act(() =>
      store.applyFrame({
        seq: 4,
        type: 'permission_mode_changed',
        payload: { type: 'updated', payload: { mode: 'sysadmin' } },
      }),
    )
    expect(screen.getByRole('button', { name: 'Permissions: Sysadmin' })).toBeInTheDocument()
  })

  // A toggle the terminal refuses comes back as a global web_error, which
  // the shell forwards as a toast; the chip stays where the terminal is.
  it('leaves a refused Plan toggle to the global error toast', async () => {
    const { client, store, toasts } = setup()
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />
      </ToastContext.Provider>,
    )
    const chip = screen.getByRole('button', { name: 'Plan mode' })
    await userEvent.click(chip)
    expect(chip).toHaveAttribute('aria-pressed', 'false')
    act(() =>
      store.applyFrame({
        seq: 3,
        type: 'web_error',
        payload: {
          session_id: '',
          code: 'agent_busy',
          error: 'Agent is busy, please wait before switching input mode...',
        },
      }),
    )
    const stop = forwardGlobalErrors(store, toasts)
    expect(toasts.get()).toMatchObject([
      { tone: 'error', text: 'Agent is busy, please wait before switching input mode...' },
    ])
    stop()
    expect(chip).toHaveAttribute('aria-pressed', 'false')
  })

  // The permission picker's own Escape is local, like the model picker's:
  // the composer's card dismissal never sees it, and the next Escape does.
  it('keeps the side answer open when Escape closes the permission picker', async () => {
    const { client, store } = setup({
      'POST /api/sessions/s1/ask': new Response(JSON.stringify({ answer: 'Recursive descent.' }), { status: 200 }),
    })
    const storage = chipDraft('ask', '/ask', ' How?', 's1')
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />)
    pressKey(box(), 'Enter')
    expect(await screen.findByRole('region', { name: 'Side question' })).toBeInTheDocument()
    const trigger = screen.getByRole('button', { name: 'Permissions: Ask' })
    await userEvent.click(trigger)
    await screen.findByRole('dialog', { name: 'Permissions' })
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('region', { name: 'Side question' })).toBeInTheDocument()
    expect(trigger).toHaveFocus()
    // With the picker shut, Escape on its button is the composer's again.
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('region', { name: 'Side question' })).toBeNull()
  })

  // The cards above the editor stack in render order, and Escape acts on
  // one of them: the plan handoff first, then the side answer.
  it('lets one Escape target act at a time, the topmost card first', async () => {
    const { client, store } = setup({
      'POST /api/sessions/s1/ask': new Response(JSON.stringify({ answer: 'Recursive descent.' }), { status: 200 }),
    })
    store.applyFrame({ seq: 3, type: 'plan_ready', payload: { session_id: 's1' } })
    const storage = chipDraft('ask', '/ask', ' How?', 's1')
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />)
    pressKey(box(), 'Enter')
    expect(await screen.findByRole('region', { name: 'Side question' })).toBeInTheDocument()
    expect(screen.getAllByRole('region')[0]).toHaveAccessibleName('Plan ready')
    pressKey(box(), 'Escape')
    expect(screen.queryByRole('region', { name: 'Plan ready' })).toBeNull()
    expect(screen.getByRole('region', { name: 'Side question' })).toBeInTheDocument()
    pressKey(box(), 'Escape')
    expect(screen.queryByRole('region', { name: 'Side question' })).toBeNull()
  })

  it('keeps the draft and its chip when a note is refused', async () => {
    const { client, store, toasts, calls } = setup({
      'POST /api/sessions/s1/notes': new Response(
        JSON.stringify({ code: 'note_too_large', error: 'note is over 64 KiB' }),
        { status: 400 },
      ),
    })
    const storage = chipDraft('note', '/note', ' buy milk', 's1')
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    pressKey(box(), 'Enter')
    await waitFor(() => expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'note is over 64 KiB' }]))
    expect(calls.map((call) => call.path)).toEqual(['/api/sessions/s1/notes'])
    // Task 8's rule: only what succeeded is cleared, so the chip and the
    // text are still there for a retry.
    expect(readDraft(editorIn(box()))).toEqual(loadDraft(storage, 's1'))
    expect(readDraft(editorIn(box())).parts).toEqual([
      { kind: 'command', id: 'note', label: '/note' },
      { kind: 'text', text: ' buy milk' },
    ])
  })

  it('refuses a lone /note before creating the session it would need', async () => {
    const { client, store, toasts, calls } = setup()
    const storage = chipDraft('note', '/note', '', '~new')
    store.set({ selectedSessionId: null })
    render(
      <ToastContext.Provider value={toasts}>
        <Bound client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    pressKey(box(), 'Enter')
    await waitFor(() =>
      expect(toasts.get()).toMatchObject([{ tone: 'info', text: 'Write the note after /note.' }]),
    )
    expect(calls).toHaveLength(0)
    expect(store.get().selectedSessionId).toBeNull()
    expect(readDraft(editorIn(box())).parts).toEqual([{ kind: 'command', id: 'note', label: '/note' }])
  })

  it('refuses a stored /compact in the new-session view before any request', async () => {
    const { client, store, toasts, calls } = setup()
    const storage = chipDraft('compact', '/compact', '', '~new')
    store.set({ selectedSessionId: null })
    render(
      <ToastContext.Provider value={toasts}>
        <Bound client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    // The menu does not offer it without a session (TUI parity), but a
    // stored chip from an older draft is refused here, not run.
    pressKey(box(), 'Enter')
    await waitFor(() =>
      expect(toasts.get()).toMatchObject([{ tone: 'info', text: 'Open a session to use /compact.' }]),
    )
    expect(calls).toHaveLength(0)
    expect(store.get().selectedSessionId).toBeNull()
    expect(readDraft(editorIn(box())).parts).toEqual([{ kind: 'command', id: 'compact', label: '/compact' }])
  })

  it('refuses an action that carries a skill chip', async () => {
    const { client, store, toasts, calls } = setup()
    const storage = chipDraft('note', '/note', ' buy milk', 's1', [{ kind: 'skill', name: 'go-tests' }])
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    pressKey(box(), 'Enter')
    await waitFor(() =>
      expect(toasts.get()).toMatchObject([{ tone: 'info', text: 'Actions do not take files or skills.' }]),
    )
    expect(calls).toHaveLength(0)
    expect(readDraft(editorIn(box())).parts).toEqual([
      { kind: 'command', id: 'note', label: '/note' },
      { kind: 'text', text: ' buy milk' },
      { kind: 'skill', name: 'go-tests' },
    ])
  })

  it('refuses an action that carries a mention chip', async () => {
    const { client, store, toasts, calls } = setup()
    const storage = chipDraft('note', '/note', ' buy milk', 's1', [{ kind: 'mention', path: 'a.go' }])
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    pressKey(box(), 'Enter')
    await waitFor(() =>
      expect(toasts.get()).toMatchObject([{ tone: 'info', text: 'Actions do not take files or skills.' }]),
    )
    expect(calls).toHaveLength(0)
    expect(readDraft(editorIn(box())).parts).toEqual([
      { kind: 'command', id: 'note', label: '/note' },
      { kind: 'text', text: ' buy milk' },
      { kind: 'mention', path: 'a.go' },
    ])
  })

  it('refuses an action that carries an attached file', async () => {
    const { client, store, toasts, calls } = setup()
    const storage = chipDraft('note', '/note', ' buy milk', 's1')
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['x'], 'notes.txt'))
    pressKey(box(), 'Enter')
    await waitFor(() =>
      expect(toasts.get()).toMatchObject([{ tone: 'info', text: 'Actions do not take files or skills.' }]),
    )
    expect(calls).toHaveLength(0)
    expect(screen.getByRole('list', { name: 'Attachments' })).toHaveTextContent('notes.txt')
    expect(readDraft(editorIn(box())).parts).toEqual([
      { kind: 'command', id: 'note', label: '/note' },
      { kind: 'text', text: ' buy milk' },
    ])
  })

  it('refuses an unknown stored action chip plainly', async () => {
    const { client, store, toasts, calls } = setup()
    const storage = chipDraft('bogus', '/bogus', '', 's1')
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    pressKey(box(), 'Enter')
    await waitFor(() =>
      expect(toasts.get()).toMatchObject([{ tone: 'info', text: 'That action is not available.' }]),
    )
    expect(calls).toHaveLength(0)
    expect(readDraft(editorIn(box())).parts).toEqual([{ kind: 'command', id: 'bogus', label: '/bogus' }])
  })

  it('keeps the new-session view and the draft when the first action fails', async () => {
    const storage = chipDraft('goal', '/goal', ' ship it', '~new')
    const { client, store, toasts, calls } = setup({
      'POST /api/sessions': new Response(JSON.stringify({ id: 's9', title: 'New Session' }), { status: 201 }),
      'POST /api/sessions/s9/automation': new Response(
        JSON.stringify({ code: 'automation_failed', error: 'The command could not run.' }),
        { status: 500 },
      ),
    })
    store.set({ selectedSessionId: null })
    render(
      <ToastContext.Provider value={toasts}>
        <Bound client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    pressKey(box(), 'Enter')
    await waitFor(() =>
      expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'The command could not run.' }]),
    )
    expect(store.get().selectedSessionId).toBeNull()
    expect(calls.map((call) => call.path)).toEqual(['/api/sessions', '/api/sessions/s9/automation'])
    expect(readDraft(editorIn(box())).parts).toEqual([
      { kind: 'command', id: 'goal', label: '/goal' },
      { kind: 'text', text: ' ship it' },
    ])
    cleanup()
    expect(loadDraft(storage, null).parts).toEqual([
      { kind: 'command', id: 'goal', label: '/goal' },
      { kind: 'text', text: ' ship it' },
    ])
  })

  it('starts one /compact and sends no prompt while it is pending', async () => {
    const { client, store, calls, gates } = gated({}, ['POST /api/sessions/s1/summarize'])
    const storage = chipDraft('compact', '/compact', '', 's1')
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />)
    pressKey(box(), 'Enter')
    await waitFor(() => expect(calls.filter((call) => call.path === '/api/sessions/s1/summarize')).toHaveLength(1))
    // A second Enter while the action is in flight must not run it again,
    // and must not turn the chip into a prompt.
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(calls.filter((call) => call.path === '/api/sessions/s1/summarize')).toHaveLength(1)
    expect(calls.filter((call) => call.path.endsWith('/prompt'))).toHaveLength(0)
    expect(screen.getByRole('form', { name: 'Composer' })).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    await act(async () => {
      gates.get('POST /api/sessions/s1/summarize')?.release()
    })
    await waitFor(() => expect(screen.getByRole('form', { name: 'Composer' })).toHaveAttribute('aria-busy', 'false'))
    expect(calls.filter((call) => call.path.endsWith('/prompt'))).toHaveLength(0)
  })

  it('shows the goal reply and sends its status, clear and hide', async () => {
    const reply = new Response(JSON.stringify({ reply: 'Goal set: ship the parser' }), { status: 200 })
    const { client, store, calls } = setup({ 'POST /api/sessions/s1/automation': reply })
    const storage = chipDraft('goal', '/goal', ' ship the parser', 's1')
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />)
    pressKey(box(), 'Enter')
    const strip = await screen.findByRole('region', { name: 'Goal' })
    expect(strip).toHaveTextContent('Goal set: ship the parser')
    await waitFor(() => expect(automationBodies(calls)).toEqual([{ name: 'goal', args: 'ship the parser' }]))
    await userEvent.click(screen.getByRole('button', { name: 'Goal status' }))
    await waitFor(() => expect(automationBodies(calls).at(-1)).toEqual({ name: 'goal', args: 'status' }))
    await userEvent.click(screen.getByRole('button', { name: 'Clear the goal' }))
    await waitFor(() => expect(automationBodies(calls).at(-1)).toEqual({ name: 'goal', args: 'clear' }))
    await userEvent.click(screen.getByRole('button', { name: 'Hide the goal' }))
    expect(screen.queryByRole('region', { name: 'Goal' })).toBeNull()
  })

  it('offers only the session-free Crush actions in the new-session view', async () => {
    const { client, store } = setup()
    store.set({ selectedSessionId: null })
    render(<Bound client={client} store={store} storage={memoryStorage()} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    const group = await within(list).findByRole('group', { name: 'Crush' })
    await waitFor(() => expect(within(group).getAllByRole('option')).toHaveLength(3))
    // TUI parity: compact, export and ask act on a session that does not
    // exist yet, so the group leaves them out.
    expect(within(group).getAllByRole('option').map((option) => option.firstElementChild?.textContent)).toEqual([
      '/goal',
      '/loop',
      '/note',
    ])
  })

  it('keeps the typed /compact in the draft when the menu pick is refused', async () => {
    const storage = memoryStorage()
    const { client, store, toasts, calls } = commandSetup([], {
      'POST /api/sessions/s1/summarize': new Response(
        JSON.stringify({ code: 'summarize_failed', error: 'The session is busy' }),
        { status: 409 },
      ),
    })
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/compact')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    await within(list).findAllByRole('option')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'The session is busy' }]))
    // The typed trigger is the pick's to keep until the action succeeds.
    expect(readDraft(editorIn(box()))).toEqual(textDraft('/compact'))
    cleanup()
    expect(loadDraft(storage, 's1')).toEqual(textDraft('/compact'))
    expect(calls.filter((call) => call.path.endsWith('/prompt'))).toHaveLength(0)
  })

  it('runs /compact from the menu once and keeps its token shut', async () => {
    const { client, store, calls } = commandSetup([])
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/comp')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    // The Crush group leads the menu, before the gateway's own sources.
    expect(within(list).getByRole('group', { name: 'Crush' })).toBeInTheDocument()
    await within(list).findAllByRole('option')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(calls.filter((call) => call.path === '/api/sessions/s1/summarize')).toHaveLength(1))
    expect(calls.filter((call) => call.path.endsWith('/prompt'))).toHaveLength(0)
    await waitFor(() => expect(readDraft(editorIn(box()))).toEqual(emptyDraft))
    // The pick latched the token: a second Enter neither reopens the menu
    // nor sends the picked text as a prompt.
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(calls.filter((call) => call.path === '/api/sessions/s1/summarize')).toHaveLength(1)
    expect(calls.filter((call) => call.path.endsWith('/prompt'))).toHaveLength(0)
  })

  it('opens the session a first action created and clears the ~new draft', async () => {
    const storage = chipDraft('goal', '/goal', ' ship the parser', '~new')
    const { client, store, calls } = setup({
      'POST /api/sessions': new Response(JSON.stringify({ id: 's9', title: 'New Session' }), { status: 201 }),
      'POST /api/sessions/s9/automation': new Response(
        JSON.stringify({ reply: 'Goal set: ship the parser' }),
        { status: 200 },
      ),
    })
    store.set({ selectedSessionId: null })
    render(<Bound client={client} store={store} storage={storage} />)
    pressKey(box(), 'Enter')
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s9'))
    expect(calls.map((call) => call.path)).toEqual(['/api/sessions', '/api/sessions/s9/automation'])
    // The goal reply belongs to the session the action created, so opening
    // that session shows the strip instead of clearing it.
    expect(await screen.findByRole('region', { name: 'Goal' })).toHaveTextContent('Goal set: ship the parser')
    // The chip left the ~new draft only because the action went through.
    await waitFor(() => expect(loadDraft(storage, null)).toEqual(emptyDraft))
  })

  it('drops a side answer that lands after a switch and keeps the other draft', async () => {
    const storage = memoryStorage({
      'crush.drafts': JSON.stringify({
        s1: [{ kind: 'command', id: 'ask', label: '/ask' }, { kind: 'text', text: ' How?' }],
        s2: [{ kind: 'text', text: 'second draft' }],
      }),
    })
    const { client, store, calls, gates } = gated(
      { 'POST /api/sessions/s1/ask': new Response(JSON.stringify({ answer: 'Recursive descent.' }), { status: 200 }) },
      ['POST /api/sessions/s1/ask'],
    )
    // s2 is live, so the bootstrap prune keeps its stored draft.
    store.set({ sessions: [...store.get().sessions, { ...bootstrap.sessions[0], id: 's2', title: 'Two' }] })
    render(<Bound client={client} store={store} storage={storage} />)
    pressKey(box(), 'Enter')
    await waitFor(() => expect(calls.filter((call) => call.path === '/api/sessions/s1/ask')).toHaveLength(1))
    act(() => store.selectSession('s2'))
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s2'))
    await waitFor(() => expect(readDraft(editorIn(box()))).toEqual(textDraft('second draft')))
    await act(async () => {
      gates.get('POST /api/sessions/s1/ask')?.release()
    })
    // The answer belongs to the session it came from; the draft that was
    // dispatched there is cleared, the one on screen is not.
    expect(screen.queryByRole('region', { name: 'Side question' })).toBeNull()
    expect(readDraft(editorIn(box()))).toEqual(textDraft('second draft'))
    cleanup()
    expect(loadDraft(storage, 's1')).toEqual(emptyDraft)
    expect(loadDraft(storage, 's2')).toEqual(textDraft('second draft'))
  })

  it('names the session in an export result that lands after a switch', async () => {
    const storage = chipDraft('export', '/export', '', 's1')
    const { client, store, toasts, calls, gates } = gated(
      { 'POST /api/sessions/s1/export': new Response(JSON.stringify({ path: '/repo/session.md' }), { status: 200 }) },
      ['POST /api/sessions/s1/export'],
    )
    render(
      <ToastContext.Provider value={toasts}>
        <Bound client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    pressKey(box(), 'Enter')
    await waitFor(() => expect(calls.filter((call) => call.path === '/api/sessions/s1/export')).toHaveLength(1))
    act(() => store.selectSession('s2'))
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s2'))
    await act(async () => {
      gates.get('POST /api/sessions/s1/export')?.release()
    })
    // A result that is only news still lands, naming the session it came
    // from so it cannot be mistaken for the one on screen.
    await waitFor(() =>
      expect(toasts.get()).toMatchObject([{ tone: 'info', text: 'One: Exported to /repo/session.md' }]),
    )
  })

  it('names the session in an error that lands after a switch', async () => {
    const storage = chipDraft('export', '/export', '', 's1')
    const { client, store, toasts, calls, gates } = gated(
      {
        'POST /api/sessions/s1/export': new Response(
          JSON.stringify({ code: 'export_failed', error: 'disk is full' }),
          { status: 500 },
        ),
      },
      ['POST /api/sessions/s1/export'],
    )
    render(
      <ToastContext.Provider value={toasts}>
        <Bound client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    pressKey(box(), 'Enter')
    await waitFor(() => expect(calls.filter((call) => call.path === '/api/sessions/s1/export')).toHaveLength(1))
    act(() => store.selectSession('s2'))
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s2'))
    await act(async () => {
      gates.get('POST /api/sessions/s1/export')?.release()
    })
    await waitFor(() => expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'One: disk is full' }]))
  })

  it('hides the side answer when the session changes and shows it again on return', async () => {
    const { client, store } = setup({
      'POST /api/sessions/s1/ask': new Response(JSON.stringify({ answer: 'Recursive descent.' }), { status: 200 }),
    })
    const storage = chipDraft('ask', '/ask', ' How?', 's1')
    render(<Bound client={client} store={store} storage={storage} />)
    pressKey(box(), 'Enter')
    expect(await screen.findByRole('region', { name: 'Side question' })).toBeInTheDocument()
    act(() => store.selectSession('s2'))
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s2'))
    expect(screen.queryByRole('region', { name: 'Side question' })).toBeNull()
    // The answer belongs to s1; coming back shows s1's answer, never s2's.
    act(() => store.selectSession('s1'))
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s1'))
    expect(await screen.findByRole('region', { name: 'Side question' })).toHaveTextContent('Recursive descent.')
  })

  it('hides the goal strip when the session changes and shows it again on return', async () => {
    const { client, store } = setup({
      'POST /api/sessions/s1/automation': new Response(JSON.stringify({ reply: 'Goal set.' }), { status: 200 }),
    })
    const storage = chipDraft('goal', '/goal', ' ship it', 's1')
    render(<Bound client={client} store={store} storage={storage} />)
    pressKey(box(), 'Enter')
    expect(await screen.findByRole('region', { name: 'Goal' })).toBeInTheDocument()
    act(() => store.selectSession('s2'))
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s2'))
    expect(screen.queryByRole('region', { name: 'Goal' })).toBeNull()
    act(() => store.selectSession('s1'))
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s1'))
    expect(await screen.findByRole('region', { name: 'Goal' })).toHaveTextContent('Goal set.')
  })

  it('finishes a pick in the session it came from, never in the one on screen', async () => {
    const storage = memoryStorage({
      'crush.drafts': JSON.stringify({ s2: [{ kind: 'text', text: '/compact' }] }),
    })
    const { client, store, calls, gates } = gated(
      { 'GET /api/commands': new Response(JSON.stringify({ commands: [] }), { status: 200 }) },
      ['POST /api/sessions/s1/summarize'],
    )
    // s2 is live, so the bootstrap prune keeps its stored draft.
    store.set({ sessions: [...store.get().sessions, { ...bootstrap.sessions[0], id: 's2', title: 'Two' }] })
    render(<Bound client={client} store={store} storage={storage} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/compact')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    await within(list).findAllByRole('option')
    pressKey(box(), 'Enter')
    await waitFor(() => expect(calls.filter((call) => call.path === '/api/sessions/s1/summarize')).toHaveLength(1))
    act(() => store.selectSession('s2'))
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s2'))
    await waitFor(() => expect(readDraft(editorIn(box()))).toEqual(textDraft('/compact')))
    await act(async () => {
      gates.get('POST /api/sessions/s1/summarize')?.release()
    })
    // The pick settles in s1: the s2 editor keeps its identical trigger.
    await waitFor(() => expect(calls.filter((call) => call.path.endsWith('/prompt'))).toHaveLength(0))
    expect(readDraft(editorIn(box()))).toEqual(textDraft('/compact'))
    cleanup()
    expect(loadDraft(storage, 's1')).toEqual(emptyDraft)
    expect(loadDraft(storage, 's2')).toEqual(textDraft('/compact'))
  })

  it("keeps another session's answer when Escape is pressed in this one", async () => {
    const { client, store } = setup({
      'POST /api/sessions/s1/ask': new Response(JSON.stringify({ answer: 'Recursive descent.' }), { status: 200 }),
    })
    const storage = chipDraft('ask', '/ask', ' How?', 's1')
    render(<Bound client={client} store={store} storage={storage} />)
    pressKey(box(), 'Enter')
    expect(await screen.findByRole('region', { name: 'Side question' })).toBeInTheDocument()
    act(() => store.selectSession('s2'))
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s2'))
    expect(screen.queryByRole('region', { name: 'Side question' })).toBeNull()
    // Escape in s2 must not take s1's card with it.
    pressKey(box(), 'Escape')
    act(() => store.selectSession('s1'))
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s1'))
    expect(await screen.findByRole('region', { name: 'Side question' })).toHaveTextContent('Recursive descent.')
    // In the session the card belongs to, Escape closes it.
    pressKey(box(), 'Escape')
    expect(screen.queryByRole('region', { name: 'Side question' })).toBeNull()
  })

  it('closes the side answer from its Close button and returns the focus to the editor', async () => {
    const { client, store } = commandSetup([], {
      'POST /api/sessions/s1/automation': new Response(JSON.stringify({ reply: 'Goal set.' }), { status: 200 }),
      'POST /api/sessions/s1/ask': new Response(JSON.stringify({ answer: 'Recursive descent.' }), { status: 200 }),
    })
    const storage = chipDraft('goal', '/goal', ' ship it', 's1')
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    // A goal strip first, so another card stays open under the answer.
    pressKey(box(), 'Enter')
    expect(await screen.findByRole('region', { name: 'Goal' })).toBeInTheDocument()
    typeText(box(), '/ask')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    await within(list).findAllByRole('option')
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    typeText(box(), ' How?')
    pressKey(box(), 'Enter')
    expect(await screen.findByRole('region', { name: 'Side question' })).toHaveTextContent('Recursive descent.')
    expect(screen.getByRole('region', { name: 'Goal' })).toBeInTheDocument()
    const close = screen.getByRole('button', { name: 'Close the side answer' })
    close.focus()
    pressKey(close, 'Escape')
    expect(screen.queryByRole('region', { name: 'Side question' })).toBeNull()
    expect(screen.getByRole('region', { name: 'Goal' })).toBeInTheDocument()
    // The goal strip keeps the composer's card slot occupied, so the focus
    // comes from the side answer itself and never falls to the body.
    await waitFor(() => expect(box()).toHaveFocus())
  })

  // A stored draft of text and mention chips, one per path.
  function mentionDraft(text: string, paths: string[], session = 's1') {
    return memoryStorage({
      'crush.drafts': JSON.stringify({
        [session]: [{ kind: 'text', text }, ...paths.map((path) => ({ kind: 'mention', path }))],
      }),
    })
  }

  it('completes a file after @, chips it and sends it as a mention', async () => {
    const { client, store, calls } = setup({
      'GET /api/complete/files?q=pars': new Response(
        JSON.stringify({ files: ['internal/parser.go', 'README.md'], truncated: false }),
        { status: 200 },
      ),
    })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    const textbox = box()
    await waitFor(() => expect(textbox).toHaveAttribute('data-extras', extrasMarker))
    typeText(textbox, 'Fix @pars')
    const files = await screen.findByRole('listbox', { name: 'Files' })
    // A nested file names its directory beside its base; a root file has
    // no directory to name, so its accessible name is just its base.
    expect(within(files).getByRole('option', { name: 'parser.go, internal' })).toBeVisible()
    expect(within(files).getByRole('option', { name: 'README.md' })).toBeVisible()
    pressKey(textbox, 'Enter')
    await act(async () => undefined)
    expect(textbox.querySelector('[data-chip="mention"]')).toHaveTextContent('@internal/parser.go')
    pressKey(textbox, 'Enter')
    await waitFor(() => expect(calls.some((call) => call.path === '/api/sessions/s1/prompt')).toBe(true))
    const form = calls.find((call) => call.path === '/api/sessions/s1/prompt')?.body as FormData
    expect(form.get('prompt')).toBe('Fix @internal/parser.go')
    expect(form.getAll('mentions')).toEqual(['internal/parser.go'])
  })

  it('aborts an earlier file completion when the query moves on, without a toast', async () => {
    const { client, store, toasts, calls } = gated(
      {
        'GET /api/complete/files?q=a': new Response(JSON.stringify({ files: [] }), { status: 200 }),
        'GET /api/complete/files?q=ab': new Response(JSON.stringify({ files: ['ab.go'] }), { status: 200 }),
      },
      ['GET /api/complete/files?q=a'],
    )
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />
      </ToastContext.Provider>,
    )
    const textbox = box()
    await waitFor(() => expect(textbox).toHaveAttribute('data-extras', extrasMarker))
    typeText(textbox, '@a')
    await waitFor(() => expect(calls.some((call) => call.path === '/api/complete/files?q=a')).toBe(true))
    typeText(textbox, 'b')
    await waitFor(() => expect(calls.some((call) => call.path === '/api/complete/files?q=ab')).toBe(true))
    // The first query nobody is looking at anymore was cancelled, and its
    // failure is not news: the Files menu shows only the new answer.
    expect(calls.find((call) => call.path === '/api/complete/files?q=a')?.signal?.aborted).toBe(true)
    expect(toasts.get()).toEqual([])
    const files = await screen.findByRole('listbox', { name: 'Files' })
    expect(within(files).getByRole('option', { name: 'ab.go' })).toBeVisible()
  })

  it('sends a repeated mention once', async () => {
    const storage = memoryStorage({
      'crush.drafts': JSON.stringify({
        s1: [
          { kind: 'text', text: 'Compare ' },
          { kind: 'mention', path: 'a.go' },
          { kind: 'text', text: ' with ' },
          { kind: 'mention', path: 'a.go' },
        ],
      }),
    })
    const { client, store, calls } = setup()
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />)
    pressKey(box(), 'Enter')
    await waitFor(() => expect(calls.some((call) => call.path === '/api/sessions/s1/prompt')).toBe(true))
    const form = calls.find((call) => call.path === '/api/sessions/s1/prompt')?.body as FormData
    expect(form.get('prompt')).toBe('Compare @a.go with @a.go')
    expect(form.getAll('mentions')).toEqual(['a.go'])
  })

  it('shows the mentions the gateway skipped after a successful send', async () => {
    const storage = mentionDraft('Read ', ['docs', 'missing.go', 'big.bin'])
    const { client, store, toasts, calls } = setup({
      'POST /api/sessions/s1/prompt': new Response(
        JSON.stringify({
          accepted: true,
          skipped: [
            { path: 'docs', reason: 'not_a_file' },
            { path: 'missing.go', reason: 'missing' },
            { path: 'big.bin', reason: 'too_large' },
          ],
        }),
        { status: 202 },
      ),
    })
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    const textbox = box()
    pressKey(textbox, 'Enter')
    await waitFor(() =>
      expect(toasts.get()).toMatchObject([
        {
          tone: 'info',
          text: 'Skipped @docs (not a file), @missing.go (not found), @big.bin (too large to attach).',
        },
      ]),
    )
    // The send went through: the draft is delivered and cleared, and the
    // skipped files are the toast's news.
    expect(calls.some((call) => call.path === '/api/sessions/s1/prompt')).toBe(true)
    await waitFor(() => expect(readDraft(editorIn(textbox))).toEqual(emptyDraft))
  })

  it('names the session in a skipped-mentions toast that lands after a switch', async () => {
    const storage = mentionDraft('Read ', ['docs'])
    const { client, store, toasts, calls, gates } = gated(
      {
        'POST /api/sessions/s1/prompt': new Response(
          JSON.stringify({ accepted: true, skipped: [{ path: 'docs', reason: 'not_a_file' }] }),
          { status: 202 },
        ),
      },
      ['POST /api/sessions/s1/prompt'],
    )
    // s2 is live, so the bootstrap prune keeps its stored draft.
    store.set({ sessions: [...store.get().sessions, { ...bootstrap.sessions[0], id: 's2', title: 'Two' }] })
    render(
      <ToastContext.Provider value={toasts}>
        <Bound client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    pressKey(box(), 'Enter')
    await waitFor(() => expect(calls.filter((call) => call.path === '/api/sessions/s1/prompt')).toHaveLength(1))
    act(() => store.selectSession('s2'))
    await waitFor(() => expect(store.get().selectedSessionId).toBe('s2'))
    await act(async () => {
      gates.get('POST /api/sessions/s1/prompt')?.release()
    })
    await waitFor(() =>
      expect(toasts.get()).toMatchObject([{ tone: 'info', text: 'One: Skipped @docs (not a file).' }]),
    )
  })

  it('sends twenty mentions', async () => {
    const paths = Array.from({ length: 20 }, (_, index) => `f${index}.go`)
    const storage = mentionDraft('Read ', paths)
    const { client, store, calls } = setup()
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />)
    pressKey(box(), 'Enter')
    await waitFor(() => expect(calls.some((call) => call.path === '/api/sessions/s1/prompt')).toBe(true))
    const form = calls.find((call) => call.path === '/api/sessions/s1/prompt')?.body as FormData
    expect(form.getAll('mentions')).toEqual(paths)
  })

  it('refuses twenty-one mentions before any request and keeps the draft', async () => {
    const paths = Array.from({ length: 21 }, (_, index) => `f${index}.go`)
    const storage = mentionDraft('Read ', paths)
    const { client, store, toasts, calls } = setup()
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    const textbox = box()
    pressKey(textbox, 'Enter')
    await waitFor(() =>
      expect(toasts.get()).toMatchObject([{ tone: 'info', text: 'A prompt can mention at most 20 files.' }]),
    )
    // Nothing left the tab: no session was created and no prompt posted.
    expect(calls).toHaveLength(0)
    expect(readDraft(editorIn(textbox)).parts.filter((part) => part.kind === 'mention')).toHaveLength(21)
  })

  it('toasts a mention request over the size cap and keeps the draft', async () => {
    const storage = mentionDraft('Read ', ['big.bin'])
    const { client, store, toasts } = setup({
      'POST /api/sessions/s1/prompt': new Response(
        JSON.stringify({
          code: 'mentions_too_large',
          error: 'attachments and mentioned files together are over the 32 MiB request cap',
        }),
        { status: 400 },
      ),
    })
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    const textbox = box()
    pressKey(textbox, 'Enter')
    await waitFor(() =>
      expect(toasts.get()).toMatchObject([
        { tone: 'error', text: 'attachments and mentioned files together are over the 32 MiB request cap' },
      ]),
    )
    expect(readDraft(editorIn(textbox))).toEqual({
      parts: [
        { kind: 'text', text: 'Read ' },
        { kind: 'mention', path: 'big.bin' },
      ],
    })
  })

  it('toasts a refused mention path and keeps the draft', async () => {
    const storage = mentionDraft('Read ', ['../etc/passwd'])
    const { client, store, toasts } = setup({
      'POST /api/sessions/s1/prompt': new Response(
        JSON.stringify({
          code: 'bad_mention',
          error: 'a mention must name a file inside the working directory',
        }),
        { status: 400 },
      ),
    })
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={storage} />
      </ToastContext.Provider>,
    )
    const textbox = box()
    pressKey(textbox, 'Enter')
    await waitFor(() =>
      expect(toasts.get()).toMatchObject([
        { tone: 'error', text: 'a mention must name a file inside the working directory' },
      ]),
    )
    expect(readDraft(editorIn(textbox))).toEqual({
      parts: [
        { kind: 'text', text: 'Read ' },
        { kind: 'mention', path: '../etc/passwd' },
      ],
    })
  })

  // The picker applies the switch route's answer at once: the trigger names
  // the new model before any model_changed frame arrives.
  it('shows the model in the toolbar and applies the answer it gets', async () => {
    const { client, store, calls } = setup({
      'GET /api/providers': new Response(
        JSON.stringify({
          choices: [
            { provider: 'p', provider_name: 'Provider', id: 'm', name: 'M', context_window: 1, can_reason: false },
            {
              provider: 'p',
              provider_name: 'Provider',
              id: 'm2',
              name: 'Model Two',
              context_window: 2,
              can_reason: false,
            },
          ],
        }),
        { status: 200 },
      ),
      'POST /api/models/select': new Response(
        JSON.stringify({ id: 'm2', name: 'Model Two', provider: 'p', context_window: 2, agent_ready: true }),
        { status: 200 },
      ),
    })
    render(<ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Model: M' }))
    await userEvent.click(await screen.findByRole('radio', { name: 'Model Two' }))
    await waitFor(() => expect(store.get().bootstrap?.model.name).toBe('Model Two'))
    expect(screen.getByRole('button', { name: 'Model: Model Two' })).toBeInTheDocument()
    expect(calls.map((call) => call.path)).toEqual(['/api/providers', '/api/models/select'])
    expect(JSON.parse(String(calls[1].body))).toEqual({ type: 'main', provider: 'p', model: 'm2' })
  })

  it('frees a command whose run never answers, saying to check the conversation', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const { client, store, toasts, calls } = gated(
        { 'GET /api/commands': new Response(JSON.stringify({ commands: [fixCommand] }), { status: 200 }) },
        ['POST /api/commands/run'],
      )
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
      fireEvent.change(file, { target: { value: 'parser.go' } })
      fireEvent.click(screen.getByRole('button', { name: 'Run' }))
      await waitFor(() => expect(calls.filter((call) => call.path === '/api/commands/run')).toHaveLength(1))

      await act(async () => {
        await vi.advanceTimersByTimeAsync(composerRequestMs)
      })
      // One answer, one toast: the deadline fired once and the request
      // settled once.
      await waitFor(() =>
        expect(toasts.get()).toMatchObject([{ tone: 'error', text: runTimeoutText }]),
      )
      // The guard is free: the form came back with what was typed, and its
      // Run starts a second run rather than waiting on the first.
      const again = await screen.findByRole('textbox', { name: 'File (required)' })
      expect(again).toHaveValue('parser.go')
      fireEvent.click(screen.getByRole('button', { name: 'Run' }))
      await waitFor(() => expect(calls.filter((call) => call.path === '/api/commands/run')).toHaveLength(2))
      expect(toasts.get()).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('frees the session when a prompt cannot be reached, and sends it again', async () => {
    const calls: string[] = []
    let attempts = 0
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input)
      calls.push(path)
      if (path.endsWith('/prompt')) {
        attempts += 1
        if (attempts === 1) {
          throw new TypeError('Failed to fetch')
        }
      }
      return new Response(JSON.stringify({ accepted: true }), { status: 202 })
    })
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl })
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    const toasts = createToasts()
    render(
      <ToastContext.Provider value={toasts}>
        <ComposerContainer sessionId="s1" client={client} store={store} storage={memoryStorage()} />
      </ToastContext.Provider>,
    )
    typeText(box(), 'Port the parser')
    pressKey(box(), 'Enter')
    await waitFor(() =>
      expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'Crush could not be reached. Try again.' }]),
    )
    // The draft stayed, and the guard is free: the next Enter sends again.
    pressKey(box(), 'Enter')
    await waitFor(() => expect(calls.filter((path) => path.endsWith('/prompt'))).toHaveLength(2))
  })
})
