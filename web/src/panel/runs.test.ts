import { describe, expect, it } from 'vitest'

import type { AgentRun } from '../api/wire'
import { callOf, elapsedText, runElapsed, runProgress, runState, subagentRows } from './runs'

function run(id: string, parent: string, status: string, started: string, finished = '', kind = 'subagent'): AgentRun {
  return {
    id,
    kind,
    name: id,
    session_id: id,
    parent_session_id: parent,
    status,
    started_at: started,
    finished_at: finished,
  }
}

describe('subagentRows', () => {
  it('lists the session’s subagents, running first, newest first, children under their parent', () => {
    const rows = subagentRows(
      [
        run('a', 's1', 'done', '2026-11-29T10:00:00Z', '2026-11-29T10:05:00Z'),
        run('b', 's1', 'running', '2026-11-29T10:01:00Z'),
        run('c', 's1', 'running', '2026-11-29T10:02:00Z'),
        run('b1', 'b', 'running', '2026-11-29T10:03:00Z'),
        run('x', 's2', 'running', '2026-11-29T10:00:00Z'),
        run('t', 's1', 'running', '2026-11-29T10:00:00Z', '', 'teammate'),
      ],
      's1',
    )
    expect(rows.map((row) => [row.run.id, row.depth])).toEqual([
      ['c', 0],
      ['b', 0],
      ['b1', 1],
      ['a', 0],
    ])
  })

  it('stops two levels below the top, as the chat does', () => {
    const rows = subagentRows(
      [
        run('a', 's1', 'running', '2026-11-29T10:00:00Z'),
        run('b', 'a', 'running', '2026-11-29T10:00:00Z'),
        run('c', 'b', 'running', '2026-11-29T10:00:00Z'),
        run('d', 'c', 'running', '2026-11-29T10:00:00Z'),
      ],
      's1',
    )
    expect(rows.map((row) => row.run.id)).toEqual(['a', 'b', 'c'])
  })

  it('never loops on a run that names itself as its parent', () => {
    expect(
      subagentRows([run('a', 's1', 'running', ''), run('s1', 's1', 'running', '')], 's1').map((row) => row.run.id),
    ).toEqual(['a'])
  })
})

describe('the run facts', () => {
  it('reads the state, the elapsed time and the progress', () => {
    expect(runState(run('a', 's1', 'running', ''))).toBe('running')
    expect(runState(run('a', 's1', 'done', ''))).toBe('done')
    expect(runState(run('a', 's1', 'failed', ''))).toBe('error')
    expect(elapsedText(9_400)).toBe('9s')
    expect(elapsedText(184_000)).toBe('3m 04s')
    expect(elapsedText(3_900_000)).toBe('1h 05m')
    const now = Date.parse('2026-11-29T10:00:30Z')
    expect(runElapsed(run('a', 's1', 'running', '2026-11-29T10:00:00Z'), now)).toBe('30s')
    expect(runElapsed(run('a', 's1', 'done', '2026-11-29T10:00:00Z', '2026-11-29T10:00:05Z'), now)).toBe('5s')
    expect(runElapsed(run('a', 's1', 'running', 'garbage'), now)).toBeNull()
    expect(
      runProgress([
        { run: run('a', 's1', 'running', ''), depth: 0 },
        { run: run('b', 's1', 'done', ''), depth: 0 },
        { run: run('c', 's1', 'done', ''), depth: 1 },
      ]),
    ).toBe('1 running · 2 done')
  })

  it('finds the call a direct subagent came from', () => {
    expect(callOf('m2$$tc-1')).toEqual({ messageId: 'm2', callId: 'tc-1' })
    expect(callOf('team-m-1')).toBeNull()
    expect(callOf('$$tc')).toBeNull()
  })
})
