import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'

import { isComposingKey } from '../../composer/editor/keymap'
import { baseName } from '../paths'
import { bindImagePan } from './pan'
import styles from './ImagePreview.module.css'

export interface ImagePreviewProps {
  path: string
  blob: Blob
}

// The zoom range: a quarter of the image's own size to four times it, in
// quarter steps (the fixed scales DSH's document zoom allows).
export const minZoom = 0.25
export const maxZoom = 4
export const zoomStep = 0.25

// panStep is how far one arrow key moves the image.
const panStep = 40

function clampZoom(zoom: number): number {
  return Math.min(maxZoom, Math.max(minZoom, zoom))
}

// steppedZoom is the next quarter step up or down from a scale, never past
// the range: the step above 1 is 1.25, the step below it 0.75.
function steppedZoom(zoom: number, direction: -1 | 1): number {
  const step = direction === -1 ? Math.ceil(zoom / zoomStep) - 1 : Math.floor(zoom / zoomStep) + 1
  return clampZoom(step * zoomStep)
}

// clampScroll keeps the scroll offsets inside the scrollport's content: a
// zoom out can shrink the content under a scrolled view, and the image must
// stay where a person can find it.
function clampScroll(port: HTMLElement | null): void {
  if (port === null) {
    return
  }
  port.scrollLeft = Math.max(0, Math.min(port.scrollWidth - port.clientWidth, port.scrollLeft))
  port.scrollTop = Math.max(0, Math.min(port.scrollHeight - port.clientHeight, port.scrollTop))
}

