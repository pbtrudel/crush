import { describe, expect, it } from 'vitest'

import { addFiles, formatBytes, maxAttachmentBytes, maxAttachments, refusalText } from './attachments'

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

  it('refuses the files past the size cap and the count cap by name', () => {
    const big = addFiles([], [file('small.txt'), file('huge.bin', maxAttachmentBytes)], makeId)
    expect(big.next.map((entry) => entry.file.name)).toEqual(['small.txt'])
    expect(big.refused).toEqual([{ name: 'huge.bin', reason: 'size' }])
    const many = addFiles([], Array.from({ length: maxAttachments + 1 }, (_, i) => file(`f${i}.txt`, 1, i)), makeId)
    expect(many.next).toHaveLength(maxAttachments)
    expect(many.refused).toEqual([{ name: `f${maxAttachments}.txt`, reason: 'count' }])
  })

  it('says why a file was refused', () => {
    expect(refusalText({ name: 'huge.bin', reason: 'size' })).toBe('huge.bin is over the 31 MB attachment limit.')
    expect(refusalText({ name: 'x.txt', reason: 'count' })).toBe('x.txt was not attached: at most 20 files go with one prompt.')
  })
})

describe('formatBytes', () => {
  it('writes bytes, KB and MB', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2 KB')
    expect(formatBytes(3.5 * 1024 * 1024)).toBe('3.5 MB')
  })
})
