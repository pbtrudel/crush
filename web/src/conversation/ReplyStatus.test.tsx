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
    // The finish of the same turn changing is not a second end.
    rerender(<ReplyStatus status="idle" finish={finish('end_turn')} />)
    expect(status).toHaveTextContent('Reply canceled.')
    // A new turn clears it, and its own end is said once.
    rerender(<ReplyStatus status="running" finish={null} />)
    expect(status).toHaveTextContent('')
    rerender(<ReplyStatus status="idle" finish={finish('error')} />)
    expect(status).toHaveTextContent('Reply failed.')
  })
})
