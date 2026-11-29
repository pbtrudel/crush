import { describe, expect, it } from 'vitest'

import {
  chipPartFrom,
  draftMentions,
  draftSkills,
  draftText,
  isDraftEmpty,
  leadingCommand,
  normalizeDraft,
  remainderAfter,
  sanitizeText,
  shellCommandOf,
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

  it('reads a ! draft as its shell command', () => {
    expect(shellCommandOf({ parts: [{ kind: 'text', text: '  !go test ./... ' }] })).toBe('go test ./...')
    expect(
      shellCommandOf({ parts: [{ kind: 'text', text: '!ls ' }, { kind: 'skill', name: 'go-tests' }] }),
    ).toBe('ls')
    expect(shellCommandOf({ parts: [{ kind: 'text', text: '!' }] })).toBe('')
    expect(shellCommandOf({ parts: [{ kind: 'text', text: '  !  ' }] })).toBe('')
    expect(shellCommandOf({ parts: [{ kind: 'text', text: 'run !ls' }] })).toBeNull()
    expect(shellCommandOf({ parts: [{ kind: 'mention', path: 'a.go' }, { kind: 'text', text: ' !ls' }] })).toBeNull()
    expect(shellCommandOf({ parts: [] })).toBeNull()
  })

  // Ruling M5: a mention in a ! command is the file's path, never the @
  // label the editor showed, and the path reaches the shell as one word.
  // POSIX single quotes keep a space, a $ and the like literal; the one
  // character they cannot hold, the quote, leaves the quoted run and
  // rejoins it as \'.
  it('writes a mention into a ! command as a single-quoted shell word', () => {
    expect(
      shellCommandOf({ parts: [{ kind: 'text', text: '!cat ' }, { kind: 'mention', path: 'internal/a b.go' }] }),
    ).toBe("cat 'internal/a b.go'")
    expect(
      shellCommandOf({ parts: [{ kind: 'text', text: '!cat ' }, { kind: 'mention', path: "it's.go" }] }),
    ).toBe("cat 'it'\\''s.go'")
    expect(
      shellCommandOf({ parts: [{ kind: 'text', text: '!echo ' }, { kind: 'mention', path: '$HOME/notes.md' }] }),
    ).toBe("echo '$HOME/notes.md'")
    expect(
      shellCommandOf({
        parts: [
          { kind: 'text', text: '!wc -l ' },
          { kind: 'mention', path: 'internal/a b.go' },
          { kind: 'text', text: ' ' },
          { kind: 'mention', path: "it's.go" },
        ],
      }),
    ).toBe("wc -l 'internal/a b.go' 'it'\\''s.go'")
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

describe('remainderAfter', () => {
  const sent = normalizeDraft([{ kind: 'text', text: 'Fix ' }, { kind: 'mention', path: 'a.go' }])

  it('keeps the text typed after the sent draft', () => {
    expect(remainderAfter(textDraft('A B'), textDraft('A'))).toEqual(textDraft(' B'))
    expect(
      remainderAfter(
        normalizeDraft([{ kind: 'text', text: 'Fix ' }, { kind: 'mention', path: 'a.go' }, { kind: 'text', text: ' now' }]),
        sent,
      ),
    ).toEqual(textDraft(' now'))
  })

  it('answers an unchanged draft with nothing', () => {
    expect(remainderAfter(textDraft('A'), textDraft('A'))).toEqual({ parts: [] })
    expect(remainderAfter(sent, sent)).toEqual({ parts: [] })
  })

  it('takes the whole draft when it does not start with the sent one', () => {
    expect(remainderAfter(textDraft('edited'), textDraft('A'))).toEqual(textDraft('edited'))
    expect(remainderAfter(textDraft('A'), textDraft('A longer'))).toEqual(textDraft('A'))
    expect(
      remainderAfter(
        normalizeDraft([{ kind: 'text', text: 'Fix now ' }, { kind: 'mention', path: 'a.go' }]),
        sent,
      ),
    ).toEqual(normalizeDraft([{ kind: 'text', text: 'Fix now ' }, { kind: 'mention', path: 'a.go' }]))
  })
})
