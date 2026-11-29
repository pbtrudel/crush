import { useEffect, useState } from 'react'

import { readProblem, type FileBody } from '../api'
import type { TabBodyProps } from '../bodies'
import CodePreview from './CodePreview'
import ImagePreview from './ImagePreview'
import { formatSize, textViewFor } from './kind'
import MarkdownPreview from './MarkdownPreview'
import styles from './Preview.module.css'

type ReadState = { state: 'loading' } | { state: 'ready'; body: FileBody } | { state: 'error'; message: string }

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
// again, and a caller's own abort is not an answer: it is never worded.
export default function PreviewTab({ tab, services }: TabBodyProps) {
  const path = tab.target
  const [attempt, setAttempt] = useState(0)
  const [read, setRead] = useState<ReadState>({ state: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    setRead({ state: 'loading' })
    services.api.readFile(path, controller.signal).then(
      (body) => {
        if (!controller.signal.aborted) {
          setRead({ state: 'ready', body })
        }
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) {
          setRead({ state: 'error', message: readProblem(cause, 'file') })
        }
      },
    )
    return () => controller.abort()
  }, [attempt, path, services.api])

  const again = () => setAttempt((count) => count + 1)
  return (
    <div className={styles.preview}>
      <div className={styles.header}>
        <span className={styles.path} title={path}>
          {path}
        </span>
        {read.state === 'ready' ? <span className={styles.meta}>{formatSize(read.body.size)}</span> : null}
        <button type="button" className={styles.tool} aria-label="Reload the file" title="Reload the file" onClick={again}>
          <span aria-hidden="true">↻</span>
        </button>
      </div>
      {read.state === 'loading' ? <p className={styles.status}>Loading…</p> : null}
      {read.state === 'error' ? (
        <div className={styles.status}>
          <p className={styles.statusText}>{read.message}</p>
          <button type="button" className={styles.retry} onClick={again}>
            Try again
          </button>
        </div>
      ) : null}
      {read.state === 'ready' ? <PreviewBody path={path} body={read.body} /> : null}
    </div>
  )
}
