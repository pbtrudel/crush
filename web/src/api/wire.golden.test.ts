import { describe, expect, it, vi } from 'vitest'

import golden from '../../../internal/web/testdata/frames.golden.json'
import { parsePart } from '../chat/parts'
import { bootstrapSchema, frameSchema, parseFrame, payloadSchemas } from './wire'

const frames = golden as Record<string, unknown>

describe('the wire contract', () => {
  it('carries at least the M1 frames', () => {
    for (const type of [
      'bootstrap',
      'session_snapshot',
      'session_status',
      'message',
      'file',
      'shell_output',
      'shell_output_done',
      'run_complete',
    ]) {
      expect(frames[type], type).toBeDefined()
    }
  })

  // The key of an entry is its frame type, or "type_variant" when one type
  // has two shapes (a shell chunk and its end), so the schema is looked up by
  // the frame's own type.
  for (const [name, frame] of Object.entries(frames)) {
    it(`parses the ${name} entry`, () => {
      const parsed = frameSchema.parse(frame)
      const schema = payloadSchemas[parsed.type]
      expect(schema, `no schema is registered for ${parsed.type}`).toBeDefined()
      expect(() => schema.parse(parsed.payload)).not.toThrow()
      expect(parseFrame(JSON.stringify(frame)).type).toBe(parsed.type)
    })
  }

  it('rejects a frame type it does not know', () => {
    expect(() => parseFrame(JSON.stringify({ seq: 1, type: 'not_a_frame', payload: {} }))).toThrow(
      /unknown frame type/,
    )
  })

  it('registers the event frames the golden does not carry yet', () => {
    for (const type of ['skills_event', 'host_theme', 'client_session']) {
      const frame = { seq: 1, type, payload: { type: 'created', payload: {} } }
      expect(() => parseFrame(JSON.stringify(frame)), type).not.toThrow()
      expect(payloadSchemas[type], type).toBeDefined()
    }
  })

  it('exposes the session of a web_error frame, which is global', () => {
    const parsed = parseFrame(
      JSON.stringify({ seq: 1, type: 'web_error', payload: { session_id: 's1', code: 'agent_busy', error: 'busy' } }),
    )
    expect(parsed.sessionId).toBeUndefined()
    expect(parsed.payload).toMatchObject({ session_id: 's1', code: 'agent_busy' })
  })

  it('accepts payload fields the golden does not show', () => {
    const done = { seq: 1, type: 'shell_output', payload: { run_id: 'r', session_id: 's1', done: true, exit_code: 0 } }
    expect(() => parseFrame(JSON.stringify(done))).not.toThrow()

    const signin = { seq: 1, type: 'signin', payload: { flow_id: 'f1' } }
    expect(() => parseFrame(JSON.stringify(signin))).not.toThrow()

    const extra = {
      seq: 1,
      type: 'session_status',
      payload: { session_id: 's1', status: 'idle', extra_field: true },
    }
    expect(() => parseFrame(JSON.stringify(extra))).not.toThrow()
  })

  it('drops a malformed agent run without dropping the list', () => {
    // One unreadable run must not cost the tab every run beside it: the list
    // is read row by row, in the bootstrap and in the live frame.
    const good = { session_id: 'a1$$tc-1', parent_session_id: 's1', kind: 'subagent' }
    const runs = [good, 'not a run', { session_id: 42 }]
    // Every field the schema pins is read, an absent one as ''.
    const kept = {
      id: '',
      session_id: 'a1$$tc-1',
      parent_session_id: 's1',
      kind: 'subagent',
      name: '',
      status: '',
      started_at: '',
      finished_at: '',
    }
    const bootstrap = structuredClone(frames.bootstrap) as { payload: Record<string, unknown> }
    bootstrap.payload.agent_runs = runs
    const parsedBootstrap = parseFrame(JSON.stringify(bootstrap))
    expect((parsedBootstrap.payload as { agent_runs: unknown[] }).agent_runs).toEqual([kept])

    const frame = { seq: 1, type: 'agent_runs', payload: runs }
    const parsed = parseFrame(JSON.stringify(frame))
    expect(parsed.payload).toEqual([kept])
  })

  it('rejects a payload the schema cannot type', () => {
    expect(() =>
      parseFrame(JSON.stringify({ seq: 1, type: 'session_status', payload: { session_id: 's1', status: 'napping' } })),
    ).toThrow()
  })

  // Every part of a type the chat draws must parse: a renamed Go field
  // would otherwise drop the part silently instead of failing here.
  it('parses every part the golden messages carry', () => {
    const drawn = new Set(['text', 'reasoning', 'tool_call', 'tool_result', 'finish'])
    const snapshot = frames.session_snapshot as { payload: { messages: { parts: { type: string; data: unknown }[] }[] } }
    const live = frames.message as { payload: { payload: { parts: { type: string; data: unknown }[] } } }
    const parts = [...snapshot.payload.messages.flatMap((entry) => entry.parts), ...live.payload.payload.parts]
    expect(parts.some((part) => part.type === 'tool_result')).toBe(true)
    for (const part of parts) {
      if (drawn.has(part.type)) {
        expect(parsePart(part.type, part.data), part.type).not.toBeNull()
      }
    }
  })
})

describe('interaction schemas', () => {
  it('reads a subagent request with its top-level session', () => {
    const frame = parseFrame(
      JSON.stringify({
        seq: 1,
        type: 'permission_request',
        payload: {
          type: 'created',
          payload: { id: 'p1', session_id: 'm$$c', tool_name: 'bash', params: { command: 'ls' }, root_session_id: 's1' },
        },
      }),
    )
    const request = (frame.payload as { payload: Record<string, unknown> }).payload
    expect(request).toMatchObject({ id: 'p1', session_id: 'm$$c', root_session_id: 's1', danger: '', description: '' })
  })

  it('reads an unknown question type as free text', () => {
    const frame = parseFrame(
      JSON.stringify({
        seq: 1,
        type: 'question_batch_request',
        payload: { type: 'created', payload: { id: 'q', session_id: 's1', questions: [{ id: 'a', type: 'slider', question: 'How much?' }] } },
      }),
    )
    const batch = (frame.payload as { payload: { questions: { type: string; choices: unknown[] }[] } }).payload
    expect(batch.questions[0]).toMatchObject({ type: 'free_text', choices: [] })
  })

  it('drops one unreadable request instead of the whole bootstrap, and says so without its content', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const golden = structuredClone(frames.bootstrap) as { payload: Record<string, unknown> }
      golden.payload.permissions = [{ id: 'p1', session_id: 's1', tool_name: 'bash' }, { nope: true }]
      golden.payload.secure_prompts = [{ source: 'ssh', id: 'x', kind: 'password', title: 'SSH', message: 'pw' }]
      const parsed = bootstrapSchema.parse(golden.payload)
      expect(parsed.permissions.map((entry) => entry.id)).toEqual(['p1'])
      expect(parsed.questions).toEqual([])
      expect(parsed.secure_prompts[0]).toMatchObject({ details: [], retry: '' })
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn).toHaveBeenCalledWith('web: dropping a row the client cannot read')
      expect(JSON.stringify(warn.mock.calls)).not.toContain('nope')
    } finally {
      warn.mockRestore()
    }
  })
})
