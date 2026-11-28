import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { ToolCallPart } from '../chat/parts'
import {
  arrayField,
  boolField,
  compactInput,
  firstLine,
  numberField,
  parseInput,
  streamingInput,
  streamingInputHead,
  stringField,
  useToolInput,
} from './input'

describe('parseInput', () => {
  it('reads a JSON object and nothing else', () => {
    expect(parseInput('{"command":"ls"}')).toEqual({ command: 'ls' })
    expect(parseInput('')).toBeNull()
    expect(parseInput('[1]')).toBeNull()
    // A call still streaming its input has half a JSON document.
    expect(parseInput('{"command":"l')).toBeNull()
  })

  it('reads typed fields with safe defaults', () => {
    const input = parseInput('{"a":"x","n":2,"b":true,"l":[1]}')
    expect(stringField(input, 'a')).toBe('x')
    expect(stringField(input, 'n')).toBe('')
    expect(numberField(input, 'n')).toBe(2)
    expect(numberField(null, 'n')).toBeNull()
    expect(boolField(input, 'b')).toBe(true)
    expect(arrayField(input, 'l')).toEqual([1])
    expect(arrayField(input, 'a')).toEqual([])
  })
})

describe('firstLine and compactInput', () => {
  it('keeps one trimmed line, clipped', () => {
    expect(firstLine('  go test\n./...')).toBe('go test')
    expect(firstLine('x'.repeat(100), 10)).toBe('xxxxxxxxx…')
  })

  it('drops a trailing carriage return', () => {
    expect(firstLine('go test\r\n./...')).toBe('go test')
  })

  it('never splits a surrogate pair', () => {
    expect(firstLine(`${'a'.repeat(8)}😀b`, 10)).toBe('aaaaaaaa…')
  })

  it('summarises an input by its first string field', () => {
    expect(compactInput({ query: 'parser bug', limit: 3 })).toBe('parser bug')
    expect(compactInput({ limit: 3 })).toBe('{"limit":3}')
    expect(compactInput(null)).toBe('')
  })
})

describe('streamingInput', () => {
  it('reads a string field the model is still writing', () => {
    expect(streamingInput('{"command":"go te')).toEqual({ command: 'go te' })
  })

  it('reads every finished field and the open one', () => {
    expect(streamingInput('{"file_path":"a.go","content":"pack')).toEqual({ file_path: 'a.go', content: 'pack' })
  })

  it('decodes escapes, and stops before half an escape', () => {
    expect(streamingInput('{"command":"echo \\"hi\\"\\n')).toEqual({ command: 'echo "hi"\n' })
    expect(streamingInput('{"command":"a\\u00')).toEqual({ command: 'a' })
  })

  it('skips numbers, booleans, arrays and objects', () => {
    expect(streamingInput('{"limit": 20, "deep": {"x": "y"}, "list": ["a"], "pattern":"Foo')).toEqual({ pattern: 'Foo' })
  })

  it('reads only the head', () => {
    const raw = '{"command":"ls",' + ' '.repeat(streamingInputHead) + '"late":"x"}'
    expect(streamingInput(raw)).toEqual({ command: 'ls' })
  })

  it('answers null for nothing readable', () => {
    expect(streamingInput('')).toBeNull()
    expect(streamingInput('{')).toBeNull()
    expect(streamingInput('not json')).toBeNull()
  })
})

describe('useToolInput', () => {
  // The memo keys on the first 4 KiB: once that stops changing, a delta
  // reuses the parsed head instead of scanning it again. A rescan would
  // answer a new object.
  it('does not rescan once the head stops changing', () => {
    const prefix = '{"file_path":"a.go","content":"'
    const head = prefix + 'x'.repeat(streamingInputHead - prefix.length)
    const call = (input: string): ToolCallPart => ({ id: 'tc-1', name: 'write', input, finished: false })
    const { result, rerender } = renderHook(({ input }: { input: string }) => useToolInput(call(input)), {
      initialProps: { input: head + 'y' },
    })
    const parsed = result.current
    expect(parsed).toEqual({ file_path: 'a.go', content: 'x'.repeat(streamingInputHead - prefix.length) })
    rerender({ input: head + 'y'.repeat(400) })
    expect(result.current).toBe(parsed)
    // A delta inside the head is a new read.
    rerender({ input: `${head.slice(0, -1)}z${'y'.repeat(400)}` })
    expect(result.current).not.toBe(parsed)
  })
})
