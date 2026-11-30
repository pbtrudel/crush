import { useMemo, useState } from 'react'

import CodeBlock from '../../chat/markdown/CodeBlock'
import Markdown, { maxMarkdownSource } from '../../chat/markdown/Markdown'
import { splitAtCap } from '../../chat/markdown/cap'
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
// The cap cuts at the last paragraph break at or before 32 KiB, so the note
// says near, not at.
export const formatStops = 'Formatting stops near 32 KiB; the rest is shown as plain text.'

// MarkdownPreview renders a document with the chat's own renderer, which
// draws no HTML string and turns remote images into links, and shows the
// source on request.
export default function MarkdownPreview({ path, text, size }: MarkdownPreviewProps) {
  const clipped = useMemo(() => clipPreview(text), [text])
  const shown = useMemo(() => shownBytes(clipped.text), [clipped])
  const [source, setSource] = useState(false)
  const name = baseName(path)
  // The note follows the renderer's own cut, not a length: a document with
  // no paragraph break before the cap has no formatted head at all and is
  // shown as plain text from its first line.
  const plainTail = useMemo(() => splitAtCap(clipped.text, maxMarkdownSource).tail !== '', [clipped.text])
  return (
    <div className={styles.code} data-wrap="false">
      <div className={styles.toolbar}>
        <button type="button" className={styles.toggle} aria-pressed={source} onClick={() => setSource((value) => !value)}>
          Show source
        </button>
      </div>
      {clipped.clipped !== null ? <p className={styles.note}>{clipNote(clipped.clipped, size, shown)}</p> : null}
      {!source && plainTail ? <p className={styles.note}>{formatStops}</p> : null}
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
