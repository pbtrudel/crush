import { describe, expect, it, vi } from 'vitest'

import { ApiClient, HttpError } from '../api/http'
import { memoryStorage } from '../app/storage'
import { createPanelApi, isUnknownJob } from './api'

function client(answer: (path: string, init?: RequestInit) => Response) {
  const fetchImpl = vi.fn(async (path: string, init?: RequestInit) => answer(path, init))
  const api = new ApiClient({
    storage: memoryStorage({ 'crush.token': 't' }),
    fetchImpl: fetchImpl as unknown as typeof fetch,
  })
  return { api: createPanelApi(api), fetchImpl }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('createPanelApi', () => {
  it('lists a session’s jobs and reads a missing finish as zero', async () => {
    const { api, fetchImpl } = client(() =>
      json({
        available: true,
        jobs: [{ id: '01A', command: 'npm run dev', session_id: 's 1', started_at: 5, done: false, exit_code: 0 }],
      }),
    )
    const list = await api.listJobs('s 1')
    expect(fetchImpl.mock.calls[0][0]).toBe('/api/sessions/s%201/jobs')
    expect(list.jobs[0]).toMatchObject({ id: '01A', description: '', finished_at: 0, done: false })
  })

  it('reads an output answer and tells a stop that finished from one still going', async () => {
    const { api } = client((path) => {
      if (path.endsWith('/output')) {
        return json({ output: 'tail', truncated: true, done: false })
      }
      if (path.includes('/jobs/A/')) {
        return new Response(null, { status: 204 })
      }
      return json({ stopping: true }, 202)
    })
    expect(await api.jobOutput('s1', 'A')).toEqual({ output: 'tail', truncated: true, done: false })
    expect(await api.killJob('s1', 'A')).toBe('stopped')
    expect(await api.killJob('s1', 'B')).toBe('stopping')
  })

  it('sends a teammate message and an interrupt with the Lead session', async () => {
    const { api, fetchImpl } = client(() => new Response(null, { status: 204 }))
    await api.messageTeammate('s1', 'alice', 'rebase first')
    await api.interruptTeammate('s1', 'alice')
    expect(fetchImpl.mock.calls[0][0]).toBe('/api/team/members/alice/message')
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))).toEqual({ session_id: 's1', text: 'rebase first' })
    expect(fetchImpl.mock.calls[1][0]).toBe('/api/team/members/alice/interrupt')
    expect(JSON.parse(String(fetchImpl.mock.calls[1][1]?.body))).toEqual({ session_id: 's1' })
  })

  it('knows a job the gateway no longer has', () => {
    expect(isUnknownJob(new HttpError(404, 'unknown_job', 'gone'))).toBe(true)
    expect(isUnknownJob(new HttpError(404, 'unknown_session', 'gone'))).toBe(false)
    expect(isUnknownJob(new Error('x'))).toBe(false)
  })
})
