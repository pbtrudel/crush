import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import EndOfTurn, { retryReason } from './EndOfTurn'

const finish = (reason: string) => ({ reason, time: 1, message: '', details: '' })

describe('retryReason', () => {
  it('offers a retry for a canceled or failed turn once the session is idle', () => {
    expect(retryReason(finish('canceled'), false)).toBe('canceled')
    expect(retryReason(finish('error'), false)).toBe('error')
    expect(retryReason(finish('error'), true)).toBeNull()
    expect(retryReason(finish('end_turn'), false)).toBeNull()
    expect(retryReason(null, false)).toBeNull()
  })
})

describe('EndOfTurn', () => {
  it('shows the session error with Retry and Dismiss', async () => {
    const onRetry = vi.fn()
    const onDismiss = vi.fn()
    render(
      <EndOfTurn
        error={{ session_id: 's1', code: 'prompt_failed', error: 'The prompt could not run.' }}
        retryReason={null}
        onRetry={onRetry}
        onDismiss={onDismiss}
      />,
    )
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('The prompt could not run.')
    // Only the sentence is the alert, so its buttons are not read with it.
    expect(within(alert).queryByRole('button')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Retry the last prompt' }))
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(onRetry).toHaveBeenCalledOnce()
    expect(onDismiss).toHaveBeenCalledOnce()
  })

  it('offers Retry under a canceled turn, and nothing for a clean one', async () => {
    const onRetry = vi.fn()
    const { rerender } = render(<EndOfTurn error={null} retryReason="canceled" onRetry={onRetry} onDismiss={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Retry the last prompt' }))
    expect(onRetry).toHaveBeenCalledOnce()
    rerender(<EndOfTurn error={null} retryReason={null} onRetry={onRetry} onDismiss={vi.fn()} />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('shows no Retry when no prompt is known to send again', () => {
    render(<EndOfTurn error={null} retryReason="error" onRetry={null} onDismiss={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Retry the last prompt' })).toBeNull()
  })

  it('offers no Retry for an error a retry cannot fix', () => {
    render(
      <EndOfTurn
        error={{ session_id: 's1', code: 'summarize_failed', error: 'The session could not be compacted.' }}
        retryReason={null}
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Retry the last prompt' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument()
  })

  it('offers no prompt Retry for a compaction that found the agent starting', () => {
    render(
      <EndOfTurn
        error={{ session_id: 's1', code: 'summarize_starting', error: 'Crush is starting the agent; compact the session again in a moment' }}
        retryReason={null}
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Retry the last prompt' })).toBeNull()
  })
})
