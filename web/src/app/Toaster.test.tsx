import { act, fireEvent, render, screen, within } from '@testing-library/react'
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

  it('keeps both live regions in the tree while empty', () => {
    render(<Toaster toasts={createToasts()} />)
    const alert = screen.getByRole('alert')
    const status = screen.getByRole('status')
    expect(alert).toBeInTheDocument()
    expect(status).toBeInTheDocument()
    // A live region hidden while empty is not announced when its first toast
    // lands, so neither stack may be display:none.
    expect(getComputedStyle(alert).display).not.toBe('none')
    expect(getComputedStyle(status).display).not.toBe('none')
  })

  it('keeps the dismiss control out of the announced text', () => {
    const toasts = createToasts()
    render(<Toaster toasts={toasts} />)
    act(() => {
      toasts.push('error', 'refused')
    })
    const alert = screen.getByRole('alert')
    // The live region says the message and nothing else: the button adds no
    // glyph and its name is the constant "Dismiss", as in the log's error
    // row.
    expect(alert.textContent).toBe('refused')
    const button = screen.getByRole('button', { name: 'Dismiss' })
    expect(button).toHaveAccessibleName('Dismiss')
    expect(button).toHaveTextContent('')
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

  it('holds an info toast while the pointer is over it, then restarts the clock', async () => {
    vi.useFakeTimers()
    const toasts = createToasts()
    render(<Toaster toasts={toasts} />)
    act(() => {
      toasts.push('info', 'Note added')
    })
    const item = screen.getByText('Note added').parentElement
    if (item === null) {
      throw new Error('the toast has no card')
    }
    act(() => {
      fireEvent.mouseEnter(item)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(toastLifetime * 2)
    })
    expect(screen.getByText('Note added')).toBeInTheDocument()
    act(() => {
      fireEvent.mouseLeave(item)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(toastLifetime)
    })
    expect(screen.queryByText('Note added')).toBeNull()
  })

  it('holds an info toast while focus is inside it, then restarts the clock', async () => {
    vi.useFakeTimers()
    const toasts = createToasts()
    render(<Toaster toasts={toasts} />)
    act(() => {
      toasts.push('info', 'Note added')
    })
    const button = screen.getByRole('button', { name: 'Dismiss' })
    act(() => {
      button.focus()
      fireEvent.focusIn(button)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(toastLifetime * 2)
    })
    expect(screen.getByText('Note added')).toBeInTheDocument()
    // A repeat of the same toast re-runs the timer effect on the same card;
    // the focus it already holds must survive the bump.
    act(() => {
      toasts.push('info', 'Note added')
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(toastLifetime * 2)
    })
    expect(screen.getByText('Note added')).toBeInTheDocument()
    act(() => {
      button.blur()
      fireEvent.focusOut(button)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(toastLifetime)
    })
    expect(screen.queryByText('Note added')).toBeNull()
  })

  it('restarts an info toast\'s clock when the same toast is pushed again', async () => {
    vi.useFakeTimers()
    const toasts = createToasts()
    render(<Toaster toasts={toasts} />)
    act(() => {
      toasts.push('info', 'Note added')
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(toastLifetime - 1000)
    })
    act(() => {
      toasts.push('info', 'Note added')
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(screen.getByText('Note added')).toBeInTheDocument()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(toastLifetime)
    })
    expect(screen.queryByText('Note added')).toBeNull()
  })

  it('runs a toast action and lets the toast go', async () => {
    const toasts = createToasts()
    const run = vi.fn()
    render(<Toaster toasts={toasts} />)
    act(() => {
      toasts.push('error', 'anthropic asked you to sign in again.', { label: 'Sign in', run })
    })
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(run).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('anthropic asked you to sign in again.')).toBeNull()
  })

  it('reaches a toast action from the keyboard', async () => {
    const toasts = createToasts()
    const run = vi.fn()
    render(<Toaster toasts={toasts} />)
    act(() => {
      toasts.push('error', 'refused', { label: 'Sign in', run })
    })
    screen.getByRole('button', { name: 'Sign in' }).focus()
    await userEvent.keyboard('{Enter}')
    expect(run).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('refused')).toBeNull()
  })

  // A bump is the same news with a fresh clock: the live region must not
  // hear the text again, and a new action must not make it speak twice.
  it('keeps the live region quiet when a bumped toast brings a new action', () => {
    const toasts = createToasts()
    const first = { label: 'Sign in', run: () => undefined }
    const second = { label: 'Sign in', run: () => undefined }
    render(<Toaster toasts={toasts} />)
    act(() => {
      toasts.push('error', 'anthropic asked you to sign in again.', first)
    })
    const alert = screen.getByRole('alert')
    // The message is announced once, and the action's label is part of that
    // one announcement rather than a second toast.
    expect(alert.textContent).toBe('anthropic asked you to sign in again.Sign in')
    const observer = new MutationObserver(() => undefined)
    observer.observe(alert, { childList: true, characterData: true, subtree: true })
    act(() => {
      toasts.push('error', 'anthropic asked you to sign in again.', second)
    })
    expect(observer.takeRecords()).toEqual([])
    observer.disconnect()
    expect(toasts.get()[0].action).toBe(second)
  })

  it('dismisses a toast from its button', async () => {
    const toasts = createToasts()
    render(<Toaster toasts={toasts} />)
    act(() => {
      toasts.push('error', 'refused')
    })
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText('refused')).toBeNull()
  })

  it('moves focus to the content region when a focused toast is dismissed', async () => {
    const user = userEvent.setup()
    const toasts = createToasts()
    render(
      <main tabIndex={-1} data-testid="center">
        <Toaster toasts={toasts} />
      </main>,
    )
    act(() => {
      toasts.push('error', 'refused')
    })
    await user.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText('refused')).toBeNull()
    expect(document.activeElement).toBe(screen.getByTestId('center'))
  })

  it('dismisses the newest toast with Escape from inside the region', async () => {
    const user = userEvent.setup()
    const toasts = createToasts()
    render(<Toaster toasts={toasts} />)
    act(() => {
      toasts.push('info', 'Note added')
      toasts.push('error', 'refused')
    })
    await user.keyboard('{Escape}')
    // Focus is on the body, outside the region: nothing is dismissed.
    expect(screen.getByText('refused')).toBeInTheDocument()
    screen.getAllByRole('button', { name: 'Dismiss' })[0].focus()
    await user.keyboard('{Escape}')
    expect(screen.queryByText('refused')).toBeNull()
    expect(screen.getByText('Note added')).toBeInTheDocument()
    expect(within(screen.getByRole('status')).getByText('Note added')).toBeInTheDocument()
  })
})
