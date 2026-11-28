import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import GoalStrip from './GoalStrip'
import SideAnswer from './SideAnswer'

describe('the composer cards', () => {
  it('shows a side answer as Markdown and closes', async () => {
    const onClose = vi.fn()
    render(<SideAnswer question="How does the lexer work?" answer={'It uses **recursive** descent.'} onClose={onClose} />)
    const card = screen.getByRole('region', { name: 'Side question' })
    expect(card).toHaveTextContent('How does the lexer work?')
    expect(card.querySelector('strong')).toHaveTextContent('recursive')
    await userEvent.click(screen.getByRole('button', { name: 'Close the side answer' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('closes a side answer on Escape', async () => {
    const onClose = vi.fn()
    render(<SideAnswer question="How?" answer="Like that." onClose={onClose} />)
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('gives the focus back to where the card found it', async () => {
    const opener = document.createElement('button')
    opener.textContent = 'opener'
    document.body.append(opener)
    opener.focus()
    const view = render(<SideAnswer question="How?" answer="Like that." onClose={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Close the side answer' }))
    expect(opener).toHaveFocus()
    view.unmount()
    opener.remove()
  })

  it('leaves an Escape the editor already took alone', () => {
    const onClose = vi.fn()
    render(<SideAnswer question="How?" answer="Like that." onClose={onClose} />)
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    event.preventDefault()
    document.dispatchEvent(event)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('adds no live region of its own', () => {
    const answer = render(<SideAnswer question="How?" answer="Like that." onClose={vi.fn()} />)
    expect(answer.container.querySelector('[aria-live]')).toBeNull()
    const goal = render(<GoalStrip reply="Goal set: ship the parser" onStatus={vi.fn()} onClear={vi.fn()} onHide={vi.fn()} />)
    expect(goal.container.querySelector('[aria-live]')).toBeNull()
  })

  it('offers the goal status and clear', async () => {
    const onStatus = vi.fn()
    const onClear = vi.fn()
    render(<GoalStrip reply="Goal set: ship the parser" onStatus={onStatus} onClear={onClear} onHide={vi.fn()} />)
    expect(screen.getByRole('region', { name: 'Goal' })).toHaveTextContent('Goal set: ship the parser')
    await userEvent.click(screen.getByRole('button', { name: 'Goal status' }))
    await userEvent.click(screen.getByRole('button', { name: 'Clear the goal' }))
    expect(onStatus).toHaveBeenCalled()
    expect(onClear).toHaveBeenCalled()
  })

  it('hides the goal strip', async () => {
    const onHide = vi.fn()
    render(<GoalStrip reply="Goal set." onStatus={vi.fn()} onClear={vi.fn()} onHide={onHide} />)
    await userEvent.click(screen.getByRole('button', { name: 'Hide the goal' }))
    expect(onHide).toHaveBeenCalled()
  })
})
