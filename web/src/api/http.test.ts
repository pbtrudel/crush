import { afterEach, describe, expect, it, vi } from 'vitest'

import { memoryStorage } from '../app/storage'
import { ApiClient, HttpError, readTokenFromHash, stripTokenFromUrl, timeoutCode, timeoutText } from './http'

describe('readTokenFromHash', () => {
  it('reads the launch token', () => {
    expect(readTokenFromHash('#t=abc123')).toBe('abc123')
  })

  it('reads it beside another fragment field', () => {
    expect(readTokenFromHash('#panel=files&t=abc123')).toBe('abc123')
  })

  it('answers null when there is no token', () => {
    expect(readTokenFromHash('')).toBeNull()
    expect(readTokenFromHash('#panel=files')).toBeNull()
  })

  it('answers null for a malformed escape, so boot does not throw', () => {
    expect(readTokenFromHash('#t=%E0%A4%A')).toBeNull()
  })
})

describe('stripTokenFromUrl', () => {
  it('keeps the path and the query', () => {
    const history = { replaceState: vi.fn() } as unknown as History
    stripTokenFromUrl({ pathname: '/sessions/s1', search: '?x=1' } as Location, history)
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/sessions/s1?x=1')
  })
})

describe('ApiClient', () => {
  it('exchanges a token and keeps it in the storage it was given', async () => {
    const storage = memoryStorage()
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }))
    const client = new ApiClient({ storage, fetchImpl })
    await client.authenticate('abc123')
    expect(fetchImpl).toHaveBeenCalledWith('/api/auth', expect.objectContaining({ method: 'POST' }))
    expect(storage.getItem('crush.token')).toBe('abc123')
    expect(client.authenticated).toBe(true)
    expect(client.wsProtocols()).toEqual(['crush.v2', 'crush.auth.abc123'])
  })

  it('refuses a token the gateway rejects', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ error: 'invalid token', code: 'unauthorized' }), { status: 401 }),
    )
    const client = new ApiClient({ storage: memoryStorage(), fetchImpl })
    await expect(client.authenticate('nope')).rejects.toBeInstanceOf(HttpError)
    expect(client.authenticated).toBe(false)
  })

  it('sends the bearer header and parses JSON', async () => {
    const storage = memoryStorage()
    const fetchImpl = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
    )
    const client = new ApiClient({ storage, fetchImpl })
    client.setToken('abc123')
    await expect(client.get<{ ok: boolean }>('/api/health')).resolves.toEqual({ ok: true })
    const [, init] = fetchImpl.mock.calls[0]
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer abc123' })
  })

  it('answers 204 with undefined, not a parse error', async () => {
    const client = new ApiClient({
      storage: memoryStorage(),
      fetchImpl: vi.fn(async () => new Response(null, { status: 204 })),
    })
    client.setToken('abc123')
    await expect(client.send('DELETE', '/api/sessions/s1')).resolves.toBeUndefined()
  })

  it('answers 202 with an empty body too, which is what follow does', async () => {
    const client = new ApiClient({
      storage: memoryStorage(),
      fetchImpl: vi.fn(async () => new Response('', { status: 202 })),
    })
    client.setToken('abc123')
    await expect(client.send('POST', '/api/follow', { session_id: 's1' })).resolves.toBeUndefined()
  })

  it('posts a form with the bearer header and no content type of its own', async () => {
    const storage = memoryStorage({ 'crush.token': 'abc' })
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ accepted: true }), { status: 202 }),
    )
    const client = new ApiClient({ storage, fetchImpl })
    const form = new FormData()
    form.append('prompt', 'hi')
    await expect(client.sendForm('/api/sessions/s1/prompt', form)).resolves.toEqual({ accepted: true })
    const init = fetchImpl.mock.calls[0][1] as RequestInit
    expect(init.method).toBe('POST')
    expect(init.body).toBe(form)
    // The browser writes the multipart boundary; a header set here would
    // lose it.
    expect(init.headers).toEqual({ Authorization: 'Bearer abc' })
  })

  it('throws the gateway sentence for a refused form', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ code: 'empty_prompt', error: 'prompt is empty' }), { status: 400 }),
    )
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 'abc' }), fetchImpl })
    await expect(client.sendForm('/api/sessions/s1/prompt', new FormData())).rejects.toMatchObject({
      status: 400,
      code: 'empty_prompt',
      message: 'prompt is empty',
    })
  })

  it('reads a raw answer with its type and the bearer header', async () => {
    const fetchImpl = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response('# Guide\n', { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }),
    )
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl })
    const { type, blob } = await client.getBlob('/api/workspace/file?path=a.md')
    expect(type).toBe('text/plain; charset=utf-8')
    expect(await readBlobText(blob)).toBe('# Guide\n')
    const init = fetchImpl.mock.calls[0][1]
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer t')
    expect(init?.method).toBe('GET')
  })

  it('throws the gateway refusal of a raw read', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: 'the path is outside the working directory', code: 'outside_workspace' }), {
          status: 403,
        }),
    )
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl })
    await expect(client.getBlob('/api/workspace/file?path=..')).rejects.toMatchObject({
      status: 403,
      code: 'outside_workspace',
    })
  })

  it('turns an error envelope into an HttpError', async () => {
    const client = new ApiClient({
      storage: memoryStorage(),
      fetchImpl: vi.fn(async () =>
        new Response(JSON.stringify({ error: 'Crush is working in this session', code: 'session_busy' }), { status: 409 }),
      ),
    })
    client.setToken('abc123')
    await expect(client.send('DELETE', '/api/sessions/s1')).rejects.toMatchObject({
      status: 409,
      code: 'session_busy',
      message: 'Crush is working in this session',
    })
  })

  it('never puts the token in an error message', async () => {
    const client = new ApiClient({
      storage: memoryStorage(),
      fetchImpl: vi.fn(async () => new Response('<html>nope</html>', { status: 500 })),
    })
    client.setToken('secret-token')
    const error = await client.send('GET', '/api/health').then(
      () => null,
      (err: HttpError) => err,
    )
    expect(error).toBeInstanceOf(HttpError)
    expect(error?.message).not.toContain('secret-token')
    expect(error?.message).toBe('the gateway answered 500')
  })

  it('refuses to send without a token', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }))
    const client = new ApiClient({ storage: memoryStorage(), fetchImpl })
    await expect(client.get('/api/health')).rejects.toMatchObject({ status: 401, code: 'unauthorized' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('calls the default fetch as a global, not as a client method', async () => {
    // A window method called as a property of another object is refused by
    // the browser with "Illegal invocation", which the jsdom stub never
    // showed: the browser suite found it on the first boot.
    const receivers: unknown[] = []
    vi.stubGlobal('fetch', function (this: unknown) {
      receivers.push(this)
      return Promise.resolve(new Response('{}', { status: 200 }))
    })
    try {
      const client = new ApiClient({ storage: memoryStorage() })
      client.setToken('abc123')
      await expect(client.get('/api/health')).resolves.toEqual({})
    } finally {
      vi.unstubAllGlobals()
    }
    expect(receivers).toEqual([globalThis])
  })

  it('forgets the token on clearToken', () => {
    const storage = memoryStorage()
    const client = new ApiClient({ storage })
    client.setToken('abc123')
    client.clearToken()
    expect(client.authenticated).toBe(false)
    expect(storage.getItem('crush.token')).toBeNull()
    expect(client.wsProtocols()).toEqual(['crush.v2', 'crush.auth.'])
  })
})

