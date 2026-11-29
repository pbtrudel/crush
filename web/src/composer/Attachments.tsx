import { useEffect, useState } from 'react'

import { formatBytes, type PendingFile } from './attachments'
import styles from './Attachments.module.css'

// Thumbnail owns its blob URL: one effect creates it and its cleanup
// revokes it, so StrictMode's second run gets a fresh URL and leaks none.
// The rail keys a card by its file id, so a thumbnail never swaps the file
// under a URL it already shows.
function Thumbnail({ file }: { file: File }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!file.type.startsWith('image/') || typeof URL.createObjectURL !== 'function') {
      return
    }
    const created = URL.createObjectURL(file)
    setUrl(created)
    return () => {
      URL.revokeObjectURL(created)
      setUrl(null)
    }
  }, [file])
  if (url === null) {
    return <span className={styles.icon} aria-hidden="true" />
  }
  return <img className={styles.thumb} src={url} alt={`Preview of ${file.name}`} />
}

export interface AttachmentsProps {
  files: readonly PendingFile[]
  onRemove(id: string): void
}

// removeLabel names a Remove button. A repeated file name is numbered, so
// two files with the same name still have distinct labels: "Remove
// image.png (2)".
function removeLabel(name: string, count: number): string {
  return count === 1 ? `Remove ${name}` : `Remove ${name} (${count})`
}

// Attachments is the rail of files waiting to be sent with the prompt.
export default function Attachments({ files, onRemove }: AttachmentsProps) {
  if (files.length === 0) {
    return null
  }
  const seen = new Map<string, number>()
  const labels = files.map(({ file }) => {
    const count = (seen.get(file.name) ?? 0) + 1
    seen.set(file.name, count)
    return removeLabel(file.name, count)
  })
  return (
    <ul className={styles.rail} aria-label="Attachments">
      {files.map(({ id, file }, index) => (
        <li key={id} className={styles.card}>
          <Thumbnail file={file} />
          <span className={styles.name}>{file.name}</span>
          <span className={styles.size}>{formatBytes(file.size)}</span>
          <button type="button" className={styles.remove} aria-label={labels[index]} onClick={() => onRemove(id)}>
            ×
          </button>
        </li>
      ))}
    </ul>
  )
}
