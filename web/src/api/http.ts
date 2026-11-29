const tokenKey = 'crush.token'

// fetch is a window method, and the browser refuses one called as a property
// of another object with "Illegal invocation". The default stays a free
// function, so the call reaches window.fetch with the global as its receiver.
const browserFetch: typeof fetch = (input, init) => globalThis.fetch(input, init)

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'HttpError'
  }
}

export interface ApiClientOptions {
  fetchImpl?: typeof fetch
  storage?: Storage
}

// RequestOptions carries what a caller may add to one request. Signal lets
// a menu cancel a list it no longer shows; timeoutMs lets a request that
// starts work give up when the gateway never answers, so the session it
// holds is freed. timeoutMessage says what a timeout means for that route.
export interface RequestOptions {
  signal?: AbortSignal
  timeoutMs?: number
  timeoutMessage?: string
}

// timeoutCode and timeoutText are what a request past its deadline rejects
// with. The status is 0: no answer arrived.
export const timeoutCode = 'timeout'
export const timeoutText = 'Crush did not answer in time. Try again.'

// Deadline is the signal fetch reads and the state that says why it
// aborted: a caller's own abort stays an abort, only the timer's is a
// timeout.
interface Deadline {
  signal: AbortSignal | undefined
  expired(): boolean
  dispose(): void
}

// deadline joins the caller's signal and the timeout into the one signal
// fetch reads. Without a timeout the caller's signal is used as it is.
function deadline(options: RequestOptions): Deadline {
  const { signal, timeoutMs } = options
  if (timeoutMs === undefined) {
    return { signal, expired: () => false, dispose: () => undefined }
  }
  const controller = new AbortController()
  let expired = false
  const forward = () => controller.abort(signal?.reason)
  if (signal?.aborted) {
    controller.abort(signal.reason)
  } else {
    signal?.addEventListener('abort', forward, { once: true })
  }
  const timer = setTimeout(() => {
    expired = true
    controller.abort()
  }, timeoutMs)
  return {
    signal: controller.signal,
    expired: () => expired,
    dispose: () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', forward)
    },
  }
}

export function readTokenFromHash(hash: string): string | null {
  const match = /(?:^#|&)t=([^&]+)/.exec(hash)
  if (!match) {
    return null
  }
  try {
    return decodeURIComponent(match[1])
  } catch {
    // A malformed fragment is not a token: the tab shows the unauthorized
    // screen instead of throwing on boot.
    return null
  }
}

export function stripTokenFromUrl(location: Location, history: History): void {
  history.replaceState(null, '', location.pathname + location.search)
}

export class ApiClient {
  private token: string | null

  constructor(private readonly options: ApiClientOptions = {}) {
    this.token = this.storage.getItem(tokenKey)
  }

  private get storage(): Storage {
    return this.options.storage ?? sessionStorage
  }

  private get fetchImpl(): typeof fetch {
    return this.options.fetchImpl ?? browserFetch
  }

  get authenticated(): boolean {
    return this.token !== null
  }

  setToken(token: string): void {
    this.token = token
    this.storage.setItem(tokenKey, token)
  }

  clearToken(): void {
    this.token = null
    this.storage.removeItem(tokenKey)
  }

  // authenticate exchanges the launch token for the session's credential.
  // The gateway answers 204 and never sets a cookie: the tab keeps the token
  // and sends it as a bearer header.
  async authenticate(token: string): Promise<void> {
    const response = await this.fetchImpl('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    })
    if (!response.ok) {
      throw await toHttpError(response)
    }
    this.setToken(token)
  }

  async get<T>(path: string, options: RequestOptions = {}): Promise<T> {
    return this.send<T>('GET', path, undefined, options)
  }

  async send<T>(method: string, path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
    if (this.token === null) {
      throw new HttpError(401, 'unauthorized', 'the tab has no token')
    }
    const headers: Record<string, string> = { Authorization: `Bearer ${this.token}` }
    const init: RequestInit = { method, headers }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      init.body = JSON.stringify(body)
    }
    return this.fetchWithin<T>(path, init, options)
  }

  // sendForm posts multipart form data: the prompt route takes files. The
  // browser writes the Content-Type with its boundary, so none is set here.
  async sendForm<T>(path: string, form: FormData, options: RequestOptions = {}): Promise<T> {
    if (this.token === null) {
      throw new HttpError(401, 'unauthorized', 'the tab has no token')
    }
    const init: RequestInit = { method: 'POST', headers: { Authorization: `Bearer ${this.token}` }, body: form }
    return this.fetchWithin<T>(path, init, options)
  }

  // fetchWithin sends one request and reads its answer inside the
  // deadline: a body that stalls is cut off as surely as a missing
  // answer.
  private async fetchWithin<T>(path: string, init: RequestInit, options: RequestOptions): Promise<T> {
    const limit = deadline(options)
    try {
      const response = await this.fetchImpl(path, { ...init, signal: limit.signal })
      return await readBody<T>(response)
    } catch (cause) {
      if (limit.expired()) {
        throw new HttpError(0, timeoutCode, options.timeoutMessage ?? timeoutText)
      }
      throw cause
    } finally {
      limit.dispose()
    }
  }

  // getBlob reads a raw answer: the preview route answers a file's bytes,
  // not JSON. The type is the gateway's Content-Type, which says how the
  // bytes may be shown. A refusal still throws the gateway's JSON error,
  // and the deadline covers the body as it does for JSON.
  async getBlob(path: string, options: RequestOptions = {}): Promise<{ type: string; blob: Blob }> {
    if (this.token === null) {
      throw new HttpError(401, 'unauthorized', 'the tab has no token')
    }
    const limit = deadline(options)
    try {
      const response = await this.fetchImpl(path, {
        method: 'GET',
        headers: { Authorization: `Bearer ${this.token}` },
        signal: limit.signal,
      })
      if (!response.ok) {
        throw await toHttpError(response)
      }
      const blob = await response.blob()
      return { type: response.headers.get('Content-Type') ?? '', blob }
    } catch (cause) {
      if (limit.expired()) {
        throw new HttpError(0, timeoutCode, options.timeoutMessage ?? timeoutText)
      }
      throw cause
    } finally {
      limit.dispose()
    }
  }

  // wsProtocols are the entries the stream offers: the token entry beside the
  // protocol, because a browser cannot set an Authorization header there.
  wsProtocols(): string[] {
    return ['crush.v2', `crush.auth.${this.token ?? ''}`]
  }
}

// readBody answers a response's JSON, or undefined for an empty body, and
// throws the gateway's error for a refusal. Several routes answer 202 or
// 204 with no body, so the body is read as text first.
async function readBody<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw await toHttpError(response)
  }
  const text = await response.text()
  if (text === '') {
    return undefined as T
  }
  return JSON.parse(text) as T
}

// toHttpError builds the error a failed response throws. The message is the
// gateway's fixed sentence, or a generic one when the body is unreadable: the
// request and its token never reach it.
async function toHttpError(response: Response): Promise<HttpError> {
  const fallback = `the gateway answered ${response.status}`
  try {
    const body = (await response.json()) as { error?: string; code?: string }
    return new HttpError(response.status, body.code ?? 'unknown', body.error ?? fallback)
  } catch {
    return new HttpError(response.status, 'unknown', fallback)
  }
}
