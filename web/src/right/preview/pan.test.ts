import { afterEach, describe, expect, it, vi } from 'vitest'

import { bindImagePan } from './pan'

// pointer builds a mouse pointer event: jsdom's MouseEvent carries no
// pointerType or pointerId, which the pan reads.
function pointer(type: string, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init })
  Object.defineProperties(event, { pointerType: { value: 'mouse' }, pointerId: { value: 1 } })
  return event
}

// scrollport builds a scroller of the given content and box sizes, with
// writable scroll offsets.
function scrollport(content: [number, number], box: [number, number]): { port: HTMLElement; image: HTMLImageElement } {
  const port = document.createElement('div')
  port.setAttribute('data-document-zoom-scrollport', '')
  const image = document.createElement('img')
  port.append(image)
  document.body.append(port)
  Object.defineProperties(port, {
    scrollWidth: { configurable: true, value: content[0] },
    scrollHeight: { configurable: true, value: content[1] },
    clientWidth: { configurable: true, value: box[0] },
    clientHeight: { configurable: true, value: box[1] },
    scrollLeft: { configurable: true, writable: true, value: 0 },
    scrollTop: { configurable: true, writable: true, value: 0 },
  })
  return { port, image }
}

describe('bindImagePan', () => {
  afterEach(() => {
    document.body.replaceChildren()
    vi.restoreAllMocks()
  })

  it('pans an overflowing image with the mouse and settles after', () => {
    const { port, image } = scrollport([1000, 800], [400, 300])
    const release = bindImagePan(image)
    expect(image.dataset.pan).toBe('available')
    expect(image.draggable).toBe(false)
    image.dispatchEvent(pointer('pointerdown', { button: 0, buttons: 1, clientX: 300, clientY: 200 }))
    expect(image.dataset.pan).toBe('active')
    image.dispatchEvent(pointer('pointermove', { buttons: 1, clientX: 250, clientY: 150 }))
    expect(port.scrollLeft).toBe(50)
    expect(port.scrollTop).toBe(50)
    image.dispatchEvent(pointer('pointerup'))
    expect(image.dataset.pan).toBe('available')
    release()
  })

  it('leaves a contained image draggable', () => {
    const { image } = scrollport([400, 300], [400, 300])
    const release = bindImagePan(image)
    expect(image.dataset.pan).toBe('none')
    expect(image.draggable).toBe(true)
    release()
  })

  it('holds the pointer for the drag and lets it go on up, cancel or a lost capture', () => {
    const { port, image } = scrollport([1000, 800], [400, 300])
    const capture = vi.spyOn(Element.prototype, 'setPointerCapture')
    const held = vi.spyOn(Element.prototype, 'hasPointerCapture').mockReturnValue(true)
    const release = vi.spyOn(Element.prototype, 'releasePointerCapture')
    const stop = bindImagePan(image)
    expect(capture).not.toHaveBeenCalled()

    image.dispatchEvent(pointer('pointerdown', { button: 0, buttons: 1, clientX: 300, clientY: 200 }))
    expect(capture).toHaveBeenCalledWith(1)
    image.dispatchEvent(pointer('pointermove', { buttons: 1, clientX: 250, clientY: 150 }))
    image.dispatchEvent(pointer('pointerup'))
    expect(release).toHaveBeenCalledWith(1)
    expect([port.scrollLeft, port.scrollTop]).toEqual([50, 50])
    expect(image.dataset.pan).toBe('available')

    image.dispatchEvent(pointer('pointerdown', { button: 0, buttons: 1, clientX: 300, clientY: 200 }))
    image.dispatchEvent(pointer('pointercancel'))
    expect(release).toHaveBeenCalledTimes(2)

    image.dispatchEvent(pointer('pointerdown', { button: 0, buttons: 1, clientX: 300, clientY: 200 }))
    image.dispatchEvent(pointer('lostpointercapture'))
    expect(release).toHaveBeenCalledTimes(3)
    expect(image.dataset.pan).toBe('available')
    stop()
    expect(held).toHaveBeenCalled()
  })

  it('needs a scrollport', () => {
    expect(() => bindImagePan(document.createElement('img'))).toThrow('Image panning requires a document zoom scrollport')
  })
})
