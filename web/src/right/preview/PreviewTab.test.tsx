import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../../api/http'
import type { FileBody } from '../api'
import { fakeRightApi, rightServices } from '../testing'
import PreviewTab from './PreviewTab'

function renderPreview(path: string, readFile: (path: string, signal?: AbortSignal) => Promise<FileBody>) {
  const services = rightServices(fakeRightApi({ readFile: vi.fn(readFile) }))
  const view = render(
    <PreviewTab tab={tab(path)} sessionId="s1" services={services} open={vi.fn()} retarget={vi.fn()} />,
  )
  const retarget = (next: string) =>
    view.rerender(
      <PreviewTab tab={tab(next)} sessionId="s1" services={services} open={vi.fn()} retarget={vi.fn()} />,
    )
  return { ...view, retarget, readFile: services.api.readFile as ReturnType<typeof vi.fn> }
}

const text = (value: string): FileBody => ({ kind: 'text', text: value, size: value.length })

function tab(path: string) {
  return { id: 't2', kind: 'preview' as const, target: path }
}

describe('PreviewTab', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:preview')
    URL.revokeObjectURL = vi.fn()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('draws code with line numbers under a header naming the file', async () => {
    const { container } = renderPreview('internal/parser.go', async () => text('package parser\n\nfunc Parse() {}\n'))
    expect(screen.getByText('internal/parser.go')).toBeInTheDocument()
    expect(await screen.findByRole('group', { name: 'Contents of parser.go' })).toHaveTextContent('func Parse() {}')
    expect(screen.getByText('32 B')).toBeInTheDocument()
    // CodeBlock's gutter numbers are aria-hidden spans, counted from 1.
    const numbers = [...container.querySelectorAll('pre [aria-hidden="true"]')].map((node) => node.textContent)
    expect(numbers.slice(0, 3)).toEqual(['1', '2', '3'])
  })

  it('renders Markdown and shows its source on request', async () => {
    renderPreview('docs/guide.md', async () => text('# Guide\n\nOne **token** stream.\n'))
    expect(await screen.findByRole('heading', { name: 'Guide' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show source' }))
    expect(screen.getByRole('button', { name: 'Show source' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('group', { name: 'Source of guide.md' })).toHaveTextContent('# Guide')
  })

  // The sticky rule in Preview.module.css reaches the banner as the scroll
  // region's card's first child, with the lines after it: CodePreview's DOM
  // has to keep that shape.
  it('puts the code banner first in the card the sticky rule reaches', async () => {
    const { container } = renderPreview('a.go', async () => text('package a\n'))
    const region = await screen.findByRole('group', { name: 'Contents of a.go' })
    expect(region.children, 'one card in the region').toHaveLength(1)
    const card = region.firstElementChild as HTMLElement
    const banner = card.firstElementChild as HTMLElement
    expect(banner.tagName).toBe('DIV')
    // The selector the sticky rule uses resolves to the banner itself.
    expect(region.querySelector(':scope > div > div:first-child')).toBe(banner)
    expect(banner).toContainElement(screen.getByRole('button', { name: 'Copy code' }))
    expect(banner).toContainElement(screen.getByText('go'))
    expect(banner.nextElementSibling?.tagName, 'the lines follow the banner').toBe('PRE')
    expect(container.querySelectorAll('[role="group"] > div > div:first-child')).toHaveLength(1)
  })

  // CodeBlock draws one row per line, so a file's last break would be a
  // numbered row with nothing in it.
  it('numbers no empty row for a trailing line break', async () => {
    const { container } = renderPreview('a.go', async () => text('package a\n'))
    await screen.findByRole('group', { name: 'Contents of a.go' })
    const numbers = [...container.querySelectorAll('pre [aria-hidden="true"]')].map((node) => node.textContent)
    expect(numbers).toEqual(['1'])
  })

  // Ruling R21: the chat's renderer formats 32 KiB and shows the rest as
  // plain text, so the tab says where formatting stops. The renderer cuts
  // at the last paragraph break at or before the cap, so the note says
  // near.
  it('says where the Markdown formatting stops', async () => {
    const long = `# Big\n\n${'one line of prose\n'.repeat(2200)}`
    expect(long.length).toBeGreaterThan(32 * 1024)
    renderPreview('docs/big.md', async () => text(long))
    expect(
      await screen.findByText('Formatting stops near 32 KiB; the rest is shown as plain text.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Big' })).toBeInTheDocument()
  })

  // splitAtCap finds no paragraph break before the cap, so no head is
  // formatted at all and the whole document is the plain tail.
  it('says where formatting stops for a document with no break at all', async () => {
    const long = 'x'.repeat(40 * 1024)
    renderPreview('docs/wall.md', async () => text(long))
    expect(
      await screen.findByText('Formatting stops near 32 KiB; the rest is shown as plain text.'),
    ).toBeInTheDocument()
    const rendered = screen.getByRole('group', { name: 'Rendered wall.md' })
    expect(rendered.textContent).toHaveLength(long.length)
    expect(rendered.querySelector('p')).toBeNull()
  })

  // The source view is all plain text already, so the note belongs to the
  // rendered view alone.
  it('says nothing about formatting while the source is shown', async () => {
    const long = `# Big\n\n${'one line of prose\n'.repeat(2200)}`
    renderPreview('docs/big.md', async () => text(long))
    expect(await screen.findByText('Formatting stops near 32 KiB; the rest is shown as plain text.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show source' }))
    expect(screen.queryByText('Formatting stops near 32 KiB; the rest is shown as plain text.')).toBeNull()
  })

  it('says nothing about formatting for a short document', async () => {
    renderPreview('docs/guide.md', async () => text('# Guide\n'))
    await screen.findByRole('heading', { name: 'Guide' })
    expect(screen.queryByText('Formatting stops near 32 KiB; the rest is shown as plain text.')).toBeNull()
  })

  it('draws HTML as text, never as markup', async () => {
    const page = '<img src="x" onerror="alert(1)"><script>alert(2)</script>\n'
    const { container } = renderPreview('page.html', async () => text(page))
    expect(await screen.findByRole('group', { name: 'Contents of page.html' })).toHaveTextContent('<script>alert(2)</script>')
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('img')).toBeNull()
  })

  // The chat's renderer passes only absolute web and mail links, so a
  // relative image or link inside a document is inert text: M5 fetches no
  // workspace file for one.
  it('leaves a relative image and link inert, fetching nothing', async () => {
    const { container } = renderPreview('docs/guide.md', async () =>
      text('![logo](assets/logo.png)\n\n[the other guide](other.md)\n'),
    )
    expect(await screen.findByText('Image: logo')).toBeInTheDocument()
    expect(screen.getByText('the other guide')).toBeInTheDocument()
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('a')).toBeNull()
  })

  it('wraps lines on request', async () => {
    const { container } = renderPreview('a.go', async () => text('package a\n'))
    await screen.findByRole('group', { name: 'Contents of a.go' })
    await userEvent.click(screen.getByRole('button', { name: 'Wrap lines' }))
    expect(screen.getByRole('button', { name: 'Wrap lines' })).toHaveAttribute('aria-pressed', 'true')
    expect(container.querySelector('[data-wrap="true"]')).not.toBeNull()
  })

  it('says how much of a long file shows', async () => {
    renderPreview('big.log', async () => text('line\n'.repeat(6000)))
    expect(await screen.findByText('Showing the first 5,000 lines.')).toBeInTheDocument()
  })

  it('words a refusal and tries again', async () => {
    const reads = vi
      .fn()
      .mockRejectedValueOnce(new HttpError(415, 'unsupported_type', 'server text'))
      .mockResolvedValueOnce(text('now text\n'))
    renderPreview('data.bin', reads)
    expect(await screen.findByText('This file is binary and has no preview.')).toBeInTheDocument()
    expect(screen.queryByText('server text')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('group', { name: 'Contents of data.bin' })).toHaveTextContent('now text')
  })

  it('reads the file again on Reload', async () => {
    const { readFile } = renderPreview('a.go', async () => text('package a\n'))
    await screen.findByRole('group', { name: 'Contents of a.go' })
    await userEvent.click(screen.getByRole('button', { name: 'Reload the file' }))
    expect(readFile).toHaveBeenCalledTimes(2)
  })

  // Ruling R21: a reload keeps the body on screen, with the toggles and the
  // scroll it had, until the new answer lands.
  it('keeps the body and its toggles while a reload runs', async () => {
    let release: (body: FileBody) => void = () => undefined
    const reads = vi
      .fn()
      .mockResolvedValueOnce(text('package a\n'))
      .mockImplementationOnce(
        () =>
          new Promise<FileBody>((resolve) => {
            release = resolve
          }),
      )
    renderPreview('a.go', reads)
    await screen.findByRole('group', { name: 'Contents of a.go' })
    await userEvent.click(screen.getByRole('button', { name: 'Wrap lines' }))
    await userEvent.click(screen.getByRole('button', { name: 'Reload the file' }))
    expect(reads).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('group', { name: 'Contents of a.go' })).toHaveTextContent('package a')
    expect(screen.getByRole('button', { name: 'Wrap lines' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByText('Loading…')).toBeNull()
    release(text('package b\n'))
    expect(await screen.findByRole('group', { name: 'Contents of a.go' })).toHaveTextContent('package b')
    expect(screen.getByRole('button', { name: 'Wrap lines' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('aborts its read when it goes', () => {
    let signal: AbortSignal | undefined
    const { unmount } = renderPreview('a.go', (_path, given) => {
      signal = given
      return new Promise(() => undefined)
    })
    unmount()
    expect(signal?.aborted).toBe(true)
  })

  it('aborts the read a retarget replaces', async () => {
    const signals: AbortSignal[] = []
    const reads = vi.fn((path: string, given?: AbortSignal) => {
      if (given !== undefined) {
        signals.push(given)
      }
      return Promise.resolve(text(`# ${path}\n`))
    })
    const { retarget } = renderPreview('one.md', reads)
    await screen.findByRole('heading', { name: 'one.md' })
    retarget('two.md')
    expect(signals[0].aborted).toBe(true)
    expect(await screen.findByRole('heading', { name: 'two.md' })).toBeInTheDocument()
  })

  it('draws an image from its blob', async () => {
    const blob = new Blob(['<svg/>'], { type: 'image/svg+xml' })
    renderPreview('assets/logo.svg', async () => ({ kind: 'image', type: 'image/svg+xml', blob, size: 6 }))
    expect(await screen.findByRole('img', { name: 'logo.svg' })).toHaveAttribute('src', 'blob:preview')
  })

  // The gateway's own code decides the sentence; its text never reaches
  // the page.
  it.each([
    [413, 'file_too_large', 'This file is over 32 MiB, too large to preview.'],
    [415, 'unsupported_type', 'This file is binary and has no preview.'],
    [404, 'not_found', 'This file no longer exists.'],
    [403, 'outside_workspace', 'This file is outside the working directory.'],
  ])('words a %i refusal in its own sentence', async (status, code, sentence) => {
    renderPreview('a.go', () => Promise.reject(new HttpError(status, code, 'server text')))
    expect(await screen.findByText(sentence)).toBeInTheDocument()
    expect(screen.queryByText('server text')).toBeNull()
  })

  // A caller's abort is not an answer: the read the retarget replaced
  // rejects, and the tab is still loading rather than refused.
  it('says nothing about the read its retarget aborted', async () => {
    const reads = vi.fn(
      (_path: string, given?: AbortSignal) =>
        new Promise<FileBody>((_, reject) => {
          given?.addEventListener('abort', () => reject(new DOMException('the read was aborted', 'AbortError')))
        }),
    )
    const { retarget } = renderPreview('a.go', reads)
    retarget('b.go')
    await vi.waitFor(() => expect(reads).toHaveBeenCalledTimes(2))
    expect(screen.queryByText('The file could not be read. Try again.')).toBeNull()
    expect(screen.getByText('Loading…')).toBeInTheDocument()
  })

  // StrictMode mounts every effect twice: the first read is aborted, and
  // one answer reaches the page.
  it('reads once under StrictMode', async () => {
    const signals: AbortSignal[] = []
    const reads = vi.fn((_path: string, given?: AbortSignal) => {
      if (given !== undefined) {
        signals.push(given)
      }
      return Promise.resolve(text('package a\n'))
    })
    const services = rightServices(fakeRightApi({ readFile: reads }))
    render(
      <StrictMode>
        <PreviewTab tab={tab('a.go')} sessionId="s1" services={services} open={vi.fn()} retarget={vi.fn()} />
      </StrictMode>,
    )
    expect(await screen.findByRole('group', { name: 'Contents of a.go' })).toHaveTextContent('package a')
    expect(signals).toHaveLength(2)
    expect(signals[0].aborted).toBe(true)
    expect(signals[1].aborted).toBe(false)
  })
})
