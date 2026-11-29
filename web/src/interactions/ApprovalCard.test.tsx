import { createRef } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PermissionRequest } from '../api/wire'
import type { GrantAction } from './api'
import { ApprovalCard } from './ApprovalCard'
import styles from './ApprovalCard.module.css'

const bash: PermissionRequest = {
  id: 'p1',
  session_id: 's1',
  tool_call_id: 'tc1',
  tool_name: 'bash',
  description: 'Run the test suite',
  action: 'execute',
  path: '/repo',
  danger: '',
  root_session_id: 's1',
  params: { command: 'go test ./...' },
}

// The card ignores a key for 600 ms after it appears and for 600 ms after
// the last printable key on it (Ruling M4). The clock is mocked, so no test
// sleeps through the window.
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

function deferred() {
  let resolve: () => void = () => undefined
  let reject: (cause: unknown) => void = () => undefined
  const promise = new Promise<void>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

function renderCard(
  request: PermissionRequest = bash,
  onAnswer: (action: GrantAction) => Promise<void> = vi.fn(async (_action: GrantAction) => undefined),
) {
  render(<ApprovalCard request={request} position={1} total={1} subagent={false} onAnswer={onAnswer} />)
  return { onAnswer, card: screen.getByRole('region', { name: 'Allow Bash to execute?' }) }
}

describe('ApprovalCard', () => {
  it('shows the request and answers Enter with Allow and Escape with Deny', () => {
    const { onAnswer, card } = renderCard()
    expect(screen.getByText('Waiting for approval')).toBeInTheDocument()
    expect(screen.getByText('Run the test suite')).toBeInTheDocument()
    expect(screen.getByText('$ go test ./...')).toBeInTheDocument()
    tick(600)
    fireEvent.keyDown(card, { key: 'Enter' })
    expect(onAnswer).toHaveBeenCalledWith('allow')
  })

  it('denies on Escape', () => {
    const { onAnswer, card } = renderCard()
    tick(600)
    fireEvent.keyDown(card, { key: 'Escape' })
    expect(onAnswer).toHaveBeenCalledWith('deny')
  })

  it('answers each button once', async () => {
    const { onAnswer } = renderCard()
    tick(600)
    await userEvent.click(screen.getByRole('button', { name: 'Allow for session' }))
    expect(onAnswer).toHaveBeenCalledWith('allow_session')
  })

  it('hands the dock a focusable root named by its headline', () => {
    const ref = createRef<HTMLElement>()
    render(<ApprovalCard ref={ref} request={bash} position={1} total={1} subagent={false} onAnswer={vi.fn()} />)
    const card = screen.getByRole('region', { name: 'Allow Bash to execute?' })
    expect(ref.current).toBe(card)
    expect(card).toHaveAttribute('tabindex', '-1')
  })

  describe('reflex', () => {
    it('ignores Enter and Escape for 600 ms after it appears', () => {
      const { onAnswer, card } = renderCard()
      fireEvent.keyDown(card, { key: 'Enter' })
      fireEvent.keyDown(card, { key: 'Escape' })
      tick(599)
      fireEvent.keyDown(card, { key: 'Enter' })
      expect(onAnswer).not.toHaveBeenCalled()
      tick(1)
      fireEvent.keyDown(card, { key: 'Enter' })
      expect(onAnswer).toHaveBeenCalledTimes(1)
      expect(onAnswer).toHaveBeenCalledWith('allow')
    })

    it('ignores Enter for 600 ms after a character is typed', () => {
      const { onAnswer, card } = renderCard()
      tick(1000)
      fireEvent.keyDown(card, { key: 'a' })
      tick(599)
      fireEvent.keyDown(card, { key: 'Enter' })
      expect(onAnswer).not.toHaveBeenCalled()
      tick(1)
      fireEvent.keyDown(card, { key: 'Enter' })
      expect(onAnswer).toHaveBeenCalledTimes(1)
    })

    it('ignores a held Enter', () => {
      const { onAnswer, card } = renderCard()
      tick(600)
      fireEvent.keyDown(card, { key: 'Enter', repeat: true })
      expect(onAnswer).not.toHaveBeenCalled()
    })

    it('ignores an Enter that ends an IME composition', () => {
      const { onAnswer, card } = renderCard()
      tick(600)
      fireEvent.keyDown(card, { key: 'Enter', isComposing: true })
      fireEvent.keyDown(card, { key: 'Enter', keyCode: 229 })
      fireEvent.compositionStart(card)
      fireEvent.compositionEnd(card)
      // Safari sends the committing Enter after compositionend.
      fireEvent.keyDown(card, { key: 'Enter' })
      expect(onAnswer).not.toHaveBeenCalled()
      fireEvent.keyUp(card, { key: 'Enter' })
      fireEvent.keyDown(card, { key: 'Enter' })
      expect(onAnswer).toHaveBeenCalledTimes(1)
    })

    it('sends one answer while the first is in flight', () => {
      const pending = deferred()
      const { onAnswer, card } = renderCard(bash, vi.fn(() => pending.promise))
      tick(600)
      fireEvent.keyDown(card, { key: 'Enter' })
      fireEvent.keyDown(card, { key: 'Enter' })
      fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
      expect(onAnswer).toHaveBeenCalledTimes(1)
      expect(card).toHaveAttribute('aria-busy', 'true')
      expect(screen.getByRole('button', { name: 'Allow' })).toHaveAttribute('aria-disabled', 'true')
    })

    it('denies a flagged request on Enter', () => {
      const { onAnswer, card } = renderCard({ ...bash, danger: 'Deletes files outside the build directory' })
      expect(screen.getByText('Potentially dangerous: Deletes files outside the build directory')).toBeInTheDocument()
      expect(screen.getByText('Enter or Escape denies')).toBeInTheDocument()
      tick(600)
      fireEvent.keyDown(card, { key: 'Enter' })
      expect(onAnswer).toHaveBeenCalledWith('deny')
    })

    it('marks a flagged request and its approving buttons for the error ink', () => {
      const { card } = renderCard({ ...bash, danger: 'Deletes files outside the build directory' })
      expect(card.querySelector(`.${styles.danger}`)).not.toBeNull()
      expect(screen.getByRole('button', { name: 'Allow' })).toHaveClass(styles.approve)
      expect(screen.getByRole('button', { name: 'Allow for session' })).toHaveClass(styles.approve)
      expect(screen.getByRole('button', { name: 'Deny' })).not.toHaveClass(styles.approve)
    })

    // Chromium fires a click per auto-repeat keydown on a focused button, so
    // a guarded Enter on a button must have its default action swallowed;
    // outside the window the button's own click is the answer.
    it('guards an Enter on a button like any other press', async () => {
      const { onAnswer } = renderCard()
      const deny = screen.getByRole('button', { name: 'Deny' })
      deny.focus()
      await userEvent.keyboard('{Enter}')
      expect(onAnswer).not.toHaveBeenCalled()
      tick(600)
      expect(fireEvent.keyDown(deny, { key: 'Enter', repeat: true })).toBe(false)
      expect(onAnswer).not.toHaveBeenCalled()
      await userEvent.keyboard('{Enter}')
      expect(onAnswer).toHaveBeenCalledTimes(1)
      expect(onAnswer).toHaveBeenCalledWith('deny')
    })

    it('guards a Space on a button the same way', async () => {
      const { onAnswer } = renderCard()
      const deny = screen.getByRole('button', { name: 'Deny' })
      deny.focus()
      await userEvent.keyboard(' ')
      expect(onAnswer).not.toHaveBeenCalled()
      tick(600)
      await userEvent.keyboard(' ')
      expect(onAnswer).toHaveBeenCalledTimes(1)
      expect(onAnswer).toHaveBeenCalledWith('deny')
    })
  })

  // The card takes the composer's place, where Send and Stop sat: a click
  // that lands on an approving button by reflex must not approve, while a
  // click on Deny always may.
  it('refuses an approving click for 600 ms after it appears', () => {
    const { onAnswer } = renderCard()
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
    fireEvent.click(screen.getByRole('button', { name: 'Allow for session' }))
    expect(onAnswer).not.toHaveBeenCalled()
    tick(600)
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
    expect(onAnswer).toHaveBeenCalledWith('allow')
  })

  it('takes a Deny click at once', () => {
    const { onAnswer } = renderCard()
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }))
    expect(onAnswer).toHaveBeenCalledWith('deny')
  })

  it('names an MCP tool the way the terminal does', () => {
    render(
      <ApprovalCard
        request={{ ...bash, tool_name: 'mcp_github_create_issue' }}
        position={1}
        total={1}
        subagent={false}
        onAnswer={vi.fn()}
      />,
    )
    expect(screen.getByRole('region', { name: 'Allow Github → Create Issue to execute?' })).toBeInTheDocument()
  })

  it('lets the person try again after a failure', async () => {
    const failing = deferred()
    const onAnswer = vi.fn(() => failing.promise)
    const { card } = renderCard(bash, onAnswer)
    tick(600)
    fireEvent.keyDown(card, { key: 'Enter' })
    await act(async () => {
      failing.reject(new Error('refused'))
      await failing.promise.catch(() => undefined)
    })
    expect(card).toHaveAttribute('aria-busy', 'false')
    fireEvent.keyDown(card, { key: 'Enter' })
    expect(onAnswer).toHaveBeenCalledTimes(2)
  })

  it('resets on a new request id, never on a replaced object', () => {
    const pending = deferred()
    const onAnswer = vi.fn(() => pending.promise)
    const { rerender } = render(
      <ApprovalCard request={bash} position={1} total={1} subagent={false} onAnswer={onAnswer} />,
    )
    const card = screen.getByRole('region', { name: 'Allow Bash to execute?' })
    tick(600)
    fireEvent.keyDown(card, { key: 'Enter' })
    expect(card).toHaveAttribute('aria-busy', 'true')
    // A frame replaces the request object but keeps its id: nothing resets.
    rerender(<ApprovalCard request={{ ...bash }} position={1} total={1} subagent={false} onAnswer={onAnswer} />)
    expect(card).toHaveAttribute('aria-busy', 'true')
    // A new request starts the card, and its reflex window, over.
    rerender(<ApprovalCard request={{ ...bash, id: 'p2' }} position={1} total={1} subagent={false} onAnswer={onAnswer} />)
    expect(card).toHaveAttribute('aria-busy', 'false')
    fireEvent.keyDown(card, { key: 'Enter' })
    expect(onAnswer).toHaveBeenCalledTimes(1)
    tick(600)
    fireEvent.keyDown(card, { key: 'Enter' })
    expect(onAnswer).toHaveBeenCalledTimes(2)
  })

  // A failure that settles after a new request took the card's place belongs
  // to the old request: it must not clear the new one's answer.
  it('leaves the next request alone when the one before it fails', async () => {
    const first = deferred()
    const second = deferred()
    const answers = [first, second]
    let calls = 0
    const onAnswer = vi.fn(() => {
      const answer = answers[calls]
      calls += 1
      return answer.promise
    })
    const { rerender } = render(
      <ApprovalCard request={bash} position={1} total={1} subagent={false} onAnswer={onAnswer} />,
    )
    const card = screen.getByRole('region', { name: 'Allow Bash to execute?' })
    tick(600)
    fireEvent.keyDown(card, { key: 'Enter' })
    expect(card).toHaveAttribute('aria-busy', 'true')
    rerender(<ApprovalCard request={{ ...bash, id: 'p2' }} position={1} total={1} subagent={false} onAnswer={onAnswer} />)
    tick(600)
    fireEvent.keyDown(card, { key: 'Enter' })
    expect(onAnswer).toHaveBeenCalledTimes(2)
    expect(card).toHaveAttribute('aria-busy', 'true')
    await act(async () => {
      first.reject(new Error('refused'))
      await first.promise.catch(() => undefined)
    })
    expect(card).toHaveAttribute('aria-busy', 'true')
    await act(async () => {
      second.reject(new Error('refused'))
      await second.promise.catch(() => undefined)
    })
    expect(card).toHaveAttribute('aria-busy', 'false')
  })

  it('counts the requests behind it and names a subagent', () => {
    render(<ApprovalCard request={bash} position={2} total={3} subagent onAnswer={vi.fn()} />)
    expect(screen.getByText('A subagent is waiting for approval · 2 of 3')).toBeInTheDocument()
  })

  it('renders a hostile description as text', () => {
    const { container } = render(
      <ApprovalCard
        request={{ ...bash, description: '<img src=x onerror=alert(1)>' }}
        position={1}
        total={1}
        subagent={false}
        onAnswer={vi.fn()}
      />,
    )
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument()
  })
})
