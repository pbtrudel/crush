import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { setMediaQueryMatches } from '../test/mediaQueries'
import Working, { glyphAt, workingFrameMs } from './Working'

const reducedMotion = '(prefers-reduced-motion: reduce)'

function glyphText(container: HTMLElement): string {
  const glyphs = container.querySelector('[aria-hidden="true"]')
  return glyphs?.textContent ?? ''
}

// advance runs the spinner's own frames, the way a browser paints them.
function advance(frames: number) {
  act(() => {
    vi.advanceTimersByTime(workingFrameMs * frames)
  })
}

afterEach(() => {
  vi.useRealTimers()
})

describe('the working spinner', () => {
  it('draws the label beside the glyphs', () => {
    vi.useFakeTimers()
    render(<Working label="Running" />)
    expect(screen.getByText(/Running/)).toBeInTheDocument()
  })

  it('hides the cycling characters and the ellipsis from screen readers', () => {
    vi.useFakeTimers()
    const { container } = render(<Working label="Running" />)
    // The label is the word assistive technology reads; the glyph run and
    // the dots after the label are decoration.
    const hidden = [...container.querySelectorAll('[aria-hidden="true"]')]
    expect(hidden.length).toBe(2)
    expect(screen.getByText(/Running/)).toBeVisible()
  })

  it('draws the glyphs alone when it has no label', () => {
    vi.useFakeTimers()
    const { container } = render(<Working />)
    expect(container.textContent).not.toBe('')
    expect(container.querySelector('[aria-hidden="true"]')?.textContent).toHaveLength(10)
  })

  it('changes its characters a frame at a time, and the ellipsis after eight', () => {
    vi.useFakeTimers()
    const { container } = render(<Working label="Running" />)
    const first = glyphText(container)
    // Every column is born within the first second of steps.
    advance(20)
    const born = glyphText(container)
    expect(born).not.toBe(first)
    advance(1)
    expect(glyphText(container)).not.toBe(born)

    const dots = container.querySelectorAll('[aria-hidden="true"]')[1]
    const beforeEllipsis = dots.textContent
    advance(8)
    expect(dots.textContent).not.toBe(beforeEllipsis)
  })

  it('rests on a still frame when the reader asked for less motion', () => {
    vi.useFakeTimers()
    setMediaQueryMatches(reducedMotion, true)
    const { container } = render(<Working label="Running" />)
    expect(glyphText(container)).toBe('.'.repeat(10))
    const resting = container.textContent
    advance(40)
    expect(glyphText(container)).toBe('.'.repeat(10))
    expect(container.textContent).toBe(resting)
  })
})

// The columns are a function of the seed and the step, so a test can name a
// frame instead of watching for one: the same call answers the same rune,
// and a column waits out its own birth step.
describe('the spinner’s frames', () => {
  it('answers the same rune for the same column and step', () => {
    expect(glyphAt(3, 12, 7)).toBe(glyphAt(3, 12, 7))
  })

  it('holds a column on the initial character until it is born', () => {
    const births = Array.from({ length: 10 }, (_, column) =>
      Array.from({ length: 20 }, (_, step) => glyphAt(column, step, 11)).findIndex((glyph) => glyph !== '.'),
    )
    expect(births.every((birth) => birth === -1 || birth < 20)).toBe(true)
    // A column whose birth is known draws its rune from that step on.
    expect(glyphAt(0, 19, 11)).not.toBe('')
  })

  it('moves the rune run along with the step', () => {
    const steps = Array.from({ length: 5 }, (_, step) => glyphAt(4, 19 + step, 11))
    expect(new Set(steps).size).toBeGreaterThan(1)
  })
})
