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
// quarter steps (the fixed scales DSH's document zoom allows). The fit is
// the floor when it is narrower than a quarter, so a zoom never enlarges a
// wide image.
export const minZoom = 0.25
export const maxZoom = 4
export const zoomStep = 0.25

// panStep is how far one arrow key moves the image.
const panStep = 40

// clampZoom keeps a scale inside the range the fit leaves it: the fit is the
// floor when it is narrower than a quarter and the ceiling when it is wider
// than four times, so a zoom never walks away from the image the fit shows.
function clampZoom(zoom: number, fit: number): number {
  return Math.min(Math.max(maxZoom, fit), Math.max(Math.min(minZoom, fit), zoom))
}

// steppedZoom is the next quarter step up or down from a scale: the step
// above 1 is 1.25, the step below it 0.75. From a fit between two steps the
// step that was asked for lands past it, so a zoom in always grows the image
// and a zoom out always shrinks it.
function steppedZoom(zoom: number, direction: -1 | 1, fit: number): number {
  const step = direction === -1 ? Math.ceil(zoom / zoomStep) - 1 : Math.floor(zoom / zoomStep) + 1
  return clampZoom(step * zoomStep, fit)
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

// frameInset is the horizontal padding the frame gives the image on each
// side: a fitted image is the pane's width less it.
function frameInset(image: HTMLImageElement): number {
  const frame = image.parentElement
  if (frame === null) {
    return 0
  }
  const style = getComputedStyle(frame)
  const left = Number.parseFloat(style.paddingLeft)
  const right = Number.parseFloat(style.paddingRight)
  return (Number.isFinite(left) ? left : 0) + (Number.isFinite(right) ? right : 0)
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
  // stretched remembers whether the fit drew the image wider than its own
  // size: a viewBox-only SVG has no intrinsic width, so the pane gives it
  // one, and its fit is above 100%. It is a fact about the image, not a
  // scale, so it survives a pane resize.
  const stretched = useRef(false)
  // pending is the point a pinch at the cursor asked to keep: the share of
  // the image under the cursor and where the cursor was. The new width only
  // binds once the zoom renders, so the scroll is set there.
  const pending = useRef<{ fx: number; fy: number; clientX: number; clientY: number } | null>(null)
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

  // fittedScale answers the scale the fit draws the image at. While the image
  // is fitted its own box is that scale, measured with no cap: a viewBox-only
  // SVG is drawn at the pane's width while Chromium reports a natural width
  // of its own, so the fit can be above 100%. Once zoomed the drawn width is
  // the scaled one, so the pane's width less the frame's padding stands in,
  // and it follows a pane that resizes; it only caps at 100% when the fit
  // never stretched the image.
  const fittedScale = useCallback((): number => {
    const element = image.current
    const scrollport = port.current
    if (element === null || scrollport === null || element.naturalWidth <= 0) {
      return 1
    }
    const measured = element.clientWidth / element.naturalWidth
    if (!current.current.actual && element.clientWidth > 0) {
      stretched.current = measured > 1
      return measured
    }
    const width = scrollport.clientWidth - frameInset(element)
    if (width <= 0) {
      return 1
    }
    const estimate = width / element.naturalWidth
    return stretched.current ? estimate : Math.min(1, estimate)
  }, [])

  // applyZoom writes the scaled width as the custom property the sheet
  // consumes, restores the scroll a zoom at the cursor asked for and keeps
  // the scroll inside the image: never a style attribute React writes, which
  // the page's CSP does not allow.
  const applyZoom = useCallback((scale: number) => {
    const element = image.current
    const scrollport = port.current
    if (element === null || scrollport === null) {
      return
    }
    if (element.naturalWidth > 0) {
      element.style.setProperty('--image-zoom-width', `${element.naturalWidth * scale}px`)
    } else {
      element.style.removeProperty('--image-zoom-width')
    }
    // The sheet holds the new width now, so the image's own box says where
    // the point under the cursor went: scroll by what it moved.
    const anchor = pending.current
    pending.current = null
    if (anchor !== null) {
      const rect = element.getBoundingClientRect()
      scrollport.scrollLeft += rect.left + anchor.fx * rect.width - anchor.clientX
      scrollport.scrollTop += rect.top + anchor.fy * rect.height - anchor.clientY
    }
    clampScroll(scrollport)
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
      const fit = fittedScale()
      const base = current.current.actual ? current.current.zoom : fit
      const next = clampZoom(base * Math.exp(-delta * 0.01), fit)
      if (next === base) {
        return
      }
      // Remember the cursor as a share of the image, padding and centring
      // included: applyZoom puts that share back under the cursor once the
      // new width is laid out. A step that has not rendered yet already
      // holds such a point, and a rect measured now would be a zoom behind
      // it, so the stored point is the one kept.
      const picture = image.current
      const rect = picture === null ? null : picture.getBoundingClientRect()
      if (pending.current === null && rect !== null && rect.width > 0 && rect.height > 0) {
        pending.current = {
          fx: (event.clientX - rect.left) / rect.width,
          fy: (event.clientY - rect.top) / rect.height,
          clientX: event.clientX,
          clientY: event.clientY,
        }
      }
      current.current = { actual: true, zoom: next }
      setActual(true)
      setZoom(next)
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [fittedScale])

  const fit = useCallback(() => {
    current.current = { actual: false, zoom: 1 }
    setActual(false)
    setZoom(1)
  }, [])

  // step leaves the fit for the next quarter step from the scale the fit
  // draws the image at, so a fitted image is never enlarged by a zoom out.
  const step = useCallback(
    (direction: -1 | 1) => {
      const fit = fittedScale()
      const next = steppedZoom(current.current.actual ? current.current.zoom : fit, direction, fit)
      if (!current.current.actual && next === fit) {
        return
      }
      current.current = { actual: true, zoom: next }
      setActual(true)
      setZoom(next)
    },
    [fittedScale],
  )

  // The toggle is pressed only at the image's own size (R22): from any
  // other scale it goes to 100%, and from 100% it goes back to the fit.
  const toggleActual = useCallback(() => {
    if (current.current.actual && current.current.zoom === 1) {
      fit()
      return
    }
    current.current = { actual: true, zoom: 1 }
    setActual(true)
    setZoom(1)
  }, [fit])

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
        <button type="button" className={styles.toggle} aria-pressed={actual && zoom === 1} onClick={toggleActual}>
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
