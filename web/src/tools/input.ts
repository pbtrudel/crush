import { useMemo } from 'react'

import type { ToolCallPart } from '../chat/parts'

// ToolInput is a tool call's arguments. They arrive as a JSON string, and
// a call that is still streaming carries half of one, so every reader
// tolerates null and missing fields.
export type ToolInput = Record<string, unknown>

export function parseInput(raw: string): ToolInput | null {
  if (raw.trim() === '') {
    return null
  }
  try {
    const value: unknown = JSON.parse(raw)
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as ToolInput) : null
  } catch {
    return null
  }
}

export function stringField(input: ToolInput | null, key: string): string {
  const value = input?.[key]
  return typeof value === 'string' ? value : ''
}

export function numberField(input: ToolInput | null, key: string): number | null {
  const value = input?.[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function boolField(input: ToolInput | null, key: string): boolean {
  return input?.[key] === true
}

export function arrayField(input: ToolInput | null, key: string): unknown[] {
  const value = input?.[key]
  return Array.isArray(value) ? value : []
}

// clipLine cuts a line to max columns, ellipsis included. It never keeps
// half a surrogate pair: that half renders as a replacement glyph.
export function clipLine(line: string, max: number): string {
  if (line.length <= max) {
    return line
  }
  let end = max - 1
  const last = line.charCodeAt(end - 1)
  if (last >= 0xd800 && last <= 0xdbff) {
    end -= 1
  }
  return `${line.slice(0, end)}…`
}

export function firstLine(value: string, max = 80): string {
  // The line break of a CRLF pair stays on the first line after the split,
  // and a summary never shows it.
  const line = (value.trim().split('\n')[0] ?? '').replace(/\r$/, '')
  return clipLine(line, max)
}

// compactInput is the summary of a call no view knows: its first string
// argument, or the arguments as one line of JSON.
export function compactInput(input: ToolInput | null): string {
  if (input === null) {
    return ''
  }
  for (const value of Object.values(input)) {
    if (typeof value === 'string' && value !== '') {
      return firstLine(value)
    }
  }
  return firstLine(JSON.stringify(input))
}

// streamingInputHead is how much of an unfinished call's input the row
// reads. The fields a summary shows (command, file_path, pattern, url)
// come first in every tool's schema, and a cap keeps a long write's
// content from being rescanned on every delta.
export const streamingInputHead = 4096

// streamingInput reads the top-level string fields of a JSON object that
// may still be arriving: every finished string, and the one being
// written, cut where the input ends. Non-string values are skipped. It
// never throws and reads only the first streamingInputHead characters.
export function streamingInput(raw: string): ToolInput | null {
  const text = raw.slice(0, streamingInputHead)
  let i = skipSpace(text, 0)
  if (text[i] !== '{') {
    return null
  }
  const out: ToolInput = {}
  i += 1
  while (i < text.length) {
    i = skipSpace(text, i)
    if (text[i] === ',') {
      i += 1
      continue
    }
    if (text[i] !== '"') {
      break
    }
    const key = readString(text, i)
    if (!key.closed) {
      break
    }
    i = skipSpace(text, key.end)
    if (text[i] !== ':') {
      break
    }
    i = skipSpace(text, i + 1)
    if (text[i] === '"') {
      const value = readString(text, i)
      out[key.value] = value.value
      if (!value.closed) {
        break
      }
      i = value.end
      continue
    }
    const end = skipValue(text, i)
    if (end < 0) {
      break
    }
    i = end
  }
  return Object.keys(out).length === 0 ? null : out
}

function skipSpace(text: string, i: number): number {
  while (i < text.length && /\s/.test(text[i])) {
    i += 1
  }
  return i
}

const escapes: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }

// readString decodes the JSON string that opens at i. An unterminated
// string answers what arrived, cut before a half-written escape.
function readString(text: string, i: number): { value: string; end: number; closed: boolean } {
  let value = ''
  let j = i + 1
  while (j < text.length) {
    const ch = text[j]
    if (ch === '"') {
      return { value, end: j + 1, closed: true }
    }
    if (ch !== '\\') {
      value += ch
      j += 1
      continue
    }
    const next = text[j + 1]
    if (next === undefined) {
      break
    }
    if (next === 'u') {
      const hex = text.slice(j + 2, j + 6)
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
        break
      }
      value += String.fromCharCode(Number.parseInt(hex, 16))
      j += 6
      continue
    }
    value += escapes[next] ?? next
    j += 2
  }
  return { value, end: j, closed: false }
}

// skipValue steps over a number, literal, array or object, answering the
// index after it, or -1 when it has not finished arriving.
function skipValue(text: string, i: number): number {
  let depth = 0
  let j = i
  while (j < text.length) {
    const ch = text[j]
    if (ch === '"') {
      const s = readString(text, j)
      if (!s.closed) {
        return -1
      }
      j = s.end
      continue
    }
    if (ch === '{' || ch === '[') {
      depth += 1
    } else if (ch === '}' || ch === ']') {
      if (depth === 0) {
        return j
      }
      depth -= 1
      if (depth === 0) {
        return j + 1
      }
    } else if (ch === ',' && depth === 0) {
      return j
    }
    j += 1
  }
  return -1
}

// useToolInput is a row's parsed input. A finished call parses once; an
// unfinished one reads its head with streamingInput, and the memo keys on
// that head, so a delta past the first 4 KiB costs one slice and no scan.
export function useToolInput(call: ToolCallPart): ToolInput | null {
  const key = call.finished ? call.input : call.input.slice(0, streamingInputHead)
  return useMemo(() => (call.finished ? parseInput(key) : streamingInput(key)), [call.finished, key])
}
