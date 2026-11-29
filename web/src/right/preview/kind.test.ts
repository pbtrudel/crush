import { describe, expect, it } from 'vitest'

import {
  clipNote,
  clipPreview,
  formatSize,
  maxPreviewChars,
  maxPreviewLines,
  shownBytes,
  textViewFor,
  withoutTrailingBreak,
} from './kind'

describe('textViewFor', () => {
  it('renders Markdown by its suffix, without regard to case', () => {
    expect(textViewFor('docs/guide.md')).toBe('markdown')
    expect(textViewFor('NOTES.MARKDOWN')).toBe('markdown')
    expect(textViewFor('internal/parser.go')).toBe('code')
    expect(textViewFor('md')).toBe('code')
    expect(textViewFor('Makefile')).toBe('code')
  })
})

describe('clipPreview', () => {
  it('keeps a short text whole', () => {
    expect(clipPreview('a\nb\n')).toEqual({ text: 'a\nb\n', clipped: null })
    const exact = 'x\n'.repeat(maxPreviewLines)
    expect(clipPreview(exact)).toEqual({ text: exact, clipped: null })
  })

  it('cuts at the line cap', () => {
    const long = 'x\n'.repeat(maxPreviewLines + 10)
    const out = clipPreview(long)
    expect(out.clipped).toBe('lines')
    expect(out.text).toBe('x\n'.repeat(maxPreviewLines))
  })

  it('cuts at the size cap on a line break', () => {
    const line = `${'y'.repeat(1023)}\n`
    const big = line.repeat(maxPreviewChars / 1024 + 100)
    const out = clipPreview(big)
    expect(out.clipped).toBe('size')
    expect(out.text.length).toBeLessThanOrEqual(maxPreviewChars)
    expect(out.text.endsWith('\n')).toBe(true)
  })

  it('never splits a surrogate pair on a text with no line break', () => {
    // The leading letter puts every pair's first half on an odd index, so
    // the cap falls between the halves of one.
    const out = clipPreview(`a${'😀'.repeat(maxPreviewChars)}`)
    expect(out.clipped).toBe('size')
    expect(out.text.length).toBe(maxPreviewChars - 1)
    const last = out.text.charCodeAt(out.text.length - 1)
    expect(last >= 0xd800 && last <= 0xdbff).toBe(false)
  })
})

describe('sizes and notes', () => {
  it('words a size', () => {
    expect(formatSize(12)).toBe('12 B')
    expect(formatSize(3 * 1024 + 512)).toBe('3.5 KiB')
    expect(formatSize(2 * 1024 * 1024)).toBe('2.0 MiB')
  })

  it('says how much a cut preview shows', () => {
    expect(clipNote('lines', 10, 0)).toBe('Showing the first 5,000 lines.')
    expect(clipNote('size', 2 * 1024 * 1024, maxPreviewChars)).toBe('Showing the first 512.0 KiB of 2.0 MiB.')
  })

  // A cut is counted in code units and a multi-byte script fills more bytes
  // than that, so the note names the bytes the shown text really carries.
  it('counts a shown text in bytes', () => {
    const out = clipPreview(`${'漢'.repeat(600_000)}\n`)
    expect(out.clipped).toBe('size')
    const shown = shownBytes(out.text)
    expect(shown).toBe(1.5 * 1024 * 1024)
    expect(clipNote('size', 1_800_001, shown)).toBe('Showing the first 1.5 MiB of 1.7 MiB.')
  })
})

describe('withoutTrailingBreak', () => {
  it('drops the one line break a renderer would draw an empty row for', () => {
    expect(withoutTrailingBreak('a\nb\n')).toBe('a\nb')
    expect(withoutTrailingBreak('a\nb')).toBe('a\nb')
    expect(withoutTrailingBreak('a\n\n')).toBe('a\n')
    expect(withoutTrailingBreak('\n')).toBe('')
    expect(withoutTrailingBreak('')).toBe('')
  })
})
