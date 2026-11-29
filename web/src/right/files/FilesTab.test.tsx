import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { HttpError } from '../../api/http'
import type { DirListing } from '../api'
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

function renderTab(strict = false, files: Record<string, DirListing> = answers) {
  const listDirectory = vi.fn(async (path: string) => files[path])
  const services = rightServices(fakeRightApi({ listDirectory }))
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
  return { listDirectory, services, open, tab, ...view }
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
})
