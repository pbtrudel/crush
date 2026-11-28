import { render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { describe, expect, it } from 'vitest'

import ReplyStatus, { replyAnnouncement } from './ReplyStatus'

const finish = (reason: string) => ({ reason, time: 1, message: '', details: '' })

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

  it('corrects the word when the finish lands after the end of its turn', () => {
    const { rerender } = render(<ReplyStatus status="running" finish={null} />)
    const status = screen.getByRole('status', { name: 'Reply status' })
    // The status frame can beat the message that carries the finish (the
    // gateway does not serialize the two brokers), so the first word is a
    // guess until that message lands.
    rerender(<ReplyStatus status="idle" finish={null} />)
    expect(status).toHaveTextContent('Reply finished.')
    rerender(<ReplyStatus status="idle" finish={finish('canceled')} />)
    expect(status).toHaveTextContent('Reply canceled.')
    // Still one region and one sentence for the one turn end.
    expect(status).toHaveTextContent(/^Reply canceled\.$/)
    expect(screen.getAllByRole('status', { name: 'Reply status' })).toHaveLength(1)
  })

  it('renders nothing when the session row is missing', () => {
    const { rerender } = render(<ReplyStatus status="running" finish={null} />)
    expect(screen.getByRole('status', { name: 'Reply status' })).toBeInTheDocument()
    rerender(<ReplyStatus status={undefined} finish={null} />)
    expect(screen.queryByRole('status', { name: 'Reply status' })).toBeNull()
    // The row comes back idle: the live turn it remembered has ended, so
    // the end is still said once.
    rerender(<ReplyStatus status="idle" finish={finish('canceled')} />)
    expect(screen.getByRole('status', { name: 'Reply status' })).toHaveTextContent('Reply canceled.')
  })
})
