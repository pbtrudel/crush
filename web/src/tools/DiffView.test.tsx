import { render } from '@testing-library/react'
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
})
