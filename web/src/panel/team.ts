import type { TeamMember, TeamState, TeamTask } from '../api/wire'

export type TaskState = 'in_progress' | 'in_review' | 'pending' | 'blocked' | 'completed'

export const taskStatusText: Record<TaskState, string> = {
  in_progress: 'In progress',
  in_review: 'In review',
  pending: 'Pending',
  blocked: 'Blocked',
  completed: 'Completed',
}

// maxTeamMessageBytes is the gateway's cap (agentteam.DefaultMaxMessageBytes).
export const maxTeamMessageBytes = 64 * 1024

export function messageBytes(text: string): number {
  return new TextEncoder().encode(text).length
}

export function taskState(task: TeamTask): TaskState {
  switch (task.status) {
    case 'in_progress':
    case 'in_review':
    case 'completed':
      return task.status
    default:
      return task.ready ? 'pending' : 'blocked'
  }
}

// tasksFor answers the board the session leads, in DSH's order: in
// progress, in review and pending in source order, then the completed ones
// latest first (a task carries no completion time, so source order stands
// in for it). A deleted task is gone.
export function tasksFor(team: TeamState, sessionId: string): TeamTask[] {
  const own = team.tasks.filter((task) => task.session_id === sessionId && task.status !== 'deleted')
  const open = (status: string) => own.filter((task) => task.status === status)
  const pending = own.filter((task) => !['in_progress', 'in_review', 'completed'].includes(task.status))
  return [...open('in_progress'), ...open('in_review'), ...pending, ...open('completed').reverse()]
}

// teammatesFor answers the members working for the session. The Lead is
// the session itself.
export function teammatesFor(team: TeamState, sessionId: string): TeamMember[] {
  return team.members.filter((member) => member.role !== 'lead' && member.parent_session_id === sessionId)
}

export function teamProgress(tasks: readonly TeamTask[]): string {
  const done = tasks.filter((task) => task.status === 'completed').length
  const active = tasks.filter((task) => task.status === 'in_progress' || task.status === 'in_review').length
  const pending = tasks.length - done - active
  return [
    ...(done > 0 ? [`${done} done`] : []),
    ...(active > 0 ? [`${active} active`] : []),
    ...(pending > 0 ? [`${pending} pending`] : []),
  ].join(' · ')
}

// teammateStatusText is a member's status in words, as the agent viewer's
// header shows it. A status a later gateway adds reads as it is.
export function teammateStatusText(status: string): string {
  switch (status) {
    case 'running':
      return 'Running'
    case 'provisioning':
      return 'Provisioning'
    case 'failed':
      return 'Failed'
    case 'inactive':
      return 'Inactive'
  }
  return status === '' ? 'Unknown' : status
}
