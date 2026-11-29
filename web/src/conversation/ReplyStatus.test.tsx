import { act, render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import ReplyStatus, { replyAnnouncement, replySettleMs } from './ReplyStatus'

const finish = (reason: string) => ({ reason, time: 1, message: '', details: '' })

afterEach(() => {
  vi.useRealTimers()
})

describe('replyAnnouncement', () => {
  it('speaks once when a running turn ends, by how it ended', () => {
    expect(replyAnnouncement('running', 'idle', finish('end_turn'))).toBe('Reply finished.')
    expect(replyAnnouncement('pending_interaction', 'queued', finish('canceled'))).toBe('Reply canceled.')
    expect(replyAnnouncement('running', 'idle', finish('error'))).toBe('Reply failed.')
  })

  it('clears when a turn starts and keeps quiet otherwise', () => {
    expect(replyAnnouncement('idle', 'running', null)).toBe('')
    expect(replyAnnouncement('idle', 'idle', finish('end_turn'))).toBeNull()
    expect(replyAnnouncement(undefined, 'idle', finish('end_turn'))).toBeNull()
    // Waiting for the person counts as running: a bounce back to running
    // is the same live turn, not a new end.
    expect(replyAnnouncement('pending_interaction', 'running', null)).toBeNull()
    expect(replyAnnouncement('running', 'pending_interaction', null)).toBeNull()
  })

  it('says nothing when the session row is missing', () => {
    expect(replyAnnouncement('running', undefined, finish('canceled'))).toBeNull()
    expect(replyAnnouncement('pending_interaction', undefined, finish('error'))).toBeNull()
  })
})

describe('ReplyStatus', () => {
  it('is a polite status, named for the reader, that StrictMode does not make speak on mount', () => {
    const { rerender } = render(
      <StrictMode>
        <ReplyStatus status="running" finish={null} />
      </StrictMode>,
    )
    const status = screen.getByRole('status', { name: 'Reply status' })
    expect(status).toHaveAttribute('aria-live', 'polite')
    expect(status).toHaveTextContent('')
    rerender(
      <StrictMode>
        <ReplyStatus status="idle" finish={finish('end_turn')} />
      </StrictMode>,
    )
    expect(status).toHaveTextContent('Reply finished.')
  })

  it('speaks at once when the turn ends with its finish', () => {
    const { rerender } = render(<ReplyStatus status="running" finish={null} />)
    const status = screen.getByRole('status', { name: 'Reply status' })
    rerender(<ReplyStatus status="idle" finish={finish('canceled')} />)
    expect(status).toHaveTextContent('Reply canceled.')
  })

  it('waits a short settle for the finish, then speaks it once', () => {
    vi.useFakeTimers()
    const { rerender } = render(<ReplyStatus status="running" finish={null} />)
    const status = screen.getByRole('status', { name: 'Reply status' })
    rerender(<ReplyStatus status="idle" finish={null} />)
    // The end is known and the finish is not: nothing is spoken yet.
    expect(status).toHaveTextContent('')
    rerender(<ReplyStatus status="idle" finish={finish('canceled')} />)
    expect(status).toHaveTextContent('Reply canceled.')
    // The settle timer was cleared: the sentence is not said again.
    act(() => {
      vi.advanceTimersByTime(replySettleMs)
    })
    expect(status).toHaveTextContent(/^Reply canceled\.$/)
  })

  it('settles past a tool_use finish for the word the turn really ended with', () => {
    vi.useFakeTimers()
    const { rerender } = render(<ReplyStatus status="running" finish={null} />)
    const status = screen.getByRole('status', { name: 'Reply status' })
    // A tool_use finish hands the turn to a tool, so it is not the end.
    rerender(<ReplyStatus status="idle" finish={finish('tool_use')} />)
    expect(status).toHaveTextContent('')
    rerender(<ReplyStatus status="idle" finish={finish('canceled')} />)
    expect(status).toHaveTextContent('Reply canceled.')
    // The settle timer was cleared: the sentence is not said again.
    act(() => {
      vi.advanceTimersByTime(replySettleMs)
    })
    expect(status).toHaveTextContent(/^Reply canceled\.$/)
  })

  it('settles on the plain word when no finish lands', () => {
    vi.useFakeTimers()
    const { rerender } = render(<ReplyStatus status="running" finish={null} />)
    const status = screen.getByRole('status', { name: 'Reply status' })
    rerender(<ReplyStatus status="idle" finish={null} />)
    expect(status).toHaveTextContent('')
    act(() => {
      vi.advanceTimersByTime(replySettleMs)
    })
    expect(status).toHaveTextContent('Reply finished.')
  })

  it('drops a pending settle when the next turn starts', () => {
    vi.useFakeTimers()
    const { rerender } = render(<ReplyStatus status="running" finish={null} />)
    const status = screen.getByRole('status', { name: 'Reply status' })
    rerender(<ReplyStatus status="idle" finish={null} />)
    rerender(<ReplyStatus status="running" finish={null} />)
    expect(status).toHaveTextContent('')
    act(() => {
      vi.advanceTimersByTime(replySettleMs)
    })
    expect(status).toHaveTextContent('')
  })

  it('says the end once and clears when the next turn starts', () => {
    const { rerender } = render(<ReplyStatus status="running" finish={null} />)
    const status = screen.getByRole('status', { name: 'Reply status' })
    // The session waits for the person, then runs again: no announcement.
    rerender(<ReplyStatus status="pending_interaction" finish={null} />)
    expect(status).toHaveTextContent('')
    rerender(<ReplyStatus status="running" finish={null} />)
    expect(status).toHaveTextContent('')
    rerender(<ReplyStatus status="idle" finish={finish('canceled')} />)
    expect(status).toHaveTextContent('Reply canceled.')
    // A new turn clears it, and its own end is said once.
    rerender(<ReplyStatus status="running" finish={null} />)
    expect(status).toHaveTextContent('')
    rerender(<ReplyStatus status="idle" finish={finish('error')} />)
    expect(status).toHaveTextContent('Reply failed.')
  })

  it('never re-speaks when the last finish changes while idle', () => {
    vi.useFakeTimers()
    const { rerender } = render(<ReplyStatus status="running" finish={null} />)
    const status = screen.getByRole('status', { name: 'Reply status' })
    rerender(<ReplyStatus status="idle" finish={finish('canceled')} />)
    expect(status).toHaveTextContent('Reply canceled.')
    // An edited or replaced finish of the same turn end, while the session
    // stays idle, is not a new end.
    rerender(<ReplyStatus status="idle" finish={finish('end_turn')} />)
    expect(status).toHaveTextContent('Reply canceled.')
    act(() => {
      vi.advanceTimersByTime(replySettleMs)
    })
    expect(status).toHaveTextContent('Reply canceled.')
  })

  it('keeps the live region mounted while the session row is missing', () => {
    const { rerender } = render(<ReplyStatus status="running" finish={null} />)
    const status = screen.getByRole('status', { name: 'Reply status' })
    rerender(<ReplyStatus status={undefined} finish={null} />)
    // The region stays in the tree with the sentence it had; only the
    // status update is skipped, so a row that comes back can still speak.
    expect(screen.getByRole('status', { name: 'Reply status' })).toBe(status)
    expect(status).toHaveTextContent('')
    rerender(<ReplyStatus status="idle" finish={finish('canceled')} />)
    expect(status).toHaveTextContent('Reply canceled.')
  })
})
