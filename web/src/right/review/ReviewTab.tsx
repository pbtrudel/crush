import { useEffect, useMemo, useRef, useState, type FocusEvent } from 'react'

import { HttpError } from '../../api/http'
import { land } from '../../interactions/focus'
import { useStore } from '../../store/store'
import { diffFromPatch } from '../../tools/diff'
import DiffView from '../../tools/DiffView'
import { readProblem, type FileDiff, type FileSummary } from '../api'
import type { TabBodyProps } from '../bodies'
import { nameRefused } from '../files/rows'
import { baseName, workspaceRelative } from '../paths'
import styles from './ReviewTab.module.css'

// maxReviewLines bounds the diff the tab draws; the gateway already cuts
// an answer at 1 MiB.
export const maxReviewLines = 5000

type ListState =
  | { state: 'loading' }
  | { state: 'ready'; files: FileSummary[] }
  | { state: 'error'; message: string }
// DiffState names the path its answer is about, so a kept diff or a refusal
// is never drawn under another file's header.
type DiffState =
  | { state: 'loading' }
  | { state: 'ready'; path: string; diff: FileDiff }
  | { state: 'error'; path: string; message: string }

// fileLabel names a file in the selector: its path in the working
// directory (the whole path when it is outside), and its counts.
export function fileLabel(file: FileSummary, workingDir: string): string {
  const name = workspaceRelative(file.path, workingDir) ?? file.path
  const counts = file.stats_unknown ? '(not counted)' : `+${file.additions} −${file.removals}`
  return `${name}  ${counts}`
}

// listProblem words a refused list. The route answers a timeout with the
// gateway's own sentence, and nothing else a person can act on: every other
// failure is the tab's fixed one, never the server's text.
function listProblem(cause: unknown): string {
  if (cause instanceof HttpError && cause.code === 'timeout') {
    return readProblem(cause)
  }
  return 'The changed files could not be listed.'
}

// diffProblem words a refused diff. The gateway's code decides the sentence
// through readProblem; a failure no code names is the diff's own.
function diffProblem(cause: unknown): string {
  return cause instanceof HttpError ? readProblem(cause, 'file') : 'The diff could not be read.'
}

