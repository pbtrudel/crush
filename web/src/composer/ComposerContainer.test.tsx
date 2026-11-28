import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { ApiClient } from '../api/http'
import type { Bootstrap } from '../api/wire'
import { memoryStorage } from '../app/storage'
import { ToastContext, createToasts } from '../app/toasts'
import { createAppStore } from '../store/app'
import { useStore } from '../store/store'
import ComposerContainer from './ComposerContainer'
import { emptyDraft, textDraft } from './draft'
import { loadDraft } from './drafts'
import { pressKey, typeText } from './testing'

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

function box(): HTMLElement {
  return screen.getByRole('textbox', { name: 'Message' })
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
})
