import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import Markdown from './Markdown'
import MarkdownBoundary from './MarkdownBoundary'

// A DOM renderer that throws: the rendered tree sits inside the boundary,
// so this reaches the fallback instead of unmounting the app.
vi.mock('./CodeBlock', () => ({
  default: () => {
    throw new Error('code block exploded')
  },
}))

// A renderer that throws while the tree is walked: safeHref runs inside
// children(...), so this one pins the boundary around the walk itself.
vi.mock('./links', () => ({
  safeHref: () => {
    throw new Error('link renderer exploded')
  },
  safeProtocols: ['http', 'https', 'mailto'],
}))

function Boom(): never {
  throw new Error('boom')
}

// silenceExpectedError hides the report a throw the case asks for would
// otherwise make: React prints the error it caught, and it rethrows a render
// error through a fake event to keep its own dispatch alive, which jsdom
// reports as an uncaught window error. The throw is the case; the fallback
// is what the case asserts. It answers the undo.
function silenceExpectedError(): () => void {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const prevent = (event: ErrorEvent) => event.preventDefault()
  window.addEventListener('error', prevent)
  return () => {
    window.removeEventListener('error', prevent)
    quiet.mockRestore()
  }
}

describe('MarkdownBoundary', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows the source as plain text when the tree throws', () => {
    const restore = silenceExpectedError()
    try {
      const { container } = render(
        <MarkdownBoundary source="the source">
          <Boom />
        </MarkdownBoundary>,
      )
      expect(screen.getByText('the source')).toBeInTheDocument()
      expect(container.querySelector('pre')?.textContent).toBe('the source')
    } finally {
      restore()
    }
  })

  it('renders its children again when the source changes', () => {
    const restore = silenceExpectedError()
    try {
      const { rerender } = render(
        <MarkdownBoundary source="a">
          <Boom />
        </MarkdownBoundary>,
      )
      rerender(
        <MarkdownBoundary source="b">
          <p>recovered</p>
        </MarkdownBoundary>,
      )
      expect(screen.getByText('recovered')).toBeInTheDocument()
    } finally {
      restore()
    }
  })

  it('catches a DOM renderer that throws for a node type', () => {
    const restore = silenceExpectedError()
    try {
      const source = '```go\nfunc main() {}\n```'
      const { container } = render(<Markdown source={source} />)
      expect(container.querySelector('pre')?.textContent).toBe(source)
    } finally {
      restore()
    }
  })

  it('catches a walk-time renderer that throws for a node type', () => {
    const restore = silenceExpectedError()
    try {
      const source = 'See [Charm](https://charm.land).'
      const { container } = render(<Markdown source={source} />)
      expect(container.querySelector('pre')?.textContent).toBe(source)
    } finally {
      restore()
    }
  })
})
