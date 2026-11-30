import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import DiffView from './DiffView'
import { diffVersions } from './diff'

describe('DiffView', () => {
  // A long diff is capped and scrolls, so the keyboard has to reach the
  // region: axe's scrollable-region-focusable rule (WCAG 2.1.1).
  it('makes the diff scroll area reachable by keyboard', () => {
    const lines = Array.from({ length: 40 }, (_, index) => `line ${index + 1}`)
    const diff = diffVersions('', lines.join('\n'))
    const { container } = render(<DiffView lines={diff.lines} />)
    const pre = container.querySelector('pre')
    expect(pre).toHaveAttribute('tabindex', '0')
    expect(pre).toHaveAttribute('aria-label', 'Diff')
  })

  // Whole mode leaves the lines to its reader, which bounds them itself:
  // the side panel's review tab draws a diff from a file's first version to
  // its latest, and a "Show all 40 lines" there would need a second click
  // for a diff the reader asked to see.
  it('draws every line it is given in whole mode, and wraps on request', () => {
    const lines = Array.from({ length: 60 }, (_, index) => ({
      kind: 'add' as const,
      text: `line ${index}`,
      oldNumber: null,
      newNumber: index + 1,
    }))
    const { container, rerender } = render(<DiffView lines={lines} whole />)
    expect(container.querySelectorAll('[data-kind="add"]')).toHaveLength(60)
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull()
    expect(container.querySelector('pre')?.hasAttribute('data-wrap')).toBe(false)
    rerender(<DiffView lines={lines} whole wrap />)
    expect(container.querySelector('pre')?.getAttribute('data-wrap')).toBe('true')
  })
})
