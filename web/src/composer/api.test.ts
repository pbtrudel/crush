import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiClient, timeoutCode, timeoutText } from '../api/http'
import { memoryStorage } from '../app/storage'
import { askRequestMs, composerRequestMs, createComposerApi, runTimeoutText, type ComposerApi } from './api'

interface Call {
  path: string
  method: string
  body: unknown
  signal: AbortSignal | null | undefined
}

// fake answers each request from a table keyed by "METHOD path" and
// records what was sent, so a test reads the request it caused. A Response
// answer is returned as it is, status and body together.
function fake(answers: Record<string, unknown>) {
  const calls: Call[] = []
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input)
    const method = init?.method ?? 'GET'
    const body = init?.body instanceof FormData ? init.body : init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ path, method, body, signal: init?.signal })
    const answer = answers[`${method} ${path}`]
    if (answer instanceof Response) {
      return answer
    }
    return answer === undefined
      ? new Response(null, { status: 204 })
      : new Response(JSON.stringify(answer), { status: 200 })
  })
  const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl })
  return { api: createComposerApi(client), calls }
}

describe('createComposerApi', () => {
  it('sends a prompt as multipart with its files and mentions', async () => {
    const { api, calls } = fake({ 'POST /api/sessions/s%201/prompt': { accepted: true } })
    const file = new File(['x'], 'shot.png', { type: 'image/png' })
    await api.sendPrompt('s 1', { text: 'Fix @a.go', files: [file], mentions: ['a.go', 'b.go'] })
    expect(calls[0].path).toBe('/api/sessions/s%201/prompt')
    const form = calls[0].body as FormData
    expect(form.get('prompt')).toBe('Fix @a.go')
    expect(form.getAll('attachments')).toHaveLength(1)
    expect(form.getAll('mentions')).toEqual(['a.go', 'b.go'])
  })

  it('reads lists through their envelopes', async () => {
    const { api } = fake({
      'GET /api/commands': { commands: [{ id: 'user:fix', title: 'user:fix', description: '', kind: 'custom', args: [] }] },
      'GET /api/skills': { skills: [{ name: 'go-tests', disabled: false, disabled_globally: false }] },
      'GET /api/mcp/prompts': { prompts: [] },
      'GET /api/complete/files?q=pa%20r': { files: ['internal/parser.go'], truncated: false },
      'GET /api/providers': {
        choices: [{ provider: 'p1', provider_name: 'P', id: 'm1', name: 'M', context_window: 1, can_reason: false }],
        recent: [{ provider: 'p1', id: 'm1' }],
      },
    })
    expect((await api.listCommands())[0].id).toBe('user:fix')
    expect(await api.listSkills()).toEqual([{ name: 'go-tests', description: '', disabled: false, disabled_globally: false }])
    expect(await api.listMcpPrompts()).toEqual([])
    expect(await api.completeFiles('pa r')).toEqual(['internal/parser.go'])
    const providerList = await api.providers()
    expect(providerList.choices[0].effort_levels).toEqual([])
    expect(providerList.recent).toEqual([{ provider: 'p1', id: 'm1' }])
  })

  it('reads an answer without a recent list as no recent models', async () => {
    const { api } = fake({
      'GET /api/providers': {
        choices: [{ provider: 'p1', provider_name: 'P', id: 'm1', name: 'M', context_window: 1, can_reason: false }],
      },
    })
    expect((await api.providers()).recent).toEqual([])
  })

  it('passes an abort signal to the request it starts', async () => {
    const { api, calls } = fake({
      'GET /api/commands': { commands: [] },
      'GET /api/skills': { skills: [] },
      'GET /api/mcp/prompts': { prompts: [] },
      'GET /api/complete/files?q=': { files: [] },
      'GET /api/providers': { choices: [] },
    })
    const controller = new AbortController()
    await api.listCommands(controller.signal)
    await api.listSkills(controller.signal)
    await api.listMcpPrompts(controller.signal)
    await api.completeFiles('', controller.signal)
    await api.providers(controller.signal)
    expect(calls.map((call) => call.signal)).toEqual([
      controller.signal,
      controller.signal,
      controller.signal,
      controller.signal,
      controller.signal,
    ])
  })

  it('answers what the action routes return', async () => {
    const { api, calls } = fake({
      'POST /api/sessions/s1/export': { path: '/repo/session.md' },
      'POST /api/sessions/s1/automation': { reply: 'Goal set.' },
      'POST /api/sessions/s1/remote-control': { state: 'starting' },
      'POST /api/sessions/s1/ask': { answer: 'Recursive descent.' },
      'POST /api/sessions': { id: 's9', title: 'New Session' },
    })
    expect(await api.exportSession('s1')).toBe('/repo/session.md')
    expect(await api.automation('s1', 'goal', 'ship it')).toBe('Goal set.')
    expect(calls.at(-1)?.body).toEqual({ name: 'goal', args: 'ship it' })
    expect(await api.remoteControl('s1')).toBe('starting')
    expect(await api.ask('s1', 'How?')).toBe('Recursive descent.')
    expect(await api.createSession()).toBe('s9')
  })

  it('names the session and the action in the mode routes', async () => {
    const { api, calls } = fake({})
    await api.setPermissionMode('yolo')
    await api.setInputMode('plan')
    await api.handoffPlan('s1', 'code_yolo')
    await api.runMcpPrompt('s1', { id: 'gh:t', client_id: 'gh', prompt_id: 't', title: '', description: '', args: [] }, { topic: 'x' })
    expect(calls.map((call) => [call.method, call.path, call.body])).toEqual([
      ['POST', '/api/permissions/mode', { mode: 'yolo' }],
      ['POST', '/api/input-mode', { mode: 'plan' }],
      ['POST', '/api/plan/handoff', { session_id: 's1', action: 'code_yolo' }],
      ['POST', '/api/mcp/prompts/run', { session_id: 's1', client_id: 'gh', prompt_id: 't', args: { topic: 'x' } }],
    ])
  })

  it('answers the prompt with the mentions the gateway skipped', async () => {
    const { api } = fake({
      'POST /api/sessions/s1/prompt': {
        accepted: true,
        skipped: [
          { path: 'docs', reason: 'not_a_file' },
          { path: 'missing.go', reason: 'missing' },
        ],
      },
    })
    await expect(api.sendPrompt('s1', { text: 'read @docs', files: [], mentions: ['docs', 'missing.go'] })).resolves.toEqual({
      accepted: true,
      skipped: [
        { path: 'docs', reason: 'not_a_file' },
        { path: 'missing.go', reason: 'missing' },
      ],
    })
  })

  it('accepts a prompt answer it cannot fully read', async () => {
    // A reason the tab does not know yet is still a skip it can name.
    const unknownReason = fake({
      'POST /api/sessions/s1/prompt': new Response(
        JSON.stringify({ accepted: true, skipped: [{ path: 'docs', reason: 'changed_later' }] }),
        { status: 202 },
      ),
    })
    await expect(unknownReason.api.sendPrompt('s1', { text: 'read @docs', files: [], mentions: ['docs'] })).resolves.toEqual({
      accepted: true,
      skipped: [{ path: 'docs', reason: 'changed_later' }],
    })

    // A body the schema cannot read is still a 2xx: the prompt was accepted.
    const malformed = fake({
      'POST /api/sessions/s1/prompt': new Response(JSON.stringify({ accepted: 'yes', skipped: 'nope' }), {
        status: 202,
      }),
    })
    await expect(malformed.api.sendPrompt('s1', { text: 'hi', files: [], mentions: [] })).resolves.toEqual({
      accepted: true,
      skipped: [],
    })
  })
})

