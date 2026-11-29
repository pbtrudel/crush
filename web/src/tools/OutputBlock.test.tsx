import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import OutputBlock from './OutputBlock'

describe('OutputBlock', () => {
  // A capped output scrolls, so the region is in the tab order and carries a
  // name: a focusable region with none reads as nothing to a screen reader
  // (axe's scrollable-region-focusable, WCAG 2.1.1).
  it('gives its output a named, focusable scroll area', () => {
    const lines = Array.from({ length: 60 }, (_, index) => `line ${index + 1}`)
    const { container } = render(<OutputBlock text={lines.join('\n')} />)
    const pre = container.querySelector('pre')
    expect(pre).toHaveAttribute('tabindex', '0')
    expect(pre).toHaveAttribute('aria-label', 'Tool output')
    expect(screen.getByRole('button', { name: 'Show all 60 lines' })).toBeInTheDocument()
  })
})
