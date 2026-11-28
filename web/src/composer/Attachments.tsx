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

// Attachments is the rail of files waiting to be sent with the prompt.
export default function Attachments({ files, onRemove }: AttachmentsProps) {
  if (files.length === 0) {
    return null
  }
  return (
    <ul className={styles.rail} aria-label="Attachments">
      {files.map(({ id, file }) => (
        <li key={id} className={styles.card}>
          <Thumbnail file={file} />
          <span className={styles.name}>{file.name}</span>
          <span className={styles.size}>{formatBytes(file.size)}</span>
          <button type="button" className={styles.remove} aria-label={`Remove ${file.name}`} onClick={() => onRemove(id)}>
            ×
          </button>
        </li>
      ))}
    </ul>
  )
}
