import { describe, expect, it, vi } from 'vitest'

import type { ComposerApi } from '../api'
import { mentionSource, skippedMentionsText, splitPath } from './mentions'

describe('mentionSource', () => {
  it('answers the files the gateway completes, named by their base', async () => {
    const completeFiles = vi.fn(async () => ['internal/parser/parser.go', 'README.md'])
    const source = mentionSource({ completeFiles } as unknown as ComposerApi)
    const controller = new AbortController()
    expect(source.trigger).toBe('@')
    expect(await source.fetch('par', controller.signal)).toEqual([
      {
        id: 'file:internal/parser/parser.go',
        label: 'parser.go',
        detail: 'internal/parser',
        pick: { kind: 'mention', path: 'internal/parser/parser.go' },
      },
      { id: 'file:README.md', label: 'README.md', detail: '', pick: { kind: 'mention', path: 'README.md' } },
    ])
    expect(completeFiles).toHaveBeenCalledWith('par', controller.signal)
  })

  it('asks the gateway on every query: completion is not cached', async () => {
    const completeFiles = vi.fn(async () => [])
    const source = mentionSource({ completeFiles } as unknown as ComposerApi)
    const controller = new AbortController()
    await source.fetch('a', controller.signal)
    await source.fetch('ab', controller.signal)
    expect(completeFiles).toHaveBeenCalledTimes(2)
  })

  it('cancels the gateway request with the signal the menu gave it', async () => {
    const completeFiles = vi.fn(
      (_query: string, signal?: AbortSignal) =>
        new Promise<string[]>((_resolve, reject) => {
          signal?.addEventListener('abort', () =>
            reject(new DOMException('The operation was aborted.', 'AbortError')),
          )
        }),
    )
    const source = mentionSource({ completeFiles } as unknown as ComposerApi)
    const controller = new AbortController()
    const pending = source.fetch('par', controller.signal)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(completeFiles).toHaveBeenCalledWith('par', controller.signal)
  })
})

describe('splitPath', () => {
  it('splits a slash path into its base and directory', () => {
    expect(splitPath('a/b/c.go')).toEqual({ name: 'c.go', dir: 'a/b' })
    expect(splitPath('c.go')).toEqual({ name: 'c.go', dir: '' })
  })
})

describe('skippedMentionsText', () => {
  it('names every skipped file with a human reason', () => {
    expect(
      skippedMentionsText([
        { path: 'docs', reason: 'not_a_file' },
        { path: 'missing.go', reason: 'missing' },
        { path: 'big.bin', reason: 'too_large' },
      ]),
    ).toBe('Skipped @docs (not a file), @missing.go (not found), @big.bin (too large to attach).')
  })

  it('shows a reason it does not know as it came', () => {
    expect(skippedMentionsText([{ path: 'odd.txt', reason: 'changed_later' }])).toBe(
      'Skipped @odd.txt (changed_later).',
    )
  })
})
