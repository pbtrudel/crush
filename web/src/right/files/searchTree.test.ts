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

  // A query with a slash matched the relative path at the gateway, and the
  // row draws the name: the part of the path's match that lies in the name
  // is what gets marked, and a row whose own path does not hold the match
  // keeps no mark.
  it('maps a path match onto the name it covers', () => {
    expect(matchRanges('parser.go', 'parser/pars', 'internal/parser/parser.go')).toEqual([[0, 4]])
    expect(matchRanges('parser', 'internal/parser', 'internal/parser')).toEqual([[0, 6]])
    expect(matchRanges('internal', 'parser/pars', 'internal')).toEqual([])
    expect(matchRanges('docs', 'parser/pars', 'docs/a.md')).toEqual([])
  })

  // The gateway lowers text the way Go does, one character at a time, and
  // the mark only draws what it matched: a name that lowers to a different
  // length cannot be mapped back (İ lowers to i plus a combining dot here),
  // so it is left unmarked, and a letter Go keeps as it is (ſ) is not read
  // as another (s).
  it('folds case the way the gateway does', () => {
    expect(matchRanges('Parser', 'parser')).toEqual([[0, 6]])
    expect(matchRanges('İstanbul', 'istanbul')).toEqual([])
    expect(matchRanges('İstanbul', 'İ')).toEqual([])
    expect(matchRanges('ſong', 's')).toEqual([])
    expect(matchRanges('ſong', 'ſ')).toEqual([[0, 1]])
  })
})
