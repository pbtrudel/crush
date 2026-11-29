import { createStore, type Store } from '../../store/store'
import { readProblem, type DirEntry, type RightApi } from '../api'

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

// createFileTree is the one file tree of the working directory. A level
// is read once per request in flight; a level already read stays on
// screen while it is read again, so a refresh never flashes.
export function createFileTree(api: Pick<RightApi, 'listDirectory'>): FileTreeStore {
  const store = createStore<FileTreeState>({ levels: {}, expanded: [] })
  // inflight holds the read of each level still on its way. It is cleared
  // in the same handler that records the answer, so a caller that saw the
  // answer can start the next read at once.
  const inflight = new Map<string, Promise<void>>()
  const setLevel = (path: string, level: Level) =>
    store.set((state) => ({ levels: { ...state.levels, [path]: level } }))
  const settle = (path: string, level: Level) => {
    inflight.delete(path)
    setLevel(path, level)
  }
  const load = (path: string): Promise<void> => {
    const running = inflight.get(path)
    if (running !== undefined) {
      return running
    }
    if (store.get().levels[path]?.state !== 'ready') {
      setLevel(path, { state: 'loading' })
    }
    const task = api.listDirectory(path).then(
      (listing) => settle(path, { state: 'ready', entries: listing.entries, truncated: listing.truncated }),
      (cause: unknown) => settle(path, { state: 'error', message: listProblem(cause) }),
    )
    inflight.set(path, task)
    return task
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
      store.set({ expanded: [...expanded, path] })
      const level = levels[path]
      if (level === undefined || level.state === 'error') {
        void load(path)
      }
    },
    refresh: async () => {
      await Promise.all(['', ...store.get().expanded].map(load))
    },
  }
}
