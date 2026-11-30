import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { RightPanelContext, type RightPanelControl } from './control'
import RightToggle from './RightToggle'

function control(isOpen: boolean): RightPanelControl {
  return { isOpen, workingDir: '/repo', toggle: vi.fn(), open: vi.fn() }
}

describe('RightToggle', () => {
  it('shows nothing without a control', () => {
    const { container } = render(<RightToggle />)
    expect(container).toBeEmptyDOMElement()
  })

  it('says whether the panel is open and points at it only then', async () => {
    const closed = control(false)
    const { rerender } = render(
      <RightPanelContext.Provider value={closed}>
        <RightToggle />
      </RightPanelContext.Provider>,
    )
    const button = screen.getByRole('button', { name: 'Side panel' })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(button.hasAttribute('aria-controls')).toBe(false)
    await userEvent.click(button)
    expect(closed.toggle).toHaveBeenCalledTimes(1)

    rerender(
      <RightPanelContext.Provider value={control(true)}>
        <RightToggle />
      </RightPanelContext.Provider>,
    )
    expect(screen.getByRole('button', { name: 'Side panel' })).toHaveAttribute('aria-controls', 'crush-right')
  })
})