// ReviewTab is the session's changed files, one at a time, as the diff from
// its first version to its latest (Ruling R5). The list is read when the tab
// is shown, again whenever the session's files may have moved, and on
// Refresh, which is how a subagent's late edit arrives (Ruling R12).
export default function ReviewTab({ tab, sessionId, services, open, retarget }: TabBodyProps) {
  const revision = useStore(services.store, (state) => state.sessionData[sessionId]?.filesRevision ?? 0)
  const workingDir = useStore(services.store, (state) => state.bootstrap?.working_dir ?? '')
  const [attempt, setAttempt] = useState(0)
  const [list, setList] = useState<ListState>({ state: 'loading' })
  const [diff, setDiff] = useState<DiffState>({ state: 'loading' })
  const [wrap, setWrap] = useState(false)
  const frame = useRef<HTMLDivElement>(null)
  const select = useRef<HTMLSelectElement>(null)
  const refresh = useRef<HTMLButtonElement>(null)
  // held is the control that last took the focus. A control the list takes
  // away drops the keyboard to the body without a blur, so the commit that
  // removes it hands the focus on instead (Ruling M27).
  const held = useRef<HTMLElement | null>(null)

  // The list is read again whenever the session's files may have changed. A
  // read that fails after one succeeded keeps the list on screen: a failed
  // refresh never takes away the files already listed.
  useEffect(() => {
    const controller = new AbortController()
    services.api.sessionFiles(sessionId, controller.signal).then(
      (files) => {
        if (!controller.signal.aborted) {
          setList({ state: 'ready', files })
        }
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) {
          setList((current) =>
            current.state === 'ready' ? current : { state: 'error', message: listProblem(cause) },
          )
        }
      },
    )
    return () => controller.abort()
  }, [attempt, revision, services.api, sessionId])

  const files = list.state === 'ready' ? list.files : []
  // The tab's target is the file it shows. A target the list does not name
  // has no changes to show: another file's diff under this tab's name would
  // be a lie, so the tab never falls back to the first file for one (Task 12
  // carry). An empty list is the session's own sentence instead.
  const named = files.find((file) => file.path === tab.target)
  const missing = list.state === 'ready' && files.length > 0 && tab.target !== '' && named === undefined
  const selected = named ?? (tab.target === '' ? files[0] : undefined)
  const selectedPath = selected?.path ?? ''
  // The diff is read again when the selected file gains a version.
  const selectedVersion = selected === undefined ? '' : `${selected.versions}:${selected.updated_at}`

  useEffect(() => {
    if (selectedPath === '') {
      return
    }
    const controller = new AbortController()
    // A file gaining a version is read again under the diff already on
    // screen: the view and its scroll stay until the new answer lands
    // (Ruling R21). Another file's answer never stands in for this one.
    setDiff((current) => (current.state === 'ready' && current.path === selectedPath ? current : { state: 'loading' }))
    services.api.fileDiff(sessionId, selectedPath, controller.signal).then(
      (answer) => {
        if (!controller.signal.aborted) {
          setDiff({ state: 'ready', path: selectedPath, diff: answer })
        }
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) {
          setDiff({ state: 'error', path: selectedPath, message: diffProblem(cause) })
        }
      },
    )
    return () => controller.abort()
  }, [attempt, selectedPath, selectedVersion, services.api, sessionId])

  // Every commit checks whether the control that held the focus is still in
  // the page. Only a focus that went nowhere (a removed control) is moved: a
  // person who went elsewhere keeps the focus where they put it.
  useEffect(() => {
    const control = held.current
    if (control === null || control.isConnected) {
      return
    }
    held.current = null
    if (document.activeElement !== null && document.activeElement !== document.body) {
      return
    }
    land(select.current ?? refresh.current)
  })

  // A control that takes the focus is the one a commit must hand it on
  // from; a control that loses the focus while it stays in the page forgets
  // it, so a later refresh never pulls the keyboard back.
  const onFocusIn = (event: FocusEvent<HTMLDivElement>) => {
    held.current = event.target instanceof HTMLElement ? event.target : null
  }

  const onFocusOut = (event: FocusEvent<HTMLDivElement>) => {
    const control = event.target as Node
    queueMicrotask(() => {
      if (control.isConnected && !frame.current?.contains(document.activeElement)) {
        held.current = null
      }
    })
  }

  // shownDiff is the answer about the file on screen. The commit between a
  // retarget and its read still holds the old one, which the tab must not
  // draw: the tab reads the diff as loading until the new answer lands.
  const shownDiff = diff.state === 'loading' || diff.path !== selectedPath ? null : diff
  const readingDiff = selected !== undefined && shownDiff === null
  const lines = useMemo(
    () => (shownDiff?.state === 'ready' ? diffFromPatch(shownDiff.diff.unified) : []),
    [shownDiff],
  )
  const shown = lines.length > maxReviewLines ? lines.slice(0, maxReviewLines) : lines
  const again = () => setAttempt((count) => count + 1)
  const relative = selected === undefined ? null : workspaceRelative(selected.path, workingDir)
  // A name the gateway refuses is listed but opens nothing (Ruling R13),
  // and a path outside the working directory has no preview either.
  const refused = selected !== undefined && nameRefused(selected.path)
  const openable = relative !== null && relative !== '' && !refused
  const reason = refused
    ? 'This name cannot be opened in the side panel.'
    : 'This file is outside the working directory.'

  return (
    <div ref={frame} className={styles.review} onFocus={onFocusIn} onBlur={onFocusOut}>
      <div className={styles.header}>
        {selected === undefined && !missing ? (
          <span className={styles.selectorLabel}>Review</span>
        ) : (
          <select
            ref={select}
            className={styles.selector}
            aria-label="Changed file"
            value={selected?.path ?? tab.target}
            onChange={(event) => retarget(event.target.value)}
          >
            {missing ? (
              <option value={tab.target}>
                {workspaceRelative(tab.target, workingDir) ?? tab.target}  (no changes)
              </option>
            ) : null}
            {files.map((file) => (
              <option key={file.path} value={file.path}>
                {fileLabel(file, workingDir)}
              </option>
            ))}
          </select>
        )}
        {selected === undefined ? null : (
          <span className={styles.counts}>
            {selected.stats_unknown ? (
              <span>Not counted</span>
            ) : (
              <>
                <span className={styles.added}>+{selected.additions}</span>
                <span className={styles.deleted}>−{selected.removals}</span>
              </>
            )}
          </span>
        )}
        <span className={styles.tools}>
          <button
            type="button"
            className={styles.tool}
            aria-label="Wrap lines"
            title="Wrap lines"
            aria-pressed={wrap}
            onClick={() => setWrap((value) => !value)}
          >
            <span aria-hidden="true">↩</span>
          </button>
          <button
            ref={refresh}
            type="button"
            className={styles.tool}
            aria-label="Refresh the changed files"
            title="Refresh the changed files"
            onClick={again}
          >
            <span aria-hidden="true">↻</span>
          </button>
          {selected === undefined ? null : (
            <button
              type="button"
              className={styles.tool}
              aria-label={`Open ${baseName(selected.path)}`}
              title={openable ? 'Open the file' : reason}
              aria-disabled={openable ? undefined : true}
              onClick={() => {
                if (openable && relative !== null) {
                  open('preview', relative)
                }
              }}
            >
              <span aria-hidden="true">↗</span>
            </button>
          )}
        </span>
      </div>
      {list.state === 'loading' ? <p className={styles.status}>Loading the changed files…</p> : null}
      {list.state === 'error' ? (
        <div className={styles.status}>
          <p className={styles.statusText}>{list.message}</p>
          <button type="button" className={styles.retry} onClick={again}>
            Try again
          </button>
        </div>
      ) : null}
      {list.state === 'ready' && files.length === 0 ? (
        <p className={styles.status}>This session has not changed any files yet.</p>
      ) : null}
      {missing ? <p className={styles.status}>This file has no changes yet.</p> : null}
      {readingDiff ? <p className={styles.status}>Loading the diff…</p> : null}
      {shownDiff?.state === 'error' ? (
        <div className={styles.status}>
          <p className={styles.statusText}>{shownDiff.message}</p>
          <button type="button" className={styles.retry} onClick={again}>
            Try again
          </button>
        </div>
      ) : null}
      {shownDiff?.state === 'ready' ? (
        shownDiff.diff.truncated && shownDiff.diff.unified === '' ? (
          <p className={styles.status}>This file is too large to diff.</p>
        ) : (
          <>
            {shownDiff.diff.truncated ? <p className={styles.note}>The diff is cut at 1 MiB.</p> : null}
            {lines.length > maxReviewLines ? (
              <p className={styles.note}>
                Showing the first {maxReviewLines.toLocaleString('en-US')} lines of the diff.
              </p>
            ) : null}
            <div className={styles.body}>
              <DiffView lines={shown} whole wrap={wrap} />
            </div>
          </>
        )
      ) : null}
    </div>
  )
}
