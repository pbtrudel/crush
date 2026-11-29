import { describe, expect, it, vi } from 'vitest'

import { HttpError } from '../../api/http'
import type { DirListing } from '../api'
import { createFileTree, listProblem } from './tree'

function listing(path: string, names: string[]): DirListing {
  return {
    path,
    entries: names.map((name) => ({ name, type: name.includes('.') ? 'file' : 'directory', size: 1, ignored: false })),
    truncated: false,
  }
}

describe('createFileTree', () => {
  it('loads a level once while a read is in flight, and keeps a read level on screen while it is read again', async () => {
    let answer: (value: DirListing) => void = () => undefined
    const listDirectory = vi.fn(
      () =>
        new Promise<DirListing>((resolve) => {
          answer = resolve
        }),
    )
    const tree = createFileTree({ listDirectory })
    const first = tree.load('')
    const second = tree.load('')
    expect(listDirectory).toHaveBeenCalledTimes(1)
    expect(tree.get().levels['']).toEqual({ state: 'loading' })
    answer(listing('', ['docs', 'README.md']))
    await Promise.all([first, second])
    expect(tree.get().levels[''].state).toBe('ready')

    const again = tree.load('')
    expect(tree.get().levels[''].state).toBe('ready')
    answer(listing('', ['docs']))
    await again
    const level = tree.get().levels['']
    expect(level.state === 'ready' ? level.entries.map((entry) => entry.name) : []).toEqual(['docs'])
  })

  it('opens a directory once and keeps its level when it closes', async () => {
    const listDirectory = vi.fn(async (path: string) => listing(path, ['a.go']))
    const tree = createFileTree({ listDirectory })
    tree.toggle('internal')
    await vi.waitFor(() => expect(tree.get().levels.internal?.state).toBe('ready'))
    expect(tree.get().expanded).toEqual(['internal'])
    tree.toggle('internal')
    expect(tree.get().expanded).toEqual([])
    tree.toggle('internal')
    expect(listDirectory).toHaveBeenCalledTimes(1)
  })

  it('words a refusal and retries it on the next open', async () => {
    const listDirectory = vi
      .fn()
      .mockRejectedValueOnce(new HttpError(404, 'not_found', 'server text'))
      .mockResolvedValueOnce(listing('gone', []))
    const tree = createFileTree({ listDirectory })
    tree.toggle('gone')
    await vi.waitFor(() =>
      expect(tree.get().levels.gone).toEqual({ state: 'error', message: 'This folder no longer exists.' }),
    )
    tree.toggle('gone')
    tree.toggle('gone')
    await vi.waitFor(() => expect(tree.get().levels.gone?.state).toBe('ready'))
    expect(listDirectory).toHaveBeenCalledTimes(2)
  })

  it('reads the root and every open directory again on refresh', async () => {
    const listDirectory = vi.fn(async (path: string) => listing(path, []))
    const tree = createFileTree({ listDirectory })
    tree.toggle('docs')
    tree.toggle('internal')
    // Both reads settle before the refresh, so the refresh cannot ride the
    // opens' promises: the calls past the first two are the refresh's.
    await vi.waitFor(() => {
      expect(tree.get().levels.docs?.state).toBe('ready')
      expect(tree.get().levels.internal?.state).toBe('ready')
    })
    await tree.refresh()
    expect(listDirectory.mock.calls.slice(2).map(([path]) => path)).toEqual(['', 'docs', 'internal'])
  })

  it('reads a level again once a refresh finds the earlier read over', async () => {
    const listDirectory = vi.fn(async (path: string) => listing(path, ['a.go']))
    const tree = createFileTree({ listDirectory })
    await tree.load('')
    await tree.refresh()
    await tree.refresh()
    expect(listDirectory.mock.calls.map(([path]) => path)).toEqual(['', '', ''])
  })
})

describe('listProblem', () => {
  it('words a folder refusal the way the panel words a read', () => {
    expect(listProblem(new HttpError(403, 'outside_workspace', 'server text'))).toBe(
      'This folder is outside the working directory.',
    )
    expect(listProblem(new HttpError(400, 'not_a_directory', 'server text'))).toBe('This is not a folder.')
    expect(listProblem(new Error('connection reset'))).toBe('The folder could not be read. Try again.')
  })
})
