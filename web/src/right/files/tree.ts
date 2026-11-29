import { HttpError } from '../../api/http'
import { createStore, type Store } from '../../store/store'
import { readProblem, type DirEntry, type RightApi } from '../api'
import { baseName, parentPath } from '../paths'

export type Level =
  | { state: 'loading' }
  | { state: 'ready'; entries: DirEntry[]; truncated: boolean }
  | { state: 'error'; message: string }

export interface FileTreeState {
  // levels holds each directory read so far, by its workspace-relative
  // path, '' for the root.
  levels: Record<string, Level>
  // expanded lists the open directories, in the order they opened.
  expanded: string[]
}

export interface FileTreeStore extends Store<FileTreeState> {
  load(path: string): Promise<void>
  toggle(path: string): void
  refresh(): Promise<void>
}

// listProblem is the sentence a refused level shows: the same wording the
// panel gives a refused read, with a folder as its noun.
export function listProblem(cause: unknown): string {
  return readProblem(cause, 'folder')
}

// onScreen is the levels a person can see: the root, and every open
// directory whose own ancestors are open too. A refresh reads these and
// leaves the rest to be read when they come back on screen.
function onScreen(state: Pick<FileTreeState, 'expanded'>): string[] {
  const open = new Set(state.expanded)
  const visible = (path: string): boolean => path === '' || (open.has(path) && visible(parentPath(path)))
  return ['', ...state.expanded.filter(visible)]
}

