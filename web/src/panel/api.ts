import { z } from 'zod'

import { HttpError, type ApiClient } from '../api/http'
import { rowsOf } from '../api/wire'

// jobSchema is one background job as GET /api/sessions/{sid}/jobs lists it
// (internal/web/jobs.go). Times are Unix seconds; finished_at is 0 while the
// job runs. The gateway's completion time has whole-second resolution, so a
// duration is max(0, finished_at - started_at): a consumer never shows a
// negative one.
const jobSchema = z
  .object({
    id: z.string(),
    command: z.string(),
    // The command's own one-line description, absent on the wire when empty.
    description: z.string().optional().default(''),
    session_id: z.string(),
    started_at: z.number(),
    finished_at: z.number().optional().default(0),
    done: z.boolean(),
    exit_code: z.number().optional().default(0),
  })
  .passthrough()
export type Job = z.infer<typeof jobSchema>

const jobListSchema = z.object({ available: z.boolean(), jobs: rowsOf(jobSchema) }).passthrough()
export type JobList = z.infer<typeof jobListSchema>

const jobOutputSchema = z
  .object({ output: z.string(), truncated: z.boolean(), done: z.boolean() })
  .passthrough()
export type JobOutput = z.infer<typeof jobOutputSchema>

export interface PanelApi {
  listJobs(sessionId: string, signal?: AbortSignal): Promise<JobList>
  jobOutput(sessionId: string, jobId: string, signal?: AbortSignal): Promise<JobOutput>
  // killJob answers 'stopping' when the job was signalled but had not
  // exited when the gateway stopped waiting; it has left the list either
  // way.
  killJob(sessionId: string, jobId: string): Promise<'stopped' | 'stopping'>
  // The team actions take the caller's signal: a form that goes while its
  // request is in flight aborts it, so nothing resolves into a keyboard that
  // has moved on (Ruling R8's neighbour, Task 8 fix round 1).
  messageTeammate(sessionId: string, member: string, text: string, signal?: AbortSignal): Promise<void>
  interruptTeammate(sessionId: string, member: string, signal?: AbortSignal): Promise<void>
}

// panelRequestMs bounds every panel request: a poll that hangs must not
// hold the next one back for long.
export const panelRequestMs = 30_000

export function isUnknownJob(cause: unknown): boolean {
  return cause instanceof HttpError && cause.code === 'unknown_job'
}

export function createPanelApi(client: ApiClient): PanelApi {
  const session = (sessionId: string) => `/api/sessions/${encodeURIComponent(sessionId)}`
  const job = (sessionId: string, jobId: string) => `${session(sessionId)}/jobs/${encodeURIComponent(jobId)}`
  const member = (name: string) => `/api/team/members/${encodeURIComponent(name)}`
  return {
    listJobs: async (sessionId, signal) =>
      jobListSchema.parse(await client.get(`${session(sessionId)}/jobs`, { signal, timeoutMs: panelRequestMs })),
    jobOutput: async (sessionId, jobId, signal) =>
      jobOutputSchema.parse(
        await client.get(`${job(sessionId, jobId)}/output`, { signal, timeoutMs: panelRequestMs }),
      ),
    killJob: async (sessionId, jobId) => {
      const answer = await client.send<{ stopping?: boolean } | undefined>(
        'POST',
        `${job(sessionId, jobId)}/kill`,
        undefined,
        { timeoutMs: panelRequestMs },
      )
      return answer?.stopping === true ? 'stopping' : 'stopped'
    },
    messageTeammate: async (sessionId, name, text, signal) => {
      await client.send(
        'POST',
        `${member(name)}/message`,
        { session_id: sessionId, text },
        { signal, timeoutMs: panelRequestMs },
      )
    },
    interruptTeammate: async (sessionId, name, signal) => {
      await client.send(
        'POST',
        `${member(name)}/interrupt`,
        { session_id: sessionId },
        { signal, timeoutMs: panelRequestMs },
      )
    },
  }
}
