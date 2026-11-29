import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiClient, HttpError, timeoutCode, timeoutText } from '../api/http'
import { memoryStorage } from '../app/storage'
import { errorText } from '../app/toasts'
import { createInteractionApi, interactionRequestMs, isNotPending, signInRequestMs } from './api'

interface Call {
  path: string
  method: string
  body: unknown
}

function fake(answers: Record<string, Response | unknown>) {
  const calls: Call[] = []
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input)
    const method = init?.method ?? 'GET'
    calls.push({ path, method, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const answer = answers[`${method} ${path}`]
    if (answer instanceof Response) {
      return answer
    }
    return answer === undefined ? new Response(null, { status: 204 }) : new Response(JSON.stringify(answer), { status: 200 })
  })
  const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl })
  return { api: createInteractionApi(client), calls }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('createInteractionApi', () => {
  it('grants, answers and cancels by id', async () => {
    const { api, calls } = fake({
      'POST /api/permissions/grant': { resolved: true },
      'POST /api/questions/answer': { resolved: true },
      'POST /api/questions/cancel': { resolved: true },
    })
    await api.grant('p1', 'allow_session')
    await api.answerQuestions('b1', [{ question_id: 'q1', selected_ids: ['a'] }])
    await api.cancelQuestions('b2')
    expect(calls).toEqual([
      { path: '/api/permissions/grant', method: 'POST', body: { id: 'p1', action: 'allow_session' } },
      {
        path: '/api/questions/answer',
        method: 'POST',
        body: { batch_id: 'b1', answers: [{ question_id: 'q1', selected_ids: ['a'] }] },
      },
      { path: '/api/questions/cancel', method: 'POST', body: { batch_id: 'b2' } },
    ])
  })

  it('sends a secret in the body of its own source route, and a confirm without one', async () => {
    const { api, calls } = fake({})
    await api.answerSecure('pinentry', 'g1', 'hunter2')
    await api.answerSecure('ssh', 'c1', null)
    await api.cancelSecure('ssh', 's1')
    expect(calls).toEqual([
      { path: '/api/pinentry/answer', method: 'POST', body: { id: 'g1', secret: 'hunter2' } },
      { path: '/api/ssh/answer', method: 'POST', body: { id: 'c1' } },
      { path: '/api/ssh/cancel', method: 'POST', body: { id: 's1' } },
    ])
    expect(calls.some((call) => call.path.includes('hunter2'))).toBe(false)
  })

  it('reads the sign-in routes through their schemas', async () => {
    const { api, calls } = fake({
      'GET /api/auth/providers': {
        providers: [
          { id: 'copilot', name: 'GitHub Copilot', configured: false, methods: ['oauth'], oauth_kind: 'device' },
        ],
      },
      'POST /api/auth/provider/key': { signed_in: true, model_applied: false },
      'POST /api/auth/provider/oauth/start': {
        flow_id: 'f1',
        provider: 'copilot',
        state: 'waiting',
        kind: 'device',
        user_code: 'AB-CD',
      },
    })
    expect((await api.signInProviders())[0]).toMatchObject({ id: 'copilot', oauth_kind: 'device' })
    expect(await api.signInKey('anthropic', 'sk-x')).toEqual({ signed_in: true, model_applied: false, reason: '' })
    expect((await api.signInStart('copilot')).user_code).toBe('AB-CD')
    await api.signInCode('f1', 'good-code')
    await api.signInCancel('f1')
    expect(calls.slice(1).map((call) => [call.path, call.body])).toEqual([
      ['/api/auth/provider/key', { provider: 'anthropic', api_key: 'sk-x' }],
      ['/api/auth/provider/oauth/start', { provider: 'copilot' }],
      ['/api/auth/provider/oauth/code', { flow_id: 'f1', code: 'good-code' }],
      ['/api/auth/provider/oauth/cancel', { flow_id: 'f1' }],
    ])
  })

  it('answers null when no sign-in has started', async () => {
    const { api } = fake({
      'GET /api/auth/provider/oauth/status': new Response(
        JSON.stringify({ code: 'no_flow', error: 'no sign-in has started' }),
        { status: 404 },
      ),
    })
    expect(await api.signInStatus()).toBeNull()
  })

  it('tells a request answered elsewhere from a failure', () => {
    expect(isNotPending(new HttpError(404, 'not_pending', 'permission request is no longer pending'))).toBe(true)
    expect(isNotPending(new HttpError(409, 'not_pending', 'The prompt was already answered or has expired.'))).toBe(true)
    expect(isNotPending(new HttpError(500, 'internal', 'x'))).toBe(false)
    expect(isNotPending(new TypeError('Failed to fetch'))).toBe(false)
    expect(isNotPending(new HttpError(0, timeoutCode, timeoutText))).toBe(false)
  })

  // Ruling M2: a key sign-in waits on a provider the gateway gives its own
  // time, so it gets 75 s, not the 30 s an answer to a waiting card gets.
  it('keeps the deadlines the plan rules', () => {
    expect(interactionRequestMs).toBe(30_000)
    expect(signInRequestMs).toBe(75_000)
  })

  it('gives a sign-in request its 75 s deadline', async () => {
    vi.useFakeTimers()
    let signal: AbortSignal | undefined
    const fetchImpl = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      signal = init?.signal ?? undefined
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
      })
    })
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl })
    const api = createInteractionApi(client)
    const outcome = api.signInKey('anthropic', 'sk-x').catch((cause: unknown) => cause)
    await vi.advanceTimersByTimeAsync(signInRequestMs - 1)
    expect(signal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(signal?.aborted).toBe(true)
    expect(await outcome).toMatchObject({ status: 0, code: timeoutCode, message: timeoutText })
  })

  // The key travels in the request body alone: a refusal is the gateway's
  // fixed sentence, and neither the error nor a toast nor the console gets
  // the key.
  it('keeps a refused key out of the error, the toast and the log', async () => {
    const key = 'sk-ant-do-not-print-this'
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { api, calls } = fake({
      'POST /api/auth/provider/key': new Response(
        JSON.stringify({ code: 'key_rejected', error: 'The provider did not accept this key.' }),
        { status: 422 },
      ),
    })
    const cause = await api.signInKey('anthropic', key).catch((reason: unknown) => reason)
    expect(cause).toBeInstanceOf(HttpError)
    expect(cause).toMatchObject({ status: 422, code: 'key_rejected' })
    expect(errorText(cause)).toBe('The provider did not accept this key.')
    expect(errorText(cause)).not.toContain(key)
    expect(String(cause)).not.toContain(key)
    expect(JSON.stringify([...warn.mock.calls, ...log.mock.calls, ...errorLog.mock.calls])).not.toContain(key)
    expect(calls.map((call) => call.path)).toEqual(['/api/auth/provider/key'])
    expect(calls[0].body).toEqual({ provider: 'anthropic', api_key: key })
  })
})
