import { describe, expect, it } from 'vitest'

import {
  addFiles,
  formatBytes,
  maxAttachmentBytes,
  maxAttachmentFileBytes,
  maxAttachments,
  namesOnly,
  refusalText,
} from './attachments'

function file(name: string, size = 10, lastModified = 1): File {
  return new File([new Uint8Array(size)], name, { lastModified })
}

let n = 0
const makeId = () => `f${(n += 1)}`

describe('addFiles', () => {
  it('adds files in order and skips one already attached', () => {
    const first = addFiles([], [file('a.png'), file('b.txt')], makeId)
    const again = addFiles(first.next, [file('a.png'), file('c.go')], makeId)
    expect(again.next.map((entry) => entry.file.name)).toEqual(['a.png', 'b.txt', 'c.go'])
    expect(again.refused).toEqual([])
  })

  it('refuses a file over the 5 MB limit and keeps one exactly at it', () => {
    const big = addFiles(
      [],
      [file('small.txt'), file('at-limit.bin', maxAttachmentFileBytes), file('huge.bin', maxAttachmentFileBytes + 1)],
      makeId,
    )
    expect(big.next.map((entry) => entry.file.name)).toEqual(['small.txt', 'at-limit.bin'])
    expect(big.refused).toEqual([{ name: 'huge.bin', reason: 'file-size' }])
  })

  it('refuses a file that would take the attachments over the total cap', () => {
    // Six 5 MB files fill 30 MB; a 1.5 MB file would pass 31 MB.
    const filled = addFiles(
      [],
      Array.from({ length: 6 }, (_, i) => file(`part-${i}.bin`, maxAttachmentFileBytes, i)),
      makeId,
    )
    expect(filled.refused).toEqual([])
    const extra = addFiles(filled.next, [file('extra.bin', 1.5 * 1024 * 1024, 99)], makeId)
    expect(extra.next).toHaveLength(6)
    expect(extra.refused).toEqual([{ name: 'extra.bin', reason: 'total-size' }])
  })

  it('refuses the files past the count cap by name', () => {
    const many = addFiles([], Array.from({ length: maxAttachments + 1 }, (_, i) => file(`f${i}.txt`, 1, i)), makeId)
    expect(many.next).toHaveLength(maxAttachments)
    expect(many.refused).toEqual([{ name: `f${maxAttachments}.txt`, reason: 'count' }])
  })

  it('says why a file was refused', () => {
    expect(refusalText({ name: 'huge.bin', reason: 'file-size' })).toBe('huge.bin is over the 5 MB file limit.')
    expect(refusalText({ name: 'extra.bin', reason: 'total-size' })).toBe(
      'extra.bin would take the attachments over 31 MB.',
    )
    expect(refusalText({ name: 'x.txt', reason: 'count' })).toBe('x.txt was not attached: at most 20 files go with one prompt.')
  })

  it('keeps the total cap at 31 MB', () => {
    expect(maxAttachmentBytes).toBe(31 * 1024 * 1024)
    expect(maxAttachments).toBe(20)
  })
})

describe('namesOnly', () => {
  it('reads a list of the files names as a file paste', () => {
    const shot = file('shot.png')
    const notes = file('notes.txt')
    expect(namesOnly('shot.png\nnotes.txt', [shot, notes])).toBe(true)
    expect(namesOnly('notes.txt\r\nshot.png\r\n', [shot, notes])).toBe(true)
    expect(namesOnly('shot.png', [shot, notes])).toBe(false)
    expect(namesOnly('shot.png\nnotes.txt\nreadme.md', [shot, notes])).toBe(false)
    expect(namesOnly('shot.png\nother.txt', [shot, notes])).toBe(false)
    expect(namesOnly('', [shot])).toBe(false)
    expect(namesOnly('shot.png', [])).toBe(false)
  })
})

describe('formatBytes', () => {
  it('writes bytes, KB and MB', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2 KB')
    expect(formatBytes(3.5 * 1024 * 1024)).toBe('3.5 MB')
    expect(formatBytes(maxAttachmentFileBytes)).toBe('5 MB')
  })
})
