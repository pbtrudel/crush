import { clsx } from 'clsx'
import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react'

import { isComposingKey } from '../../composer/editor/keymap'
import { parentPath } from '../paths'
import { nameRefused, type RowKind, type TreeRow } from './rows'
import { matchRanges } from './searchTree'
import styles from './FileTree.module.css'

export interface FileTreeProps {
  rows: TreeRow[]
  label: string
  // selectedPath is the file the tab last opened, marked current.
  selectedPath: string | null
  // query marks the part of each name a search matched.
  query?: string
  // results draws a search answer: its rows open only from act, so a
  // stray arrow never reveals a folder and clears the search (Ruling R20).
  results?: boolean
  // focusRequest asks for the row of path to take the focus as soon as it
  // is drawn. canServeFocus says whether the keyboard is still where the
  // request may take it (the body, or the page the tree stands in, but
  // never the search field). onFocusRequestSettled reports that the request
  // is spent, served or dropped, so a tree that mounts again never serves
  // it twice (Ruling R20).
  focusRequest?: { path: string; id: number } | null
  canServeFocus(): boolean
  onFocusRequestSettled(): void
  onToggle(path: string): void
  onOpen(path: string): void
  onRetry(path: string): void
}

const levels = [
  styles.level0,
  styles.level1,
  styles.level2,
  styles.level3,
  styles.level4,
  styles.level5,
  styles.level6,
  styles.level7,
  styles.level8,
  styles.level9,
  styles.level10,
  styles.level11,
  styles.level12,
  styles.level13,
  styles.level14,
  styles.level15,
]

// noteKinds are the rows a level draws in place of entries. A note
// belongs to the directory it names, not to that directory's parent.
const noteKinds = new Set<RowKind>(['loading', 'error', 'empty', 'truncated'])

// inertKinds never act: a note for a level still loading, empty or cut,
// and an entry that cannot be opened.
const inertKinds = new Set<RowKind>(['loading', 'empty', 'truncated', 'other'])

// refused reports a file or directory whose name the gateway refuses
// (R13): it is drawn, but it can neither be previewed nor opened.
function refused(row: TreeRow): boolean {
  return (row.kind === 'file' || row.kind === 'directory') && nameRefused(row.path)
}

// inert reports a row that never acts.
function inert(row: TreeRow): boolean {
  return inertKinds.has(row.kind) || refused(row)
}

// parentRow is the nearest row above at one level up.
function parentRow(rows: TreeRow[], at: number): TreeRow | undefined {
  const level = rows[at].level
  for (let index = at - 1; index >= 0; index--) {
    if (rows[index].level === level - 1) {
      return rows[index]
    }
  }
  return undefined
}

// marked splits a name around the query's occurrences; path is where the
// name stands, which a query holding a slash matches. The parts are React
// text, never markup: a name from the repository is never parsed.
function marked(path: string, name: string, query: string): ReactNode {
  const ranges = matchRanges(name, query, path)
  if (ranges.length === 0) {
    return name
  }
  const out: ReactNode[] = []
  let at = 0
  ranges.forEach(([start, end], index) => {
    if (start > at) {
      out.push(name.slice(at, start))
    }
    out.push(
      <mark key={index} className={styles.match}>
        {name.slice(start, end)}
      </mark>,
    )
    at = end
  })
  if (at < name.length) {
    out.push(name.slice(at))
  }
  return out
}

