import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import TurnRail from './TurnRail'
import railCss from './TurnRail.module.css?raw'

const marks = [
  { row: 0, turn: 1, preview: 'Port the parser' },
  { row: 4, turn: 2, preview: 'Now the lexer' },
]

describe('TurnRail', () => {
  it('names every mark and marks the turn in view', () => {
    render(<TurnRail marks={marks} active={2} onJump={vi.fn()} />)
    const nav = screen.getByRole('navigation', { name: 'Turns' })
    expect(nav).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Turn 1: Port the parser' })).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('button', { name: 'Turn 2: Now the lexer' })).toHaveAttribute('aria-current', 'true')
  })

  it('jumps to the mark the reader picks', async () => {
    const onJump = vi.fn()
    render(<TurnRail marks={marks} active={null} onJump={onJump} />)
    await userEvent.click(screen.getByRole('button', { name: 'Turn 1: Port the parser' }))
    expect(onJump).toHaveBeenCalledWith(marks[0])
  })

  it('draws nothing for a single turn', () => {
    const { container } = render(<TurnRail marks={marks.slice(0, 1)} active={1} onJump={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('gives each mark a 24px target and a focus ring apart from the active line', () => {
    expect(railCss).toMatch(/\.mark\s*\{[^}]*height:\s*24px/)
    expect(railCss).toMatch(/\.mark:focus-visible\s*\{[^}]*outline:\s*2px solid/)
    expect(railCss).not.toMatch(/\.mark:focus-visible\s*\{[^}]*outline:\s*none/)
  })
})
