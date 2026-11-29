import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../../api/http'
import type { InteractionApi, KeySignInResult, SignInTarget } from '../api'
import KeyForm from './KeyForm'

const anthropic: SignInTarget = {
  id: 'anthropic',
  name: 'Anthropic',
  configured: false,
  methods: ['api_key'],
  oauth_kind: '',
}

// KeyForm ignores a submit for 600 ms after it appears (Ruling M4). The
// clock is mocked, so no test sleeps through the window.
let clock = 0
function tick(ms: number): void {
  clock += ms
}

beforeEach(() => {
  clock = 0
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
})

afterEach(() => {
  vi.restoreAllMocks()
})

const accepted: KeySignInResult = { signed_in: true, model_applied: false, reason: '' }

// inert is the attribute React 18 types do not know; App passes it the same
// way.
const inert = { inert: '' }

function deferred() {
  let resolve: (value: KeySignInResult) => void = () => undefined
  const promise = new Promise<KeySignInResult>((yes) => {
    resolve = yes
  })
  return { promise, resolve }
}

function setup(signInKey: InteractionApi['signInKey']) {
  const onDone = vi.fn()
  const onBack = vi.fn()
  const view = render(
    <KeyForm
      target={anthropic}
      api={{ signInKey } as InteractionApi}
      titleId="t"
      onDone={onDone}
      onBack={onBack}
    />,
  )
  return { onDone, onBack, view, field: screen.getByLabelText('API key') as HTMLInputElement }
}

// noTrace answers Ruling M10: the key is not in the page's text and not in
// any input's value.
function noTrace(secret: string): void {
  expect(document.body.textContent).not.toContain(secret)
  for (const input of [...document.querySelectorAll('input')]) {
    expect(input.value).not.toContain(secret)
  }
}

