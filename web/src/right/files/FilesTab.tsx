import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'

import { HttpError } from '../../api/http'
import { isComposingKey } from '../../composer/editor/keymap'
import { useStore } from '../../store/store'
import { readProblem, type SearchResult } from '../api'
import type { TabBodyProps } from '../bodies'
import { baseName } from '../paths'
import FileTree from './FileTree'
import { visibleRows } from './rows'
import { buildSearchTree } from './searchTree'
import styles from './FilesTab.module.css'

// searchDelayMs is the pause after the last keystroke before a search.
export const searchDelayMs = 200

// searchProblem words a refused search. A query over the gateway's cap
// says so, in the sentence readProblem words for bad_query; anything else
// is the search failing, never the reading of a file.
function searchProblem(cause: unknown): string {
  if (cause instanceof HttpError && cause.code === 'bad_query') {
    return readProblem(cause)
  }
  return 'The search failed. Try again.'
}

// searchStatus is the line under the field once an answer is in. A cut
// answer with nothing in it is not an empty one: the walk stopped before it
// reached the match, so the person is told to try a longer name instead of
// reading "No matches" as the repository's word.
export function searchStatus(result: SearchResult): string {
  const count = result.matches.length
  if (result.truncated) {
    return count === 0 ? 'No matches in the part searched. Try a longer name.' : `First ${count} matches`
  }
  if (count === 0) {
    return 'No matches'
  }
  return count === 1 ? '1 match' : `${count} matches`
}

type SearchState =
  | { state: 'idle' }
  | { state: 'searching' }
  | { state: 'done'; result: SearchResult }
  | { state: 'error'; message: string }

