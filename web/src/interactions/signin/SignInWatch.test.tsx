import { act, render } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import type { SignInState } from '../../api/wire'
import { memoryStorage } from '../../app/storage'
import { ToastContext, createToasts } from '../../app/toasts'
import { createAppStore } from '../../store/app'
import { resetSignInCompletion, watchSignIn } from './completion'
import SignInWatch from './SignInWatch'
import { signedInText } from './SignInDialog'

const saving: SignInState = {
  flow_id: 'f1',
  provider: 'copilot',
  provider_name: 'GitHub Copilot',
  state: 'saving',
  kind: 'device',
}

const done: SignInState = { ...saving, state: 'done' }

beforeEach(() => {
  resetSignInCompletion()
})

function setup() {
  const store = createAppStore(memoryStorage())
  const toasts = createToasts()
  render(
    <ToastContext.Provider value={toasts}>
      <SignInWatch store={store} />
    </ToastContext.Provider>,
  )
  return { store, toasts }
}

describe('SignInWatch', () => {
  it('toasts a watched flow that finishes, once', () => {
    const { store, toasts } = setup()
    watchSignIn('f1')
    act(() => store.applyFrame({ seq: 1, type: 'signin', payload: saving }))
    expect(toasts.get()).toEqual([])
    act(() => store.applyFrame({ seq: 2, type: 'signin', payload: done }))
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: signedInText('GitHub Copilot') }])
    act(() => store.applyFrame({ seq: 3, type: 'signin', payload: done }))
    expect(toasts.get()).toHaveLength(1)
  })

  it('says nothing about a flow it was not watching', () => {
    const { store, toasts } = setup()
    act(() => store.applyFrame({ seq: 1, type: 'signin', payload: done }))
    expect(toasts.get()).toEqual([])
  })

  it('drops a watched flow that failed or was cancelled', () => {
    const { store, toasts } = setup()
    watchSignIn('f1')
    act(() => store.applyFrame({ seq: 1, type: 'signin', payload: { ...saving, state: 'cancelled' } }))
    act(() => store.applyFrame({ seq: 2, type: 'signin', payload: done }))
    expect(toasts.get()).toEqual([])
  })
})