// ImagePreview draws an image the gateway vouched for from its fetched
// bytes: an <img src> cannot send the bearer token, so the bytes arrive
// first and an object URL points at them. The URL is revoked when the
// blob changes or the preview goes. An SVG is only ever an image source,
// where no script of it runs. The image fits the pane until the person
// asks for its own size, where a mouse drag, a pinch, the zoom buttons or
// + and - scale it, the arrow keys pan it and 0 fits it again.
export default function ImagePreview({ path, blob }: ImagePreviewProps) {
  const [shown, setShown] = useState<{ blob: Blob; url: string } | null>(null)
  const [broken, setBroken] = useState(false)
  const [actual, setActual] = useState(false)
  const [zoom, setZoom] = useState(1)
  const port = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  // current is what a native listener, which a render does not refresh,
  // reads: the scale and whether the image is fitted.
  const current = useRef({ actual, zoom })
  const name = baseName(path)

  // A blob the effect has not answered yet has no URL of its own, and the
  // one from before it was revoked: the frame draws nothing until then.
  const url = shown !== null && shown.blob === blob ? shown.url : null

  useEffect(() => {
    const url = URL.createObjectURL(blob)
    setShown({ blob, url })
    setBroken(false)
    return () => URL.revokeObjectURL(url)
  }, [blob])

  // Another file starts fitted, whatever the last one was left at.
  useEffect(() => {
    current.current = { actual: false, zoom: 1 }
    setActual(false)
    setZoom(1)
  }, [path])

  // applyZoom writes the scale and the scaled width as custom properties
  // that the sheet consumes: never a style attribute React writes, which
  // the page's CSP does not allow.
  const applyZoom = useCallback((scale: number) => {
    const element = image.current
    if (element === null) {
      return
    }
    element.style.setProperty('--image-zoom', String(scale))
    if (element.naturalWidth > 0) {
      element.style.setProperty('--image-zoom-width', `${element.naturalWidth * scale}px`)
    } else {
      element.style.removeProperty('--image-zoom-width')
    }
    clampScroll(port.current)
  }, [])

  useEffect(() => {
    current.current = { actual, zoom }
    applyZoom(zoom)
  }, [actual, applyZoom, zoom, url, broken])

  // The pan is bound only at the image's own size, where a drag has
  // somewhere to go; a fitted image keeps the scrollport's own scrolling.
  useEffect(() => {
    const element = image.current
    if (!actual || element === null) {
      return
    }
    return bindImagePan(element)
  }, [actual, url, broken])

  // A wheel is the image's own gesture only with the platform's zoom
  // modifier (a trackpad pinch arrives as ctrl+wheel); a plain wheel scrolls
  // the pane. The listener says which by taking the event back, so it cannot
  // be passive.
  useEffect(() => {
    const element = port.current
    if (element === null) {
      return
    }
    const wheel = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) {
        return
      }
      event.preventDefault()
      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? element.clientHeight || 1
            : 1
      const delta = Math.max(-40, Math.min(40, event.deltaY * unit))
      const base = current.current.actual ? current.current.zoom : 1
      const next = clampZoom(base * Math.exp(-delta * 0.01))
      current.current = { actual: true, zoom: next }
      setActual(true)
      setZoom(next)
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [])

  const fit = useCallback(() => {
    current.current = { actual: false, zoom: 1 }
    setActual(false)
    setZoom(1)
  }, [])

  // step leaves the fit for the image's own size on its first press, so a
  // fitted image does not jump to a scale nobody asked for.
  const step = useCallback((direction: -1 | 1) => {
    const next = current.current.actual
      ? steppedZoom(current.current.zoom, direction)
      : direction === 1
        ? 1
        : steppedZoom(1, -1)
    current.current = { actual: true, zoom: next }
    setActual(true)
    setZoom(next)
  }, [])

  // Actual size is the mode the fitted image left: pressed, the image is
  // drawn at its own size or at a scale the controls then set.
  const toggleActual = useCallback(() => {
    const next = !current.current.actual
    current.current = { actual: next, zoom: 1 }
    setActual(next)
    setZoom(1)
  }, [])

  const onLoad = useCallback(() => {
    applyZoom(current.current.zoom)
  }, [applyZoom])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    // R7 and R8: a key another handler took, or an IME composition owns, is
    // not a gesture of ours; the browser's own zoom keeps its keys.
    if (
      event.defaultPrevented ||
      isComposingKey(event.nativeEvent) ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    ) {
      return
    }
    const element = port.current
    if (element === null) {
      return
    }
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowRight':
      case 'ArrowUp':
      case 'ArrowDown': {
        // A held arrow key keeps panning.
        event.preventDefault()
        const horizontal = event.key === 'ArrowLeft' ? -panStep : event.key === 'ArrowRight' ? panStep : 0
        const vertical = event.key === 'ArrowUp' ? -panStep : event.key === 'ArrowDown' ? panStep : 0
        element.scrollLeft += horizontal
        element.scrollTop += vertical
        clampScroll(element)
        return
      }
      case '+':
      case '=':
      case '-':
      case '_':
      case '0':
        // A held key does not run the scale away.
        if (event.repeat) {
          return
        }
        event.preventDefault()
        if (event.key === '0') {
          fit()
        } else {
          step(event.key === '+' || event.key === '=' ? 1 : -1)
        }
        return
      default:
        return
    }
  }

  return (
    <div className={styles.view}>
      <div className={styles.toolbar}>
        <button type="button" className={styles.toggle} aria-pressed={actual} onClick={toggleActual}>
          Actual size
        </button>
        <div className={styles.zoomControls}>
          <button type="button" className={styles.step} aria-label="Zoom out" onClick={() => step(-1)}>
            <span aria-hidden="true">−</span>
          </button>
          <span className={styles.zoomValue}>{actual ? `${Math.round(zoom * 100)}%` : 'Fit'}</span>
          <button type="button" className={styles.step} aria-label="Zoom in" onClick={() => step(1)}>
            <span aria-hidden="true">+</span>
          </button>
        </div>
      </div>
      <div
        ref={port}
        className={styles.scrollport}
        role="group"
        aria-label={`Image ${name}`}
        tabIndex={0}
        data-document-zoom-scrollport=""
        onKeyDown={onKeyDown}
      >
        <div className={styles.frame}>
          {broken ? (
            <p className={styles.status}>The image could not be drawn.</p>
          ) : url === null ? null : (
            <img
              ref={image}
              className={styles.image}
              src={url}
              alt={name}
              draggable={false}
              data-fit={actual ? 'false' : 'true'}
              onLoad={onLoad}
              onError={() => setBroken(true)}
            />
          )}
        </div>
      </div>
    </div>
  )
}
