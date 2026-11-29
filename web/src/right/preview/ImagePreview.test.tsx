import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ImagePreview from './ImagePreview'

// pointer builds a mouse pointer event: jsdom's MouseEvent carries no
// pointerType or pointerId, which the pan reads.
function pointer(type: string, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init })
  Object.defineProperties(event, { pointerType: { value: 'mouse' }, pointerId: { value: 1 } })
  return event
}

// size gives a region the content and box sizes jsdom never measures, so a
// pan or a clamp has something to work against.
function size(region: HTMLElement, content: [number, number], box: [number, number]): void {
  Object.defineProperties(region, {
    scrollWidth: { configurable: true, value: content[0] },
    scrollHeight: { configurable: true, value: content[1] },
    clientWidth: { configurable: true, value: box[0] },
    clientHeight: { configurable: true, value: box[1] },
  })
}

// insetOf is the horizontal padding the frame gives the image on each side,
// read from the sheet the way the component reads it.
function insetOf(image: HTMLElement): number {
  const frame = image.parentElement
  if (frame === null) {
    return 0
  }
  const style = getComputedStyle(frame)
  return (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0)
}

// fitted stubs what jsdom never lays out: the image's natural width and the
// width of the pane it was fitted to, from the share of the pane the fit
// gives it. The pane's whole width is the fitted image plus the frame's
// padding.
function fitted(image: HTMLElement, region: HTMLElement, naturalWidth: number, fit: number): void {
  Object.defineProperty(image, 'naturalWidth', { configurable: true, value: naturalWidth })
  Object.defineProperty(region, 'clientWidth', {
    configurable: true,
    value: fit * naturalWidth + insetOf(image),
  })
}

// drawn stubs an image whose fit draws it at a size of its own: a
// viewBox-only SVG has no intrinsic width, so the pane draws it wider than
// the 300 px Chromium reports as its natural width.
function drawn(image: HTMLElement, naturalWidth: number, drawnWidth: number): void {
  Object.defineProperties(image, {
    naturalWidth: { configurable: true, value: naturalWidth },
    clientWidth: { configurable: true, value: drawnWidth },
  })
}

// layout models the browser's box for the image: the width the component
// set (or the fitted width while it has set none), centred in the pane when
// it is smaller and moved by the scroll, so a zoom's anchor can be measured.
function layout(image: HTMLImageElement, region: HTMLElement, natural: [number, number], pane: [number, number]): void {
  Object.defineProperties(image, {
    naturalWidth: { configurable: true, value: natural[0] },
    naturalHeight: { configurable: true, value: natural[1] },
  })
  Object.defineProperties(region, {
    clientWidth: { configurable: true, value: pane[0] },
    clientHeight: { configurable: true, value: pane[1] },
  })
  Object.defineProperty(image, 'getBoundingClientRect', {
    configurable: true,
    value: (): DOMRect => {
      const width =
        Number.parseFloat(image.style.getPropertyValue('--image-zoom-width')) || pane[0] - insetOf(image)
      const height = (width * natural[1]) / natural[0]
      const left = Math.max(0, pane[0] - width) / 2 - region.scrollLeft
      const top = Math.max(0, pane[1] - height) / 2 - region.scrollTop
      return {
        x: left,
        y: top,
        left,
        top,
        width,
        height,
        right: left + width,
        bottom: top + height,
        toJSON: () => ({}),
      } as DOMRect
    },
  })
}

// written names every property the component set on the image, so a test
// can pin that only the scaled width rides it.
function written(element: HTMLElement): string[] {
  return Array.from({ length: element.style.length }, (_, index) => element.style[index])
}

function png(): Blob {
  return new Blob(['x'], { type: 'image/png' })
}

