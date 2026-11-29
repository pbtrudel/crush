import { describe, expect, it, vi } from 'vitest'

import { ApiClient, HttpError } from '../api/http'
import { memoryStorage } from '../app/storage'
import { createRightApi, fileBody, readProblem } from './api'

// fake answers each GET from a table keyed by path, and records the paths
// asked for. A Response answer is returned as it is.
function fake(answers: Record<string, unknown>) {
  const paths: string[] = []
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input)
    paths.push(path)
    const answer = answers[path]
    if (answer instanceof Response) {
      return answer
    }
    return answer === undefined
      ? new Response(JSON.stringify({ error: 'no', code: 'not_found' }), { status: 404 })
      : new Response(JSON.stringify(answer), { status: 200 })
  })
  const client = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl })
  return { api: createRightApi(client), paths }
}

describe('createRightApi', () => {
  it('lists a directory with its path escaped', async () => {
    const listing = { path: 'docs/a b', entries: [{ name: 'x.md', type: 'file', size: 3, ignored: false }], truncated: false }
    const { api, paths } = fake({ '/api/workspace/files?path=docs%2Fa%20b': listing })
    expect(await api.listDirectory('docs/a b')).toEqual(listing)
    expect(paths).toEqual(['/api/workspace/files?path=docs%2Fa%20b'])
  })

  it('refuses a listing whose entry type is not one the gateway sends', async () => {
    // Everything but the type passes: the type enum is what refuses it.
    const listing = { path: '', entries: [{ name: 'x', type: 'socket', size: 0, ignored: false }], truncated: false }
    const { api } = fake({ '/api/workspace/files?path=': listing })
    await expect(api.listDirectory('')).rejects.toThrow(/expected one of .*file.*directory.*other/)
  })

  it('searches by name', async () => {
    const result = { query: 'pa', matches: [{ path: 'internal/parser', type: 'directory' }], truncated: true }
    const { api } = fake({ '/api/workspace/search?q=pa': result })
    expect(await api.searchFiles('pa')).toEqual(result)
  })

  it('reads the review list and one diff', async () => {
    const summary = { path: '/repo/a.go', versions: 2, additions: 1, removals: 0, updated_at: 5 }
    const diff = { path: '/repo/a.go', from: 0, to: 1, old: 'a\n', new: 'a\nb\n', unified: '+b', language: 'go', truncated: false }
    const cutDiff = { ...diff, path: '/repo/b.go', truncated: true, unified_cut: true }
    const { api } = fake({
      '/api/sessions/s%201/files': [summary],
      '/api/sessions/s%201/files/diff?path=%2Frepo%2Fa.go': diff,
      '/api/sessions/s%201/files/diff?path=%2Frepo%2Fb.go': cutDiff,
    })
    expect(await api.sessionFiles('s 1')).toEqual([summary])
    // An answer from before the flag existed reads as a whole unified text.
    expect(await api.fileDiff('s 1', '/repo/a.go')).toEqual({ ...diff, unified_cut: false })
    expect(await api.fileDiff('s 1', '/repo/b.go')).toEqual(cutDiff)
  })

  it('reads text and images by the type the gateway set', async () => {
    const { api } = fake({
      '/api/workspace/file?path=a.md': new Response('# A\n', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } }),
      '/api/workspace/file?path=logo.svg': new Response('<svg/>', { headers: { 'Content-Type': 'image/svg+xml' } }),
    })
    expect(await api.readFile('a.md')).toEqual({ kind: 'text', text: '# A\n', size: 4 })
    const image = await api.readFile('logo.svg')
    expect(image.kind).toBe('image')
    expect(image.kind === 'image' ? image.type : '').toBe('image/svg+xml')
    expect(image.size).toBe(6)
  })
})

describe('fileBody', () => {
  it('refuses a type the gateway never vouches for', async () => {
    await expect(fileBody('text/html', new Blob(['<p>'], { type: 'text/html' }))).rejects.toMatchObject({
      code: 'unsupported_type',
    })
    await expect(fileBody('application/octet-stream', new Blob(['x']))).rejects.toBeInstanceOf(HttpError)
  })

  it('reads an image type by its base type, whatever the parameters', async () => {
    const blob = new Blob(['x'])
    const body = await fileBody('Image/PNG; charset=binary', blob)
    expect(body).toEqual({ kind: 'image', type: 'image/png', blob, size: 1 })
  })

  it('follows the type the gateway set, never what the bytes look like', async () => {
    // The gateway answers a link named .svg to an HTML page as text; the
    // tab draws what it was told the bytes are (R10).
    const body = await fileBody('text/plain; charset=utf-8', new Blob(['<svg/>']))
    expect(body).toEqual({ kind: 'text', text: '<svg/>', size: 6 })
  })
})

describe('readProblem', () => {
  it('words every refusal as a fixed sentence', () => {
    const cases: [string, string][] = [
      ['outside_workspace', 'This file is outside the working directory.'],
      ['not_found', 'This file no longer exists.'],
      ['not_a_file', 'This is not a file.'],
      ['not_a_directory', 'This is not a folder.'],
      ['file_too_large', 'This file is over 32 MiB, too large to preview.'],
      ['unsupported_type', 'This file is binary and has no preview.'],
      ['bad_query', 'Search for a file name of at most 256 characters.'],
      ['bad_path', 'That is not a valid path in the working directory.'],
      ['timeout', 'Crush did not answer in time. Try again.'],
    ]
    for (const [code, sentence] of cases) {
      expect(readProblem(new HttpError(400, code, 'the server text'))).toBe(sentence)
    }
    expect(readProblem(new Error('boom'))).toBe('The file could not be read. Try again.')
  })

  it('names the noun it was asked about', () => {
    expect(readProblem(new HttpError(404, 'not_found', 'x'), 'folder')).toBe('This folder no longer exists.')
    expect(readProblem(new HttpError(403, 'outside_workspace', 'x'), 'folder')).toBe(
      'This folder is outside the working directory.',
    )
    expect(readProblem(new HttpError(500, 'list_workspace', 'x'), 'folder')).toBe(
      'The folder could not be read. Try again.',
    )
    expect(readProblem(new HttpError(404, 'not_found', 'x'), 'file')).toBe('This file no longer exists.')
  })

  it('never shows the server text of a code it does not know', () => {
    const cause = new HttpError(500, 'read_workspace', 'open /repo/a.go: permission denied')
    expect(readProblem(cause)).toBe('The file could not be read. Try again.')
  })
})
