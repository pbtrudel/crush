import { describe, expect, it } from 'vitest'

import {
  chipPartFrom,
  draftMentions,
  draftSkills,
  draftText,
  isDraftEmpty,
  leadingCommand,
  normalizeDraft,
  sanitizeText,
  textDraft,
} from './draft'

describe('the draft model', () => {
  const draft = normalizeDraft([
    { kind: 'text', text: 'Fix ' },
    { kind: 'mention', path: 'internal/parser.go' },
    { kind: 'text', text: ' ' },
    { kind: 'text', text: 'with ' },
    { kind: 'skill', name: 'go-tests' },
    { kind: 'mention', path: 'internal/parser.go' },
  ])

  it('merges neighbouring text and drops empty text', () => {
    expect(draft.parts).toHaveLength(5)
    expect(draft.parts[2]).toEqual({ kind: 'text', text: ' with ' })
    expect(normalizeDraft([{ kind: 'text', text: '' }]).parts).toEqual([])
  })

  it('writes a mention into the prompt text and leaves a skill out', () => {
    expect(draftText(draft)).toBe('Fix @internal/parser.go with @internal/parser.go')
    expect(draftMentions(draft)).toEqual(['internal/parser.go'])
    expect(draftSkills(draft)).toEqual(['go-tests'])
  })

  it('reads a leading command chip, and only a leading one', () => {
    const note = normalizeDraft([
      { kind: 'text', text: '  ' },
      { kind: 'command', id: 'note', label: '/note' },
      { kind: 'text', text: ' buy milk' },
    ])
    expect(leadingCommand(note)).toEqual({ id: 'note', label: '/note' })
    expect(draftText(note)).toBe('buy milk')
    expect(
      leadingCommand(
        normalizeDraft([
          { kind: 'text', text: 'x ' },
          { kind: 'command', id: 'note', label: '/note' },
        ]),
      ),
    ).toBeNull()
  })

  it('calls a draft of blanks empty, and a lone chip not', () => {
    expect(isDraftEmpty(textDraft(' \n '))).toBe(true)
    expect(isDraftEmpty(normalizeDraft([{ kind: 'skill', name: 'go-tests' }]))).toBe(false)
  })

  it('strips the characters that stand for a chip', () => {
    expect(sanitizeText('a\uFFFCbc')).toBe('abc')
    expect(sanitizeText('a\uE100b')).toBe('ab')
    expect(textDraft('x\uFFFCy').parts).toEqual([{ kind: 'text', text: 'xy' }])
  })

  it('drops a chip part with a blank identity instead of keeping it', () => {
    expect(
      normalizeDraft([
        { kind: 'text', text: 'a' },
        { kind: 'mention', path: ' ' },
        { kind: 'skill', name: '' },
        { kind: 'command', id: 'note', label: '  ' },
        { kind: 'command', id: '', label: '/note' },
        { kind: 'text', text: 'b' },
      ]),
    ).toEqual(textDraft('ab'))
  })

  it('rejects a chip part with a blank identity', () => {
    expect(chipPartFrom({ kind: 'mention', path: '' })).toBeNull()
    expect(chipPartFrom({ kind: 'skill', name: ' ' })).toBeNull()
    expect(chipPartFrom({ kind: 'command', id: '', label: '/note' })).toBeNull()
    expect(chipPartFrom({ kind: 'command', id: 'note', label: '  ' })).toBeNull()
    expect(chipPartFrom({ kind: 'chip' })).toBeNull()
    expect(chipPartFrom({ kind: 'mention', path: 'a.go' })).toEqual({
      kind: 'mention',
      path: 'a.go',
    })
  })
})
