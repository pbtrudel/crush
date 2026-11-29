import { render, screen } from '@testing-library/react'
import type { MutableRefObject } from 'react'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { memoryStorage } from '../app/storage'
import { createRightLayouts } from './layouts'
import type { RightDismissReason } from './control'
import RightColumn from './RightColumn'
import { rightServices } from './testing'

// The chunk is the side panel's whole dock: a page served against a stale
// assets directory, or a dropped connection, makes this import reject.
vi.mock('./RightPanel', () => {
  throw new Error('the chunk is gone')
})

// The mock's rejection is this case's point, and React rethrows it through
// an event jsdom reports as a window error, which the runner would print as
// an uncaught exception. Taking those errors here keeps the run clean; the
// case below still holds the failure to the boundary, and checks the errors
// taken are the mock's own.
const uncaught: unknown[] = []
function tookError(event: ErrorEvent) {
  event.preventDefault()
  uncaught.push(event.error)
}
beforeAll(() => window.addEventListener('error', tookError))
afterAll(() => window.removeEventListener('error', tookError))

describe('RightColumn', () => {
  it('keeps a chunk that failed to load inside the column', async () => {
    render(
      <RightColumn
        sessionId="s1"
        layouts={createRightLayouts(memoryStorage())}
        services={rightServices()}
        focusPending={false}
        onFocused={vi.fn()}
        onCollapse={vi.fn()}
        dismissal={{ current: null }}
      />,
    )
    expect(await screen.findByText(/could not load/)).toBeInTheDocument()
    expect(uncaught.length, 'the chunk failure happened and was taken').toBeGreaterThan(0)
    for (const error of uncaught) {
      expect(String((error as Error).message), 'only the mock’s failure was taken').toMatch(
        /mocking a module|the chunk is gone/,
      )
    }
  })

  // The reason belongs to one close: a later close that records none of its
  // own hands the focus to the toggle, not to a card that never closed it.
  it('reads the dismissal reason once', () => {
    const dismissal: MutableRefObject<RightDismissReason> = { current: 'card' }
    const { unmount } = render(
      <RightColumn
        sessionId="s1"
        layouts={createRightLayouts(memoryStorage())}
        services={rightServices()}
        focusPending={false}
        onFocused={vi.fn()}
        onCollapse={vi.fn()}
        dismissal={dismissal}
      />,
    )
    unmount()
    expect(dismissal.current).toBeNull()
  })
})
