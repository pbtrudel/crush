import { describe, expect, it } from 'vitest'

import type { Job } from './api'
import { jobElapsed, jobLabel, jobProgress, jobsEmpty, jobState, jobStatusText, orderJobs } from './jobs'

function job(id: string, overrides: Partial<Job> = {}): Job {
  return { id, command: `cmd ${id}`, description: '', session_id: 's1', started_at: 100, finished_at: 0, done: false, exit_code: 0, ...overrides }
}

describe('the job model', () => {
  it('orders running jobs by newest start, then finished ones by newest finish', () => {
    const ordered = orderJobs([
      job('a', { started_at: 100, done: true, finished_at: 150 }),
      job('b', { started_at: 120 }),
      job('c', { started_at: 130 }),
      job('d', { started_at: 90, done: true, finished_at: 200 }),
    ])
    expect(ordered.map((entry) => entry.id)).toEqual(['c', 'b', 'd', 'a'])
  })

  it('names the state, the label and the elapsed time', () => {
    expect([jobState(job('a')), jobStatusText(job('a'))]).toEqual(['running', 'Running'])
    expect([jobState(job('a', { done: true })), jobStatusText(job('a', { done: true }))]).toEqual(['done', 'Done'])
    expect(jobStatusText(job('a', { done: true, exit_code: 2 }))).toBe('Exited 2')
    expect(jobState(job('a', { done: true, exit_code: 2 }))).toBe('warning')
    expect(jobLabel(job('a', { command: 'npm run dev\n--watch' }))).toBe('npm run dev')
    expect(jobLabel(job('a', { description: 'dev server' }))).toBe('dev server')
    expect(jobElapsed(job('a', { started_at: 100 }), 165_000)).toBe('1m 05s')
    expect(jobElapsed(job('a', { started_at: 100, done: true, finished_at: 104 }), 999_000)).toBe('4s')
    expect(jobProgress([job('a'), job('b', { done: true })])).toBe('1 running · 1 done')
  })

  it('never lets a duration go backwards', () => {
    // The gateway's completion time is whole seconds, so a job can read as
    // finished before it started (Task 8 carry).
    expect(jobElapsed(job('a', { started_at: 105, done: true, finished_at: 104 }), 0)).toBe('0s')
    expect(jobElapsed(job('a', { started_at: 100, done: true, finished_at: 100 }), 0)).toBe('0s')
  })

  it('calls a section empty until the list says there is a job, or that it is not listed here', () => {
    const view = (list: { available: boolean; jobs: Job[] } | null) => ({ list, failed: false, refresh: () => undefined })
    expect(jobsEmpty(view(null))).toBe(true)
    expect(jobsEmpty(view({ available: true, jobs: [] }))).toBe(true)
    expect(jobsEmpty(view({ available: true, jobs: [job('a')] }))).toBe(false)
    expect(jobsEmpty(view({ available: false, jobs: [] })), 'a list this Crush cannot read is nothing to show (Ruling R12)').toBe(true)
  })
})
