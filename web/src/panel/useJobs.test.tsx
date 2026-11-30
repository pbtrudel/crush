import { act, renderHook } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import { panelRequestMs, type Job, type JobList } from './api'
import { fakePanelApi } from './testing'
import { isAbort } from '../api/abort'
import { jobsPollMs, useJobs } from './useJobs'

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
  it('reads at once, two seconds after each read, and stops when it unmounts', async () => {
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

  // Ruling R16: the next read is scheduled once the last one settled, so a
  // read slower than the interval still lands and no request piles up.
  it('lands a read slower than the poll interval, then keeps polling', async () => {
    const api = fakePanelApi()
    vi.mocked(api.listJobs).mockImplementationOnce(
      () =>
        new Promise<JobList>((resolve) => {
          window.setTimeout(() => resolve({ available: true, jobs: [job] }), jobsPollMs + 500)
        }),
    )
    const { result } = renderHook(() => useJobs(api, 's1', true))
    await settle()
    await act(async () => vi.advanceTimersByTime(jobsPollMs))
    expect(api.listJobs, 'the read in flight holds the next one back').toHaveBeenCalledTimes(1)
    expect(result.current.list).toBeNull()
    await act(async () => vi.advanceTimersByTime(500))
    expect(result.current.list?.jobs).toEqual([job])
    await act(async () => vi.advanceTimersByTime(jobsPollMs))
    expect(api.listJobs).toHaveBeenCalledTimes(2)
  })

  it('reaches a failure when a read outlives the panel timeout', async () => {
    const api = fakePanelApi()
    vi.mocked(api.listJobs).mockImplementationOnce(
      () =>
        new Promise<JobList>((_resolve, reject) => {
          // What ApiClient does to a request past panelRequestMs.
          window.setTimeout(
            () => reject(new HttpError(0, 'timeout', 'Crush did not answer in time. Try again.')),
            panelRequestMs,
          )
        }),
    )
    const { result } = renderHook(() => useJobs(api, 's1', true))
    await settle()
    await act(async () => vi.advanceTimersByTime(panelRequestMs))
    expect(result.current.failed).toBe(true)
    expect(api.listJobs, 'one read was out, not one every two seconds').toHaveBeenCalledTimes(1)
  })

  it('backs off 2, 4, 8 then 30 s and reads at 2 s again after one lands', async () => {
    const api = fakePanelApi()
    vi.mocked(api.listJobs).mockRejectedValue(
      new HttpError(500, 'list_jobs', 'the workspace could not complete the request'),
    )
    const { result } = renderHook(() => useJobs(api, 's1', true))
    await settle()
    expect(result.current.failed).toBe(true)
    expect(api.listJobs).toHaveBeenCalledTimes(1)
    // The failures' waits: 2 s, 4 s, 8 s, then the 30 s cap.
    await act(async () => vi.advanceTimersByTime(jobsPollMs))
    expect(api.listJobs).toHaveBeenCalledTimes(2)
    await act(async () => vi.advanceTimersByTime(jobsPollMs * 2))
    expect(api.listJobs).toHaveBeenCalledTimes(3)
    await act(async () => vi.advanceTimersByTime(jobsPollMs * 4))
    expect(api.listJobs).toHaveBeenCalledTimes(4)
    await act(async () => vi.advanceTimersByTime(jobsPollMs * 8))
    expect(api.listJobs).toHaveBeenCalledTimes(5)
    // Doubling 16 s would be 32 s: the cap holds the wait at 30 s.
    await act(async () => vi.advanceTimersByTime(jobsPollMs * 14))
    expect(api.listJobs).toHaveBeenCalledTimes(5)
    await act(async () => vi.advanceTimersByTime(jobsPollMs))
    expect(api.listJobs).toHaveBeenCalledTimes(6)
    await act(async () => vi.advanceTimersByTime(jobsPollMs * 14))
    expect(api.listJobs, 'still capped at 30 s').toHaveBeenCalledTimes(6)
    // A read that lands brings the wait back to the poll interval.
    vi.mocked(api.listJobs).mockResolvedValue({ available: true, jobs: [job] })
    await act(async () => vi.advanceTimersByTime(jobsPollMs))
    expect(api.listJobs).toHaveBeenCalledTimes(7)
    expect(result.current.failed).toBe(false)
    await act(async () => vi.advanceTimersByTime(jobsPollMs))
    expect(api.listJobs).toHaveBeenCalledTimes(8)
  })

  // Ruling R16: the client is held in a ref, so a shell that builds a new
  // one on every render costs no extra read.
  it('keeps one read per interval when the client object changes', async () => {
    const first = fakePanelApi()
    const second = fakePanelApi()
    const { rerender } = renderHook(
      ({ useFirst }) => useJobs(useFirst ? first : second, 's1', true),
      { initialProps: { useFirst: true } },
    )
    await settle()
    expect(first.listJobs).toHaveBeenCalledTimes(1)
    rerender({ useFirst: false })
    await settle()
    expect(first.listJobs, 'a new client does not restart the watch').toHaveBeenCalledTimes(1)
    expect(second.listJobs).not.toHaveBeenCalled()
    await act(async () => vi.advanceTimersByTime(jobsPollMs))
    // The next read asks the client the tab holds now.
    expect(second.listJobs).toHaveBeenCalledTimes(1)
    expect(first.listJobs).toHaveBeenCalledTimes(1)
  })

  // Ruling R16: a new session is a new question, so neither answer carries.
  it('forgets the last session’s list and failure when the session changes', async () => {
    const api = fakePanelApi()
    vi.mocked(api.listJobs).mockResolvedValueOnce({ available: true, jobs: [job] })
    const { result, rerender } = renderHook(({ sessionId }) => useJobs(api, sessionId, true), {
      initialProps: { sessionId: 's1' },
    })
    await settle()
    expect(result.current.list?.jobs).toEqual([job])
    vi.mocked(api.listJobs).mockRejectedValueOnce(
      new HttpError(500, 'list_jobs', 'the workspace could not complete the request'),
    )
    await act(async () => vi.advanceTimersByTime(jobsPollMs))
    expect(result.current.failed).toBe(true)
    vi.mocked(api.listJobs).mockResolvedValue({ available: true, jobs: [] })
    rerender({ sessionId: 's2' })
    expect(result.current.list, 'the other session’s jobs are not this one’s').toBeNull()
    expect(result.current.failed).toBe(false)
    await settle()
    expect(result.current.list).toEqual({ available: true, jobs: [] })
  })

  // Ruling R16: an answer that lands after its own abort is stale.
  it('drops an answer that lands after its abort', async () => {
    const api = fakePanelApi()
    let lateFirst: ((answer: JobList) => void) | undefined
    let lateSecond: ((answer: JobList) => void) | undefined
    vi.mocked(api.listJobs)
      .mockImplementationOnce(
        () =>
          new Promise<JobList>((resolve) => {
            lateFirst = resolve
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<JobList>((resolve) => {
            lateSecond = resolve
          }),
      )
    const { result, rerender } = renderHook(({ sessionId }) => useJobs(api, sessionId, true), {
      initialProps: { sessionId: 's1' },
    })
    await settle()
    rerender({ sessionId: 's2' })
    // The first session's read answers although its watch is gone.
    await act(async () => {
      lateFirst?.({ available: true, jobs: [job] })
    })
    expect(result.current.list).toBeNull()
    await act(async () => {
      lateSecond?.({ available: true, jobs: [] })
    })
    expect(result.current.list).toEqual({ available: true, jobs: [] })
  })

  // Ruling R16: an answer that draws the same rows keeps the list object,
  // so no section re-renders for it.
  it('keeps the list object when the answer did not change', async () => {
    const api = fakePanelApi()
    vi.mocked(api.listJobs).mockImplementation(async () => ({ available: true, jobs: [{ ...job }] }))
    const { result } = renderHook(() => useJobs(api, 's1', true))
    await settle()
    const held = result.current.list
    await act(async () => vi.advanceTimersByTime(jobsPollMs))
    expect(api.listJobs).toHaveBeenCalledTimes(2)
    expect(result.current.list, 'an unchanged answer keeps the list').toBe(held)
    // A changed answer is a new list.
    vi.mocked(api.listJobs).mockImplementation(async () => ({
      available: true,
      jobs: [{ ...job, done: true, finished_at: 9 }],
    }))
    await act(async () => vi.advanceTimersByTime(jobsPollMs))
    expect(result.current.list?.jobs).toEqual([{ ...job, done: true, finished_at: 9 }])
    expect(result.current.list).not.toBe(held)
  })

  // The Task 6 carry from Task 5's re-review: a client that ignores its
  // signal and answers after the tab hid is dropped by the read's own
  // aborted check, not only by the effect's liveness.
  it('drops a read the hidden tab aborted instead of waiting for it', async () => {
    const api = fakePanelApi()
    let late: ((answer: JobList) => void) | undefined
    vi.mocked(api.listJobs).mockImplementationOnce(
      () =>
        new Promise<JobList>((resolve) => {
          late = resolve
        }),
    )
    const { result } = renderHook(() => useJobs(api, 's1', true))
    await settle()
    hidden = true
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    // The read ignored its abort and answered anyway: the panel is paused,
    // so the answer must not land.
    await act(async () => {
      late?.({ available: true, jobs: [job] })
    })
    expect(result.current.list).toBeNull()
  })
})
