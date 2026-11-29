import { useEffect, useState } from 'react'

import { baseName } from '../paths'
import styles from './ImagePreview.module.css'

export interface ImagePreviewProps {
  path: string
  blob: Blob
}

// ImagePreview draws an image the gateway vouched for from its fetched
// bytes: an <img src> cannot send the bearer token, so the bytes arrive
// first and an object URL points at them. The URL is revoked when the
// blob changes or the preview goes. An SVG is only ever an image source,
// where no script of it runs.
export default function ImagePreview({ path, blob }: ImagePreviewProps) {
  const [shown, setShown] = useState<{ blob: Blob; url: string } | null>(null)
  const [broken, setBroken] = useState(false)
  const name = baseName(path)

  useEffect(() => {
    const url = URL.createObjectURL(blob)
    setShown({ blob, url })
    setBroken(false)
    return () => URL.revokeObjectURL(url)
  }, [blob])

  // A blob the effect has not answered yet has no URL of its own, and the
  // one from before it was revoked: the frame draws nothing until then.
  const url = shown !== null && shown.blob === blob ? shown.url : null

  return (
    <div
      className={styles.scrollport}
      role="group"
      aria-label={`Image ${name}`}
      tabIndex={0}
      data-document-zoom-scrollport=""
    >
      <div className={styles.frame}>
        {broken ? (
          <p className={styles.status}>The image could not be drawn.</p>
        ) : url === null ? null : (
          <img className={styles.image} src={url} alt={name} draggable={false} onError={() => setBroken(true)} />
        )}
      </div>
    </div>
  )
}
