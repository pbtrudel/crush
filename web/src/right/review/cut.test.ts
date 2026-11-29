import { describe, expect, it } from 'vitest'

import { diffFromCutPatch } from './cut'

// twoHunks is a complete diff: the file header, then two hunks whose
// declared line counts match the rows that follow.
const twoHunks = [
  '--- a/x.go',
  '+++ b/x.go',
  '@@ -1,2 +1,2 @@',
  ' package x',
  '-old()',
  '+new()',
  '@@ -10,2 +10,2 @@',
  ' ten',
  '-before()',
  '+after()',
  '',
].join('\n')

describe('diffFromCutPatch', () => {
  it('parses a whole text the way the chat does', () => {
    const { lines, cut } = diffFromCutPatch(twoHunks)
    expect(cut).toBe(false)
    expect(lines.map((line) => line.kind)).toEqual(['hunk', 'context', 'del', 'add', 'hunk', 'context', 'del', 'add'])
  })

  // The gateway cuts at the last line break, so the last hunk can arrive
  // with fewer rows than its header declares. jsdiff's parser refuses the
  // whole text then; the complete hunks are what a reader can be shown.
  it('keeps the complete hunks when the last one is half there', () => {
    const cutText = twoHunks.replace('+after()\n', '')
    const { lines, cut } = diffFromCutPatch(cutText)
    expect(cut).toBe(true)
    expect(lines.map((line) => line.text)).toEqual(['@@ -1,2 +1,2 @@', 'package x', 'old()', 'new()'])
  })

  it('answers nothing, and says it was cut, when no hunk is complete', () => {
    const head = ['--- a/x.go', '+++ b/x.go', '@@ -1,2 +1,2 @@', ' package x', '-old()', ''].join('\n')
    const { lines, cut } = diffFromCutPatch(head)
    expect(cut).toBe(true)
    expect(lines).toEqual([])
  })

  // The counts are the format's own check: a row it does not allow makes
  // the hunk incomplete, so the tab never shows a row it cannot trust.
  it('drops a hunk holding a row the format does not allow', () => {
    const broken = ['--- a/x.go', '+++ b/x.go', '@@ -1,1 +1,1 @@', '', '+new()', ''].join('\n')
    const { lines, cut } = diffFromCutPatch(broken)
    expect(cut).toBe(true)
    expect(lines).toEqual([])
  })

  // A text with only the file header names no change: it is not a cut.
  it('names no cut for a text that holds no hunk', () => {
    const { lines, cut } = diffFromCutPatch('--- a/x.go\n+++ b/x.go\n')
    expect(cut).toBe(false)
    expect(lines).toEqual([])
  })

  // The wire cannot tell a cut at a hunk boundary from a whole unified text
  // whose old and new sides pushed the answer over 1 MiB: both have every
  // hunk complete. Neither takes the note.
  it('does not call a text that ends between hunks cut', () => {
    const boundary = twoHunks.slice(0, twoHunks.indexOf('@@ -10'))
    const { lines, cut } = diffFromCutPatch(boundary)
    expect(cut).toBe(false)
    expect(lines).toHaveLength(4)
  })
})
