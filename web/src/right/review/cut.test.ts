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
  // whole text then; the hunk is kept with its header rewritten to the rows
  // that arrived, so a reader sees everything the gateway sent.
  it('keeps a short last hunk, counting only the rows that arrived', () => {
    const cutText = twoHunks.replace('+after()\n', '')
    const { lines, cut } = diffFromCutPatch(cutText)
    expect(cut).toBe(true)
    expect(lines.map((line) => line.text)).toEqual([
      '@@ -1,2 +1,2 @@',
      'package x',
      'old()',
      'new()',
      '@@ -10,2 +10,1 @@',
      'ten',
      'before()',
    ])
  })

  // A created file over 1 MiB is one hunk whose header declares more rows
  // than arrived: dropping it drew a note over no rows at all.
  it('keeps a single cut hunk, so a created file over 1 MiB shows its rows', () => {
    const rows = Array.from({ length: 50 }, (_, index) => `+line ${index}`)
    const created = ['--- a/gen/big.txt', '+++ b/gen/big.txt', '@@ -0,0 +1,100 @@', ...rows, ''].join('\n')
    const { lines, cut } = diffFromCutPatch(created)
    expect(cut).toBe(true)
    // jsdiff numbers a hunk that holds no old lines from 1; the counts are
    // the ones that arrived.
    expect(lines[0].text).toBe('@@ -1,0 +1,50 @@')
    expect(lines.filter((line) => line.kind === 'add')).toHaveLength(50)
  })

  // The cut can land right after a hunk's header, so the last hunk arrives
  // with no rows at all. A header rewritten to zero counts is a hunk jsdiff
  // refuses, and an empty one draws nothing under a note: the hunk is
  // dropped instead, and the text is still named cut (Task 12 carry).
  it('drops a last hunk that arrived with no rows', () => {
    const boundary = `${twoHunks.slice(0, twoHunks.indexOf('@@ -10'))}@@ -10,2 +10,2 @@\n`
    const { lines, cut } = diffFromCutPatch(boundary)
    expect(cut).toBe(true)
    expect(lines.map((line) => line.text)).toEqual([
      '@@ -1,2 +1,2 @@',
      'package x',
      'old()',
      'new()',
    ])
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
