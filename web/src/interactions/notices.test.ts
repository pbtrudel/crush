import { act, render } from '@testing-library/react'
import { createElement, StrictMode, useEffect } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { memoryStorage } from '../app/storage'
import { createToasts } from '../app/toasts'
import type { Bootstrap } from '../api/wire'
import { createAppStore } from '../store/app'
import type { InteractionApi, SignInTarget } from './api'
import { awsDoneText, awsFailedText, forwardInteractionNotices, reauthText } from './notices'
import { rememberProviders, resetKnownProviders } from './signin/providers'

const targets: SignInTarget[] = [
  { id: 'anthropic', name: 'Anthropic', configured: true, methods: ['api_key'], oauth_kind: '' },
  { id: 'openai', name: 'OpenAI', configured: false, methods: ['oauth', 'api_key'], oauth_kind: 'browser' },
  { id: 'local', name: 'Local', configured: false, methods: ['api_key', 'oauth'], oauth_kind: 'device' },
]
const openai = targets[1]
const local = targets[2]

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
  plan_ready_session_id: '',
  lsp: {},
  mcp: {},
  agent_runs: [],
  permissions: [],
  questions: [],
  secure_prompts: [],
} as unknown as Bootstrap

function api(): InteractionApi {
  return {
    signInStart: vi.fn(async () => ({ flow_id: 'f1', provider: 'openai', state: 'waiting', kind: 'browser' })),
    signInProviders: vi.fn(async () => targets),
  } as unknown as InteractionApi
}

function reauth(store: ReturnType<typeof createAppStore>, provider: string): void {
  store.applyFrame({
    seq: 1,
    type: 'agent_event',
    payload: { type: 'created', payload: { type: 're_authenticate', provider_id: provider } },
  })
}

beforeEach(() => {
  resetKnownProviders()
})

