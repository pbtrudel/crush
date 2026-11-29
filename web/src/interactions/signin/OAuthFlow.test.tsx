import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../../api/http'
import type { SignInState } from '../../api/wire'
import { memoryStorage } from '../../app/storage'
import { createAppStore } from '../../store/app'
import type { InteractionApi, SignInTarget } from '../api'
import { resetSignInCompletion } from './completion'
import OAuthFlow, { cancelledText, startFlow, type FlowStart } from './OAuthFlow'

const copilot: SignInTarget = {
  id: 'copilot',
  name: 'GitHub Copilot',
  configured: false,
  methods: ['oauth'],
  oauth_kind: 'device',
}
const grok: SignInTarget = {
  id: 'xai',
  name: 'xAI',
  configured: false,
  methods: ['oauth'],
  oauth_kind: 'browser',
}

const device: SignInState = {
  flow_id: 'f1',
  provider: 'copilot',
  provider_name: 'GitHub Copilot',
  state: 'waiting',
  kind: 'device',
  user_code: 'WDJB-MJHT',
  verification_url: 'https://github.com/login/device',
  expires_at: Date.UTC(2026, 10, 28, 12, 15) / 1000,
}

const browser: SignInState = {
  flow_id: 'f2',
  provider: 'xai',
  provider_name: 'Grok',
  state: 'waiting',
  kind: 'browser',
  verification_url: 'http://127.0.0.1:9/start',
  code_entry: true,
}

// The code field ignores a submit for 600 ms after the view appears
// (Ruling M4). The clock is mocked, so no test sleeps through the window.
let clock = 0
function tick(ms: number): void {
  clock += ms
}

beforeEach(() => {
  clock = 0
  resetSignInCompletion()
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
})

afterEach(() => {
  vi.restoreAllMocks()
})

// setup mounts the flow the way the dialog does: the request is created
// before the view renders, from the click that picked the provider
// (Ruling M9). A seeded waiting flow is picked up and no request is made;
// direct skips both, so the view offers its own Start button.
function setup(
  target: SignInTarget,
  api: Partial<InteractionApi>,
  seed: SignInState | null = null,
  direct = false,
  strict = false,
) {
  const store = createAppStore(memoryStorage())
  store.set({ signIn: seed })
  const onDone = vi.fn()
  const onBack = vi.fn()
  const start: FlowStart | null = seed !== null || direct ? null : startFlow(api as InteractionApi, store, target)
  const tree = (
    <OAuthFlow
      target={target}
      api={api as InteractionApi}
      store={store}
      titleId="t"
      start={start}
      onDone={onDone}
      onBack={onBack}
    />
  )
  const view = render(strict ? <StrictMode>{tree}</StrictMode> : tree)
  return { store, onDone, onBack, view }
}

// noTrace answers Ruling M10: the code is not in the page's text and not in
// any input's value.
function noTrace(secret: string): void {
  expect(document.body.textContent).not.toContain(secret)
  for (const input of [...document.querySelectorAll('input')]) {
    expect(input.value).not.toContain(secret)
  }
}

function deferredSignIn() {
  let resolve: (value: SignInState) => void = () => undefined
  const promise = new Promise<SignInState>((yes) => {
    resolve = yes
  })
  return { promise, resolve }
}

