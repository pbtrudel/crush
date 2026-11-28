import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import Toaster from './Toaster'
import { createToasts, toastLifetime } from './toasts'

afterEach(() => {
  vi.useRealTimers()
})

describe('Toaster', () => {
  it('announces an info toast politely and an error assertively', () => {
    const toasts = createToasts()
    render(<Toaster toasts={toasts} />)
    act(() => {
      toasts.push('info', 'Exported to /repo/session.md')
      toasts.push('error', 'the agent is busy')
    })
    expect(screen.getByRole('status')).toHaveTextContent('Exported to /repo/session.md')
    expect(screen.getByRole('alert')).toHaveTextContent('the agent is busy')
  })

  it('lets an info toast go on its own, under StrictMode too, and keeps an error', async () => {
    vi.useFakeTimers()
    const toasts = createToasts()
    render(
      <StrictMode>
        <Toaster toasts={toasts} />
      </StrictMode>,
    )
    act(() => {
      toasts.push('info', 'Note added')
      toasts.push('error', 'refused')
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(toastLifetime)
    })
    expect(screen.queryByText('Note added')).toBeNull()
    expect(screen.getByText('refused')).toBeInTheDocument()
  })

  it('dismisses a toast from its button', async () => {
    const toasts = createToasts()
    render(<Toaster toasts={toasts} />)
    act(() => {
      toasts.push('error', 'refused')
    })
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss: refused' }))
    expect(screen.queryByText('refused')).toBeNull()
  })
})
