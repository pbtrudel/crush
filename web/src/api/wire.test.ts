import { afterEach, describe, expect, it, vi } from 'vitest'

import golden from '../../../internal/web/testdata/frames.golden.json'
import { agentRunSchema, bootstrapSchema, modelInfoSchema, parseFrame, teamStateSchema } from './wire'

afterEach(() => vi.restoreAllMocks())

describe('teamStateSchema', () => {
  it('reads the golden board with every field the panel shows', () => {
    const team = teamStateSchema.parse(golden.team_state.payload)
    expect(team.team_id).toBe('team-1')
    expect(team.members[0]).toMatchObject({ name: 'alice', role: 'teammate', parent_session_id: 's1', status: 'running' })
    expect(team.tasks[0]).toMatchObject({
      id: 'task-1',
      subject: 'Port the parser',
      status: 'in_progress',
      owner_name: 'alice',
      blocked_by: [],
      ready: false,
      session_id: 's1',
    })
  })

  it('drops a row it cannot read and keeps its neighbours', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const team = teamStateSchema.parse({
      team_id: 't',
      members: [{ id: 'm1', name: 'alice' }, { name: 42 }],
      tasks: [{ id: 'x' }, { id: 't1', revision: 1, subject: 'Ship', status: 'pending' }],
    })
    expect(team.members.map((member) => member.name)).toEqual(['alice'])
    expect(team.tasks.map((task) => task.id)).toEqual(['t1'])
    expect(team.tasks[0]).toMatchObject({ description: '', owner_name: '', blocked_by: [], ready: false })
  })

  it('reads an empty board from a gateway that sent none', () => {
    expect(teamStateSchema.parse({})).toMatchObject({ team_id: '', members: [], tasks: [] })
  })
})

describe('agentRunSchema', () => {
  it('keeps the fields the Subagents section shows', () => {
    const run = agentRunSchema.parse(golden.agent_runs.payload[0])
    expect(run).toMatchObject({
      id: 'sub-1',
      kind: 'subagent',
      name: 'Map the parser',
      session_id: 'sub-1',
      parent_session_id: 's1',
      status: 'running',
      started_at: '2026-11-22T12:00:00Z',
      finished_at: '',
    })
  })
})

describe('the bootstrap and the team frame', () => {
  it('parse a team and a bootstrap without one', () => {
    const frame = parseFrame(JSON.stringify(golden.team_state))
    expect((frame.payload as { tasks: unknown[] }).tasks).toHaveLength(1)
    const bootstrap = bootstrapSchema.parse({ ...golden.bootstrap.payload, team: undefined })
    expect(bootstrap.team).toBeUndefined()
  })
})

describe('modelInfoSchema', () => {
  // Settings > Models and providers shows the small model beside the main
  // one, and the gateway sends it with omitempty (internal/web/model.go).
  it('keeps the small model when the gateway sends one', () => {
    const info = modelInfoSchema.parse({
      id: 'm',
      name: 'M',
      provider: 'p',
      context_window: 1,
      agent_ready: true,
      small: { id: 's', provider: 'p2' },
    })
    expect(info.small).toEqual({ id: 's', provider: 'p2' })
    expect(
      modelInfoSchema.parse({ id: 'm', name: 'M', provider: 'p', context_window: 1, agent_ready: true }).small,
    ).toBeUndefined()
  })
})

