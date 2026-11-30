import { useMemo, useState } from 'react'

import CodeBlock from '../../chat/markdown/CodeBlock'
import { languageForPath } from '../../chat/markdown/languages'
import { baseName } from '../paths'
import { clipNote, clipPreview, shownBytes, withoutTrailingBreak } from './kind'
import styles from './Preview.module.css'

export interface CodePreviewProps {
  path: string
  text: string
  size: number
}

// CodePreview draws text as code: line numbers, the lazy highlighter
// under its own cap, and a wrap toggle.
export default function CodePreview({ path, text, size }: CodePreviewProps) {
  const clipped = useMemo(() => clipPreview(text), [text])
  const shown = useMemo(() => shownBytes(clipped.text), [clipped])
  const [wrap, setWrap] = useState(false)
  return (
    <div className={styles.code} data-wrap={wrap ? 'true' : 'false'}>
      <div className={styles.toolbar}>
        <button type="button" className={styles.toggle} aria-pressed={wrap} onClick={() => setWrap((value) => !value)}>
          Wrap lines
        </button>
      </div>
      {clipped.clipped !== null ? <p className={styles.note}>{clipNote(clipped.clipped, size, shown)}</p> : null}
      <div className={styles.scroll} role="group" aria-label={`Contents of ${baseName(path)}`} tabIndex={0}>
        <CodeBlock code={withoutTrailingBreak(clipped.text)} language={languageForPath(path)} lineNumbers />
      </div>
    </div>
  )
}