describe('forwardInteractionNotices', () => {
  it('turns a re-authentication into a toast that opens the sign-in', () => {
    rememberProviders(targets)
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const signIn = { open: vi.fn() }
    const stop = forwardInteractionNotices(store, toasts, signIn, api())
    reauth(store, 'anthropic')
    const [toast] = toasts.get()
    expect(toast).toMatchObject({
      tone: 'error',
      text: reauthText('Anthropic'),
      action: { label: 'Sign in' },
    })
    toast.action?.run()
    expect(signIn.open).toHaveBeenCalledWith('anthropic')
    expect(store.get().notices).toEqual([])
    stop()
  })

  // The gateway names a provider by its display name; the toast says it
  // when the dialog has already read the list.
  it('names the provider the gateway calls it', () => {
    rememberProviders(targets)
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const stop = forwardInteractionNotices(store, toasts, { open: vi.fn() }, api())
    reauth(store, 'openai')
    expect(toasts.get()).toMatchObject([{ tone: 'error', text: reauthText('OpenAI') }])
    stop()
  })

  // Ruling M21: the flow starts in the toast's own click, so the dialog
  // opens on it instead of on its Start button.
  it('starts the flow from its own click for an OAuth provider', () => {
    rememberProviders(targets)
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const signIn = { open: vi.fn() }
    const client = api()
    const stop = forwardInteractionNotices(store, toasts, signIn, client)
    reauth(store, 'openai')
    toasts.get()[0].action?.run()
    expect(client.signInStart).toHaveBeenCalledWith('openai')
    expect(signIn.open).toHaveBeenCalledTimes(1)
    const [provider, start] = signIn.open.mock.calls[0] as [string, { generation: number; answer: Promise<unknown> }]
    expect(provider).toBe('openai')
    expect(start.generation).toBe(store.get().signInGeneration)
    expect(start.answer).toBeInstanceOf(Promise)
    expect(openai.methods[0]).toBe('oauth')
    stop()
  })

  // A provider whose first offered method is a key opens its form, where
  // Save starts the check: no flow leaves from the toast.
  it('starts no flow when the first offered method is a key', () => {
    rememberProviders(targets)
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const signIn = { open: vi.fn() }
    const client = api()
    const stop = forwardInteractionNotices(store, toasts, signIn, client)
    reauth(store, 'local')
    toasts.get()[0].action?.run()
    expect(client.signInStart).not.toHaveBeenCalled()
    expect(signIn.open).toHaveBeenCalledWith('local')
    expect(local.methods).toEqual(['api_key', 'oauth'])
    stop()
  })

  // Ruling M22: a click never replaces a flow that is already waiting for
  // the provider; the dialog resumes it instead.
  it('resumes a waiting flow instead of starting another', () => {
    rememberProviders(targets)
    const store = createAppStore(memoryStorage())
    store.set({
      signIn: { flow_id: 'f7', provider: 'openai', state: 'waiting', kind: 'browser' },
    })
    const toasts = createToasts()
    const signIn = { open: vi.fn() }
    const client = api()
    const stop = forwardInteractionNotices(store, toasts, signIn, client)
    reauth(store, 'openai')
    toasts.get()[0].action?.run()
    expect(client.signInStart).not.toHaveBeenCalled()
    expect(signIn.open).toHaveBeenCalledWith('openai')
    expect(signIn.open.mock.calls[0]).toHaveLength(1)
    stop()
  })

  // Ruling M26: a notice for a provider the tab has not listed yet reads
  // the list first, so the toast names it and its click starts the flow in
  // one press.
  it('reads the list before naming a provider it does not know', async () => {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const signIn = { open: vi.fn() }
    const client = api()
    const stop = forwardInteractionNotices(store, toasts, signIn, client)
    reauth(store, 'openai')
    expect(toasts.get(), 'the toast outran the list').toEqual([])
    await vi.waitFor(() => expect(toasts.get()).toHaveLength(1))
    expect(client.signInProviders).toHaveBeenCalledTimes(1)
    expect(toasts.get()).toMatchObject([{ tone: 'error', text: reauthText('OpenAI') }])
    toasts.get()[0].action?.run()
    expect(client.signInStart).toHaveBeenCalledWith('openai')
    expect(signIn.open).toHaveBeenCalledTimes(1)
    stop()
  })

  // A list that cannot be read keeps the current behaviour: the id the
  // gateway sent stands in for the name, and the dialog offers its Start.
  it('names the raw id when the list cannot be read', async () => {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const signIn = { open: vi.fn() }
    const client = {
      signInStart: vi.fn(async () => ({ flow_id: 'f1', provider: 'openai', state: 'waiting', kind: 'browser' })),
      signInProviders: vi.fn(async () => {
        throw new Error('offline')
      }),
    } as unknown as InteractionApi
    const stop = forwardInteractionNotices(store, toasts, signIn, client)
    reauth(store, 'openai')
    await vi.waitFor(() => expect(toasts.get()).toHaveLength(1))
    expect(toasts.get()).toMatchObject([{ tone: 'error', text: reauthText('openai') }])
    toasts.get()[0].action?.run()
    expect(client.signInStart).not.toHaveBeenCalled()
    expect(signIn.open).toHaveBeenCalledWith('openai')
    stop()
  })

  // StrictMode runs the shell's effect twice: the queue is what makes the
  // two runs safe, so the notice is toasted once.
  it('toasts a queued re-authentication once when the effect mounts twice', async () => {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const signIn = { open: vi.fn() }
    reauth(store, 'openai')
    function Notices() {
      useEffect(() => forwardInteractionNotices(store, toasts, signIn, api()), [])
      return null
    }
    act(() => {
      render(createElement(StrictMode, null, createElement(Notices)))
    })
    // The list is read for the unknown provider, so the toast lands after
    // it answers; the second mount must not toast it again.
    await vi.waitFor(() => expect(toasts.get()).toHaveLength(1))
    expect(toasts.get()).toMatchObject([{ tone: 'error', text: reauthText('OpenAI') }])
  })

  // A bootstrap re-applied while the tab reconnects repeats no news: the
  // notice was handed over once and the queue is empty.
  it('says one re-authentication once when the bootstrap is applied again', () => {
    rememberProviders(targets)
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const stop = forwardInteractionNotices(store, toasts, { open: vi.fn() }, api())
    reauth(store, 'anthropic')
    expect(toasts.get()).toHaveLength(1)
    store.applyBootstrap(bootstrap)
    expect(toasts.get()).toHaveLength(1)
    expect(store.get().notices).toEqual([])
    stop()
  })

  // The refresh ends in a toast either way: done, or the failure text the
  // command printed, kept to its start so the toast stays a sentence.
  it('reports the end of an AWS SSO refresh', () => {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const stop = forwardInteractionNotices(store, toasts, { open: vi.fn() }, api())
    const result = (error: string, seq: number) =>
      store.applyFrame({
        seq,
        type: 'agent_event',
        payload: { type: 'created', payload: { type: 'aws_sso_auth_result', error } },
      })
    result('', 1)
    result('x'.repeat(400), 2)
    expect(toasts.get()).toMatchObject([
      { tone: 'info', text: awsDoneText },
      { tone: 'error', text: awsFailedText('x'.repeat(400)) },
    ])
    expect(awsFailedText('x'.repeat(400)).length).toBeLessThan(340)
    expect(awsFailedText('x'.repeat(400))).toContain('x'.repeat(300))
    stop()
  })

  // A command the workspace could not start answers its end frame with the
  // fixed sentence; it is the session's only trace, since no row was
  // written for it (Ruling M13).
  it('toasts a shell command that could not run', () => {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const stop = forwardInteractionNotices(store, toasts, { open: vi.fn() }, api())
    store.startShellRun('r1', 's1', 'nope')
    store.applyFrame({
      seq: 1,
      type: 'shell_output',
      sessionId: 's1',
      payload: {
        run_id: 'r1',
        session_id: 's1',
        done: true,
        exit_code: -1,
        error: 'The command could not run. The terminal log has the details.',
      },
    })
    expect(toasts.get()).toMatchObject([
      { tone: 'error', text: 'The command could not run. The terminal log has the details.' },
    ])
    stop()
  })
})
