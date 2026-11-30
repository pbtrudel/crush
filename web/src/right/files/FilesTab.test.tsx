import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { HttpError } from '../../api/http'
import type { DirListing, SearchResult } from '../api'
import { fakeRightApi, rightServices } from '../testing'
import FilesTab from './FilesTab'

const answers: Record<string, DirListing> = {
  '': {
    path: '',
    entries: [
      { name: 'internal', type: 'directory', size: 0, ignored: false },
      { name: 'README.md', type: 'file', size: 9, ignored: false },
    ],
    truncated: false,
  },
  internal: { path: 'internal', entries: [{ name: 'parser.go', type: 'file', size: 15, ignored: false }], truncated: false },
}

// emptySearch is the default answer: the field's query, no matches.
function emptySearch(query: string): Promise<SearchResult> {
  return Promise.resolve({ query, matches: [], truncated: false })
}

function renderTab(
  strict = false,
  files: Record<string, DirListing> = answers,
  searchFiles = vi.fn(emptySearch),
) {
  const listDirectory = vi.fn(async (path: string) => {
    const answer = files[path]
    if (answer === undefined) {
      throw new HttpError(404, 'not_found', 'server text')
    }
    return answer
  })
  const services = rightServices(fakeRightApi({ listDirectory, searchFiles }))
  const open = vi.fn()
  const tab = (
    <FilesTab
      tab={{ id: 't1', kind: 'files', target: '' }}
      sessionId="s1"
      services={services}
      open={open}
      retarget={vi.fn()}
    />
  )
  const view = render(strict ? <StrictMode>{tab}</StrictMode> : tab)
  return { listDirectory, searchFiles, services, open, tab, ...view }
}

function searchField() {
  return screen.getByRole('searchbox', { name: 'Search files' })
}

// renderLateRoot renders the tab with its root listing held until the
// returned release is called, so a reveal can be in flight when the person
// does something else.
function renderLateRoot(searchFiles = vi.fn(emptySearch)) {
  let release: (value: DirListing) => void = () => undefined
  let rootReads = 0
  const files: Record<string, DirListing> = {
    '': { path: '', entries: [{ name: 'internal', type: 'directory', size: 0, ignored: false }], truncated: false },
    internal: {
      path: 'internal',
      entries: [{ name: 'parser.go', type: 'file', size: 1, ignored: false }],
      truncated: false,
    },
  }
  const listDirectory = vi.fn((path: string) => {
    if (path === '') {
      rootReads += 1
      if (rootReads === 1) {
        return new Promise<DirListing>((resolve) => {
          release = resolve
        })
      }
    }
    const answer = files[path]
    return answer === undefined
      ? Promise.reject(new HttpError(404, 'not_found', 'server text'))
      : Promise.resolve(answer)
  })
  const services = rightServices(fakeRightApi({ listDirectory, searchFiles }))
  render(
    <FilesTab
      tab={{ id: 't1', kind: 'files', target: '' }}
      sessionId="s1"
      services={services}
      open={vi.fn()}
      retarget={vi.fn()}
    />,
  )
  return { field: searchField(), releaseRoot: (value: DirListing) => release(value), files }
}

