import { act, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { SecurePrompt } from '../api/wire'
import { memoryStorage } from '../app/storage'
import { ToastContext, createToasts } from '../app/toasts'
import { createAppStore } from '../store/app'
import GlobalNotices, { touchArrivalText } from './GlobalNotices'

const touch: SecurePrompt = {
  source: 'ssh',
  id: 't1',
  kind: 'touch',
  title: 'Security key',
  message: 'Confirm user presence for key ED25519-SK',
  details: [],
  retry: '',
}

function setup() {
  const store = createAppStore(memoryStorage())
  const toasts = createToasts()
  const view = render(
    <ToastContext.Provider value={toasts}>
      <GlobalNotices store={store} />
    </ToastContext.Provider>,
  )
  return { store, toasts, view }
}

describe('GlobalNotices', () => {
  it('shows a security key touch and says so once', () => {
    const { store, toasts } = setup()
    act(() => store.applyFrame({ seq: 1, type: 'secure_prompt', payload: { prompts: [touch] } }))
    expect(screen.getByRole('region', { name: 'Security key' })).toHaveTextContent(
      'Confirm user presence for key ED25519-SK',
    )
    // The key answers it: there is nothing here to press.
    expect(screen.queryByRole('button')).toBeNull()
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: touchArrivalText }])
    act(() => store.applyFrame({ seq: 2, type: 'secure_prompt', payload: { prompts: [] } }))
    expect(screen.queryByRole('region', { name: 'Security key' })).toBeNull()
  })

  // One touch is one announcement, however many frames replace its object.
  it('announces a touch once per id', () => {
    const { store, toasts } = setup()
    act(() => store.applyFrame({ seq: 1, type: 'secure_prompt', payload: { prompts: [touch] } }))
    expect(toasts.get()).toHaveLength(1)
    act(() => toasts.dismiss(toasts.get()[0].id))
    act(() => store.applyFrame({ seq: 2, type: 'secure_prompt', payload: { prompts: [{ ...touch }] } }))
    expect(toasts.get()).toEqual([])
  })

  // The notice is a region in the conversation column, never a dialog and
  // never a live region of its own.
  it('adds no dialog and no live region', () => {
    const { store, view } = setup()
    act(() => store.applyFrame({ seq: 1, type: 'secure_prompt', payload: { prompts: [touch] } }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(view.container.querySelector('[aria-live]')).toBeNull()
  })
})
