// The image-zoom spec's fixture: the real ImagePreview over a 4000x3000 SVG
// blob, served by the Vite dev server so Playwright lays the image out the
// way Chromium does (jsdom does no layout at all). The spec zooms with
// ctrl+wheel and measures the natural pixel under the cursor.
import { useMemo } from 'react'
import { createRoot } from 'react-dom/client'

import ImagePreview from '../../src/right/preview/ImagePreview'
import '../../src/theme/index.css'
import './image.css'

// wide is an image big enough that the pane always shrank it at the fit, and
// with an intrinsic size the preview reads as naturalWidth.
const wide = `<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="3000" viewBox="0 0 4000 3000">
  <rect width="4000" height="3000" fill="#dcdce6"/>
  <path d="M0 0L4000 3000M4000 0L0 3000" stroke="#6c6c84" stroke-width="8"/>
  <circle cx="1000" cy="750" r="200" fill="#c0c0d0"/>
</svg>`

// boxOnly is a viewBox-only SVG: it has no width or height attribute, so
// Chromium reports a natural width of 300 while the pane draws it across its
// own width. The spec's second case pins that the fit is that scale.
const boxOnly = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4000 3000">
  <rect width="4000" height="3000" fill="#e6e0dc"/>
  <path d="M0 0L4000 3000" stroke="#8c6c5c" stroke-width="8"/>
</svg>`

function Harness() {
  const boxed = new URLSearchParams(window.location.search).has('box')
  const source = boxed ? boxOnly : wide
  const blob = useMemo(() => new Blob([source], { type: 'image/svg+xml' }), [source])
  return (
    <div className="harness">
      <ImagePreview path={boxed ? 'box.svg' : 'wide.svg'} blob={blob} />
    </div>
  )
}

const root = document.getElementById('root')
if (!root) {
  throw new Error('the harness page has no #root element')
}

createRoot(root).render(<Harness />)
