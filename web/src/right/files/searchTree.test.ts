import { describe, expect, it } from 'vitest'

import { visibleRows } from './rows'
import { buildSearchTree, matchRanges } from './searchTree'

describe('buildSearchTree', () => {
  it('makes a level for every folder a match passes through', () => {
    const tree = buildSearchTree([
      { path: 'docs/parser notes.md', type: 'file' },
      { path: 'internal/parser', type: 'directory' },
      { path: 'internal/parser/parser.go', type: 'file' },
    ])
    expect(tree.expanded).toEqual(['docs', 'internal', 'internal/parser'])
    expect(visibleRows(tree).map((row) => [row.path, row.level])).toEqual([
      ['docs', 0],
      ['docs/parser notes.md', 1],
      ['internal', 0],
      ['internal/parser', 1],
      ['internal/parser/parser.go', 2],
    ])
  })

  it('leaves a matched folder with no matched content closed', () => {
    const tree = buildSearchTree([{ path: 'build', type: 'directory' }])
    expect(tree.expanded).toEqual([])
    expect(visibleRows(tree).map((row) => [row.path, row.kind, row.expanded])).toEqual([['build', 'directory', false]])
  })

  // The gateway answers a match for anything, a file, a folder or an
  // entry it cannot classify; the tree draws each as its own kind.
  it('keeps the kind the gateway gave each match', () => {
    const tree = buildSearchTree([
      { path: 'a.go', type: 'file' },
      { path: 'links', type: 'other' },
    ])
    expect(visibleRows(tree).map((row) => [row.name, row.kind])).toEqual([
      ['a.go', 'file'],
      ['links', 'other'],
    ])
  })

  it('names one entry once, in first-seen order, however many matches pass through it', () => {
    const tree = buildSearchTree([
      { path: 'internal/a.go', type: 'file' },
      { path: 'internal/b.go', type: 'file' },
    ])
    expect(visibleRows(tree).map((row) => row.path)).toEqual(['internal', 'internal/a.go', 'internal/b.go'])
  })
})

describe('matchRanges', () => {
  it('finds every occurrence without regard to case', () => {
    expect(matchRanges('Parser_parser.go', 'PARSER')).toEqual([
      [0, 6],
      [7, 13],
    ])
    expect(matchRanges('a.b', '.')).toEqual([[1, 2]])
    expect(matchRanges('name', '')).toEqual([])
  })

  it('never overlaps and never runs past the name', () => {
    expect(matchRanges('aaaa', 'aa')).toEqual([
      [0, 2],
      [2, 4],
    ])
    expect(matchRanges('parser.go', 'parser.go!')).toEqual([])
  })
})