describe('ImagePreview', () => {
  let created: string[]
  let revoked: string[]

  beforeEach(() => {
    created = []
    revoked = []
    let count = 0
    URL.createObjectURL = vi.fn(() => {
      count++
      const url = `blob:image-${count}`
      created.push(url)
      return url
    })
    URL.revokeObjectURL = vi.fn((url: string) => {
      revoked.push(url)
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('draws the blob through an object URL it revokes when it goes', () => {
    const blob = png()
    const { unmount } = render(<ImagePreview path="assets/logo.png" blob={blob} />)
    const image = screen.getByRole('img', { name: 'logo.png' })
    expect(image).toHaveAttribute('src', created[0])
    expect(screen.getByRole('group', { name: 'Image logo.png' })).toHaveAttribute('tabindex', '0')
    unmount()
    expect(revoked).toEqual(created)
  })

  it('revokes the old URL when the blob changes', () => {
    const { rerender } = render(<ImagePreview path="a.png" blob={png()} />)
    rerender(<ImagePreview path="a.png" blob={new Blob(['2'], { type: 'image/png' })} />)
    expect(revoked).toEqual([created[0]])
    expect(screen.getByRole('img', { name: 'a.png' })).toHaveAttribute('src', created[1])
  })

  it('never puts an SVG into the page as markup', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>document.title="pwned"</script></svg>'
    const title = document.title
    const { container } = render(<ImagePreview path="logo.svg" blob={new Blob([svg], { type: 'image/svg+xml' })} />)
    expect(container.querySelector('svg')).toBeNull()
    expect(container.querySelector('script')).toBeNull()
    expect(container.textContent).not.toContain('pwned')
    expect(document.title).toBe(title)
    expect(screen.getByRole('img', { name: 'logo.svg' }).tagName).toBe('IMG')
  })

  it('says so when the image cannot be drawn', () => {
    render(<ImagePreview path="broken.png" blob={png()} />)
    fireEvent.error(screen.getByRole('img', { name: 'broken.png' }))
    expect(screen.getByText('The image could not be drawn.')).toBeInTheDocument()
  })

  // StrictMode mounts the effect twice: the URL the first run made is
  // revoked, and one URL stays live until the image goes.
  it('leaves one URL live under StrictMode', () => {
    const { unmount } = render(
      <StrictMode>
        <ImagePreview path="a.png" blob={png()} />
      </StrictMode>,
    )
    expect(created).toHaveLength(2)
    expect(revoked).toEqual([created[0]])
    expect(screen.getByRole('img', { name: 'a.png' })).toHaveAttribute('src', created[1])
    unmount()
    expect(revoked).toEqual(created)
  })

  it('fits the image by default and shows it at its own size on request', async () => {
    render(<ImagePreview path="wide.png" blob={png()} />)
    const toggle = screen.getByRole('button', { name: 'Actual size' })
    const image = screen.getByRole('img', { name: 'wide.png' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(image.dataset.fit).toBe('true')
    expect(image.hasAttribute('data-pan')).toBe(false)
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(image.dataset.fit).toBe('false')
    expect(image.dataset.pan, 'the pan is bound at actual size').toBe('none')
  })

  // The zoom starts from the scale the fit drew the image at: a wide image
  // is never enlarged by a zoom out, and the scale rides the custom property
  // the sheet consumes, never a style attribute React writes (CSP).
  it('zooms in quarter steps from the fitted scale and clamps both ends', () => {
    render(<ImagePreview path="a.png" blob={png()} />)
    const image = screen.getByRole('img', { name: 'a.png' })
    const region = screen.getByRole('group', { name: 'Image a.png' })
    fitted(image, region, 1000, 0.5)
    const into = screen.getByRole('button', { name: 'Zoom in' })
    const out = screen.getByRole('button', { name: 'Zoom out' })
    expect(screen.getByText('Fit')).toBeInTheDocument()
    fireEvent.click(into)
    expect(screen.getByText('75%'), 'the step above a 50% fit').toBeInTheDocument()
    expect(image.dataset.fit).toBe('false')
    expect(image.style.getPropertyValue('--image-zoom-width')).toBe('750px')
    fireEvent.click(into)
    expect(screen.getByText('100%')).toBeInTheDocument()
    fireEvent.click(into)
    expect(screen.getByText('125%')).toBeInTheDocument()
    expect(image.style.getPropertyValue('--image-zoom-width')).toBe('1250px')
    expect(written(image), 'only the scaled width is written').toEqual(['--image-zoom-width'])
    for (let press = 0; press < 20; press++) {
      fireEvent.click(into)
    }
    expect(screen.getByText('400%')).toBeInTheDocument()
    expect(image.style.getPropertyValue('--image-zoom-width')).toBe('4000px')
    for (let press = 0; press < 30; press++) {
      fireEvent.click(out)
    }
    expect(screen.getByText('25%')).toBeInTheDocument()
    expect(image.style.getPropertyValue('--image-zoom-width')).toBe('250px')
  })

  it('steps down from the fit, never up to a fixed scale', () => {
    render(<ImagePreview path="wide.png" blob={png()} />)
    const image = screen.getByRole('img', { name: 'wide.png' })
    fitted(image, screen.getByRole('group', { name: 'Image wide.png' }), 800, 0.5)
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect(screen.getByText('25%'), 'the step below a 50% fit').toBeInTheDocument()
    expect(image).toHaveAttribute('data-fit', 'false')
  })

  it('leaves an image narrower than a quarter of the pane at its fit', () => {
    render(<ImagePreview path="huge.png" blob={png()} />)
    fitted(screen.getByRole('img', { name: 'huge.png' }), screen.getByRole('group', { name: 'Image huge.png' }), 4000, 0.09)
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect(screen.getByText('Fit'), 'a zoom out never enlarges it').toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(screen.getByText('25%')).toBeInTheDocument()
  })

  it('takes a small image past 100% on its first zoom in', () => {
    render(<ImagePreview path="small.png" blob={png()} />)
    fitted(screen.getByRole('img', { name: 'small.png' }), screen.getByRole('group', { name: 'Image small.png' }), 120, 1)
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(screen.getByText('125%'), 'the fit never enlarges a small image').toBeInTheDocument()
    // Its ceiling is four times, not the pane's width over its own.
    for (let press = 0; press < 20; press++) {
      fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    }
    expect(screen.getByText('400%')).toBeInTheDocument()
  })

  // A viewBox-only SVG is drawn at the pane's width while Chromium reports a
  // natural width of 300: the fit is the scale it is drawn at, not 100%, so
  // a step from it must never shrink the image.
  it('zooms a viewBox-only SVG from its drawn size', () => {
    render(<ImagePreview path="logo.svg" blob={new Blob(['<svg/>'], { type: 'image/svg+xml' })} />)
    const image = screen.getByRole('img', { name: 'logo.svg' })
    drawn(image, 300, 606)
    const into = screen.getByRole('button', { name: 'Zoom in' })
    const out = screen.getByRole('button', { name: 'Zoom out' })
    expect(screen.getByText('Fit')).toBeInTheDocument()
    fireEvent.click(into)
    expect(screen.getByText('225%'), 'the step above a 202% fit').toBeInTheDocument()
    expect(image.style.getPropertyValue('--image-zoom-width')).toBe('675px')
    fireEvent.click(out)
    expect(screen.getByText('200%')).toBeInTheDocument()
    fireEvent.click(out)
    expect(screen.getByText('175%'), 'the steps below it keep shrinking').toBeInTheDocument()
    expect(image.style.getPropertyValue('--image-zoom-width')).toBe('525px')
    fireEvent.keyDown(screen.getByRole('group', { name: 'Image logo.svg' }), { key: '0' })
    fireEvent.click(out)
    expect(screen.getByText('200%'), 'the step below a 202% fit').toBeInTheDocument()
  })

  // The ceiling is the fit when the fit is above four times the natural
  // width: a zoom in there leaves the image as it is, never smaller.
  it('leaves a fit above four times the image its own size on a zoom in', () => {
    render(<ImagePreview path="huge.svg" blob={new Blob(['<svg/>'], { type: 'image/svg+xml' })} />)
    const image = screen.getByRole('img', { name: 'huge.svg' })
    drawn(image, 300, 1500)
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(screen.getByText('Fit'), 'a zoom in at the ceiling leaves it fitted').toBeInTheDocument()
    expect(image).toHaveAttribute('data-fit', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect(screen.getByText('475%')).toBeInTheDocument()
    expect(image.style.getPropertyValue('--image-zoom-width')).toBe('1425px')
  })

  // R22: the toggle is pressed only at the image's own size.
  it('presses Actual size at 100% only', () => {
    render(<ImagePreview path="a.png" blob={png()} />)
    const image = screen.getByRole('img', { name: 'a.png' })
    fitted(image, screen.getByRole('group', { name: 'Image a.png' }), 120, 1)
    const toggle = screen.getByRole('button', { name: 'Actual size' })
    const into = screen.getByRole('button', { name: 'Zoom in' })
    for (let press = 0; press < 6; press++) {
      fireEvent.click(into)
    }
    expect(screen.getByText('250%')).toBeInTheDocument()
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(toggle)
    expect(screen.getByText('100%')).toBeInTheDocument()
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(toggle)
    expect(screen.getByText('Fit')).toBeInTheDocument()
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(image).toHaveAttribute('data-fit', 'true')
  })

  it('zooms a pinch around the cursor and leaves a plain wheel to the pane', () => {
    render(<ImagePreview path="a.png" blob={png()} />)
    const region = screen.getByRole('group', { name: 'Image a.png' })
    const image = screen.getByRole('img', { name: 'a.png' }) as HTMLImageElement
    size(region, [2000, 2000], [400, 300])
    layout(image, region, [1000, 1000], [400, 300])
    region.scrollLeft = 100
    region.scrollTop = 60
    expect(fireEvent.wheel(region, { deltaY: 100 })).toBe(true)
    expect(screen.getByText('Fit'), 'a plain wheel scrolls the pane').toBeInTheDocument()
    const fitted = image.getBoundingClientRect()
    const x = 200
    const y = 80
    const fraction = { x: (x - fitted.left) / fitted.width, y: (y - fitted.top) / fitted.height }
    expect(fireEvent.wheel(region, { deltaY: -100, ctrlKey: true, clientX: x, clientY: y })).toBe(false)
    // The point under the cursor keeps its place on the image, padding and
    // centring included.
    const zoomed = image.getBoundingClientRect()
    expect((x - zoomed.left) / zoomed.width, 'the pixel across').toBeCloseTo(fraction.x)
    expect((y - zoomed.top) / zoomed.height, 'the pixel down').toBeCloseTo(fraction.y)
    expect(Number.parseFloat(image.style.getPropertyValue('--image-zoom-width'))).toBeCloseTo(
      (400 - insetOf(image)) * Math.exp(0.4),
    )
  })

  // R22: the floor is the fit, so a narrower pane lowers it.
  it('re-measures the fit when the pane resizes', () => {
    render(<ImagePreview path="a.png" blob={png()} />)
    const region = screen.getByRole('group', { name: 'Image a.png' })
    const image = screen.getByRole('img', { name: 'a.png' })
    fitted(image, region, 1000, 0.5)
    const into = screen.getByRole('button', { name: 'Zoom in' })
    const out = screen.getByRole('button', { name: 'Zoom out' })
    fireEvent.click(into)
    expect(screen.getByText('75%')).toBeInTheDocument()
    // The pane narrows while the image is zoomed: the fit drops to a fifth.
    fitted(image, region, 1000, 0.2)
    fireEvent.click(out)
    fireEvent.click(out)
    fireEvent.click(out)
    expect(screen.getByText('20%'), 'the floor followed the pane').toBeInTheDocument()
  })

  // R21: a Reload keeps the view, so the zoom survives the new bytes.
  it('keeps its zoom when the same file is read again', () => {
    const { rerender } = render(<ImagePreview path="a.png" blob={png()} />)
    fitted(screen.getByRole('img', { name: 'a.png' }), screen.getByRole('group', { name: 'Image a.png' }), 120, 1)
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(screen.getByText('125%')).toBeInTheDocument()
    rerender(<ImagePreview path="a.png" blob={new Blob(['2'], { type: 'image/png' })} />)
    expect(screen.getByText('125%'), 'a reload keeps the scale').toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'a.png' })).toHaveAttribute('src', created[1])
  })

  it('answers +, - and 0 and the arrow keys from the region itself', () => {
    render(<ImagePreview path="a.png" blob={png()} />)
    const region = screen.getByRole('group', { name: 'Image a.png' })
    size(region, [2000, 1600], [400, 300])
    fitted(screen.getByRole('img', { name: 'a.png' }), region, 800, 0.5)
    region.focus()
    fireEvent.keyDown(region, { key: '+' })
    expect(screen.getByText('75%')).toBeInTheDocument()
    fireEvent.keyDown(region, { key: '+' })
    expect(screen.getByText('100%')).toBeInTheDocument()
    fireEvent.keyDown(region, { key: '-' })
    expect(screen.getByText('75%')).toBeInTheDocument()
    fireEvent.keyDown(region, { key: 'ArrowRight' })
    expect(region.scrollLeft).toBe(40)
    fireEvent.keyDown(region, { key: 'ArrowDown' })
    expect(region.scrollTop).toBe(40)
    fireEvent.keyDown(region, { key: 'ArrowLeft' })
    fireEvent.keyDown(region, { key: 'ArrowUp' })
    expect([region.scrollLeft, region.scrollTop]).toEqual([0, 0])
    fireEvent.keyDown(region, { key: '0' })
    expect(screen.getByText('Fit')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Actual size' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('img', { name: 'a.png' }).dataset.fit).toBe('true')
  })

  it('keeps panning on a held arrow key but leaves a held zoom key', () => {
    render(<ImagePreview path="a.png" blob={png()} />)
    const region = screen.getByRole('group', { name: 'Image a.png' })
    size(region, [2000, 1600], [400, 300])
    fitted(screen.getByRole('img', { name: 'a.png' }), region, 800, 0.5)
    fireEvent.keyDown(region, { key: '+' })
    fireEvent.keyDown(region, { key: 'ArrowRight' })
    fireEvent.keyDown(region, { key: 'ArrowRight', repeat: true })
    expect(region.scrollLeft).toBe(80)
    fireEvent.keyDown(region, { key: '+', repeat: true })
    expect(screen.getByText('75%'), 'a held + does not run the zoom away').toBeInTheDocument()
  })

  it('ignores the keys an IME composition owns', () => {
    render(<ImagePreview path="a.png" blob={png()} />)
    const region = screen.getByRole('group', { name: 'Image a.png' })
    size(region, [2000, 1600], [400, 300])
    fireEvent.keyDown(region, { key: '+', isComposing: true })
    fireEvent.keyDown(region, { key: 'ArrowRight', isComposing: true })
    expect(screen.getByText('Fit')).toBeInTheDocument()
    expect(region.scrollLeft).toBe(0)
  })

  it('clamps the scroll so the image stays in view after a zoom out', () => {
    render(<ImagePreview path="a.png" blob={png()} />)
    const region = screen.getByRole('group', { name: 'Image a.png' })
    size(region, [2000, 1600], [400, 300])
    region.scrollLeft = 400
    region.scrollTop = 200
    size(region, [500, 400], [400, 300])
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect([region.scrollLeft, region.scrollTop]).toEqual([100, 100])
  })

  it('pans by dragging at actual size, under StrictMode too', async () => {
    render(
      <StrictMode>
        <ImagePreview path="a.png" blob={png()} />
      </StrictMode>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Actual size' }))
    const image = screen.getByRole('img', { name: 'a.png' })
    const region = screen.getByRole('group', { name: 'Image a.png' })
    size(region, [1000, 800], [400, 300])
    // jsdom has no ResizeObserver: the pointer reaching the image is what
    // measures it again.
    image.dispatchEvent(pointer('pointerenter'))
    expect(image.dataset.pan).toBe('available')
    image.dispatchEvent(pointer('pointerdown', { button: 0, buttons: 1, clientX: 300, clientY: 200 }))
    expect(image.dataset.pan).toBe('active')
    image.dispatchEvent(pointer('pointermove', { buttons: 1, clientX: 250, clientY: 150 }))
    expect([region.scrollLeft, region.scrollTop], 'one pan, not two').toEqual([50, 50])
    image.dispatchEvent(pointer('pointerup'))
    expect(image.dataset.pan).toBe('available')
  })

  it('starts fitted again on another file', async () => {
    const { rerender } = render(<ImagePreview path="a.png" blob={png()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Actual size' }))
    expect(screen.getByText('100%')).toBeInTheDocument()
    rerender(<ImagePreview path="b.png" blob={new Blob(['2'], { type: 'image/png' })} />)
    expect(screen.getByText('Fit')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Actual size' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('img', { name: 'b.png' }).dataset.fit).toBe('true')
  })
})