// FileTree draws rows as one ARIA tree with a roving tab stop. A row that
// goes away while it holds the focus hands it on instead of leaving it on
// the body.
export default function FileTree({
  rows,
  label,
  selectedPath,
  query = '',
  results = false,
  focusRequest = null,
  canServeFocus,
  onFocusRequestSettled,
  onToggle,
  onOpen,
  onRetry,
}: FileTreeProps) {
  // current is the row in the tab order: the last one the person reached,
  // else the first row.
  const [current, setCurrent] = useState<string | null>(null)
  const nodes = useRef(new Map<string, HTMLDivElement>())
  const tree = useRef<HTMLDivElement>(null)
  // held is the row that last took the focus, with the directory it belongs
  // to and where it sat, so a row that is gone can hand the keyboard to
  // that directory or to its neighbour.
  const held = useRef<{ key: string; dir: string; at: number } | null>(null)
  const found = rows.findIndex((row) => row.key === current)
  const stop = found === -1 ? 0 : found

  // A requested row takes the focus as soon as it is drawn: a reveal that
  // opened folders reads them, so the row may arrive a render later. A
  // request never takes the keyboard from a person who has moved on: when
  // the row is drawn and the keyboard is somewhere it may not be taken
  // from, the request is spent without a move (Ruling R20). The owner hears
  // that either way, because this tree is unmounted and mounted again by
  // the search field, and a fresh mount would serve the same request once
  // more.
  useEffect(() => {
    if (focusRequest === null) {
      return
    }
    const row = rows.find((entry) => entry.path === focusRequest.path && entry.kind !== 'loading')
    const node = row === undefined ? undefined : nodes.current.get(row.key)
    if (row === undefined || node === undefined) {
      return
    }
    if (!canServeFocus()) {
      onFocusRequestSettled()
      return
    }
    setCurrent(row.key)
    node.focus()
    onFocusRequestSettled()
  }, [canServeFocus, focusRequest, onFocusRequestSettled, rows])

  useEffect(() => {
    const was = held.current
    if (was === null || rows.some((row) => row.key === was.key)) {
      return
    }
    // Only a focus that went nowhere (the row was removed) is moved: a
    // pointer that went to another control keeps it.
    const dropped = document.activeElement === null || document.activeElement === document.body
    held.current = null
    if (!dropped) {
      return
    }
    const next =
      rows.find((row) => row.kind === 'directory' && row.path === was.dir) ??
      rows[Math.min(was.at, rows.length - 1)] ??
      rows[0]
    if (next === undefined) {
      return
    }
    setCurrent(next.key)
    nodes.current.get(next.key)?.focus()
  })

  const reach = (row: TreeRow | undefined) => {
    if (row === undefined) {
      return
    }
    setCurrent(row.key)
    nodes.current.get(row.key)?.focus()
  }

  const act = (row: TreeRow) => {
    if (inert(row)) {
      return
    }
    if (row.kind === 'directory') {
      onToggle(row.path)
    } else if (row.kind === 'file') {
      onOpen(row.path)
    } else if (row.kind === 'error') {
      onRetry(row.path)
    }
  }

  // A row that loses the focus while it stays in the tree forgets it: the
  // person has gone elsewhere, and a much later refresh must not pull the
  // keyboard back. A row that is removed still fires focusout while it is
  // connected (Chromium), so the check waits a microtask: only a row still
  // in the page is a real departure.
  const onFocusOut = (event: FocusEvent<HTMLDivElement>) => {
    const row = event.target as Node
    queueMicrotask(() => {
      if (row.isConnected && !tree.current?.contains(document.activeElement)) {
        held.current = null
      }
    })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>, row: TreeRow, at: number) => {
    // A held key, an IME commit or a key a control already handled never
    // moves, toggles or opens a row (Ruling R8).
    if (event.defaultPrevented || event.repeat || isComposingKey(event.nativeEvent)) {
      return
    }
    switch (event.key) {
      case 'ArrowDown':
        reach(rows[at + 1])
        break
      case 'ArrowUp':
        reach(rows[at - 1])
        break
      case 'Home':
        reach(rows[0])
        break
      case 'End':
        reach(rows[rows.length - 1])
        break
      case 'ArrowRight':
        // In the search results the arrows only move: Right goes to the
        // first child, and a folder is revealed only by act (Ruling R20).
        if (row.kind === 'directory' && row.expanded && rows[at + 1]?.level === row.level + 1) {
          reach(rows[at + 1])
        } else if (!results && row.kind === 'directory' && !inert(row) && !row.expanded) {
          onToggle(row.path)
        }
        break
      case 'ArrowLeft':
        if (!results && row.kind === 'directory' && row.expanded && !inert(row)) {
          onToggle(row.path)
        } else {
          reach(parentRow(rows, at))
        }
        break
      case 'Enter':
      case ' ':
        act(row)
        break
      default:
        return
    }
    event.preventDefault()
  }

  return (
    <div ref={tree} role="tree" aria-label={label} className={styles.tree} onBlur={onFocusOut}>
      {rows.map((row, at) => {
        const directory = row.kind === 'directory'
        const quiet = inert(row)
        const selected = row.kind === 'file' && row.path === selectedPath
        return (
          <div
            key={row.key}
            ref={(node) => {
              if (node === null) {
                nodes.current.delete(row.key)
              } else {
                nodes.current.set(row.key, node)
              }
            }}
            role="treeitem"
            // The name is the drawn text, marks and all: a mark splits the
            // name's text nodes, which some engines would read with a space
            // between them.
            aria-label={row.name}
            tabIndex={at === stop ? 0 : -1}
            aria-level={row.level + 1}
            aria-setsize={row.setSize}
            aria-posinset={row.position}
            aria-expanded={directory ? row.expanded : undefined}
            aria-disabled={quiet ? true : undefined}
            aria-current={selected ? 'true' : undefined}
            data-kind={row.kind}
            className={clsx(
              styles.row,
              levels[Math.min(row.level, levels.length - 1)],
              row.ignored && styles.hidden,
              quiet && styles.other,
              row.kind === 'error' && styles.error,
              selected && styles.current,
            )}
            onFocus={() => {
              held.current = {
                key: row.key,
                dir: noteKinds.has(row.kind) ? row.path : parentPath(row.path),
                at,
              }
            }}
            onClick={() => {
              setCurrent(row.key)
              act(row)
            }}
            onKeyDown={(event) => onKeyDown(event, row, at)}
          >
            <span className={styles.icon} aria-hidden="true">
              {directory ? (row.expanded ? '▾' : '▸') : ''}
            </span>
            <span className={styles.name}>
              {quiet || row.kind === 'error' ? row.name : marked(row.path, row.name, query)}
            </span>
          </div>
        )
      })}
    </div>
  )
}
