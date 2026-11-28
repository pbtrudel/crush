// Adapted from DeepSeek Harness
// packages/client/ui-input-trigger/src/core/detect.ts at
// 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT, see
// web/THIRD_PARTY_NOTICES.md). Changed: the @ scan is a plain
// backward scan instead of the file-reference grammar (no quoted
// tokens); / is live only at the start of the draft, so the URL
// carve-outs are gone; the guard tiers are gone; a chip's placeholder
// ends a scan like a blank.
import type { TriggerHit } from './types'

// chipChar stands for one chip in the editor's text projection.
export const chipChar = '\uFFFC'

const wordChar = /[\p{L}\p{N}_]/u
const blank = /\s/u

// atBoundary is the word-boundary rule for @: it opens at the start, after
// a blank, or after punctuation, and never inside a word, so an e-mail
// address stays text.
function atBoundary(text: string, index: number): boolean {
  if (index === 0) {
    return true
  }
  const previous = text.charAt(index - 1)
  return blank.test(previous) || !wordChar.test(previous)
}

// detectTrigger scans back from the caret to the first blank or chip. An @
// that passes the boundary opens a mention; a / with nothing but blanks
// before it opens the command menu. A / that is not leading is part of the
// query (a path inside an @ mention), so the scan goes on past it.
export function detectTrigger(text: string, caret: number): TriggerHit | null {
  for (let i = caret - 1; i >= 0; i -= 1) {
    const ch = text.charAt(i)
    if (blank.test(ch) || ch === chipChar) {
      return null
    }
    if (ch === '@' && atBoundary(text, i)) {
      return { trigger: '@', query: text.slice(i + 1, caret), start: i, end: caret }
    }
    if (ch === '/' && text.slice(0, i).trim() === '') {
      return { trigger: '/', query: text.slice(i + 1, caret), start: i, end: caret }
    }
  }
  return null
}
