import type { EntryType } from '../api'
import { joinPath } from '../paths'
import type { FileTreeState } from './tree'

export type RowKind = EntryType | 'loading' | 'error' | 'empty' | 'truncated'

// TreeRow is one row a person can see. key is unique among the rows:
// an entry's path, or a note's directory with the note's kind. path is
// the entry's path, or the directory a note belongs to.
export interface TreeRow {
  key: string
  path: string
  name: string
  kind: RowKind
  level: number
  ignored: boolean
  expanded: boolean
  setSize: number
  position: number
}

// nameRefused reports a path the gateway refuses to open: one with a
// backslash anywhere, or a top-level name Windows reads as a volume (R13,
// the R9 spelling rule). Such a row is shown but offers no preview.
export function nameRefused(path: string): boolean {
  if (path.includes('\\')) {
    return true
  }
  const first = path.charAt(0)
  return (
    path.charAt(1) === ':' && ((first >= 'a' && first <= 'z') || (first >= 'A' && first <= 'Z'))
  )
}

function note(dir: string, kind: 'loading' | 'error' | 'empty' | 'truncated', level: number, name: string): TreeRow {
  return { key: `${dir}\u0000${kind}`, path: dir, name, kind, level, ignored: false, expanded: false, setSize: 1, position: 1 }
}

// visibleRows flattens the tree a person can see: the root's entries, and
// under each open directory its own, with a note for a level still
// loading, refused, empty or cut short.
export function visibleRows(state: Pick<FileTreeState, 'levels' | 'expanded'>): TreeRow[] {
  const expanded = new Set(state.expanded)
  const out: TreeRow[] = []
  const walk = (dir: string, level: number) => {
    const read = state.levels[dir]
    if (read === undefined || read.state === 'loading') {
      out.push(note(dir, 'loading', level, 'Loading…'))
      return
    }
    if (read.state === 'error') {
      out.push(note(dir, 'error', level, `${read.message} Select to try again.`))
      return
    }
    if (read.entries.length === 0) {
      out.push(note(dir, 'empty', level, 'This folder is empty.'))
      return
    }
    const size = read.entries.length + (read.truncated ? 1 : 0)
    read.entries.forEach((entry, index) => {
      const path = joinPath(dir, entry.name)
      const open = entry.type === 'directory' && expanded.has(path)
      out.push({
        key: path,
        path,
        name: entry.name,
        kind: entry.type,
        level,
        ignored: entry.ignored,
        expanded: open,
        setSize: size,
        position: index + 1,
      })
      if (open) {
        walk(path, level + 1)
      }
    })
    if (read.truncated) {
      const shown = read.entries.length.toLocaleString('en-US')
      out.push({
        ...note(dir, 'truncated', level, `Only the first ${shown} entries are shown.`),
        setSize: size,
        position: size,
      })
    }
  }
  walk('', 0)
  return out
}
