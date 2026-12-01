import { useEffect, useId, useRef, useState } from 'react'

import styles from './Working.module.css'

// The spinner is the TUI's (internal/ui/anim): a run of cycling characters
// tinted along a two-colour gradient, each column appearing on a frame of
// its own, then the label with an animated ellipsis. The TUI drives it at
// 20 frames a second; so does this.
export const workingFrameMs = 50

const glyphCount = 10
const maxBirthSteps = 20
const framesPerEllipsis = 8
const initialChar = '.'
const restEllipsis = '…'
const runes = [...'0123456789abcdefABCDEF~!@#$£€%^&*()+=_']
const ellipsisFrames = ['.', '..', '...', '']
const reducedMotionQuery = '(prefers-reduced-motion: reduce)'

// mix is a 32-bit avalanche: a column, a step and a seed answer a rune
// index. The TUI pulls its scrambling runes from a seeded generator for the
// same reason, so two spinners do not march in lock-step and a frame is a
// pure function of the step a test can name.
function mix(a: number, b: number): number {
  let x = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 1, 0xc2b2ae35)
  x = Math.imul(x ^ (x >>> 15), 0x2545f491)
  return (x ^ (x >>> 13)) >>> 0
}

// seedOf turns React's id for the instance into the seed that offsets its
// columns, so two spinners in one row do not draw the same pattern.
function seedOf(id: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < id.length; index += 1) {
    hash = Math.imul(hash ^ id.charCodeAt(index), 0x01000193)
  }
  return hash >>> 0
}

// birthOf is the step a column first draws a rune: the staggered entrance,
// spread over the last second.
function birthOf(column: number, seed: number): number {
  return mix(column, seed) % maxBirthSteps
}

export function glyphAt(column: number, step: number, seed: number): string {
  if (step < birthOf(column, seed)) {
    return initialChar
  }
  return runes[mix(column * 31 + seed, step) % runes.length]
}

export function ellipsisAt(step: number): string {
  return ellipsisFrames[Math.floor(step / framesPerEllipsis) % ellipsisFrames.length]
}

// useReducedMotion answers whether the reader asked for less motion. The
// spinner rests then, and follows the setting if it changes.
function useReducedMotion(): boolean {
  const [still, setStill] = useState(() => window.matchMedia(reducedMotionQuery).matches)
  useEffect(() => {
    const media = window.matchMedia(reducedMotionQuery)
    const onChange = () => setStill(media.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])
  return still
}

export interface WorkingProps {
  // label names what is running, for the eye and for the screen reader. An
  // empty label draws the glyphs alone, for a surface that already says the
  // state beside them.
  label?: string
}

// Working is the animated "agent is working" indicator. The glyphs and the
// ellipsis are decoration and hidden from assistive technology; the label
// beside them is the word a screen reader reads.
export default function Working({ label = '' }: WorkingProps) {
  const still = useReducedMotion()
  const seed = seedOf(useId())
  // The columns are written straight to the DOM, the way the TUI mutates its
  // render buffer: a state would re-render the row twenty times a second.
  const glyphs = useRef<HTMLSpanElement>(null)
  const dots = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const columns = glyphs.current?.children
    const write = (glyph: (column: number) => string, ellipsis: string) => {
      for (let column = 0; columns !== undefined && column < columns.length; column += 1) {
        columns[column].textContent = glyph(column)
      }
      if (dots.current !== null) {
        dots.current.textContent = ellipsis
      }
    }
    if (still) {
      // A reader who asked for less motion gets the resting frame: no
      // cycling characters and a settled ellipsis.
      write(() => initialChar, restEllipsis)
      return
    }
    const frame = (step: number) => {
      write((column) => glyphAt(column, step, seed), ellipsisAt(step))
    }
    let step = 0
    frame(step)
    const timer = window.setInterval(() => {
      step += 1
      frame(step)
    }, workingFrameMs)
    return () => window.clearInterval(timer)
  }, [seed, still])

  return (
    <span className={styles.working} data-working="">
      <span ref={glyphs} className={styles.glyphs} aria-hidden="true">
        {Array.from({ length: glyphCount }, (_, column) => (
          <span
            key={column}
            className={styles.glyph}
            // The gradient runs left to right between the theme's two
            // working colours, the pair the TUI tints its own spinner with.
            style={{
              color: `color-mix(in srgb, var(--working-grad-from) ${Math.round(
                (column / (glyphCount - 1)) * 100,
              )}%, var(--working-grad-to))`,
            }}
          >
            {initialChar}
          </span>
        ))}
      </span>
      {label === '' ? null : (
        <span className={styles.label}>
          {label}
          <span ref={dots} aria-hidden="true">
            {restEllipsis}
          </span>
        </span>
      )}
    </span>
  )
}