describe('FilesTab', () => {
  it('names the working directory and lists its root', async () => {
    renderTab()
    expect(screen.getByText('repo')).toHaveAttribute('title', '/repo')
    expect(await screen.findByRole('treeitem', { name: /^README\.md/ })).toBeInTheDocument()
  })

  it('opens a directory and previews a file', async () => {
    const { listDirectory, open } = renderTab()
    await userEvent.click(await screen.findByRole('treeitem', { name: /^internal/ }))
    expect(listDirectory).toHaveBeenCalledWith('internal')
    await userEvent.click(await screen.findByRole('treeitem', { name: /^parser\.go/ }))
    expect(open).toHaveBeenCalledWith('preview', 'internal/parser.go')
    expect(screen.getByRole('treeitem', { name: /^parser\.go/ })).toHaveAttribute('aria-current', 'true')
  })

  it('reads the tree again on Refresh and when the session’s files change', async () => {
    const { listDirectory, services } = renderTab()
    await screen.findByRole('treeitem', { name: /^README\.md/ })
    const before = listDirectory.mock.calls.length
    await userEvent.click(screen.getByRole('button', { name: 'Refresh the file tree' }))
    expect(listDirectory.mock.calls.length).toBe(before + 1)
    act(() => {
      services.store.applyFrame({
        seq: 1,
        type: 'session_snapshot',
        sessionId: 's1',
        payload: { session_id: 's1', messages: [], has_more: false, files: [], busy: false, queued: [] },
      })
    })
    await vi.waitFor(() => expect(listDirectory.mock.calls.length).toBe(before + 2))
  })

  // The tree's state is the shell's: closing the tab and opening it again
  // keeps the directories open, and reads nothing a second time.
  it('keeps the open directories when the tab is closed and opened again', async () => {
    const { listDirectory, tab, unmount } = renderTab()
    await userEvent.click(await screen.findByRole('treeitem', { name: /^internal/ }))
    await screen.findByRole('treeitem', { name: /^parser\.go/ })
    unmount()
    render(tab)
    expect(await screen.findByRole('treeitem', { name: /^parser\.go/ })).toBeInTheDocument()
    expect(listDirectory.mock.calls.filter(([path]) => path === 'internal'), 'the open level is kept').toHaveLength(1)
  })

  // StrictMode mounts the effect twice: one read, one tree.
  it('reads the root once under StrictMode', async () => {
    const { listDirectory } = renderTab(true)
    expect(await screen.findByRole('treeitem', { name: /^README\.md/ })).toBeInTheDocument()
    expect(screen.getAllByRole('treeitem')).toHaveLength(2)
    expect(listDirectory).toHaveBeenCalledTimes(1)
  })

  // Ruling R18: a refused name offers nothing to a directory either.
  it('does not open a refused directory', async () => {
    const { listDirectory } = renderTab(false, {
      '': {
        path: '',
        entries: [
          { name: 'C:links', type: 'directory', size: 0, ignored: false },
          { name: 'README.md', type: 'file', size: 9, ignored: false },
        ],
        truncated: false,
      },
    })
    const row = await screen.findByRole('treeitem', { name: /^C:links/ })
    expect(row).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(row)
    expect(listDirectory.mock.calls.map(([path]) => path)).toEqual([''])
  })

  it('reads a directory again when it is reopened after a refresh', async () => {
    const files: Record<string, DirListing> = {
      '': {
        path: '',
        entries: [{ name: 'internal', type: 'directory', size: 0, ignored: false }],
        truncated: false,
      },
      internal: {
        path: 'internal',
        entries: [{ name: 'old.go', type: 'file', size: 1, ignored: false }],
        truncated: false,
      },
    }
    renderTab(false, files)
    await userEvent.click(await screen.findByRole('treeitem', { name: /^internal/ }))
    await screen.findByRole('treeitem', { name: /^old\.go/ })
    await userEvent.click(screen.getByRole('treeitem', { name: /^internal/ }))
    expect(screen.queryByRole('treeitem', { name: /^old\.go/ })).toBeNull()
    files.internal = {
      path: 'internal',
      entries: [{ name: 'new.go', type: 'file', size: 1, ignored: false }],
      truncated: false,
    }
    await userEvent.click(screen.getByRole('button', { name: 'Refresh the file tree' }))
    await userEvent.click(screen.getByRole('treeitem', { name: /^internal/ }))
    expect(await screen.findByRole('treeitem', { name: /^new\.go/ })).toBeInTheDocument()
    expect(screen.queryByRole('treeitem', { name: /^old\.go/ })).toBeNull()
  })

  // The Chromium repro: an open subdirectory under one that is reopened
  // comes back with its new entries, without being opened again.
  it('reads a nested open directory when its parent reopens after a refresh', async () => {
    const files: Record<string, DirListing> = {
      '': {
        path: '',
        entries: [{ name: 'internal', type: 'directory', size: 0, ignored: false }],
        truncated: false,
      },
      internal: {
        path: 'internal',
        entries: [{ name: 'deep', type: 'directory', size: 0, ignored: false }],
        truncated: false,
      },
      'internal/deep': {
        path: 'internal/deep',
        entries: [{ name: 'old.go', type: 'file', size: 1, ignored: false }],
        truncated: false,
      },
    }
    renderTab(false, files)
    await userEvent.click(await screen.findByRole('treeitem', { name: /^internal/ }))
    await userEvent.click(await screen.findByRole('treeitem', { name: /^deep/ }))
    await screen.findByRole('treeitem', { name: /^old\.go/ })
    await userEvent.click(screen.getByRole('treeitem', { name: /^internal/ }))
    files['internal/deep'] = {
      path: 'internal/deep',
      entries: [{ name: 'fresh.go', type: 'file', size: 1, ignored: false }],
      truncated: false,
    }
    await userEvent.click(screen.getByRole('button', { name: 'Refresh the file tree' }))
    await userEvent.click(screen.getByRole('treeitem', { name: /^internal/ }))
    expect(await screen.findByRole('treeitem', { name: /^fresh\.go/ })).toBeInTheDocument()
    expect(screen.queryByRole('treeitem', { name: /^old\.go/ })).toBeNull()
  })

  it('words a refused level and offers to try again', async () => {
    const declined = vi.fn(async (): Promise<DirListing> => {
      throw new HttpError(404, 'not_found', 'server text')
    })
    const services = rightServices(fakeRightApi({ listDirectory: declined }))
    render(
      <FilesTab
        tab={{ id: 't1', kind: 'files', target: '' }}
        sessionId="s1"
        services={services}
        open={vi.fn()}
        retarget={vi.fn()}
      />,
    )
    const note = await screen.findByRole('treeitem', { name: /^This folder no longer exists\./ })
    expect(note).toHaveAttribute('data-kind', 'error')
  })

  it('searches after a pause and draws the matches as a tree', async () => {
    const searchFiles = vi.fn(async (query: string) => ({
      query,
      matches: [
        { path: 'internal/parser', type: 'directory' as const },
        { path: 'internal/parser/parser.go', type: 'file' as const },
      ],
      truncated: false,
    }))
    const { open } = renderTab(false, answers, searchFiles)
    const field = searchField()
    await userEvent.type(field, 'pars')
    expect(await screen.findByRole('tree', { name: 'Search results' })).toBeInTheDocument()
    expect(searchFiles).toHaveBeenCalledTimes(1)
    expect(searchFiles).toHaveBeenCalledWith('pars', expect.any(AbortSignal))
    expect(screen.getByText('2 matches')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('treeitem', { name: /^parser\.go/ }))
    expect(open).toHaveBeenCalledWith('preview', 'internal/parser/parser.go')
    expect(screen.getByRole('tree', { name: 'Search results' })).toBeInTheDocument()
  })

  it('says when nothing matched and when the answer was cut', async () => {
    const searchFiles = vi
      .fn()
      .mockResolvedValueOnce({ query: 'zz', matches: [], truncated: false })
      .mockResolvedValueOnce({ query: 'zzz', matches: [{ path: 'zzz', type: 'file' }], truncated: true })
      .mockResolvedValueOnce({ query: 'zzzz', matches: [], truncated: true })
    renderTab(false, answers, searchFiles)
    const field = searchField()
    await userEvent.type(field, 'zz')
    expect(await screen.findByText('No matches')).toBeInTheDocument()
    await userEvent.type(field, 'z')
    expect(await screen.findByText('First 1 matches')).toBeInTheDocument()
    // A cut answer with nothing in it is not the same as an empty one: the
    // search may simply have stopped before it reached the match.
    await userEvent.type(field, 'z')
    expect(await screen.findByText('No matches in the part searched. Try a longer name.')).toBeInTheDocument()
  })

  it('reveals a directory from the results and clears the search', async () => {
    const searchFiles = vi.fn(async (query: string) => ({
      query,
      matches: [{ path: 'internal', type: 'directory' as const }],
      truncated: false,
    }))
    renderTab(false, answers, searchFiles)
    await userEvent.type(searchField(), 'inter')
    await userEvent.click(await screen.findByRole('treeitem', { name: /^internal/ }))
    expect(searchField()).toHaveValue('')
    expect(screen.getByRole('tree', { name: 'Workspace files' })).toBeInTheDocument()
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('treeitem', { name: /^internal/ })))
    expect(screen.getByRole('treeitem', { name: /^internal/ })).toHaveAttribute('aria-expanded', 'true')
  })

  // The reveal's focus request is the owner's: once served it is spent, so
  // the search field's own round trip (type, Escape) cannot pull the focus
  // back to the row on the tree's next mount.
  it('does not pull the focus back to a revealed row after the field is used', async () => {
    const searchFiles = vi.fn(async (query: string) => ({
      query,
      matches: [{ path: 'internal', type: 'directory' as const }],
      truncated: false,
    }))
    renderTab(false, answers, searchFiles)
    const field = searchField()
    await userEvent.type(field, 'inter')
    await userEvent.click(await screen.findByRole('treeitem', { name: /^internal/ }))
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('treeitem', { name: /^internal/ })))
    await userEvent.click(field)
    await userEvent.type(field, 'x')
    expect(screen.queryByRole('tree', { name: 'Workspace files' })).toBeNull()
    act(() => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(await screen.findByRole('tree', { name: 'Workspace files' })).toBeInTheDocument()
    expect(document.activeElement, 'the field keeps the focus').toBe(field)
  })

  // A reveal whose row arrives with a later answer is served once, when the
  // person is still on the page and not in the search field, and the spent
  // request never moves the focus again.
  it('focuses a revealed row once a later answer names it', async () => {
    const searchFiles = vi.fn(async (query: string) => ({
      query,
      matches: [{ path: 'internal', type: 'directory' as const }],
      truncated: false,
    }))
    const { files, field, releaseRoot } = renderLateRoot(searchFiles)
    await userEvent.type(field, 'inter')
    await userEvent.click(await screen.findByRole('treeitem', { name: /^internal/ }))
    // Nothing is drawn for the folder yet: the root is still read. The
    // person stays on the page but leaves the tree, so the request may land.
    expect(screen.queryByRole('treeitem', { name: /^internal/ })).toBeNull()
    act(() => {
      ;(document.activeElement as HTMLElement | null)?.blur()
    })
    await Promise.resolve()
    releaseRoot(files[''])
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('treeitem', { name: /^internal/ })))
    // The request is spent: the field's own round trip keeps the focus.
    await userEvent.click(field)
    await userEvent.type(field, 'x')
    act(() => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(await screen.findByRole('treeitem', { name: /^internal/ })).toBeInTheDocument()
    expect(document.activeElement, 'the spent request never moves the focus back').toBe(field)
  })

  // The reveal of a folder through two folders created since the last read
  // lands the focus on it, even when the child's read answers before the
  // root's fresh listing.
  it('focuses a folder revealed through two new folders', async () => {
    let releaseRoot: (value: DirListing) => void = () => undefined
    let rootReads = 0
    const files: Record<string, DirListing> = {
      '': { path: '', entries: [], truncated: false },
      fresh: { path: 'fresh', entries: [{ name: 'inner', type: 'directory', size: 0, ignored: false }], truncated: false },
      'fresh/inner': { path: 'fresh/inner', entries: [], truncated: false },
    }
    const listDirectory = vi.fn((path: string) => {
      if (path === '') {
        rootReads += 1
        if (rootReads === 2) {
          return new Promise<DirListing>((resolve) => {
            releaseRoot = resolve
          })
        }
      }
      const answer = files[path]
      return answer === undefined
        ? Promise.reject(new HttpError(404, 'not_found', 'server text'))
        : Promise.resolve(answer)
    })
    const searchFiles = vi.fn(async (query: string) => ({
      query,
      matches: [{ path: 'fresh/inner', type: 'directory' as const }],
      truncated: false,
    }))
    const services = rightServices(fakeRightApi({ listDirectory, searchFiles }))
    render(
      <FilesTab
        tab={{ id: 't1', kind: 'files', target: '' }}
        sessionId="s1"
        services={services}
        open={vi.fn()}
        retarget={vi.fn()}
      />,
    )
    const field = searchField()
    await userEvent.type(field, 'fres')
    await userEvent.click(await screen.findByRole('treeitem', { name: /^inner/ }))
    // Both folders appeared after the root was read, and the root's fresh
    // listing is the slow answer.
    files[''] = {
      path: '',
      entries: [{ name: 'fresh', type: 'directory', size: 0, ignored: false }],
      truncated: false,
    }
    await new Promise((resolve) => setTimeout(resolve, 0))
    releaseRoot(files[''])
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('treeitem', { name: /^inner/ })))
    expect(screen.getByRole('treeitem', { name: /^fresh/ })).toHaveAttribute('aria-expanded', 'true')
  })

  // Ruling R20, probe A: an answer that lands after the person left the tab
  // keeps its hands off the keyboard.
  it('leaves the focus outside the tab alone when the answer lands', async () => {
    const searchFiles = vi.fn(async (query: string) => ({
      query,
      matches: [{ path: 'internal', type: 'directory' as const }],
      truncated: false,
    }))
    const { files, field, releaseRoot } = renderLateRoot(searchFiles)
    await userEvent.type(field, 'inter')
    await userEvent.click(await screen.findByRole('treeitem', { name: /^internal/ }))
    const elsewhere = document.createElement('button')
    elsewhere.textContent = 'elsewhere'
    document.body.append(elsewhere)
    elsewhere.focus()
    releaseRoot(files[''])
    expect(await screen.findByRole('treeitem', { name: /^internal/ })).toBeInTheDocument()
    await act(async () => undefined)
    expect(document.activeElement, 'the focus stays where the person put it').toBe(elsewhere)
    elsewhere.remove()
  })

  // Ruling R20, probe D: a query typed while the reveal is in flight takes
  // the keyboard with it, so clearing the field does not hand the focus to
  // the result row.
  it('drops a reveal once a new query starts', async () => {
    const searchFiles = vi.fn(async (query: string) => ({
      query,
      matches: query === 'inter' ? [{ path: 'internal', type: 'directory' as const }] : [],
      truncated: false,
    }))
    const { files, field, releaseRoot } = renderLateRoot(searchFiles)
    await userEvent.type(field, 'inter')
    await userEvent.click(await screen.findByRole('treeitem', { name: /^internal/ }))
    await userEvent.click(field)
    await userEvent.type(field, 'x')
    expect(await screen.findByText('No matches')).toBeInTheDocument()
    releaseRoot(files[''])
    act(() => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(await screen.findByRole('treeitem', { name: /^internal/ })).toBeInTheDocument()
    expect(document.activeElement, 'the field keeps the focus').toBe(field)
  })

  // A folder the fresh listing no longer names never draws a row, so the
  // reveal drops its request: a later refresh that names the folder again
  // must not pull the focus there.
  it('drops a reveal the fresh listing no longer names', async () => {
    const files: Record<string, DirListing> = {
      '': { path: '', entries: [{ name: 'internal', type: 'directory', size: 0, ignored: false }], truncated: false },
      internal: {
        path: 'internal',
        entries: [{ name: 'parser.go', type: 'file', size: 1, ignored: false }],
        truncated: false,
      },
    }
    const searchFiles = vi.fn(async (query: string) => ({
      query,
      matches: [{ path: 'internal/ghost', type: 'directory' as const }],
      truncated: false,
    }))
    renderTab(false, files, searchFiles)
    await userEvent.type(searchField(), 'gho')
    await userEvent.click(await screen.findByRole('treeitem', { name: /^ghost/ }))
    await vi.waitFor(() => expect(screen.queryByRole('treeitem', { name: /^ghost/ })).toBeNull())
    // The folder appears later, after the request was dropped.
    files.internal.entries = [...files.internal.entries, { name: 'ghost', type: 'directory', size: 0, ignored: false }]
    files['internal/ghost'] = {
      path: 'internal/ghost',
      entries: [{ name: 'a.go', type: 'file', size: 1, ignored: false }],
      truncated: false,
    }
    await userEvent.click(screen.getByRole('button', { name: 'Refresh the file tree' }))
    expect(await screen.findByRole('treeitem', { name: /^ghost/ })).toBeInTheDocument()
    expect(document.activeElement, 'the stale request is gone').toBe(
      screen.getByRole('button', { name: 'Refresh the file tree' }),
    )
  })

  it('clears the search on Escape and marks the key handled', async () => {
    renderTab()
    const field = searchField()
    await userEvent.type(field, 'pa')
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    act(() => {
      field.dispatchEvent(escape)
    })
    expect(escape.defaultPrevented).toBe(true)
    expect(field).toHaveValue('')
  })

  // Ruling R8: an Escape that closes an IME composition is not the field's,
  // and an empty field leaves the key to the overlay that stands over it.
  it('leaves a composing or unneeded Escape to the overlay', async () => {
    renderTab()
    const field = searchField()
    await userEvent.type(field, 'pa')
    const composing = new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, cancelable: true })
    act(() => {
      field.dispatchEvent(composing)
    })
    expect(composing.defaultPrevented, 'the IME keeps the key').toBe(false)
    expect(field).toHaveValue('pa')

    act(() => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(field, 'a non-empty field is cleared').toHaveValue('')

    const unneeded = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    act(() => {
      field.dispatchEvent(unneeded)
    })
    expect(unneeded.defaultPrevented, 'an empty field leaves the key to the overlay').toBe(false)
    expect(field).toHaveValue('')
  })

  it('aborts the request a newer query replaces', async () => {
    const signals: (AbortSignal | undefined)[] = []
    const searchFiles = vi.fn(async (query: string, signal?: AbortSignal) => {
      signals.push(signal)
      const path = query === 'pa' ? 'old.go' : 'parser.go'
      return { query, matches: [{ path, type: 'file' as const }], truncated: false }
    })
    renderTab(false, answers, searchFiles)
    const field = searchField()
    await userEvent.type(field, 'pa')
    await vi.waitFor(() => expect(searchFiles).toHaveBeenCalledTimes(1))
    await userEvent.type(field, 'r')
    await vi.waitFor(() => expect(searchFiles).toHaveBeenCalledTimes(2))
    expect(signals[0]?.aborted, 'the replaced request is aborted').toBe(true)
    expect(signals[1]?.aborted).toBe(false)
    expect(screen.queryByRole('treeitem', { name: /^old\.go/ })).toBeNull()
    expect(await screen.findByRole('treeitem', { name: /^parser\.go/ })).toBeInTheDocument()
  })

  // StrictMode mounts the effect twice: one search per query, not two.
  it('searches once under StrictMode', async () => {
    const searchFiles = vi.fn(async (query: string) => ({
      query,
      matches: [{ path: 'parser.go', type: 'file' as const }],
      truncated: false,
    }))
    renderTab(true, answers, searchFiles)
    await userEvent.type(searchField(), 'par')
    expect(await screen.findByRole('treeitem', { name: /^parser\.go/ })).toBeInTheDocument()
    expect(searchFiles).toHaveBeenCalledTimes(1)
  })

  // A refusal is worded from the gateway's code, never the server's text.
  it('words a refused search', async () => {
    const tooLong = vi.fn(async (): Promise<SearchResult> => {
      throw new HttpError(400, 'bad_query', 'server text')
    })
    const { unmount } = renderTab(false, answers, tooLong)
    await userEvent.type(searchField(), 'a')
    expect(await screen.findByText('Search for a file name of at most 256 characters.')).toBeInTheDocument()
    unmount()

    const dropped = vi.fn(async (): Promise<SearchResult> => {
      throw new Error('connection reset')
    })
    renderTab(false, answers, dropped)
    await userEvent.type(searchField(), 'a')
    expect(await screen.findByText('The search failed. Try again.')).toBeInTheDocument()
  })

  // Ruling R13: a name the gateway refuses is shown in the results and
  // offers nothing to open, file or folder alike (R18).
  it('does not open a refused name from the results', async () => {
    const searchFiles = vi.fn(async (query: string) => ({
      query,
      matches: [
        { path: 'C:links', type: 'directory' as const },
        { path: 'notes\\draft.md', type: 'file' as const },
      ],
      truncated: false,
    }))
    const { open } = renderTab(false, answers, searchFiles)
    await userEvent.type(searchField(), 'lin')
    const folder = await screen.findByRole('treeitem', { name: /^C:links/ })
    expect(folder).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(folder)
    await userEvent.click(screen.getByRole('treeitem', { name: /^notes/ }))
    expect(open).not.toHaveBeenCalled()
    expect(searchField(), 'the search stays').toHaveValue('lin')
    expect(screen.getByRole('tree', { name: 'Search results' })).toBeInTheDocument()
  })
})