// readBlobText reads a blob's bytes: jsdom's Blob has no text(), so a test
// reads it the way the browser sends it, through a reader.
function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.readAsText(blob)
  })
}

// hanging is a fetch that never answers on its own: it settles only when
// its signal aborts, the way a real fetch does.
function hanging() {
  return vi.fn(
    (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')), {
          once: true,
        })
      }),
  )
}

describe('request deadlines', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('rejects a request that outlives its deadline with the timeout error', async () => {
    vi.useFakeTimers()
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl: hanging() })
    const request = client.send('POST', '/api/commands/run', {}, { timeoutMs: 1000 })
    const settled = expect(request).rejects.toMatchObject({ status: 0, code: timeoutCode, message: timeoutText })
    await vi.advanceTimersByTimeAsync(1000)
    await settled
  })

  it('puts a deadline on a form too', async () => {
    vi.useFakeTimers()
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl: hanging() })
    const request = client.sendForm('/api/sessions/s1/prompt', new FormData(), { timeoutMs: 1000 })
    const settled = expect(request).rejects.toMatchObject({ code: timeoutCode })
    await vi.advanceTimersByTimeAsync(1000)
    await settled
  })

  it("keeps the caller's own abort an abort", async () => {
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl: hanging() })
    const controller = new AbortController()
    const request = client.get('/api/commands', { signal: controller.signal, timeoutMs: 60_000 })
    controller.abort()
    await expect(request).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('clears the deadline once the answer is read', async () => {
    vi.useFakeTimers()
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }))
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl })
    await expect(client.send('POST', '/api/x', {}, { timeoutMs: 1000 })).resolves.toEqual({ ok: true })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('clears the deadline when the request fails fast too', async () => {
    vi.useFakeTimers()
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ error: 'nope', code: 'refused' }), { status: 400 }),
    )
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl })
    await expect(client.send('POST', '/api/x', {}, { timeoutMs: 1000 })).rejects.toMatchObject({ status: 400 })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('puts a deadline on a raw read too', async () => {
    vi.useFakeTimers()
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl: hanging() })
    const read = client.getBlob('/api/workspace/file?path=a', { timeoutMs: 1000 })
    const settled = expect(read).rejects.toMatchObject({ status: 0, code: timeoutCode, message: timeoutText })
    await vi.advanceTimersByTimeAsync(1000)
    await settled
  })

  it("keeps the caller's own abort of a raw read an abort", async () => {
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl: hanging() })
    const controller = new AbortController()
    const read = client.getBlob('/api/workspace/file?path=a', { signal: controller.signal, timeoutMs: 60_000 })
    controller.abort()
    await expect(read).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('says what the route asked for when the deadline fires', async () => {
    vi.useFakeTimers()
    const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl: hanging() })
    const request = client.send('POST', '/api/commands/run', {}, {
      timeoutMs: 1000,
      timeoutMessage: 'Check the conversation before trying again.',
    })
    const settled = expect(request).rejects.toMatchObject({
      status: 0,
      code: timeoutCode,
      message: 'Check the conversation before trying again.',
    })
    await vi.advanceTimersByTimeAsync(1000)
    await settled
  })
})
