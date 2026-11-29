import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import Markdown, { maxMarkdownSource } from './Markdown'

// The mocked block counts how often the tree is walked: MarkdownTree is the
// only thing that renders it, so a second render means the head was read
// again.
const { blocks } = vi.hoisted(() => ({ blocks: { rendered: 0 } }))

vi.mock('./CodeBlock', () => ({
  default: () => {
    blocks.rendered += 1
    return null
  },
}))

describe('Markdown re-renders', () => {
  it('does not walk the head again while only the tail grows', () => {
    const head = '## Result\n\n```ts\nconst a = 1\n```\n\nDone.\n\n'
    const { rerender } = render(<Markdown source={head + 'x'.repeat(maxMarkdownSource)} />)
    expect(blocks.rendered).toBe(1)
    rerender(<Markdown source={head + 'x'.repeat(maxMarkdownSource + 16)} />)
    rerender(<Markdown source={head + 'x'.repeat(maxMarkdownSource + 100)} />)
    // The head, and the tree walked from it, are the same on every pass;
    // only the plain tail under it grew.
    expect(blocks.rendered).toBe(1)
  })
})