describe('OAuthFlow', () => {
  it('shows the device code and a link the person opens', async () => {
    setup(copilot, { signInStart: async () => ({ ...device, expires_at: Math.floor(Date.now() / 1000) + 600 }) })
    expect(await screen.findByText('WDJB-MJHT')).toBeInTheDocument()
    const link = screen.getByRole('link', { name: 'Open github.com' })
    expect(link).toHaveAttribute('href', 'https://github.com/login/device')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByText(/The code expires at/)).toBeInTheDocument()
  })

  it('finishes when the frames say it is done', async () => {
    const { store, onDone } = setup(copilot, { signInStart: async () => device })
    await screen.findByText('WDJB-MJHT')
    act(() => store.applyFrame({ seq: 1, type: 'signin', payload: { ...device, state: 'saving' } }))
    expect(screen.getByText('Saving the sign-in…')).toBeInTheDocument()
    act(() => store.applyFrame({ seq: 2, type: 'signin', payload: { ...device, state: 'done' } }))
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ state: 'done', provider_name: 'GitHub Copilot' }))
  })

  it('picks up a flow that already waits instead of starting another', () => {
    const signInStart = vi.fn()
    setup(copilot, { signInStart }, device)
    expect(screen.getByText('WDJB-MJHT')).toBeInTheDocument()
    expect(signInStart).not.toHaveBeenCalled()
  })

  it('follows a flow it picks up later through saving to done', async () => {
    const signInStart = vi.fn()
    const { store, onDone } = setup(copilot, { signInStart }, null, true)
    expect(screen.getByRole('button', { name: 'Start the sign-in' })).toBeInTheDocument()
    act(() => store.applyFrame({ seq: 1, type: 'signin', payload: { ...device, flow_id: 'f7' } }))
    expect(await screen.findByText('WDJB-MJHT')).toBeInTheDocument()
    act(() =>
      store.applyFrame({ seq: 2, type: 'signin', payload: { ...device, flow_id: 'f7', state: 'saving' } }),
    )
    expect(screen.getByText('Saving the sign-in…')).toBeInTheDocument()
    act(() => store.applyFrame({ seq: 3, type: 'signin', payload: { ...device, flow_id: 'f7', state: 'done' } }))
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ flow_id: 'f7', state: 'done' }))
    expect(signInStart).not.toHaveBeenCalled()
  })

  it('says its flow was replaced by one for the same provider', async () => {
    const { store } = setup(copilot, { signInStart: vi.fn() }, device)
    expect(screen.getByText('WDJB-MJHT')).toBeInTheDocument()
    act(() => store.applyFrame({ seq: 1, type: 'signin', payload: { ...device, flow_id: 'f9' } }))
    expect(screen.getByText('The sign-in was replaced by another one.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.queryByText('Starting the sign-in…')).toBeNull()
    expect(screen.queryByText('WDJB-MJHT')).toBeNull()
  })

  it('says its flow was replaced by one for another provider', async () => {
    const { store } = setup(copilot, { signInStart: vi.fn() }, device)
    act(() => store.applyFrame({ seq: 1, type: 'signin', payload: { ...browser, flow_id: 'f9' } }))
    expect(screen.getByText('The sign-in was replaced by another one.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('keeps saying the owned flow ended when another one waits', async () => {
    const { store } = setup(copilot, { signInStart: vi.fn() }, device)
    act(() => store.applyFrame({ seq: 1, type: 'signin', payload: { ...device, state: 'cancelled' } }))
    expect(screen.getByText(cancelledText)).toBeInTheDocument()
    act(() => store.applyFrame({ seq: 2, type: 'signin', payload: { ...device, flow_id: 'f9' } }))
    expect(screen.getByText(cancelledText)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.queryByText('Starting the sign-in…')).toBeNull()
  })

  it('never links an address that is not a web page', async () => {
    setup(copilot, { signInStart: async () => ({ ...device, verification_url: 'javascript:alert(1)' }) })
    await screen.findByText('WDJB-MJHT')
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('takes a pasted code and leaves no trace of it', async () => {
    const signInCode = vi.fn(async () => undefined)
    setup(grok, { signInStart: async () => browser, signInCode })
    const link = await screen.findByRole('link', { name: 'Open the sign-in page' })
    expect(link).toHaveAttribute('href', 'http://127.0.0.1:9/start')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByText('127.0.0.1:9')).toBeInTheDocument()
    const field = screen.getByLabelText('Code from the page') as HTMLInputElement
    expect(field).toHaveAttribute('autocomplete', 'off')
    tick(600)
    await userEvent.type(field, 'good-code{Enter}')
    expect(signInCode).toHaveBeenCalledWith('f2', 'good-code')
    expect(field.value).toBe('')
    noTrace('good-code')
  })

  it('keeps the password managers off the code field', async () => {
    setup(grok, { signInStart: async () => browser })
    const field = (await screen.findByLabelText('Code from the page')) as HTMLInputElement
    expect(field).toHaveAttribute('type', 'text')
    expect(field).toHaveAttribute('autocomplete', 'off')
    expect(field).toHaveAttribute('spellcheck', 'false')
    expect(field).toHaveAttribute('data-1p-ignore')
    expect(field).toHaveAttribute('data-lpignore', 'true')
    expect(field).toHaveAttribute('data-bwignore')
    expect(field).toHaveAttribute('data-form-type', 'other')
  })

  it('empties the code field when it goes', async () => {
    const { view } = setup(grok, { signInStart: async () => browser })
    const field = (await screen.findByLabelText('Code from the page')) as HTMLInputElement
    tick(600)
    await userEvent.type(field, 'half-typed')
    expect(field.value).toBe('half-typed')
    view.unmount()
    // The detached node still holds what the cleanup had to take away.
    expect(field.value).toBe('')
    noTrace('half-typed')
  })

  it('empties the code when the person cancels', async () => {
    const signInCancel = vi.fn(async () => undefined)
    const { onBack } = setup(grok, { signInStart: async () => browser, signInCancel })
    const field = (await screen.findByLabelText('Code from the page')) as HTMLInputElement
    tick(600)
    await userEvent.type(field, 'half-code')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(signInCancel).toHaveBeenCalledWith('f2')
    expect(onBack).toHaveBeenCalled()
    noTrace('half-code')
  })

  it('says a refused code was refused and asks again', async () => {
    setup(grok, {
      signInStart: async () => browser,
      signInCode: async () => {
        throw new HttpError(409, 'code_entry_unavailable', 'This sign-in does not take a code.')
      },
    })
    const field = (await screen.findByLabelText('Code from the page')) as HTMLInputElement
    tick(600)
    await userEvent.type(field, 'bad-code-xyz{Enter}')
    await vi.waitFor(() => expect(field).toHaveAccessibleDescription('This sign-in does not take a code.'))
    expect(document.activeElement).toBe(field)
    expect(field.value).toBe('')
    noTrace('bad-code-xyz')
  })

  it('keeps the code checked until the flow moves on', async () => {
    const signInCode = vi.fn(async () => undefined)
    const { store } = setup(grok, { signInStart: async () => browser, signInCode })
    const field = (await screen.findByLabelText('Code from the page')) as HTMLInputElement
    tick(600)
    await userEvent.type(field, 'one-code{Enter}')
    expect(signInCode).toHaveBeenCalledTimes(1)
    expect(await screen.findByRole('button', { name: 'Checking the code…' })).toBeInTheDocument()
    await userEvent.keyboard('{Enter}')
    expect(signInCode).toHaveBeenCalledTimes(1)
    act(() => store.applyFrame({ seq: 1, type: 'signin', payload: { ...browser, state: 'saving' } }))
    expect(screen.getByText('Saving the sign-in…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Checking the code…' })).toBeNull()
  })

  it("ignores a submit inside the view's first moment", async () => {
    const signInCode = vi.fn(async () => undefined)
    setup(grok, { signInStart: async () => browser, signInCode })
    const field = (await screen.findByLabelText('Code from the page')) as HTMLInputElement
    await userEvent.type(field, 'early')
    await userEvent.keyboard('{Enter}')
    expect(signInCode).not.toHaveBeenCalled()
    expect(field.value).toBe('early')
    tick(600)
    await userEvent.keyboard('{Enter}')
    expect(signInCode).toHaveBeenCalledWith('f2', 'early')
    expect(field.value).toBe('')
  })

  it('never submits an Enter that ends a composition', async () => {
    const signInCode = vi.fn(async () => undefined)
    setup(grok, { signInStart: async () => browser, signInCode })
    const field = (await screen.findByLabelText('Code from the page')) as HTMLInputElement
    tick(600)
    await userEvent.type(field, 'abc')
    fireEvent.compositionEnd(field)
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true })
    fireEvent.keyDown(field, { key: 'Enter', keyCode: 229 })
    // Safari sends the committing Enter as a plain keydown right after
    // compositionend (Ruling M7).
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(signInCode).not.toHaveBeenCalled()
    expect(field.value).toBe('abc')
    tick(10)
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(signInCode).toHaveBeenCalledWith('f2', 'abc')
    expect(field.value).toBe('')
  })

  it('submits on Shift+Enter like Enter', async () => {
    const signInCode = vi.fn(async () => undefined)
    setup(grok, { signInStart: async () => browser, signInCode })
    const field = (await screen.findByLabelText('Code from the page')) as HTMLInputElement
    tick(600)
    await userEvent.type(field, 'abc')
    expect(fireEvent.keyDown(field, { key: 'Enter', shiftKey: true })).toBe(false)
    expect(signInCode).toHaveBeenCalledTimes(1)
    expect(signInCode).toHaveBeenCalledWith('f2', 'abc')
    expect(field.value).toBe('')
  })

  it('swallows a held, composed or reflex Enter on a button', async () => {
    setup(copilot, { signInStart: async () => device })
    await screen.findByText('WDJB-MJHT')
    const cancel = screen.getByRole('button', { name: 'Cancel' })
    expect(fireEvent.keyDown(cancel, { key: 'Enter', repeat: true })).toBe(false)
    expect(fireEvent.keyDown(cancel, { key: 'Enter', isComposing: true })).toBe(false)
    expect(fireEvent.keyDown(cancel, { key: ' ', repeat: true })).toBe(false)
    // The view's own first moment is still a reflex window; the button was
    // reached through the flow's answer, so measure from the mount.
    expect(fireEvent.keyDown(cancel, { key: 'Enter' })).toBe(false)
    tick(600)
    expect(fireEvent.keyDown(cancel, { key: 'Enter' })).toBe(true)
  })

  it('cancels from its button, but never when it is only remounted', async () => {
    const signInCancel = vi.fn(async () => undefined)
    const { onBack, view } = setup(copilot, { signInStart: async () => device, signInCancel })
    await screen.findByText('WDJB-MJHT')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(signInCancel).toHaveBeenCalledWith('f1')
    expect(onBack).toHaveBeenCalled()
    view.unmount()
    // StrictMode's second mount, and a plain remount of a waiting flow,
    // must not cancel the flow the view never closed (Ruling M9).
    setup(copilot, { signInStart: async () => device, signInCancel }, device, true, true).view.unmount()
    expect(signInCancel).toHaveBeenCalledTimes(1)
  })

  it('offers another try after a failure or a cancel', async () => {
    // The gateway gives every start a new flow id.
    const signInStart = vi.fn().mockResolvedValueOnce(device).mockResolvedValueOnce({ ...device, flow_id: 'f9' })
    const { store } = setup(copilot, { signInStart })
    await screen.findByText('WDJB-MJHT')
    act(() =>
      store.applyFrame({
        seq: 1,
        type: 'signin',
        payload: { ...device, state: 'error', error: 'The sign-in did not finish. Try again.' },
      }),
    )
    expect(screen.getByText('The sign-in did not finish. Try again.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await vi.waitFor(() => expect(signInStart).toHaveBeenCalledTimes(2))
    await screen.findByText('WDJB-MJHT')
    act(() =>
      store.applyFrame({ seq: 2, type: 'signin', payload: { ...device, flow_id: 'f9', state: 'cancelled' } }),
    )
    expect(screen.getByText(cancelledText)).toBeInTheDocument()
  })

  it('finishes at once on an imported login', async () => {
    const { onDone } = setup(copilot, { signInStart: async () => ({ ...device, state: 'done', imported: true }) })
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
  })

  it('starts only from its own button when the dialog opened on the provider', async () => {
    const signInStart = vi.fn(async () => device)
    setup(copilot, { signInStart }, null, true, true)
    expect(signInStart).not.toHaveBeenCalled()
    tick(600)
    await userEvent.click(screen.getByRole('button', { name: 'Start the sign-in' }))
    expect(signInStart).toHaveBeenCalledTimes(1)
    expect(signInStart).toHaveBeenCalledWith('copilot')
    expect(await screen.findByText('WDJB-MJHT')).toBeInTheDocument()
  })

  it('says the provider did not start the sign-in', async () => {
    setup(copilot, {
      signInStart: async () => {
        throw new HttpError(502, 'signin_start_failed', 'The provider did not start the sign-in. Try again.')
      },
    })
    expect(await screen.findByText('The provider did not start the sign-in. Try again.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('hides Back while the gateway saves the sign-in', async () => {
    const { store } = setup(copilot, { signInStart: async () => device })
    await screen.findByText('WDJB-MJHT')
    act(() => store.applyFrame({ seq: 1, type: 'signin', payload: { ...device, state: 'saving' } }))
    expect(screen.getByText('Saving the sign-in…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
  })

  it('says the code has expired', async () => {
    setup(copilot, { signInStart: async () => device })
    expect(await screen.findByText('The code has expired.')).toBeInTheDocument()
  })

  it('reads the clock when the code appears, not when the view did', async () => {
    let stamp = Date.UTC(2026, 10, 28, 12, 10)
    vi.spyOn(Date, 'now').mockImplementation(() => stamp)
    const pending = deferredSignIn()
    setup(copilot, { signInStart: () => pending.promise })
    expect(await screen.findByText('Starting the sign-in…')).toBeInTheDocument()
    stamp = Date.UTC(2026, 10, 28, 12, 16)
    await act(async () => {
      pending.resolve(device)
    })
    expect(await screen.findByText('The code has expired.')).toBeInTheDocument()
  })

  it('counts the minutes the code has left', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 10, 28, 12, 10))
    setup(copilot, { signInStart: async () => device })
    expect(await screen.findByText(/in 5 minutes/)).toBeInTheDocument()
  })

  it('counts the minutes down once a minute and clears its interval', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    try {
      vi.setSystemTime(new Date('2026-11-28T12:10:00Z'))
      const store = createAppStore(memoryStorage())
      store.set({ signIn: device })
      const view = render(
        <OAuthFlow
          target={copilot}
          api={{} as InteractionApi}
          store={store}
          titleId="t"
          start={null}
          onDone={vi.fn()}
          onBack={vi.fn()}
        />,
      )
      expect(screen.getByText(/in 5 minutes/)).toBeInTheDocument()
      act(() => {
        vi.advanceTimersByTime(60_000)
      })
      expect(screen.getByText(/in 4 minutes/)).toBeInTheDocument()
      view.unmount()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('adds no live region of its own', async () => {
    const { view } = setup(copilot, { signInStart: async () => device })
    await screen.findByText('WDJB-MJHT')
    expect(view.container.querySelector('[aria-live]')).toBeNull()
    // The copy result is the only live region, the app's existing one.
    expect(view.container.querySelectorAll('[role="status"]')).toHaveLength(1)
  })
})
