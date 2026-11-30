import { describe, expect, it } from 'vitest'

import { teamStateSchema } from '../api/wire'
import { maxTeamMessageBytes, messageBytes, taskState, tasksFor, teammatesFor, teamProgress } from './team'

const team = teamStateSchema.parse({
  team_id: 't',
  members: [
    { id: 'lead', name: 'lead', role: 'lead', session_id: 's1' },
    { id: 'm1', name: 'alice', role: 'teammate', parent_session_id: 's1', status: 'running' },
    { id: 'm2', name: 'bob', role: 'teammate', parent_session_id: 's2', status: 'running' },
  ],
  tasks: [
    { id: 'k1', revision: 1, subject: 'Map', status: 'completed', session_id: 's1' },
    { id: 'k2', revision: 1, subject: 'Port', status: 'in_progress', owner_name: 'alice', session_id: 's1' },
    { id: 'k3', revision: 1, subject: 'Test', status: 'pending', blocked_by: ['k2'], session_id: 's1' },
    { id: 'k4', revision: 1, subject: 'Review', status: 'in_review', session_id: 's1' },
    { id: 'k5', revision: 1, subject: 'Docs', status: 'pending', ready: true, session_id: 's1' },
    { id: 'k6', revision: 1, subject: 'Ship', status: 'completed', session_id: 's1' },
    { id: 'k7', revision: 1, subject: 'Other', status: 'pending', session_id: 's2' },
    { id: 'k8', revision: 1, subject: 'Gone', status: 'deleted', session_id: 's1' },
  ],
})

describe('the team model', () => {
  it('orders the session’s tasks: in progress, in review, pending, then the latest completed', () => {
    expect(tasksFor(team, 's1').map((task) => task.id)).toEqual(['k2', 'k4', 'k3', 'k5', 'k6', 'k1'])
  })

  it('marks a pending task that is not ready as blocked', () => {
    const [, , blocked, ready] = tasksFor(team, 's1')
    expect(taskState(blocked)).toBe('blocked')
    expect(taskState(ready)).toBe('pending')
  })

  it('lists the session’s teammates only, never the Lead', () => {
    expect(teammatesFor(team, 's1').map((member) => member.name)).toEqual(['alice'])
  })

  it('counts the board', () => {
    expect(teamProgress(tasksFor(team, 's1'))).toBe('2 done · 2 active · 2 pending')
    expect(teamProgress([])).toBe('')
  })

  it('measures a message the way the gateway caps it', () => {
    expect(messageBytes('é')).toBe(2)
    expect(messageBytes('x'.repeat(maxTeamMessageBytes))).toBe(maxTeamMessageBytes)
  })
})
