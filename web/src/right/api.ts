import { z } from 'zod'

import { HttpError, type ApiClient } from '../api/http'
// The wire module turns zod's jitless mode on for the whole tab; importing
// it here keeps that true for a test that loads this module alone.
import '../api/wire'

const entryTypeSchema = z.enum(['file', 'directory', 'other'])
export type EntryType = z.infer<typeof entryTypeSchema>

const dirEntrySchema = z
  .object({ name: z.string(), type: entryTypeSchema, size: z.number(), ignored: z.boolean() })
  .passthrough()
export type DirEntry = z.infer<typeof dirEntrySchema>

const listingSchema = z
  .object({ path: z.string(), entries: z.array(dirEntrySchema), truncated: z.boolean() })
  .passthrough()
export type DirListing = z.infer<typeof listingSchema>

const searchMatchSchema = z.object({ path: z.string(), type: entryTypeSchema }).passthrough()
export type SearchMatch = z.infer<typeof searchMatchSchema>

const searchSchema = z
  .object({ query: z.string(), matches: z.array(searchMatchSchema), truncated: z.boolean() })
  .passthrough()
export type SearchResult = z.infer<typeof searchSchema>

const fileSummarySchema = z
  .object({
    path: z.string(),
    versions: z.number(),
    additions: z.number(),
    removals: z.number(),
    updated_at: z.number(),
    stats_unknown: z.boolean().optional(),
  })
  .passthrough()
export type FileSummary = z.infer<typeof fileSummarySchema>

const fileDiffSchema = z
  .object({
    path: z.string(),
    from: z.number(),
    to: z.number(),
    old: z.string(),
    new: z.string(),
    unified: z.string(),
    language: z.string(),
    truncated: z.boolean(),
    // unified_cut marks a unified text the gateway cut short. An answer
    // from before the field existed is read as a whole text, which the
    // review tab treats as "no note" unless the text itself is short of a
    // hunk.
    unified_cut: z.boolean().default(false),
  })
  .passthrough()
export type FileDiff = z.infer<typeof fileDiffSchema>

// FileBody is what the preview route answered for one file: an image the
// gateway vouched for by its bytes, or text. Size is the byte count.
export type FileBody =
  | { kind: 'image'; type: string; blob: Blob; size: number }
  | { kind: 'text'; text: string; size: number }

export interface RightApi {
  listDirectory(path: string, signal?: AbortSignal): Promise<DirListing>
  searchFiles(query: string, signal?: AbortSignal): Promise<SearchResult>
  readFile(path: string, signal?: AbortSignal): Promise<FileBody>
  sessionFiles(sessionId: string, signal?: AbortSignal): Promise<FileSummary[]>
  fileDiff(sessionId: string, path: string, signal?: AbortSignal): Promise<FileDiff>
}

// rightRequestMs bounds a list, a search or a diff; fileReadMs bounds a
// preview, which can carry 32 MiB.
export const rightRequestMs = 30_000
export const fileReadMs = 60_000

// imageTypes are the image types the gateway serves. Every other 200 it
// answers is text; anything else is refused here, so a gateway that
// answered something new could never have it drawn.
const imageTypes = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/x-icon',
  'image/svg+xml',
])

// fileBody reads a preview answer by the type the gateway set, never by
// the file's name. Text is decoded as UTF-8; the gateway only answers
// UTF-8 text.
export async function fileBody(type: string, blob: Blob): Promise<FileBody> {
  const base = type.split(';')[0].trim().toLowerCase()
  if (imageTypes.has(base)) {
    return { kind: 'image', type: base, blob, size: blob.size }
  }
  if (base === 'text/plain') {
    return { kind: 'text', text: await blob.text(), size: blob.size }
  }
  throw new HttpError(415, 'unsupported_type', 'the file has no preview')
}

export function createRightApi(client: ApiClient): RightApi {
  const quick = (signal?: AbortSignal) => ({ signal, timeoutMs: rightRequestMs })
  const session = (sessionId: string) => `/api/sessions/${encodeURIComponent(sessionId)}`
  return {
    listDirectory: async (path, signal) =>
      listingSchema.parse(await client.get(`/api/workspace/files?path=${encodeURIComponent(path)}`, quick(signal))),
    searchFiles: async (query, signal) =>
      searchSchema.parse(await client.get(`/api/workspace/search?q=${encodeURIComponent(query)}`, quick(signal))),
    readFile: async (path, signal) => {
      const { type, blob } = await client.getBlob(`/api/workspace/file?path=${encodeURIComponent(path)}`, {
        signal,
        timeoutMs: fileReadMs,
      })
      return fileBody(type, blob)
    },
    sessionFiles: async (sessionId, signal) =>
      z.array(fileSummarySchema).parse(await client.get(`${session(sessionId)}/files`, quick(signal))),
    fileDiff: async (sessionId, path, signal) =>
      fileDiffSchema.parse(
        await client.get(`${session(sessionId)}/files/diff?path=${encodeURIComponent(path)}`, quick(signal)),
      ),
  }
}

// ReadNoun is the thing a refused read was about: a file's preview or
// diff, or a folder's listing.
export type ReadNoun = 'file' | 'folder'

// readProblem is the sentence a tab shows for a refused read. The
// gateway's code decides it; the server's own text never reaches the page.
export function readProblem(cause: unknown, noun: ReadNoun = 'file'): string {
  if (cause instanceof HttpError) {
    switch (cause.code) {
      case 'outside_workspace':
        return `This ${noun} is outside the working directory.`
      case 'not_found':
        return `This ${noun} no longer exists.`
      case 'not_a_file':
        return 'This is not a file.'
      case 'not_a_directory':
        return 'This is not a folder.'
      case 'file_too_large':
        return 'This file is over 32 MiB, too large to preview.'
      case 'unsupported_type':
        return 'This file is binary and has no preview.'
      case 'bad_query':
        return 'Search for a file name of at most 256 characters.'
      case 'bad_path':
        return 'That is not a valid path in the working directory.'
      case 'timeout':
        return 'Crush did not answer in time. Try again.'
    }
  }
  return `The ${noun} could not be read. Try again.`
}