describe('KeyForm', () => {
  it('leaves no trace of the key once it is sent', async () => {
    const pending = deferred()
    // The field is empty before the request leaves: the value is read from
    // the DOM at the moment the answer is sent, never kept beside it.
    const atRequest: string[] = []
    const signInKey = vi.fn(async () => {
      atRequest.push((screen.getByLabelText('API key') as HTMLInputElement).value)
      return pending.promise
    })
    const { field, onDone } = setup(signInKey)
    expect(field).toHaveAttribute('type', 'password')
    expect(field).toHaveAttribute('autocomplete', 'off')
    await userEvent.type(field, 'sk-ant-123')
    tick(600)
    await userEvent.keyboard('{Enter}')
    expect(signInKey).toHaveBeenCalledWith('anthropic', 'sk-ant-123')
    expect(atRequest).toEqual([''])
    expect(field.value).toBe('')
    noTrace('sk-ant-123')
    pending.resolve(accepted)
    await vi.waitFor(() => expect(onDone).toHaveBeenCalled())
    noTrace('sk-ant-123')
  })

  it('takes the focus when it appears on its own', () => {
    const { field } = setup(vi.fn() as unknown as InteractionApi['signInKey'])
    expect(document.activeElement).toBe(field)
  })

  it('says a rejected key was rejected, without echoing it, and asks again', async () => {
    const { field } = setup(async () => {
      throw new HttpError(422, 'key_rejected', 'The provider did not accept this key.')
    })
    await userEvent.type(field, 'sk-bad')
    tick(600)
    await userEvent.keyboard('{Enter}')
    await vi.waitFor(() => expect(field).toHaveAccessibleDescription('The provider did not accept this key.'))
    expect(field.value).toBe('')
    expect(document.activeElement).toBe(field)
    expect(screen.getByRole('button', { name: 'Save key' })).toHaveAttribute('aria-disabled', 'false')
    noTrace('sk-bad')
  })

  it('sends nothing for an empty key', async () => {
    const signInKey = vi.fn()
    const { field } = setup(signInKey as unknown as InteractionApi['signInKey'])
    await userEvent.type(field, '   ')
    tick(600)
    await userEvent.keyboard('{Enter}')
    expect(signInKey).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(field)
  })

  it('ignores a submit for 600 ms after it appears', async () => {
    const signInKey = vi.fn(async () => accepted)
    const { field } = setup(signInKey)
    await userEvent.type(field, 'sk-ant-123')
    await userEvent.keyboard('{Enter}')
    expect(signInKey).not.toHaveBeenCalled()
    expect(field.value).toBe('sk-ant-123')
    await userEvent.click(screen.getByRole('button', { name: 'Save key' }))
    expect(signInKey).not.toHaveBeenCalled()
    tick(600)
    await userEvent.keyboard('{Enter}')
    expect(signInKey).toHaveBeenCalledWith('anthropic', 'sk-ant-123')
    expect(field.value).toBe('')
  })

  it('never submits an Enter that ends a composition', async () => {
    const signInKey = vi.fn(async () => accepted)
    const { field } = setup(signInKey)
    await userEvent.type(field, 'sk-ant')
    tick(600)
    fireEvent.compositionEnd(field)
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true })
    fireEvent.keyDown(field, { key: 'Enter', keyCode: 229 })
    // Safari sends the committing Enter as a plain keydown right after
    // compositionend (Ruling M7).
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(signInKey).not.toHaveBeenCalled()
    expect(field.value).toBe('sk-ant')
    tick(10)
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(signInKey).toHaveBeenCalledWith('anthropic', 'sk-ant')
    expect(field.value).toBe('')
  })

  it('submits on Shift+Enter like Enter', async () => {
    const signInKey = vi.fn(async () => accepted)
    const { field } = setup(signInKey)
    await userEvent.type(field, 'sk-ant')
    tick(600)
    expect(fireEvent.keyDown(field, { key: 'Enter', shiftKey: true })).toBe(false)
    expect(signInKey).toHaveBeenCalledTimes(1)
    expect(signInKey).toHaveBeenCalledWith('anthropic', 'sk-ant')
    expect(field.value).toBe('')
  })

  // A focused button answers its own Enter or Space, and Chromium fires a
  // click per auto-repeat keydown: the form swallows that default action
  // while a held key, an IME commit or the reflex window says the press
  // was not meant for it (Ruling M16).
  it('swallows a held, composed or reflex Enter on a dialog button', () => {
    setup(vi.fn() as unknown as InteractionApi['signInKey'])
    const save = screen.getByRole('button', { name: 'Save key' })
    const back = screen.getByRole('button', { name: 'Back' })
    expect(fireEvent.keyDown(save, { key: 'Enter', repeat: true })).toBe(false)
    expect(fireEvent.keyDown(save, { key: 'Enter', isComposing: true })).toBe(false)
    expect(fireEvent.keyDown(save, { key: ' ', repeat: true })).toBe(false)
    expect(fireEvent.keyDown(save, { key: 'Enter' })).toBe(false)
    expect(fireEvent.keyDown(back, { key: ' ', repeat: true })).toBe(false)
    tick(600)
    expect(fireEvent.keyDown(save, { key: 'Enter' })).toBe(true)
    expect(fireEvent.keyDown(back, { key: 'Enter' })).toBe(true)
  })

  it('keeps the password managers off the key field', () => {
    setup(vi.fn() as unknown as InteractionApi['signInKey'])
    const field = screen.getByLabelText('API key')
    expect(field).toHaveAttribute('autocomplete', 'off')
    expect(field).toHaveAttribute('spellcheck', 'false')
    expect(field).toHaveAttribute('data-1p-ignore')
    expect(field).toHaveAttribute('data-lpignore', 'true')
    expect(field).toHaveAttribute('data-bwignore')
    expect(field).toHaveAttribute('data-form-type', 'other')
  })

  it('adds no live region of its own', () => {
    const { view } = setup(vi.fn() as unknown as InteractionApi['signInKey'])
    expect(view.container.querySelector('[aria-live]')).toBeNull()
  })

  it('sends once however many times Enter or Save is pressed', async () => {
    const pending = deferred()
    const signInKey = vi.fn(async () => pending.promise)
    const { field, onDone } = setup(signInKey)
    await userEvent.type(field, 'sk-ant')
    tick(600)
    await userEvent.keyboard('{Enter}')
    await userEvent.keyboard('{Enter}')
    await userEvent.click(screen.getByRole('button', { name: 'Checking…' }))
    expect(signInKey).toHaveBeenCalledTimes(1)
    pending.resolve(accepted)
    await vi.waitFor(() => expect(onDone).toHaveBeenCalled())
  })

  // A secure prompt can arrive while the key is being checked: it stands
  // over this form, so a refusal must not pull the focus out of it.
  it('leaves the focus to a dialog that stands over it', async () => {
    const signInKey = vi.fn(async () => {
      throw new HttpError(422, 'key_rejected', 'The provider did not accept this key.')
    })
    render(
      <div {...inert}>
        <KeyForm
          target={anthropic}
          api={{ signInKey } as unknown as InteractionApi}
          titleId="t"
          onDone={vi.fn()}
          onBack={vi.fn()}
        />
      </div>,
    )
    const field = screen.getByLabelText('API key') as HTMLInputElement
    await userEvent.type(field, 'sk-bad')
    tick(600)
    field.blur()
    expect(document.activeElement).toBe(document.body)
    fireEvent.keyDown(field, { key: 'Enter' })
    await vi.waitFor(() => expect(field).toHaveAccessibleDescription('The provider did not accept this key.'))
    expect(document.activeElement).not.toBe(field)
  })

  // Ruling M20: Back stays blocked while a check is out. The list it would
  // return to belongs to the same request, and the late answer would close
  // it; Escape and Close may end the dialog instead, where the answer only
  // toasts.
  it('keeps Back blocked while the key is being checked', async () => {
    const pending = deferred()
    const signInKey = vi.fn(async () => pending.promise)
    const { field, onBack } = setup(signInKey)
    await userEvent.type(field, 'sk-ant')
    tick(600)
    await userEvent.keyboard('{Enter}')
    const back = screen.getByRole('button', { name: 'Back' })
    expect(back).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(back)
    expect(onBack).not.toHaveBeenCalled()
    await act(async () => {
      pending.resolve(accepted)
    })
  })

  it('empties the field when Back leaves the form', async () => {
    const { field, onBack } = setup(vi.fn() as unknown as InteractionApi['signInKey'])
    await userEvent.type(field, 'sk-half')
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(onBack).toHaveBeenCalledTimes(1)
    expect(field.value).toBe('')
    noTrace('sk-half')
  })

  it('empties the field when it closes', async () => {
    const { field, view } = setup(vi.fn() as unknown as InteractionApi['signInKey'])
    await userEvent.type(field, 'sk-half')
    view.unmount()
    expect(field.value).toBe('')
  })

  it('answers once under StrictMode', async () => {
    const signInKey = vi.fn(async () => accepted)
    const onDone = vi.fn()
    render(
      <StrictMode>
        <KeyForm
          target={anthropic}
          api={{ signInKey } as unknown as InteractionApi}
          titleId="t"
          onDone={onDone}
          onBack={vi.fn()}
        />
      </StrictMode>,
    )
    const field = screen.getByLabelText('API key') as HTMLInputElement
    await userEvent.type(field, 'sk-ant')
    tick(600)
    await userEvent.keyboard('{Enter}')
    expect(signInKey).toHaveBeenCalledTimes(1)
    expect(signInKey).toHaveBeenCalledWith('anthropic', 'sk-ant')
    expect(field.value).toBe('')
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
  })
})
