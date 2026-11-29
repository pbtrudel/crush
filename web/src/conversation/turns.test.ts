import { describe, expect, it } from 'vitest'

import type { WireMessage } from '../store/app'
import { turnMarks } from './turns'

function entry(id: string, role: string, text: string): WireMessage {
  return { id, role, session_id: 's1', parts: [{ type: 'text', data: { text } }], created_at: 1, updated_at: 1 }
}

describe('turnMarks', () => {
  it('marks each user message with its row and a one-line preview', () => {
    const drawn = [
      entry('u1', 'user', 'Port the parser\nand its tests'),
      entry('a1', 'assistant', 'Done.'),
      entry('u2', 'user', 'Now the lexer'),
    ]
    expect(turnMarks(drawn)).toEqual([
      { row: 0, turn: 1, preview: 'Port the parser' },
      { row: 2, turn: 2, preview: 'Now the lexer' },
    ])
  })

  it('names a turn with no text by its attachments', () => {
    const drawn: WireMessage[] = [
      { id: 'u1', role: 'user', session_id: 's1', parts: [{ type: 'binary', data: { Path: '/tmp/a.png', MIMEType: 'image/png' } }], created_at: 1, updated_at: 1 },
    ]
    expect(turnMarks(drawn)[0].preview).toBe('a.png')
  })
})
