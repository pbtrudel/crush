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

// written names every property the component set on the image, so a test
// can pin that only the zoom properties ride it.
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

  // The zoom rides custom properties the sheet consumes, never a style
  // attribute React writes: the page's CSP allows no inline style.
  it('zooms in quarter steps from the image’s own size and clamps both ends', () => {
    render(<ImagePreview path="a.png" blob={png()} />)
    const image = screen.getByRole('img', { name: 'a.png' })
    const into = screen.getByRole('button', { name: 'Zoom in' })
    const out = screen.getByRole('button', { name: 'Zoom out' })
    expect(screen.getByText('Fit')).toBeInTheDocument()
    fireEvent.click(into)
    expect(screen.getByText('100%')).toBeInTheDocument()
    expect(image.dataset.fit).toBe('false')
    expect(image.style.getPropertyValue('--image-zoom')).toBe('1')
    fireEvent.click(into)
    expect(screen.getByText('125%')).toBeInTheDocument()
    expect(image.style.getPropertyValue('--image-zoom')).toBe('1.25')
    expect(written(image), 'only the zoom properties are written').toEqual(['--image-zoom'])
    for (let press = 0; press < 20; press++) {
      fireEvent.click(into)
    }
    expect(screen.getByText('400%')).toBeInTheDocument()
    expect(image.style.getPropertyValue('--image-zoom')).toBe('4')
    for (let press = 0; press < 30; press++) {
      fireEvent.click(out)
    }
    expect(screen.getByText('25%')).toBeInTheDocument()
    expect(image.style.getPropertyValue('--image-zoom')).toBe('0.25')
  })

  it('zooms on a pinch but leaves a plain wheel to the pane', () => {
    render(<ImagePreview path="a.png" blob={png()} />)
    const region = screen.getByRole('group', { name: 'Image a.png' })
    expect(fireEvent.wheel(region, { deltaY: 100 })).toBe(true)
    expect(screen.getByText('Fit'), 'a plain wheel scrolls the pane').toBeInTheDocument()
    expect(fireEvent.wheel(region, { deltaY: -100, ctrlKey: true })).toBe(false)
    const zoom = Number(screen.getByRole('img', { name: 'a.png' }).style.getPropertyValue('--image-zoom'))
    expect(zoom).toBeGreaterThan(1)
    expect(zoom).toBeLessThanOrEqual(4)
  })

  it('answers +, - and 0 and the arrow keys from the region itself', () => {
    render(<ImagePreview path="a.png" blob={png()} />)
    const region = screen.getByRole('group', { name: 'Image a.png' })
    size(region, [2000, 1600], [400, 300])
    region.focus()
    fireEvent.keyDown(region, { key: '+' })
    expect(screen.getByText('100%')).toBeInTheDocument()
    fireEvent.keyDown(region, { key: '+' })
    expect(screen.getByText('125%')).toBeInTheDocument()
    fireEvent.keyDown(region, { key: '-' })
    expect(screen.getByText('100%')).toBeInTheDocument()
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
    fireEvent.keyDown(region, { key: '+' })
    fireEvent.keyDown(region, { key: 'ArrowRight' })
    fireEvent.keyDown(region, { key: 'ArrowRight', repeat: true })
    expect(region.scrollLeft).toBe(80)
    fireEvent.keyDown(region, { key: '+', repeat: true })
    expect(screen.getByText('100%'), 'a held + does not run the zoom away').toBeInTheDocument()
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