describe('composer deadlines', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  // hangingApi answers no route: every request waits for an abort.
  function hangingApi() {
    const fetchImpl = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), {
            once: true,
          })
        }),
    )
    return createComposerApi(new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl }))
  }

  it('lets a command run go after its deadline, saying to check the conversation', async () => {
    vi.useFakeTimers()
    const run = hangingApi().runCommand('s1', 'user:fix', {})
    const settled = expect(run).rejects.toMatchObject({ code: timeoutCode, message: runTimeoutText })
    await vi.advanceTimersByTimeAsync(composerRequestMs)
    await settled
  })

  it('bounds an MCP prompt run the same way', async () => {
    vi.useFakeTimers()
    const run = hangingApi().runMcpPrompt(
      's1',
      { id: 'gh:t', client_id: 'gh', prompt_id: 't', title: '', description: '', args: [] },
      {},
    )
    const settled = expect(run).rejects.toMatchObject({ code: timeoutCode, message: runTimeoutText })
    await vi.advanceTimersByTimeAsync(composerRequestMs)
    await settled
  })

  it('bounds every route that answers at once', async () => {
    const routes: [string, (api: ComposerApi) => Promise<unknown>][] = [
      ['cancel', (api) => api.cancel('s1')],
      ['clearQueue', (api) => api.clearQueue('s1')],
      ['attachSkill', (api) => api.attachSkill('go-tests')],
      ['selectModel', (api) => api.selectModel('p', 'm')],
      ['setReasoning', (api) => api.setReasoning({ think: true })],
      ['setPermissionMode', (api) => api.setPermissionMode('yolo')],
      ['setInputMode', (api) => api.setInputMode('plan')],
      ['handoffPlan', (api) => api.handoffPlan('s1', 'code')],
      ['summarize', (api) => api.summarize('s1')],
      ['exportSession', (api) => api.exportSession('s1')],
      ['automation', (api) => api.automation('s1', 'goal', 'ship it')],
      ['remoteControl', (api) => api.remoteControl('s1')],
      ['addNote', (api) => api.addNote('s1', 'buy milk')],
    ]
    for (const [name, run] of routes) {
      vi.useFakeTimers()
      const request = run(hangingApi())
      const settled = expect(request, name).rejects.toMatchObject({ code: timeoutCode, message: timeoutText })
      await vi.advanceTimersByTimeAsync(composerRequestMs)
      await settled
      vi.useRealTimers()
    }
  })

  it('gives the side question its own, longer deadline', async () => {
    vi.useFakeTimers()
    const ask = hangingApi().ask('s1', 'why?')
    let done = false
    void ask.catch(() => {
      done = true
    })
    const settled = expect(ask).rejects.toMatchObject({ code: timeoutCode, message: timeoutText })
    await vi.advanceTimersByTimeAsync(askRequestMs - 1)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await settled
  })

  it('gives a prompt no deadline, because it carries the files and waits', async () => {
    vi.useFakeTimers()
    const send = hangingApi().sendPrompt('s1', { text: 'x', files: [], mentions: [] })
    void send.catch(() => undefined)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('leaves session creation and the lists without a deadline', async () => {
    vi.useFakeTimers()
    const api = hangingApi()
    const requests: Promise<unknown>[] = [
      api.createSession(),
      api.listCommands(),
      api.listMcpPrompts(),
      api.listSkills(),
      api.completeFiles(''),
      api.providers(),
    ]
    for (const request of requests) {
      void request.catch(() => undefined)
    }
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('shell runs', () => {
  it('starts a command and answers its run id, and stops it', async () => {
    const { api, calls } = fake({ 'POST /api/sessions/s1/shell': { run_id: 'r1' } })
    expect(await api.runShell('s1', 'go test ./...')).toBe('r1')
    await api.cancelShell('r 1')
    expect(calls.map((call) => [call.method, call.path, call.body])).toEqual([
      ['POST', '/api/sessions/s1/shell', { command: 'go test ./...' }],
      ['DELETE', '/api/shell/r%201', undefined],
    ])
  })
})
