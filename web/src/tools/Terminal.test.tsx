import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { scrollState } from '../test/layout'
import Terminal from './Terminal'
import styles from './Terminal.module.css'
import terminalCss from './Terminal.module.css?raw'

// stream is a command's output of numbered lines, the shape a long build
// prints.
function stream(count: number): string {
  return Array.from({ length: count }, (_, index) => `line-${index + 1}`).join('\n')
}

function outputOf(container: HTMLElement): HTMLElement {
  const node = container.querySelector('pre')
  if (node === null) {
    throw new Error('the terminal shows no output')
  }
  return node
}

// grow stands in for the taller content a new chunk adds: jsdom lays nothing
// out, and the stub scrollState installed is writable at runtime although
// the DOM type calls it read-only.
function grow(output: HTMLElement, scrollHeight: number): void {
  Object.defineProperty(output, 'scrollHeight', { configurable: true, writable: true, value: scrollHeight })
}

describe('Terminal follow mode', () => {
  // A running command is read from its newest line: the tail is what the
  // card shows, and the count above says how much it left out (as the
  // terminal's own pending item does).
  it('shows the newest lines of a long stream and counts the ones above', () => {
    const view = render(<Terminal output={`${stream(300)}\n`} follow />)
    expect(screen.getByText('line-300')).toBeInTheDocument()
    expect(screen.getByText('line-101')).toBeInTheDocument()
    expect(screen.queryByText('line-100')).toBeNull()
    expect(screen.queryByText('line-1')).toBeNull()
    const notice = screen.getByText('… 100 earlier lines')
    expect(
      notice.compareDocumentPosition(outputOf(view.container)) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    // Nothing to reveal: a follow card parses the window it shows, never the
    // whole run.
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull()
  })

  // M2's finished rows keep the head of the output and the reveal they had.
  it('keeps the first lines and the Show all control without follow', () => {
    render(<Terminal output={stream(300)} />)
    expect(screen.getByText('line-1')).toBeInTheDocument()
    expect(screen.queryByText('line-300')).toBeNull()
    expect(screen.getByRole('button', { name: 'Show all 300 lines' })).toBeInTheDocument()
    expect(screen.queryByText(/earlier lines/)).toBeNull()
  })

  // A capped output can scroll, so the keyboard has to reach it: axe's
  // scrollable-region-focusable rule (WCAG 2.1.1) wants the region itself
  // focusable.
  it('makes the followed output reachable by keyboard', () => {
    const view = render(<Terminal output={stream(300)} follow />)
    expect(outputOf(view.container)).toHaveAttribute('tabindex', '0')
    expect(outputOf(view.container)).toHaveAttribute('aria-label', 'Command output')
  })

  // The finished row clips at the same cap, so it scrolls too.
  it('makes a finished output reachable by keyboard', () => {
    const view = render(<Terminal output={stream(300)} />)
    expect(outputOf(view.container)).toHaveAttribute('tabindex', '0')
  })

  it('gives the followed output its own capped area', () => {
    const view = render(<Terminal output="out" follow />)
    expect(outputOf(view.container).className.split(' ')).toContain(styles.outputFollow)
    const rule = /\.outputFollow\s*\{([^}]*)\}/.exec(terminalCss)?.[1] ?? ''
    expect(rule).toContain('max-height: min(480px, 40vh);')
  })

  // A command can print one line longer than the whole window, with its only
  // newline past the cut's alignment window: aligning to it unconditionally
  // would leave the pre empty. The search stops within 4 KiB of the cut (the
  // same window the live run's held output uses), so the line's tail stays.
  it('keeps the tail of one long line instead of aligning to its far newline', () => {
    const line = 'a'.repeat(20000)
    const view = render(<Terminal output={`${line}\n\n`} follow />)
    const output = outputOf(view.container)
    expect(output.textContent).not.toBe('')
    expect(output.textContent).toBe(line.slice(1))
  })

  // The view follows the stream while the person stays at its end.
  it('keeps the view at the bottom while the person stays there', () => {
    const view = render(<Terminal output="first\nsecond" follow />)
    const output = outputOf(view.container)
    scrollState(output, { scrollTop: 0, scrollHeight: 1000, clientHeight: 480 })
    view.rerender(<Terminal output={'first\nsecond\nthird'} follow />)
    expect(output.scrollTop).toBeGreaterThanOrEqual(1000 - 480)
  })

  // Scrolling up is a person asking to read: the stream must not drag them
  // back down. Returning to the bottom follows again.
  it('leaves the view alone once the person scrolled up, and follows again at the bottom', () => {
    const view = render(<Terminal output="first\nsecond" follow />)
    const output = outputOf(view.container)
    scrollState(output, { scrollTop: 0, scrollHeight: 1000, clientHeight: 480 })
    output.scrollTop = 100
    fireEvent.scroll(output)
    grow(output, 1200)
    view.rerender(<Terminal output={'first\nsecond\nthird'} follow />)
    expect(output.scrollTop).toBe(100)
    // The person goes back to the end: the next lines follow again.
    grow(output, 2000)
    output.scrollTop = 2000 - 480
    fireEvent.scroll(output)
    grow(output, 2600)
    view.rerender(<Terminal output={'first\nsecond\nthird\nfourth'} follow />)
    expect(output.scrollTop).toBeGreaterThanOrEqual(2600 - 480)
  })

  // Head mode never had a followed view, and keeps none.
  it('leaves a finished row where the person scrolled it', () => {
    const view = render(<Terminal output={stream(300)} />)
    const output = outputOf(view.container)
    scrollState(output, { scrollTop: 100, scrollHeight: 4000, clientHeight: 480 })
    view.rerender(<Terminal output={stream(301)} />)
    expect(output.scrollTop).toBe(100)
  })
})
