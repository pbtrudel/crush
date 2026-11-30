import { useEffect, useState } from 'react'

import { readProblem, type FileBody } from '../api'
import type { TabBodyProps } from '../bodies'
import CodePreview from './CodePreview'
import ImagePreview from './ImagePreview'
import { formatSize, textViewFor } from './kind'
import MarkdownPreview from './MarkdownPreview'
import styles from './Preview.module.css'

// ReadState names the path its answer is about, so a kept body is never
// drawn under another file's header.
type ReadState =
  | { state: 'loading' }
  | { state: 'ready'; path: string; body: FileBody }
  | { state: 'error'; path: string; message: string }

function PreviewBody({ path, body }: { path: string; body: FileBody }) {
  if (body.kind === 'image') {
    return <ImagePreview path={path} blob={body.blob} />
  }
  if (textViewFor(path) === 'markdown') {
    return <MarkdownPreview path={path} text={body.text} size={body.size} />
  }
  return <CodePreview path={path} text={body.text} size={body.size} />
}

// PreviewTab reads one file of the working directory and draws it by the
// type the gateway set. The read is aborted when the tab goes or reads
// again, and a caller's own abort is not an answer: it is never worded. A
// reload of the same file keeps the body on screen, with its toggles and its
// scroll, until the new answer lands (Ruling R21).
export default function PreviewTab({ tab, services }: TabBodyProps) {
  const path = tab.target
  const [attempt, setAttempt] = useState(0)
  const [read, setRead] = useState<ReadState>({ state: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    setRead((current) => (current.state === 'ready' && current.path === path ? current : { state: 'loading' }))
    services.api.readFile(path, controller.signal).then(
      (body) => {
        if (!controller.signal.aborted) {
          setRead({ state: 'ready', path, body })
        }
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) {
          setRead({ state: 'error', path, message: readProblem(cause, 'file') })
        }
      },
    )
    return () => controller.abort()
  }, [attempt, path, services.api])

  const again = () => setAttempt((count) => count + 1)
  // shown is the answer about this path. The commit between a retarget and
  // its effect still holds the old one, which the header must not show.
  const shown = read.state !== 'loading' && read.path === path ? read : null
  return (
    <div className={styles.preview}>
      <div className={styles.header}>
        <span className={styles.path} title={path}>
          {path}
        </span>
        {shown?.state === 'ready' ? <span className={styles.meta}>{formatSize(shown.body.size)}</span> : null}
        <button type="button" className={styles.tool} aria-label="Reload the file" title="Reload the file" onClick={again}>
          <span aria-hidden="true">↻</span>
        </button>
      </div>
      {shown === null ? <p className={styles.status}>Loading…</p> : null}
      {shown?.state === 'error' ? (
        <div className={styles.status}>
          <p className={styles.statusText}>{shown.message}</p>
          <button type="button" className={styles.retry} onClick={again}>
            Try again
          </button>
        </div>
      ) : null}
      {shown?.state === 'ready' ? <PreviewBody path={path} body={shown.body} /> : null}
    </div>
  )
}
