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

// The mock's rejection is what this file is about, and React rethrows it
// through an event jsdom reports as a window error, which the runner would
// print as an uncaught exception. Only that failure is taken here, whatever
// case rendered the broken chunk, and any other window error is handed back
// to the runner the way the jsdom environment hands it on, so a real one
// still fails the run.
const chunkFailure = /mocking a module|the chunk is gone/
const uncaught: Error[] = []
function tookError(event: ErrorEvent) {
  const error = event.error as Error | undefined
  if (error !== undefined && chunkFailure.test(String(error.message))) {
    event.preventDefault()
    uncaught.push(error)
    return
  }
  if (error !== undefined) {
    // The runner prints what it is handed; jsdom would print it again as
    // its own default, so the event is marked handled here too.
    event.preventDefault()
    process.emit('uncaughtException', error)
  }
}
beforeAll(() => window.addEventListener('error', tookError))
afterAll(() => window.removeEventListener('error', tookError))

describe('a chunk that fails to load', () => {
  it('keeps the failure inside the column', async () => {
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
      expect(String(error.message), 'only the mock’s failure was taken').toMatch(chunkFailure)
    }
  })
})

describe('RightColumn', () => {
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
