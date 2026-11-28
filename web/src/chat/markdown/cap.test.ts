import { describe, expect, it } from 'vitest'

import { splitAtCap } from './cap'

describe('splitAtCap', () => {
  it('keeps a source under the cap whole', () => {
    expect(splitAtCap('# Title\n\nBody', 100)).toEqual({ head: '# Title\n\nBody', tail: '' })
  })

  it('splits at the last paragraph break at or before the cap', () => {
    const source = 'one\n\ntwo\n\nthree three three'
    expect(splitAtCap(source, 12)).toEqual({ head: 'one\n\ntwo', tail: '\n\nthree three three' })
  })

  it('never splits inside a code fence', () => {
    const source = 'intro\n\n```go\nfunc a() {}\n\nfunc b() {}\n```\n\nafter'
    // The only break before the cap sits inside the fence.
    expect(splitAtCap(source, 30).head).toBe('intro')
  })

  // A ``` line inside a ~~~ fence is content, not the close, so the ```go
  // block after it is still open where the cap falls.
  it('never splits inside a backtick block after a tilde fence', () => {
    const source = 'intro\n\n~~~md\n```\n~~~\n\n```go\nfunc a() {}\n\nfunc b() {}\n```\n\nafter'
    const { head, tail } = splitAtCap(source, 45)
    expect(head).toBe('intro\n\n~~~md\n```\n~~~')
    expect(head + tail).toBe(source)
  })

  // A three-backtick line inside a four-backtick fence is content too: the
  // fence closes only on a line of four, so its paragraph breaks are not
  // cut points.
  it('never splits inside a four-backtick fence holding a shorter one', () => {
    const source = 'intro\n\n````md\n```\nfirst\n\nsecond\n\n````\n\nafter'
    const { head, tail } = splitAtCap(source, 40)
    expect(head).toBe('intro\n\n````md\n```\nfirst\n\nsecond\n\n````')
    expect(head + tail).toBe(source)
  })

  // A closing fence carries nothing but whitespace after its marker; a line
  // that still has text is content and leaves the block open.
  it('does not close a fence on a line with trailing text', () => {
    const source = '~~~\ncode\n\n~~~ still code\n\nmore\n~~~\n\nafter'
    expect(splitAtCap(source, 35).head).toBe('~~~\ncode\n\n~~~ still code\n\nmore\n~~~')
  })

  it('renders everything as text when no break comes before the cap', () => {
    expect(splitAtCap('x'.repeat(50), 10)).toEqual({ head: '', tail: 'x'.repeat(50) })
  })

  it('keeps the same head while the source keeps growing past the cap', () => {
    const base = '## Heading\n\n' + 'word '.repeat(10)
    const first = splitAtCap(base + '\n\n' + 'y'.repeat(40), 80)
    const later = splitAtCap(base + '\n\n' + 'y'.repeat(400), 80)
    expect(later.head).toBe(first.head)
  })
})
