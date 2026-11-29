import { messageParts } from '../chat/parts'
import type { WireMessage } from '../store/app'
import { firstLine } from '../tools/input'

// TurnMark is one user message on the rail: its row in the drawn list, its
// turn number (1-based, in load order) and a one-line preview.
export interface TurnMark {
  row: number
  turn: number
  preview: string
}

// turnMarks answers one mark per user message the log draws. A turn whose
// prompt is only attachments is named by them.
export function turnMarks(drawn: readonly WireMessage[]): TurnMark[] {
  const marks: TurnMark[] = []
  drawn.forEach((message, row) => {
    if (message.role !== 'user') {
      return
    }
    const parts = messageParts(message)
    const text = parts.flatMap((part) => (part.kind === 'text' ? [part.text] : [])).join(' ')
    const files = parts.flatMap((part) => (part.kind === 'attachment' ? [part.name] : [])).join(', ')
    marks.push({ row, turn: marks.length + 1, preview: firstLine(text !== '' ? text : files, 80) })
  })
  return marks
}
