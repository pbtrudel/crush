import { act, renderHook } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import type { Job } from './api'
import { fakePanelApi } from './testing'
import { isAbort, jobsPollMs, useJobs } from './useJobs'

const job: Job = {
  id: 'a',
  command: 'npm run dev',
  description: '',
  session_id: 's1',
  started_at: 1,
  finished_at: 0,
  done: false,
  exit_code: 0,
}

let hidden = false
beforeEach(() => {
  vi.useFakeTimers()
  hidden = false
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
})
afterEach(() => {
  vi.useRealTimers()
  Reflect.deleteProperty(document, 'hidden')
})

async function settle() {
  await act(async () => undefined)
}

describe('useJobs', () => {
  it('reads at once, every two seconds, and stops when it unmounts', async () => {
    const api = fakePanelApi()
    vi.mocked(api.listJobs).mockResolvedValue({ available: true, jobs: [job] })
    const { result, unmount } = renderHook(() => useJobs(api, 's1', true))
    await settle()
    expect(result.current.list?.jobs).toEqual([job])
    await act(async () => vi.advanceTimersByTime(jobsPollMs))
    expect(api.listJobs).toHaveBeenCalledTimes(2)
    unmount()
    await act(async () => vi.advanceTimersByTime(jobsPollMs * 3))
    expect(api.listJobs).toHaveBeenCalledTimes(2)
  })

  it('reads nothing while no section asks for the jobs', async () => {
    const api = fakePanelApi()
    renderHook(() => useJobs(api, 's1', false))
    await act(async () => vi.advanceTimersByTime(jobsPollMs * 3))
    expect(api.listJobs).not.toHaveBeenCalled()
  })

  it('stops for good once the list is not available', async () => {
    const api = fakePanelApi()
    vi.mocked(api.listJobs).mockResolvedValue({ available: false, jobs: [] })
    const { result } = renderHook(() => useJobs(api, 's1', true))
    await settle()
    expect(result.current.list?.available).toBe(false)
    await act(async () => vi.advanceTimersByTime(jobsPollMs * 5))
    expect(api.listJobs).toHaveBeenCalledTimes(1)
  })

  it('pauses while the tab is hidden and reads again when it comes back', async () => {
    const api = fakePanelApi()
    renderHook(() => useJobs(api, 's1', true))
    await settle()
    hidden = true
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await act(async () => vi.advanceTimersByTime(jobsPollMs * 5))
    expect(api.listJobs).toHaveBeenCalledTimes(1)
    hidden = false
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await settle()
    expect(api.listJobs).toHaveBeenCalledTimes(2)
  })

  it('keeps the list a failed read left, and says the read failed', async () => {
    const api = fakePanelApi()
    vi.mocked(api.listJobs).mockResolvedValue({ available: true, jobs: [job] })
    const { result } = renderHook(() => useJobs(api, 's1', true))
    await settle()
    vi.mocked(api.listJobs).mockRejectedValue(
      new HttpError(500, 'list_jobs', 'the workspace could not complete the request'),
    )
    await act(async () => vi.advanceTimersByTime(jobsPollMs))
    expect(result.current.failed).toBe(true)
    expect(result.current.list?.jobs).toEqual([job])
  })

  it('reads again at once on refresh', async () => {
    const api = fakePanelApi()
    const { result } = renderHook(() => useJobs(api, 's1', true))
    await settle()
    act(() => result.current.refresh())
    await settle()
    expect(api.listJobs).toHaveBeenCalledTimes(2)
  })

  it('tells an aborted request from a failed one', () => {
    expect(isAbort(new DOMException('stop', 'AbortError'))).toBe(true)
    expect(isAbort(new Error('boom'))).toBe(false)
  })

  it('aborts the read in flight when the session changes', async () => {
    const api = fakePanelApi()
    let held: AbortSignal | undefined
    vi.mocked(api.listJobs).mockImplementationOnce((_sessionId, signal) => {
      held = signal
      // A read the gateway never answers: only the abort can end it.
      return new Promise<never>(() => undefined)
    })
    const { rerender, result } = renderHook(({ sessionId }) => useJobs(api, sessionId, true), {
      initialProps: { sessionId: 's1' },
    })
    await settle()
    expect(held?.aborted).toBe(false)
    rerender({ sessionId: 's2' })
    expect(held?.aborted, 'the first session’s read is dropped').toBe(true)
    await settle()
    expect(vi.mocked(api.listJobs).mock.calls[1][0]).toBe('s2')
    // An aborted read is not news: the panel says nothing failed.
    expect(result.current.failed).toBe(false)
    expect(api.listJobs).toHaveBeenCalledTimes(2)
  })

  it('leaves one live read and no clock behind under StrictMode', async () => {
    const api = fakePanelApi()
    const { unmount } = renderHook(() => useJobs(api, 's1', true), { wrapper: StrictMode })
    await settle()
    // StrictMode mounts the effect twice and unmounts the first pass: that
    // pass's read is aborted, and only the second one's timer stands.
    unmount()
    await act(async () => vi.advanceTimersByTime(jobsPollMs * 3))
    expect(api.listJobs).toHaveBeenCalledTimes(2)
  })
})