// createFileTree is the one file tree of the working directory. A level
// is read once per request in flight; a level already read stays on
// screen while it is read again, so a refresh never flashes.
export function createFileTree(api: Pick<RightApi, 'listDirectory'>): FileTreeStore {
  const store = createStore<FileTreeState>({ levels: {}, expanded: [] })
  // inflight holds the read of each level still on its way. It is cleared
  // in the same handler that records the answer, so a caller that saw the
  // answer can start the next read at once.
  const inflight = new Map<string, Promise<void>>()
  // rereads holds the one extra read queued for a level already on its
  // way, so a refresh is never answered by a read that started before it.
  const rereads = new Map<string, Promise<void>>()
  // stale holds the levels that were off screen at the last refresh: their
  // entries may have changed while nobody looked, so reopening one reads
  // it again.
  const stale = new Set<string>()
  // forgets counts the directories dropped from the tree, and forgottenAt
  // records when each of those was dropped. A read captures the count when
  // it starts, so an answer that crosses a forget is dropped instead of
  // leaving an orphan level behind. The marks of forgets no read in flight
  // can still be older than are trimmed, so the map stays small.
  let forgets = 0
  const forgottenAt = new Map<string, number>()
  const began = new Map<string, number>()

  const setLevel = (path: string, level: Level) =>
    store.set((state) => ({ levels: { ...state.levels, [path]: level } }))

  // forget drops these directories from the tree, with everything under
  // them: their levels and their expansion.
  const forget = (paths: string[]): void => {
    if (paths.length === 0) {
      return
    }
    forgets += 1
    for (const path of paths) {
      forgottenAt.set(path, forgets)
    }
    store.set((state) => {
      const under = (path: string) => paths.some((root) => path === root || path.startsWith(`${root}/`))
      const levels = Object.fromEntries(Object.entries(state.levels).filter(([path]) => !under(path)))
      const expanded = state.expanded.filter((path) => !under(path))
      for (const path of new Set([...Object.keys(state.levels), ...state.expanded])) {
        if (under(path)) {
          stale.delete(path)
        }
      }
      return { levels, expanded }
    })
  }

  // keepable reports whether a level's answer still belongs in the tree: no
  // directory above it is refused, and its parent's listing still names it
  // as a directory.
  const keepable = (path: string): boolean => {
    if (path === '') {
      return true
    }
    const parent = store.get().levels[parentPath(path)]
    if (parent === undefined || parent.state === 'loading') {
      return true
    }
    if (parent.state === 'error') {
      return false
    }
    return parent.entries.some((entry) => entry.name === baseName(path) && entry.type === 'directory')
  }

  // prune drops the levels and expansions under a directory whose fresh
  // listing no longer names them, so a deleted directory is not held for
  // the life of the page.
  const prune = (dir: string, entries: DirEntry[]): void => {
    const listed = new Set(entries.filter((entry) => entry.type === 'directory').map((entry) => entry.name))
    const { levels, expanded } = store.get()
    const gone = [...Object.keys(levels), ...expanded].filter(
      (path) => path !== '' && parentPath(path) === dir && !listed.has(baseName(path)),
    )
    forget([...new Set(gone)])
  }

  const descendants = (path: string): string[] => {
    const { levels, expanded } = store.get()
    const prefix = `${path}/`
    return [...new Set([...Object.keys(levels), ...expanded].filter((entry) => entry.startsWith(prefix)))]
  }

  // forgottenSince reports whether path, or a directory above it, was
  // dropped from the tree after a read began.
  const forgottenSince = (path: string, started: number): boolean => {
    for (let dir = path; ; dir = parentPath(dir)) {
      const at = forgottenAt.get(dir)
      if (at !== undefined && at > started) {
        return true
      }
      if (dir === '') {
        return false
      }
    }
  }

  // trimForgets drops the marks no read in flight can be older than: a
  // mark only matters to a read that started before it.
  const trimForgets = (): void => {
    let oldest = Number.POSITIVE_INFINITY
    for (const started of began.values()) {
      oldest = Math.min(oldest, started)
    }
    for (const [path, at] of forgottenAt) {
      if (at <= oldest) {
        forgottenAt.delete(path)
      }
    }
  }

  const settle = (path: string, level: Level, started: number): void => {
    inflight.delete(path)
    began.delete(path)
    stale.delete(path)
    if (!keepable(path) || forgottenSince(path, started)) {
      forget([path])
    } else {
      setLevel(path, level)
      if (level.state === 'ready') {
        prune(path, level.entries)
      }
    }
    trimForgets()
  }

  const load = (path: string): Promise<void> => {
    const running = inflight.get(path)
    if (running !== undefined) {
      return running
    }
    const started = forgets
    began.set(path, started)
    if (store.get().levels[path]?.state !== 'ready') {
      setLevel(path, { state: 'loading' })
    }
    const task = api.listDirectory(path).then(
      (listing) => settle(path, { state: 'ready', entries: listing.entries, truncated: listing.truncated }, started),
      (cause: unknown) => {
        settle(path, { state: 'error', message: listProblem(cause) }, started)
        if (path !== '' && cause instanceof HttpError && cause.code === 'not_found') {
          forget(descendants(path))
        }
      },
    )
    inflight.set(path, task)
    return task
  }

  // readAfter answers a refresh's read of one level: a read already on its
  // way gets one more queued behind it, so the refresh cannot be satisfied
  // by an answer that was on its way before a file event.
  const readAfter = (path: string): Promise<void> => {
    const running = inflight.get(path)
    if (running === undefined) {
      return load(path)
    }
    const queued = rereads.get(path)
    if (queued !== undefined) {
      return queued
    }
    const next = running.then(() => {
      rereads.delete(path)
      // The level may have gone while the earlier read was on its way.
      if (path !== '' && store.get().levels[path] === undefined) {
        return
      }
      return load(path)
    })
    rereads.set(path, next)
    return next
  }

  return {
    ...store,
    load,
    toggle: (path) => {
      const { expanded, levels } = store.get()
      if (expanded.includes(path)) {
        store.set({ expanded: expanded.filter((entry) => entry !== path) })
        return
      }
      const next = [...expanded, path]
      store.set({ expanded: next })
      // Every level that comes back on screen is read: the one just opened,
      // and any open directory under it the refresh left off screen.
      for (const shown of onScreen({ expanded: next })) {
        const level = levels[shown]
        const unread = shown === path && (level === undefined || level.state === 'error')
        if (unread || stale.has(shown)) {
          stale.delete(shown)
          void load(shown)
        }
      }
    },
    refresh: async () => {
      const state = store.get()
      const shown = onScreen(state)
      const visible = new Set(shown)
      for (const [path, level] of Object.entries(state.levels)) {
        if (level.state === 'ready' && !visible.has(path)) {
          stale.add(path)
        }
      }
      await Promise.all(shown.map(readAfter))
    },
  }
}
