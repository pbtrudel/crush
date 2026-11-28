import { describe, expect, it } from 'vitest'

import { chipChar, detectTrigger } from './detect'

function at(text: string) {
  return detectTrigger(text, text.length)
}

describe('detectTrigger', () => {
  it('opens @ after a blank, at the start and after punctuation', () => {
    expect(at('fix @pars')).toEqual({ trigger: '@', query: 'pars', start: 4, end: 9 })
    expect(at('@')).toEqual({ trigger: '@', query: '', start: 0, end: 1 })
    expect(at('(@a')).toMatchObject({ trigger: '@', query: 'a' })
  })

  it('keeps an e-mail address and a word with @ inside it dead', () => {
    expect(at('mail me@host')).toBeNull()
  })

  it('reads a path inside an @ query', () => {
    expect(at('see @internal/par')).toEqual({ trigger: '@', query: 'internal/par', start: 4, end: 17 })
  })

  it('opens / only at the start of the draft', () => {
    expect(at('/comp')).toEqual({ trigger: '/', query: 'comp', start: 0, end: 5 })
    expect(at('  /no')).toMatchObject({ trigger: '/', query: 'no', start: 2 })
    expect(at('see /comp')).toBeNull()
    expect(at('src/parser')).toBeNull()
    expect(at('/tmp/x')).toEqual({ trigger: '/', query: 'tmp/x', start: 0, end: 6 })
  })

  it('stops at a blank or a chip before the caret', () => {
    expect(at('@a b')).toBeNull()
    expect(at(`${chipChar}x`)).toBeNull()
    expect(at(`${chipChar} @a`)).toMatchObject({ trigger: '@', query: 'a' })
  })

  it('reads the trigger before a caret in the middle', () => {
    expect(detectTrigger('fix @pars later', 9)).toEqual({ trigger: '@', query: 'pars', start: 4, end: 9 })
  })
})
