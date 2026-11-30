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

  // A folder created after its parent was read is in no stored listing, so
  // a reveal reads the chain again; a folder the fresh listing does not
  // name is dropped, with its expansion.
  it('reads the chain again so a folder created since its parent appears', async () => {
    const answers: Record<string, string[]> = { '': ['internal'], internal: ['parser'] }
    const listDirectory = vi.fn(async (path: string) => {
      const names = answers[path]
      if (names === undefined) {
        throw new HttpError(404, 'not_found', 'server text')
      }
      return listing(path, names)
    })
    const tree = createFileTree({ listDirectory })
    await tree.load('')
    await tree.load('internal')
    answers.internal = ['parser', 'fresh']
    answers['internal/fresh'] = []
    await tree.reveal('internal/fresh')
    expect(tree.get().expanded).toEqual(['internal', 'internal/fresh'])
    const level = tree.get().levels.internal
    expect(level?.state === 'ready' ? level.entries.map((entry) => entry.name) : []).toEqual(['parser', 'fresh'])
    expect(tree.get().levels['internal/fresh']?.state).toBe('ready')
  })

  // The chain is read from the root down, so a fresh listing can drop a
  // folder on the way: the folders below it went with it, and reading one
  // would only answer 404.
  it('stops a reveal at the first folder the fresh listing dropped', async () => {
    const answers: Record<string, string[]> = {
      '': ['internal'],
      internal: ['parser'],
      'internal/parser': ['deep'],
    }
    const listDirectory = vi.fn(async (path: string) => {
      const names = answers[path]
      if (names === undefined) {
        throw new HttpError(404, 'not_found', 'server text')
      }
      return listing(path, names)
    })
    const tree = createFileTree({ listDirectory })
    await tree.load('')
    await tree.load('internal')
    await tree.load('internal/parser')
    answers[''] = []
    await tree.reveal('internal/parser/deep')
    expect(listDirectory.mock.calls.slice(3).map(([path]) => path), 'the root is the only read left').toEqual([''])
    expect(tree.get().expanded, 'the gone folder took its expansion with it').toEqual([])
    expect(tree.get().levels.internal).toBeUndefined()
  })

  it('drops a reveal the fresh listing no longer names', async () => {
    const answers: Record<string, string[]> = { '': ['internal'], internal: ['parser'] }
    const listDirectory = vi.fn(async (path: string) => {
      const names = answers[path]
      if (names === undefined) {
        throw new HttpError(404, 'not_found', 'server text')
      }
      return listing(path, names)
    })
    const tree = createFileTree({ listDirectory })
    await tree.load('')
    await tree.load('internal')
    await tree.reveal('internal/ghost')
    expect(tree.get().expanded, 'the folder that is not there is dropped').toEqual(['internal'])
    expect(tree.get().levels['internal/ghost']).toBeUndefined()
  })

  // Two folders created after the root was read: the child's read answers
  // before the root's fresh listing, and the reveal must still open both
  // and read the target. Read in parallel, the child's answer is dropped as
  // a missing child before the root names it.
  it('reveals two new folders when the child answers before the root', async () => {
    let releaseRoot: (value: DirListing) => void = () => undefined
    let rootReads = 0
    const answers: Record<string, string[]> = { '': [], fresh: ['inner'], 'fresh/inner': ['a.go'] }
    const listDirectory = vi.fn((path: string) => {
      if (path === '') {
        rootReads += 1
        if (rootReads === 2) {
          return new Promise<DirListing>((resolve) => {
            releaseRoot = resolve
          })
        }
      }
      const names = answers[path]
      return names === undefined
        ? Promise.reject(new HttpError(404, 'not_found', 'server text'))
        : Promise.resolve(listing(path, names))
    })
    const tree = createFileTree({ listDirectory })
    await tree.load('')
    answers[''] = ['fresh']
    const revealing = tree.reveal('fresh/inner')
    // The child's answer lands while the root's fresh listing is still on
    // its way.
    await new Promise((resolve) => setTimeout(resolve, 0))
    releaseRoot(listing('', ['fresh']))
    await revealing
    expect(tree.get().expanded).toEqual(['fresh', 'fresh/inner'])
    const root = tree.get().levels['']
    expect(root?.state === 'ready' ? root.entries.map((entry) => entry.name) : []).toEqual(['fresh'])
    expect(tree.get().levels['fresh/inner']?.state).toBe('ready')
  })

  // A directory in the search results is shown where it lives: every
  // folder on its way opens, and is read if nobody read it yet.
  it('reveals a directory: every folder on its way opens and is read', async () => {
    const answers: Record<string, string[]> = { '': ['internal'], internal: ['parser'], 'internal/parser': [] }
    const listDirectory = vi.fn(async (path: string) => listing(path, answers[path] ?? []))
    const tree = createFileTree({ listDirectory })
    tree.reveal('internal/parser')
    expect(tree.get().expanded).toEqual(['internal', 'internal/parser'])
    await vi.waitFor(() => expect(listDirectory).toHaveBeenCalledTimes(3))
    expect(listDirectory.mock.calls.map(([path]) => path)).toEqual(['', 'internal', 'internal/parser'])
    tree.reveal('internal')
    expect(tree.get().expanded).toEqual(['internal', 'internal/parser'])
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

  it('reads a level again when a refresh lands while it is being read', async () => {
    let release: (value: DirListing) => void = () => undefined
    const listDirectory = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<DirListing>((resolve) => {
            release = resolve
          }),
      )
      .mockImplementation(async (path: string) => listing(path, ['later.go']))
    const tree = createFileTree({ listDirectory })
    const opening = tree.load('')
    const first = tree.refresh()
    const second = tree.refresh()
    expect(listDirectory, 'one more read is scheduled, not one per caller').toHaveBeenCalledTimes(1)
    release(listing('', ['first.go']))
    await Promise.all([opening, first, second])
    expect(listDirectory).toHaveBeenCalledTimes(2)
    const level = tree.get().levels['']
    expect(level.state === 'ready' ? level.entries.map((entry) => entry.name) : []).toEqual(['later.go'])
  })

  // A directory closed while its siblings were refreshed must be read again
  // when it reopens: its entries may have changed, and it was off screen.
  it('reads a closed directory again when it reopens after a refresh', async () => {
    const answers: Record<string, string[]> = { '': ['docs'], docs: ['old.go'] }
    const listDirectory = vi.fn(async (path: string) => listing(path, answers[path] ?? []))
    const tree = createFileTree({ listDirectory })
    tree.toggle('docs')
    await vi.waitFor(() => expect(tree.get().levels.docs?.state).toBe('ready'))
    tree.toggle('docs')
    answers.docs = ['new.go']
    await tree.refresh()
    expect(listDirectory.mock.calls.map(([path]) => path), 'the refresh reads the root only').toEqual([
      'docs',
      '',
    ])
    let release: (value: DirListing) => void = () => undefined
    listDirectory.mockImplementationOnce(
      () =>
        new Promise<DirListing>((resolve) => {
          release = resolve
        }),
    )
    tree.toggle('docs')
    const level = tree.get().levels.docs
    expect(level.state === 'ready' ? level.entries.map((entry) => entry.name) : [], 'the old entries stay').toEqual([
      'old.go',
    ])
    release(listing('docs', ['new.go']))
    await vi.waitFor(() => {
      const now = tree.get().levels.docs
      expect(now.state === 'ready' ? now.entries.map((entry) => entry.name) : []).toEqual(['new.go'])
    })
    expect(listDirectory).toHaveBeenCalledTimes(3)
  })

  it('reads only the levels on screen when it refreshes', async () => {
    const answers: Record<string, string[]> = { '': ['a'], a: ['b'], 'a/b': [] }
    const listDirectory = vi.fn(async (path: string) => listing(path, answers[path] ?? []))
    const tree = createFileTree({ listDirectory })
    tree.toggle('a')
    tree.toggle('a/b')
    await vi.waitFor(() => expect(tree.get().levels['a/b']?.state).toBe('ready'))
    tree.toggle('a')
    expect(tree.get().expanded, 'a/b stays open under its closed parent').toEqual(['a/b'])
    listDirectory.mockClear()
    await tree.refresh()
    expect(listDirectory.mock.calls.map(([path]) => path)).toEqual([''])
  })

  it('forgets a level whose directory the root no longer lists', async () => {
    const answers: Record<string, string[]> = { '': ['docs', 'keep'], docs: ['a.go'] }
    const listDirectory = vi.fn(async (path: string) => listing(path, answers[path] ?? []))
    const tree = createFileTree({ listDirectory })
    tree.toggle('docs')
    await vi.waitFor(() => expect(tree.get().levels.docs?.state).toBe('ready'))
    tree.toggle('docs')
    answers[''] = ['keep']
    await tree.refresh()
    expect(tree.get().levels.docs).toBeUndefined()
    expect(tree.get().expanded).toEqual([])
  })

  it('forgets the levels under a directory that answered gone', async () => {
    const answers: Record<string, string[] | Error> = { '': ['docs'], docs: ['sub'], 'docs/sub': ['a.go'] }
    const listDirectory = vi.fn(async (path: string) => {
      const answer = answers[path]
      if (answer instanceof Error) {
        throw answer
      }
      return listing(path, answer ?? [])
    })
    const tree = createFileTree({ listDirectory })
    tree.toggle('docs')
    await vi.waitFor(() => expect(tree.get().expanded).toEqual(['docs']))
    tree.toggle('docs/sub')
    await vi.waitFor(() => expect(tree.get().levels['docs/sub']?.state).toBe('ready'))
    tree.toggle('docs')
    answers.docs = new HttpError(404, 'not_found', 'server text')
    await tree.load('docs')
    expect(tree.get().levels.docs).toEqual({ state: 'error', message: 'This folder no longer exists.' })
    expect(tree.get().levels['docs/sub']).toBeUndefined()
  })

  // An open directory under one that reopens is read too: the refresh left
  // it off screen, so its entries may have changed while nobody looked.
  it('reads the open directories under one it reopens after a refresh', async () => {
    const answers: Record<string, string[]> = { '': ['a'], a: ['b'], 'a/b': ['old.go'] }
    const listDirectory = vi.fn(async (path: string) => listing(path, answers[path] ?? []))
    const tree = createFileTree({ listDirectory })
    tree.toggle('a')
    await vi.waitFor(() => expect(tree.get().levels.a?.state).toBe('ready'))
    tree.toggle('a/b')
    await vi.waitFor(() => expect(tree.get().levels['a/b']?.state).toBe('ready'))
    tree.toggle('a')
    answers['a/b'] = ['fresh.go']
    await tree.refresh()
    tree.toggle('a')
    await vi.waitFor(() => {
      const level = tree.get().levels['a/b']
      expect(level?.state === 'ready' ? level.entries.map((entry) => entry.name) : []).toEqual(['fresh.go'])
    })
  })

  // A read that was on its way when its directory was forgotten must not
  // leave an orphan level behind: a recreated directory would show it as
  // fresh.
  it('drops an answer whose directory was forgotten while it was on its way', async () => {
    let release: (value: DirListing) => void = () => undefined
    const answers: Record<string, string[]> = { '': ['a'], a: ['b'] }
    const listDirectory = vi.fn((path: string) => {
      if (path === 'a/b') {
        return new Promise<DirListing>((resolve) => {
          release = resolve
        })
      }
      return Promise.resolve(listing(path, answers[path] ?? []))
    })
    const tree = createFileTree({ listDirectory })
    tree.toggle('a')
    await vi.waitFor(() => expect(tree.get().levels.a?.state).toBe('ready'))
    const read = tree.load('a/b')
    answers[''] = []
    await tree.refresh()
    expect(tree.get().levels.a, 'the refresh forgot the directory').toBeUndefined()
    release(listing('a/b', ['old.go']))
    await read
    expect(tree.get().levels['a/b'], 'the orphan answer is dropped').toBeUndefined()
  })

  // The Chromium repro of Task 8's re-review, folded in here: a read of
  // a/b is on its way when a refresh drops a; another refresh lists a
  // again, and the person reopens a and a/b. The read that crossed the
  // forget must neither satisfy the reopened directory nor close it when
  // it answers.
  it('reads a directory again when a forget crossed the read still in flight', async () => {
    const waiting: ((value: DirListing) => void)[] = []
    const answers: Record<string, string[]> = { '': ['a'], a: ['b'], 'a/b': ['old.go'] }
    const listDirectory = vi.fn((path: string) => {
      if (path === 'a/b') {
        return new Promise<DirListing>((resolve) => {
          waiting.push(resolve)
        })
      }
      return Promise.resolve(listing(path, answers[path] ?? []))
    })
    const tree = createFileTree({ listDirectory })
    tree.toggle('a')
    await vi.waitFor(() => expect(tree.get().levels.a?.state).toBe('ready'))
    tree.toggle('a/b')
    const crossed = tree.load('a/b')
    // The refresh waits for the read it queued behind, so the test watches
    // the root answer instead of awaiting the refresh.
    answers[''] = []
    void tree.refresh()
    await vi.waitFor(() => {
      const root = tree.get().levels['']
      expect(root?.state === 'ready' ? root.entries.map((entry) => entry.name) : null).toEqual([])
    })
    expect(tree.get().levels.a, 'the first refresh forgot the directory').toBeUndefined()
    answers[''] = ['a']
    void tree.refresh()
    await vi.waitFor(() => {
      const root = tree.get().levels['']
      expect(root?.state === 'ready' ? root.entries.map((entry) => entry.name) : null).toEqual(['a'])
    })
    tree.toggle('a')
    await vi.waitFor(() => expect(tree.get().levels.a?.state).toBe('ready'))
    tree.toggle('a/b')
    expect(waiting, 'the reopened directory starts a read of its own').toHaveLength(2)
    waiting[0](listing('a/b', ['stale.go']))
    await crossed
    expect(tree.get().expanded, 'the crossed answer never closes the directory again').toEqual(['a', 'a/b'])
    expect(tree.get().levels['a/b']?.state, 'the crossed answer is dropped').toBe('loading')
    waiting[1](listing('a/b', ['fresh.go']))
    await vi.waitFor(() => {
      const level = tree.get().levels['a/b']
      expect(level?.state === 'ready' ? level.entries.map((entry) => entry.name) : []).toEqual(['fresh.go'])
    })
    expect(tree.get().expanded).toEqual(['a', 'a/b'])
  })

  // A crossed answer is dropped whatever it says: a refusal that arrives
  // late must not forget the folders under a directory reopened since.
  it('drops a crossed refusal without forgetting the directories below it', async () => {
    const resolvers: ((value: DirListing) => void)[] = []
    const rejecters: ((cause: unknown) => void)[] = []
    let crossing = false
    const answers: Record<string, string[]> = { '': ['a'], a: ['b'], 'a/b': ['sub'], 'a/b/sub': ['x.go'] }
    const listDirectory = vi.fn((path: string) => {
      if (path === 'a/b' && crossing) {
        return new Promise<DirListing>((resolve, reject) => {
          resolvers.push(resolve)
          rejecters.push(reject)
        })
      }
      return Promise.resolve(listing(path, answers[path] ?? []))
    })
    const tree = createFileTree({ listDirectory })
    tree.toggle('a')
    await vi.waitFor(() => expect(tree.get().levels.a?.state).toBe('ready'))
    tree.toggle('a/b')
    await vi.waitFor(() => expect(tree.get().levels['a/b']?.state).toBe('ready'))
    tree.toggle('a/b/sub')
    await vi.waitFor(() => expect(tree.get().levels['a/b/sub']?.state).toBe('ready'))
    // Read a/b again, and cross that read with a forget before it answers.
    crossing = true
    const crossed = tree.load('a/b')
    answers[''] = []
    void tree.refresh()
    await vi.waitFor(() => {
      const root = tree.get().levels['']
      expect(root?.state === 'ready' ? root.entries.map((entry) => entry.name) : null).toEqual([])
    })
    expect(tree.get().levels['a/b/sub']).toBeUndefined()
    answers[''] = ['a']
    void tree.refresh()
    await vi.waitFor(() => {
      const root = tree.get().levels['']
      expect(root?.state === 'ready' ? root.entries.map((entry) => entry.name) : null).toEqual(['a'])
    })
    tree.reveal('a/b')
    await vi.waitFor(() => expect(tree.get().levels.a?.state).toBe('ready'))
    tree.toggle('a/b/sub')
    await vi.waitFor(() => expect(tree.get().levels['a/b/sub']?.state).toBe('ready'))
    // The crossed read refuses now, after the directory was reopened: the
    // first read is the crossed one, the second the reopened one.
    expect(rejecters).toHaveLength(2)
    rejecters[0](new HttpError(404, 'not_found', 'server text'))
    await crossed
    expect(tree.get().levels['a/b/sub'], 'the reopened folder under it stays').toBeDefined()
    expect(tree.get().expanded).toEqual(['a', 'a/b', 'a/b/sub'])
    resolvers[1](listing('a/b', ['sub']))
    await vi.waitFor(() => expect(tree.get().levels['a/b']?.state).toBe('ready'))
  })

  it('drops a level that answers after its parent has gone', async () => {
    let release: (value: DirListing) => void = () => undefined
    const listDirectory = vi.fn((path: string) => {
      if (path === 'docs') {
        return Promise.reject(new HttpError(404, 'not_found', 'server text'))
      }
      return new Promise<DirListing>((resolve) => {
        release = resolve
      })
    })
    const tree = createFileTree({ listDirectory })
    const child = tree.load('docs/sub')
    await tree.load('docs')
    expect(tree.get().levels.docs?.state).toBe('error')
    release(listing('docs/sub', ['a.go']))
    await child
    expect(tree.get().levels['docs/sub']).toBeUndefined()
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
