// Adapted from DeepSeek Harness
// packages/client/ui-sidebar-files/src/client/search-tree.ts at
// 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT; see
// web/THIRD_PARTY_NOTICES.md). Kept: the levels synthesized for every
// directory a match passes through, one entry per name in first-seen
// order, a name that is an ancestor anywhere being a directory, and
// matchRanges. Changed: levels are keyed by the workspace-relative path
// the tree uses ('' for the root) and answered as the levels and the
// open list visibleRows reads; a matched directory with no matched
// content stays closed instead of drawing an empty level; no
// autoRefresh.
import type { DirEntry, EntryType, SearchMatch } from '../api'
import { joinPath } from '../paths'
import type { FileTreeState, Level } from './tree'

export function buildSearchTree(matches: readonly SearchMatch[]): Pick<FileTreeState, 'levels' | 'expanded'> {
  const children = new Map<string, Map<string, EntryType>>([['', new Map()]])
  const directory = (path: string): Map<string, EntryType> => {
    const names = children.get(path) ?? new Map<string, EntryType>()
    children.set(path, names)
    return names
  }
  for (const match of matches) {
    const parts = match.path.split('/')
    let parent = ''
    for (const [index, name] of parts.entries()) {
      const type: EntryType = index === parts.length - 1 ? match.type : 'directory'
      const names = directory(parent)
      if (type === 'directory' || !names.has(name)) {
        names.set(name, type)
      }
      parent = joinPath(parent, name)
      if (type === 'directory' && index < parts.length - 1) {
        directory(parent)
      }
    }
  }
  const levels: Record<string, Level> = {}
  for (const [path, names] of children) {
    const entries: DirEntry[] = [...names].map(([name, type]) => ({ name, type, size: 0, ignored: false }))
    levels[path] = { state: 'ready', entries, truncated: false }
  }
  return { levels, expanded: [...children.keys()].filter((path) => path !== '') }
}

// matchRanges answers where the query occurs in one name, for the mark:
// non-overlapping [start, end) ranges, left to right, ignoring case. An
// empty query has none.
export function matchRanges(name: string, query: string): readonly (readonly [number, number])[] {
  if (query === '') {
    return []
  }
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
  return [...name.matchAll(pattern)].map((match) => [match.index, match.index + match[0].length] as const)
}
