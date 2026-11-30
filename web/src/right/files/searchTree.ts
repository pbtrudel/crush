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
// autoRefresh; matchRanges folds case one character at a time the way the
// gateway does and maps a query holding a slash, which the gateway matched
// against the path, onto the name the row draws.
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

// folded is text lowered the way the gateway lowers it, with the span of
// the text as drawn that every lowered code unit came from.
interface Folded {
  text: string
  spans: (readonly [number, number])[]
}

// fold lowers text one character at a time, as Go's strings.ToLower does,
// and remembers where each character came from. It answers null when a
// character lowers to a different number of code units (İ lowers to "i"
// and a combining dot here), because no range could be mapped back onto
// the text as drawn; a mark is never drawn where it could be wrong.
function fold(text: string): Folded | null {
  const spans: (readonly [number, number])[] = []
  let lowered = ''
  let at = 0
  for (const char of text) {
    const lower = char.toLowerCase()
    if (lower.length !== char.length) {
      return null
    }
    spans.push([at, at + char.length])
    lowered += lower
    at += char.length
  }
  return { text: lowered, spans }
}

// occurrences answers where needle occurs in haystack, left to right and
// never overlapping.
function occurrences(haystack: string, needle: string): number[] {
  const starts: number[] = []
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + needle.length)) {
    starts.push(at)
  }
  return starts
}

// matchRanges answers where the query occurs in one name, for the mark:
// non-overlapping [start, end) ranges, left to right, ignoring case. An
// empty query has none. A query holding a slash matched the relative path
// at the gateway, so its match is mapped onto the name standing at path in
// that path; the ranges index the name as drawn.
export function matchRanges(
  name: string,
  query: string,
  path: string = name,
): readonly (readonly [number, number])[] {
  if (query === '') {
    return []
  }
  const byPath = query.includes('/')
  const haystack = fold(byPath ? path : name)
  if (haystack === null) {
    return []
  }
  const needle = Array.from(query)
    .map((char) => char.toLowerCase())
    .join('')
  if (needle === '') {
    return []
  }
  // Where the name starts in the path, so a range of the path can be read
  // as a range of the name.
  const nameAt = path.length - name.length
  const ranges: (readonly [number, number])[] = []
  for (const start of occurrences(haystack.text, needle)) {
    const end = start + needle.length
    const from = haystack.spans[start][0]
    const to = haystack.spans[end - 1][1]
    if (!byPath) {
      ranges.push([from, to])
      continue
    }
    const first = Math.max(from - nameAt, 0)
    const last = Math.min(to - nameAt, name.length)
    if (last > first) {
      ranges.push([first, last])
    }
  }
  return ranges
}
