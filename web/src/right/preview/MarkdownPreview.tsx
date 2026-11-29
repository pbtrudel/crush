import { useMemo, useState } from 'react'

import CodeBlock from '../../chat/markdown/CodeBlock'
import Markdown from '../../chat/markdown/Markdown'
import { baseName } from '../paths'
import { clipNote, clipPreview } from './kind'
import styles from './Preview.module.css'

export interface MarkdownPreviewProps {
  path: string
  text: string
  size: number
}

// MarkdownPreview renders a document with the chat's own renderer, which
// draws no HTML string and turns remote images into links, and shows the
// source on request.
export default function MarkdownPreview({ path, text, size }: MarkdownPreviewProps) {
  const clipped = useMemo(() => clipPreview(text), [text])
  const [source, setSource] = useState(false)
  const name = baseName(path)
  return (
    <div className={styles.code} data-wrap="false">
      <div className={styles.toolbar}>
        <button type="button" className={styles.toggle} aria-pressed={source} onClick={() => setSource((value) => !value)}>
          Show source
        </button>
      </div>
      {clipped.clipped !== null ? <p className={styles.note}>{clipNote(clipped.clipped, size)}</p> : null}
      {source ? (
        <div className={styles.scroll} role="group" aria-label={`Source of ${name}`} tabIndex={0}>
          <CodeBlock code={clipped.text} language="markdown" lineNumbers />
        </div>
      ) : (
        <div className={styles.document} role="group" aria-label={`Rendered ${name}`} tabIndex={0}>
          <Markdown source={clipped.text} />
        </div>
      )}
    </div>
  )
}
