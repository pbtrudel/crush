import { describe, expect, it } from 'vitest'

import type { WireMessage } from '../store/app'
import { textDraft } from './draft'
import { createRecall, createRecallSelector, lastUserPrompt, maxRecall, recallList } from './recall'

function user(id: string, text: string): WireMessage {
  return { id, role: 'user', session_id: 's1', parts: [{ type: 'text', data: { text } }], created_at: 1, updated_at: 1 }
}

function assistant(id: string, text: string): WireMessage {
  return { ...user(id, text), role: 'assistant' }
}

describe('recallList', () => {
  it('lists the user prompts newest first, a repeated prompt once in a row', () => {
    const list = recallList([user('u1', 'first'), user('u2', 'second'), user('u3', 'second'), user('u4', 'third')])
    expect(list).toEqual(['third', 'second', 'first'])
  })

  it('skips assistant messages and blank prompts, and caps the list', () => {
    const many = Array.from({ length: maxRecall + 5 }, (_, i) => user(`u${i}`, `prompt ${i}`))
    const reply: WireMessage = { ...user('a1', 'not mine'), role: 'assistant' }
    expect(recallList([...many, reply, user('u-blank', '  ')])).toHaveLength(maxRecall)
  })
})

describe('lastUserPrompt', () => {
  it('answers the newest user prompt with its id, skipping blank ones', () => {
    const list = [user('u1', 'first'), assistant('a1', 'reply'), user('u2', 'second'), user('u3', '  ')]
    expect(lastUserPrompt(list)).toEqual({ id: 'u2', text: 'second' })
  })

  it('answers null when the log holds no prompt', () => {
    expect(lastUserPrompt([])).toBeNull()
    expect(lastUserPrompt([assistant('a1', 'a reply')])).toBeNull()
  })
})

describe('createRecall', () => {
  it('walks back through the list and forward to the stashed draft', () => {
    const recall = createRecall(() => ['third', 'second'])
    const mine = textDraft('half written')
    expect(recall.older(mine)).toEqual(textDraft('third'))
    expect(recall.older(textDraft('third'))).toEqual(textDraft('second'))
    expect(recall.older(textDraft('second'))).toBeNull()
    expect(recall.newer()).toEqual(textDraft('third'))
    expect(recall.newer()).toEqual(mine)
    expect(recall.newer()).toBeNull()
  })

  it('starts over after a reset', () => {
    const recall = createRecall(() => ['only'])
    recall.older(textDraft(''))
    recall.reset()
    expect(recall.newer()).toBeNull()
    expect(recall.older(textDraft('x'))).toEqual(textDraft('only'))
  })
})

describe('createRecallSelector', () => {
  it('keeps the list identity while only an assistant reply streams', () => {
    const select = createRecallSelector()
    const messages = [user('u1', 'first'), assistant('a1', 'par')]
    const list = select(messages)
    expect(list).toEqual(['first'])
    expect(select(messages)).toBe(list)
    // A streamed delta replaces the assistant message and appends a token,
    // leaving every user message as it was.
    const streamed = [
      messages[0],
      { ...messages[1], parts: [{ type: 'text', data: { text: 'partial reply' } }] },
    ]
    expect(select(streamed)).toBe(list)
    // A new prompt is a new list.
    const sent = [...streamed, user('u2', 'second')]
    expect(select(sent)).toEqual(['second', 'first'])
    expect(select(sent)).not.toBe(list)
  })

  it('answers one empty list before a session opens', () => {
    const select = createRecallSelector()
    expect(select(undefined)).toEqual([])
    expect(select(undefined)).toBe(select(undefined))
    expect(select([])).toBe(select(undefined))
  })
})

describe('createRecall stashes', () => {
  it('drops only a stash that is the draft the send delivered', () => {
    const recall = createRecall(() => ['third'])
    recall.older(textDraft('mine'))
    expect(recall.dropStash(textDraft('other'))).toBe(false)
    expect(recall.newer()).toEqual(textDraft('mine'))
    recall.older(textDraft('mine'))
    expect(recall.dropStash(textDraft('mine'))).toBe(true)
    expect(recall.newer()).toEqual(textDraft(''))
  })

  it('takes a stashed draft that differs from the delivered one', () => {
    const recall = createRecall(() => ['third'])
    recall.older(textDraft('long draft'))
    expect(recall.takeStash(textDraft('third'))).toEqual(textDraft('long draft'))
  })

  it('takes nothing when the stash is empty or is the delivered draft', () => {
    const empty = createRecall(() => ['third'])
    expect(empty.takeStash(textDraft('third'))).toBeNull()
    const delivered = createRecall(() => ['third'])
    delivered.older(textDraft('third'))
    expect(delivered.takeStash(textDraft('third'))).toBeNull()
  })
})

describe('createRecall walking', () => {
  it('reports an active walk until it steps back to the draft or resets', () => {
    const recall = createRecall(() => ['only'])
    expect(recall.walking()).toBe(false)
    recall.older(textDraft('mine'))
    expect(recall.walking()).toBe(true)
    expect(recall.newer()).toEqual(textDraft('mine'))
    expect(recall.walking()).toBe(false)
    recall.older(textDraft('mine'))
    recall.reset()
    expect(recall.walking()).toBe(false)
  })
})