// FilesTab is the file tree of the working directory, and a name search
// over it. The tree's state lives in the shell's tree store: there is one
// working directory, so it survives the tab closing and the session
// changing.
export default function FilesTab({ sessionId, services, open }: TabBodyProps) {
  const tree = services.files
  const state = useStore(tree, (current) => current)
  const workingDir = useStore(services.store, (current) => current.bootstrap?.working_dir ?? '')
  const revision = useStore(services.store, (current) => current.sessionData[sessionId]?.filesRevision ?? 0)
  const [opened, setOpened] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState<SearchState>({ state: 'idle' })
  const [focusRequest, setFocusRequest] = useState<{ path: string; id: number } | null>(null)
  const page = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const seen = useRef(revision)

  useEffect(() => {
    void tree.load('')
  }, [tree])

  // A file event or a run's end can add, rename or delete files, so the
  // levels on screen are read again. The revision the tab opened with is
  // covered by the load above.
  useEffect(() => {
    if (seen.current === revision) {
      return
    }
    seen.current = revision
    void tree.refresh()
  }, [revision, tree])

  // Each query waits for a pause, and a newer one aborts it. The cleanup
  // drops both the timer and the request, so StrictMode's second run and
  // a fast typist leave one search in flight. A caller's abort is not an
  // answer: the rejection is ignored, never worded.
  const trimmed = query.trim()
  useEffect(() => {
    if (trimmed === '') {
      setSearch({ state: 'idle' })
      return
    }
    setSearch({ state: 'searching' })
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      services.api.searchFiles(trimmed, controller.signal).then(
        (result) => {
          if (!controller.signal.aborted) {
            setSearch({ state: 'done', result })
          }
        },
        (cause: unknown) => {
          if (!controller.signal.aborted) {
            setSearch({ state: 'error', message: searchProblem(cause) })
          }
        },
      )
    }, searchDelayMs)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [services.api, trimmed])

  // The field decides the mode: a cleared field shows the tree at once,
  // before the effect above sets the search back to idle.
  const searching = trimmed !== ''
  const rows = useMemo(
    () =>
      searching && search.state === 'done' && search.result.matches.length > 0
        ? visibleRows(buildSearchTree(search.result.matches))
        : visibleRows(state),
    [search, searching, state],
  )

  // Results mode belongs to the search field: a reveal's request never
  // survives it, so the keyboard a person moved to the field stays there
  // (Ruling R20).
  useEffect(() => {
    if (searching) {
      setFocusRequest(null)
    }
  }, [searching])

  const openFile = (path: string) => {
    setOpened(path)
    open('preview', path)
  }

  // settleFocus spends a reveal's focus request: the tree that served or
  // dropped it says so, because the search field unmounts and mounts it
  // again, and a fresh mount would otherwise serve the old request.
  const settleFocus = useCallback(() => setFocusRequest(null), [])
  // canServeFocus says where a reveal may take the keyboard from: the body,
  // or anywhere in this tab but the search field. A person who has moved on
  // keeps the focus where they put it (Ruling R20).
  const canServeFocus = useCallback(() => {
    const active = document.activeElement
    if (active === null || active === document.body) {
      return true
    }
    if (active === field.current) {
      return false
    }
    return page.current?.contains(active) ?? false
  }, [])
  const requests = useRef(0)
  // dropRequest drops the request id, unless a newer one has replaced it.
  const dropRequest = (id: number) =>
    setFocusRequest((current) => (current !== null && current.id === id ? null : current))

  // A folder in the results is shown where it lives: the search clears and
  // the tree opens down to it, with the focus on its row.
  const revealFolder = (path: string) => {
    setQuery('')
    requests.current += 1
    const id = requests.current
    setFocusRequest({ path, id })
    void tree.reveal(path).then(
      () => {
        // A folder the fresh listing no longer names never draws a row:
        // the request it made goes, or a later listing would pull the
        // focus to it.
        if (!tree.get().expanded.includes(path)) {
          dropRequest(id)
        }
      },
      () => dropRequest(id),
    )
  }

  // Escape clears a field that holds something, and is marked handled so
  // the overlay the panel may stand in stays open; an empty field leaves
  // the key to that overlay. A key an IME is composing with is never the
  // field's (Ruling R8).
  const onFieldKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isComposingKey(event.nativeEvent) || event.key !== 'Escape') {
      return
    }
    if (query === '') {
      return
    }
    event.preventDefault()
    setQuery('')
  }

  const status =
    search.state === 'done'
      ? searchStatus(search.result)
      : search.state === 'error'
        ? search.message
        : 'Searching…'
  const answered = search.state === 'done' && search.result.matches.length > 0

  return (
    <div className={styles.page} ref={page}>
      <div className={styles.header}>
        <span className={styles.path} title={workingDir}>
          {baseName(workingDir) || workingDir}
        </span>
        <button
          type="button"
          className={styles.tool}
          aria-label="Refresh the file tree"
          title="Refresh the file tree"
          onClick={() => void tree.refresh()}
        >
          <span aria-hidden="true">↻</span>
        </button>
      </div>
      <div className={styles.searchBar}>
        <input
          ref={field}
          type="search"
          className={styles.searchInput}
          aria-label="Search files"
          placeholder="Search files"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => {
            // A new query takes the keyboard with it: the reveal it
            // interrupts must not pull the focus to its folder (R20).
            setQuery(event.target.value)
            setFocusRequest(null)
          }}
          onKeyDown={onFieldKey}
        />
      </div>
      {searching ? <p className={styles.searchStatus}>{status}</p> : null}
      <div className={styles.body}>
        {searching && !answered ? null : (
          <FileTree
            rows={rows}
            label={searching ? 'Search results' : 'Workspace files'}
            selectedPath={opened}
            query={searching ? trimmed : ''}
            results={searching}
            focusRequest={focusRequest}
            canServeFocus={canServeFocus}
            onFocusRequestSettled={settleFocus}
            onToggle={searching ? revealFolder : tree.toggle}
            onOpen={openFile}
            onRetry={(path) => void tree.load(path)}
          />
        )}
      </div>
    </div>
  )
}
