import type { Job } from './api'
import { elapsedText } from './runs'
import type { JobsView } from './useJobs'

// outputPollMs is how often an open running job reads its output. The
// list's own poll is the panel's (useJobs).
export const outputPollMs = 1000

export type JobState = 'running' | 'done' | 'warning'

export function jobState(job: Job): JobState {
  if (!job.done) {
    return 'running'
  }
  return job.exit_code === 0 ? 'done' : 'warning'
}

export function jobStatusText(job: Job): string {
  if (!job.done) {
    return 'Running'
  }
  return job.exit_code === 0 ? 'Done' : `Exited ${job.exit_code}`
}

// jobLabel is the job's description, or its command's first line.
export function jobLabel(job: Job): string {
  return job.description !== '' ? job.description : (job.command.split('\n')[0] ?? job.command)
}

export function orderJobs(jobs: readonly Job[]): Job[] {
  return [...jobs].sort((left, right) => {
    if (left.done !== right.done) {
      return left.done ? 1 : -1
    }
    if (!left.done) {
      return right.started_at - left.started_at
    }
    return right.finished_at - left.finished_at || right.started_at - left.started_at
  })
}

// jobElapsed is how long the job has run, or ran. The gateway's completion
// time has whole-second resolution, so a job can read as finished before it
// started: a duration never goes backwards (Task 8 carry).
export function jobElapsed(job: Job, now: number): string {
  const start = job.started_at * 1000
  const end = job.done && job.finished_at > 0 ? job.finished_at * 1000 : now
  return elapsedText(Math.max(0, end - start))
}

export function jobProgress(jobs: readonly Job[]): string {
  const running = jobs.filter((job) => !job.done).length
  const done = jobs.length - running
  return [...(running > 0 ? [`${running} running`] : []), ...(done > 0 ? [`${done} done`] : [])].join(' · ')
}

// jobsEmpty reports a section with nothing to show: no answer yet, a list
// with no job, or a list this Crush cannot read at all -- jobs that run in a
// server process are not this panel's to show, so the section stays away
// (Ruling R12).
export function jobsEmpty(jobs: JobsView): boolean {
  return jobs.list === null || !jobs.list.available || jobs.list.jobs.length === 0
}
