import { useMemo, useState } from 'react'

import CodeBlock from '../../chat/markdown/CodeBlock'
import Markdown, { maxMarkdownSource } from '../../chat/markdown/Markdown'
import { baseName } from '../paths'
import { clipNote, clipPreview, shownBytes, withoutTrailingBreak } from './kind'
import styles from './Preview.module.css'

export interface MarkdownPreviewProps {
  path: string
  text: string
  size: number
}

// formatStops is what a document past the chat renderer's cap says: the
// head is formatted, and the renderer draws the rest as plain text (R21).
export const formatStops = 'Formatting stops after 32 KiB; the rest is shown as plain text.'

// MarkdownPreview renders a document with the chat's own renderer, which
// draws no HTML string and turns remote images into links, and shows the
// source on request.
export default function MarkdownPreview({ path, text, size }: MarkdownPreviewProps) {
  const clipped = useMemo(() => clipPreview(text), [text])
  const shown = useMemo(() => shownBytes(clipped.text), [clipped])
  const [source, setSource] = useState(false)
  const name = baseName(path)
  return (
    <div className={styles.code} data-wrap="false">
      <div className={styles.toolbar}>
        <button type="button" className={styles.toggle} aria-pressed={source} onClick={() => setSource((value) => !value)}>
          Show source
        </button>
      </div>
      {clipped.clipped !== null ? <p className={styles.note}>{clipNote(clipped.clipped, size, shown)}</p> : null}
      {!source && clipped.text.length > maxMarkdownSource ? <p className={styles.note}>{formatStops}</p> : null}
      {source ? (
        <div className={styles.scroll} role="group" aria-label={`Source of ${name}`} tabIndex={0}>
          <CodeBlock code={withoutTrailingBreak(clipped.text)} language="markdown" lineNumbers />
        </div>
      ) : (
        <div className={styles.document} role="group" aria-label={`Rendered ${name}`} tabIndex={0}>
          <Markdown source={clipped.text} />
        </div>
      )}
    </div>
  )
}
