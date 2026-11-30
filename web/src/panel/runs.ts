import { useEffect, useState } from 'react'

import type { AgentRun } from '../api/wire'
import { maxAgentDepth } from '../tools/views/AgentView'

export type RunState = 'running' | 'done' | 'error'

export interface RunRow {
  run: AgentRun
  depth: number
}

export function runState(run: AgentRun): RunState {
  if (run.status === 'running') {
    return 'running'
  }
  return run.status === 'failed' ? 'error' : 'done'
}

export const runStatusText: Record<RunState, string> = { running: 'Running', done: 'Done', error: 'Failed' }

function timeOf(text: string): number | null {
  const value = Date.parse(text)
  return Number.isNaN(value) ? null : value
}

// order puts running runs first, the most recently started first, then
// the rest, the most recently finished first.
function order(runs: AgentRun[]): AgentRun[] {
  const key = (run: AgentRun) => timeOf(run.finished_at) ?? timeOf(run.started_at) ?? 0
  return [...runs].sort((left, right) => {
    const live = Number(runState(right) === 'running') - Number(runState(left) === 'running')
    return live !== 0 ? live : key(right) - key(left)
  })
}

// subagentRows answers the session's subagent tree, flattened in display
// order: each run followed by its own children, down to the depth the
// chat's agent tree draws. Teammates are the Shared tasks section's.
export function subagentRows(runs: readonly AgentRun[], sessionId: string): RunRow[] {
  const subagents = runs.filter(
    (run) => run.kind !== 'teammate' && run.session_id !== '' && run.session_id !== sessionId,
  )
  const rows: RunRow[] = []
  const seen = new Set<string>()
  const walk = (parent: string, depth: number) => {
    if (depth >= maxAgentDepth) {
      return
    }
    for (const run of order(subagents.filter((entry) => entry.parent_session_id === parent))) {
      if (seen.has(run.session_id)) {
        continue
      }
      seen.add(run.session_id)
      rows.push({ run, depth })
      walk(run.session_id, depth + 1)
    }
  }
  walk(sessionId, 0)
  return rows
}

// elapsedText is a duration in at most two adjacent units.
export function elapsedText(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const seconds = total % 60
  const minutes = Math.floor(total / 60) % 60
  const hours = Math.floor(total / 3600)
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, '0')}m`
  }
  if (minutes > 0) {
    return `${minutes}m ${String(seconds).padStart(2, '0')}s`
  }
  return `${seconds}s`
}

export function runElapsed(run: AgentRun, now: number): string | null {
  const start = timeOf(run.started_at)
  if (start === null) {
    return null
  }
  const end = runState(run) === 'running' ? now : (timeOf(run.finished_at) ?? now)
  return elapsedText(end - start)
}

// callOf splits a subagent's session id into the message and the call
// that started it (childSessionId in tools/views/AgentView.tsx). A
// teammate's or a dispatched session's id has no call.
export function callOf(sessionId: string): { messageId: string; callId: string } | null {
  const at = sessionId.indexOf('$$')
  if (at <= 0 || at + 2 >= sessionId.length) {
    return null
  }
  return { messageId: sessionId.slice(0, at), callId: sessionId.slice(at + 2) }
}

export function runProgress(rows: readonly RunRow[]): string {
  const counts = { running: 0, done: 0, error: 0 }
  for (const row of rows) {
    counts[runState(row.run)] += 1
  }
  return [
    ...(counts.running > 0 ? [`${counts.running} running`] : []),
    ...(counts.done > 0 ? [`${counts.done} done`] : []),
    ...(counts.error > 0 ? [`${counts.error} failed`] : []),
  ].join(' · ')
}

// useNow is the clock a live row reads its elapsed time from. It only
// ticks while something runs; the interval belongs to the effect, so a
// StrictMode remount starts a fresh one.
export function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!ticking) {
      return
    }
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [ticking])
  return now
}
