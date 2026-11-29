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

// fitted gives the image the natural size and the width the pane shrank it
// to: jsdom lays neither out, and the zoom starts from their ratio.
function fitted(image: HTMLElement, naturalWidth: number, clientWidth: number): void {
  Object.defineProperties(image, {
    naturalWidth: { configurable: true, value: naturalWidth },
    clientWidth: { configurable: true, value: clientWidth },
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
    fitted(image, 1000, 500)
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
    fitted(image, 800, 400)
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect(screen.getByText('25%'), 'the step below a 50% fit').toBeInTheDocument()
    expect(image).toHaveAttribute('data-fit', 'false')
  })

  it('leaves an image narrower than a quarter of the pane at its fit', () => {
    render(<ImagePreview path="huge.png" blob={png()} />)
    fitted(screen.getByRole('img', { name: 'huge.png' }), 4000, 360)
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect(screen.getByText('Fit'), 'a zoom out never enlarges it').toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(screen.getByText('25%')).toBeInTheDocument()
  })

  it('takes a small image past 100% on its first zoom in', () => {
    render(<ImagePreview path="small.png" blob={png()} />)
    fitted(screen.getByRole('img', { name: 'small.png' }), 120, 200)
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(screen.getByText('125%'), 'the fit never enlarges a small image').toBeInTheDocument()
  })

  // R22: the toggle is pressed only at the image's own size.
  it('presses Actual size at 100% only', () => {
    render(<ImagePreview path="a.png" blob={png()} />)
    const image = screen.getByRole('img', { name: 'a.png' })
    fitted(image, 120, 200)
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
    const image = screen.getByRole('img', { name: 'a.png' })
    fitted(image, 1000, 500)
    size(region, [2000, 1500], [400, 300])
    region.scrollLeft = 100
    region.scrollTop = 50
    expect(fireEvent.wheel(region, { deltaY: 100 })).toBe(true)
    expect(screen.getByText('Fit'), 'a plain wheel scrolls the pane').toBeInTheDocument()
    expect(fireEvent.wheel(region, { deltaY: -100, ctrlKey: true, clientX: 200, clientY: 100 })).toBe(false)
    const ratio = Math.exp(0.4)
    // The point under the cursor keeps its place: the content around it
    // grows by the ratio the zoom applied.
    expect(region.scrollLeft + 200).toBeCloseTo(300 * ratio)
    expect(region.scrollTop + 100).toBeCloseTo(150 * ratio)
    expect(Number.parseFloat(image.style.getPropertyValue('--image-zoom-width'))).toBeCloseTo(1000 * 0.5 * ratio)
  })

  // R21: a Reload keeps the view, so the zoom survives the new bytes.
  it('keeps its zoom when the same file is read again', () => {
    const { rerender } = render(<ImagePreview path="a.png" blob={png()} />)
    fitted(screen.getByRole('img', { name: 'a.png' }), 120, 200)
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(screen.getByText('125%')).toBeInTheDocument()
    rerender(<ImagePreview path="a.png" blob={new Blob(['2'], { type: 'image/png' })} />)
    expect(screen.getByText('125%'), 'a reload keeps the scale').toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'a.png' })).toHaveAttribute('src', created[1])
  })

  it('answers +, - and 0 and the arrow keys from the region itself', () => {
    render(<ImagePreview path="a.png" blob={png()} />)
    const region = screen.getByRole('group', { name: 'Image a.png' })
    fitted(screen.getByRole('img', { name: 'a.png' }), 800, 400)
    size(region, [2000, 1600], [400, 300])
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
    fitted(screen.getByRole('img', { name: 'a.png' }), 800, 400)
    size(region, [2000, 1600], [400, 300])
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
