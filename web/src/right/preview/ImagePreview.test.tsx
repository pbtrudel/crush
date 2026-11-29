import { fireEvent, render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ImagePreview from './ImagePreview'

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
    const blob = new Blob(['png'], { type: 'image/png' })
    const { unmount } = render(<ImagePreview path="assets/logo.png" blob={blob} />)
    const image = screen.getByRole('img', { name: 'logo.png' })
    expect(image).toHaveAttribute('src', created[0])
    expect(screen.getByRole('group', { name: 'Image logo.png' })).toHaveAttribute('tabindex', '0')
    unmount()
    expect(revoked).toEqual(created)
  })

  it('revokes the old URL when the blob changes', () => {
    const { rerender } = render(<ImagePreview path="a.png" blob={new Blob(['1'], { type: 'image/png' })} />)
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
    render(<ImagePreview path="broken.png" blob={new Blob(['x'], { type: 'image/png' })} />)
    fireEvent.error(screen.getByRole('img', { name: 'broken.png' }))
    expect(screen.getByText('The image could not be drawn.')).toBeInTheDocument()
  })

  // StrictMode mounts the effect twice: the URL the first run made is
  // revoked, and one URL stays live until the image goes.
  it('leaves one URL live under StrictMode', () => {
    const { unmount } = render(
      <StrictMode>
        <ImagePreview path="a.png" blob={new Blob(['1'], { type: 'image/png' })} />
      </StrictMode>,
    )
    expect(created).toHaveLength(2)
    expect(revoked).toEqual([created[0]])
    expect(screen.getByRole('img', { name: 'a.png' })).toHaveAttribute('src', created[1])
    unmount()
    expect(revoked).toEqual(created)
  })
})
