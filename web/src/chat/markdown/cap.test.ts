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
