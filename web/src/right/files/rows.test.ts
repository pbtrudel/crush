import { describe, expect, it } from 'vitest'

import type { DirEntry } from '../api'
import { nameRefused, visibleRows } from './rows'
import type { Level } from './tree'

function ready(entries: [string, DirEntry['type'], boolean?][], truncated = false): Level {
  return {
    state: 'ready',
    entries: entries.map(([name, type, ignored]) => ({ name, type, size: 0, ignored: ignored ?? false })),
    truncated,
  }
}

describe('visibleRows', () => {
  it('flattens the open directories with their levels and positions', () => {
    const rows = visibleRows({
      levels: {
        '': ready([
          ['internal', 'directory'],
          ['build', 'directory', true],
          ['README.md', 'file'],
        ]),
        internal: ready([['parser.go', 'file']]),
      },
      expanded: ['internal'],
    })
    expect(rows.map((row) => [row.key, row.level, row.position, row.setSize, row.expanded, row.ignored])).toEqual([
      ['internal', 0, 1, 3, true, false],
      ['internal/parser.go', 1, 1, 1, false, false],
      ['build', 0, 2, 3, false, true],
      ['README.md', 0, 3, 3, false, false],
    ])
  })

  it('shows a note for a level loading, refused, empty or cut', () => {
    const rows = visibleRows({
      levels: {
        '': ready(
          [
            ['a', 'directory'],
            ['b', 'directory'],
            ['c', 'directory'],
          ],
          true,
        ),
        a: { state: 'loading' },
        b: { state: 'error', message: 'This folder no longer exists.' },
        c: ready([]),
      },
      expanded: ['a', 'b', 'c'],
    })
    expect(rows.map((row) => [row.kind, row.path, row.name, row.level])).toEqual([
      ['directory', 'a', 'a', 0],
      ['loading', 'a', 'Loading…', 1],
      ['directory', 'b', 'b', 0],
      ['error', 'b', 'This folder no longer exists. Select to try again.', 1],
      ['directory', 'c', 'c', 0],
      ['empty', 'c', 'This folder is empty.', 1],
      ['truncated', '', 'Only the first 3 entries are shown.', 0],
    ])
    expect(rows[6].position).toBe(4)
    expect(rows[6].setSize).toBe(4)
  })

  it('shows the root loading before its first answer', () => {
    expect(visibleRows({ levels: {}, expanded: [] }).map((row) => row.kind)).toEqual(['loading'])
  })

  it('does not walk a level of an entry that is not a directory', () => {
    const rows = visibleRows({
      levels: {
        '': ready([['link', 'other'], ['README.md', 'file']]),
        link: ready([['inside.go', 'file']]),
      },
      expanded: ['link'],
    })
    expect(rows.map((row) => row.key)).toEqual(['link', 'README.md'])
  })
})

// Ruling R13: the gateway refuses a name with a backslash, and a
// top-level name Windows reads as a volume; such rows render but offer no
// preview.
describe('nameRefused', () => {
  it('refuses the spellings the gateway refuses', () => {
    expect(nameRefused('docs')).toBe(false)
    expect(nameRefused('internal/parser.go')).toBe(false)
    expect(nameRefused('notes\\draft.md')).toBe(true)
    expect(nameRefused('C:notes.txt')).toBe(true)
    expect(nameRefused('c:')).toBe(true)
    expect(nameRefused('internal/C:notes.txt')).toBe(false)
    expect(nameRefused('a:b.txt'), 'a top-level letter-colon is a volume').toBe(true)
  })
})
