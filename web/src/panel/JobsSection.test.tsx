import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import type { Job } from './api'
import { jobsSection } from './JobsSection'
import SessionPanel from './SessionPanel'
import { fakePanelApi, panelServices } from './testing'

const now = Date.parse('2026-11-29T12:00:00Z')
const at = now / 1000

function job(id: string, overrides: Partial<Job> = {}): Job {
  return { id, command: `cmd ${id}`, description: '', session_id: 's1', started_at: at - 30, finished_at: 0, done: false, exit_code: 0, ...overrides }
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.setSystemTime(now)
})
afterEach(() => vi.useRealTimers())

async function mount(jobs: Job[], available = true) {
  const api = fakePanelApi()
  vi.mocked(api.listJobs).mockResolvedValue({ available, jobs })
  const panel = panelServices({ api })
  const view = render(
    <>
      <button type="button" data-session-panel-toggle="">
        Session panel
      </button>
      <SessionPanel panel={panel} dismiss={() => undefined} presentation="docked" sections={[jobsSection]} />
    </>,
  )
  await act(async () => undefined)
  return { panel, api, view, user: userEvent.setup({ advanceTimers: vi.advanceTimersByTime }) }
}

describe('the Background jobs section', () => {
  it('renders nothing when the session has no job', async () => {
    await mount([])
    expect(screen.queryByRole('region', { name: 'Background jobs' })).toBeNull()
  })

  // Ruling R12: a list this Crush cannot read is nothing to show.
  it('renders nothing when this Crush cannot list its jobs', async () => {
    await mount([], false)
    expect(screen.queryByRole('region', { name: 'Background jobs' })).toBeNull()
  })

  it('lists the jobs in order with their state and time, and counts them', async () => {
    await mount([job('a', { done: true, exit_code: 2, finished_at: at - 10 }), job('b', { description: 'dev server' })])
    const region = screen.getByRole('region', { name: 'Background jobs' })
    expect(region).toHaveTextContent('1 running · 1 done')
    // The row buttons disclose; the Stop buttons do not.
    const rows = within(region).getAllByRole('button', { expanded: false })
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual(['dev server, Running', 'cmd a, Exited 2'])
    expect(region).toHaveTextContent('30s')
    expect(region).toHaveTextContent('20s')
  })

  it('reads the list through the panel, and stops reading when the panel goes', async () => {
    const { api, view } = await mount([job('a')])
    expect(api.listJobs).toHaveBeenCalledTimes(1)
    await act(async () => vi.advanceTimersByTime(2000))
    expect(api.listJobs).toHaveBeenCalledTimes(2)
    view.unmount()
    await act(async () => vi.advanceTimersByTime(6000))
    expect(api.listJobs).toHaveBeenCalledTimes(2)
  })

  it('keeps the rows a failed poll left, and says so', async () => {
    const { api } = await mount([job('a')])
    vi.mocked(api.listJobs).mockRejectedValue(new HttpError(500, 'list_jobs', 'the workspace could not complete the request'))
    await act(async () => vi.advanceTimersByTime(2000))
    expect(screen.getByRole('button', { name: 'cmd a, Running' })).toBeInTheDocument()
    expect(screen.getByText('The job list could not be refreshed.')).toBeInTheDocument()
  })

  it('discloses a job’s output and follows it while it runs', async () => {
    const { api, user } = await mount([job('a')])
    vi.mocked(api.jobOutput).mockResolvedValue({ output: 'line one\n', truncated: true, done: false })
    await user.click(screen.getByRole('button', { name: 'cmd a, Running' }))
    expect(await screen.findByRole('group', { name: 'Command output' })).toHaveTextContent('line one')
    expect(screen.getByText('Showing the last 64 KiB.')).toBeInTheDocument()
    vi.mocked(api.jobOutput).mockResolvedValue({ output: 'line one\nline two\n', truncated: false, done: false })
    await act(async () => vi.advanceTimersByTime(1000))
    expect(screen.getByRole('group', { name: 'Command output' })).toHaveTextContent('line two')
  })

  it('pauses the output read while the tab is hidden, and reads at once on return', async () => {
    let hidden = false
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
    try {
      const { api, user } = await mount([job('a')])
      vi.mocked(api.jobOutput).mockResolvedValue({ output: 'one\n', truncated: false, done: false })
      await user.click(screen.getByRole('button', { name: 'cmd a, Running' }))
      await screen.findByRole('group', { name: 'Command output' })
      expect(api.jobOutput).toHaveBeenCalledTimes(1)
      hidden = true
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await act(async () => vi.advanceTimersByTime(3000))
      expect(api.jobOutput, 'a hidden tab reads nothing').toHaveBeenCalledTimes(1)
      hidden = false
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await act(async () => undefined)
      expect(api.jobOutput, 'the return reads at once').toHaveBeenCalledTimes(2)
    } finally {
      Reflect.deleteProperty(document, 'hidden')
    }
  })

  // Ruling R16's shape: the next read is asked for a second after the last
  // one settles, so a slow read lands instead of being chased.
  it('waits for a slow read before it asks again', async () => {
    const { api, user } = await mount([job('a')])
    let finish: (answer: { output: string; truncated: boolean; done: boolean }) => void = () => undefined
    vi.mocked(api.jobOutput).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    await user.click(screen.getByRole('button', { name: 'cmd a, Running' }))
    await act(async () => vi.advanceTimersByTime(3000))
    expect(api.jobOutput, 'one read at a time').toHaveBeenCalledTimes(1)
    act(() => finish({ output: 'late\n', truncated: false, done: false }))
    await act(async () => undefined)
    expect(screen.getByRole('group', { name: 'Command output' })).toHaveTextContent('late')
    await act(async () => vi.advanceTimersByTime(1000))
    expect(api.jobOutput, 'the next read follows the slow one').toHaveBeenCalledTimes(2)
  })

  it('shows a failed stop for a moment', async () => {
    const { api, panel, user } = await mount([job('a')])
    vi.mocked(api.killJob).mockRejectedValueOnce(new HttpError(409, 'job_failed', 'the job could not be stopped'))
    await user.click(screen.getByRole('button', { name: 'Stop cmd a' }))
    await user.click(screen.getByRole('button', { name: 'Confirm stopping cmd a' }))
    await act(async () => undefined)
    expect(panel.toasts.get().map((toast) => toast.text)).toEqual(['the job could not be stopped'])
    expect(screen.getByRole('button', { name: 'Stopping cmd a failed' })).toHaveTextContent('Failed')
    await act(async () => vi.advanceTimersByTime(4100))
    expect(screen.getByRole('button', { name: 'Stop cmd a' })).toBeInTheDocument()
  })

  it('stops a job on the second press and hands the focus to the heading', async () => {
    const { api, panel, user } = await mount([job('a'), job('b')])
    await user.click(screen.getByRole('button', { name: 'Stop cmd a' }))
    expect(api.killJob).not.toHaveBeenCalled()
    vi.mocked(api.listJobs).mockResolvedValue({ available: true, jobs: [job('b')] })
    await user.click(screen.getByRole('button', { name: 'Confirm stopping cmd a' }))
    expect(api.killJob).toHaveBeenCalledWith('s1', 'a')
    await act(async () => undefined)
    expect(panel.toasts.get().map((toast) => toast.text)).toEqual(['Stopped cmd a.'])
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'cmd a, Running' })).toBeNull())
    expect(screen.getByRole('heading', { name: 'Background jobs' })).toHaveFocus()
  })

  it('hands the focus to the toggle when the last job stops and the section goes', async () => {
    const { api, user } = await mount([job('a')])
    await user.click(screen.getByRole('button', { name: 'Stop cmd a' }))
    vi.mocked(api.listJobs).mockResolvedValue({ available: true, jobs: [] })
    await user.click(screen.getByRole('button', { name: 'Confirm stopping cmd a' }))
    await vi.waitFor(() => expect(screen.queryByRole('region', { name: 'Background jobs' })).toBeNull())
    await act(async () => undefined)
    expect(screen.getByRole('button', { name: 'Session panel' })).toHaveFocus()
  })

  it('hands the focus to the row when its job ends under the Stop button', async () => {
    const { api } = await mount([job('a')])
    screen.getByRole('button', { name: 'Stop cmd a' }).focus()
    vi.mocked(api.listJobs).mockResolvedValue({ available: true, jobs: [job('a', { done: true, finished_at: at })] })
    await act(async () => vi.advanceTimersByTime(2000))
    await act(async () => undefined)
    expect(screen.queryByRole('button', { name: 'Stop cmd a' })).toBeNull()
    expect(screen.getByRole('button', { name: 'cmd a, Done' })).toHaveFocus()
  })

  it('leaves the keyboard alone when the job ends while the focus is elsewhere', async () => {
    const { api } = await mount([job('a')])
    screen.getByRole('button', { name: 'Session panel' }).focus()
    vi.mocked(api.listJobs).mockResolvedValue({ available: true, jobs: [job('a', { done: true, finished_at: at })] })
    await act(async () => vi.advanceTimersByTime(2000))
    await act(async () => undefined)
    expect(screen.queryByRole('button', { name: 'Stop cmd a' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Session panel' })).toHaveFocus()
  })

  it('hands the keyboard to the heading when the fold row goes', async () => {
    const many = Array.from({ length: 8 }, (_, index) => job(`j${index}`))
    const { api, user } = await mount(many)
    await user.click(screen.getByRole('button', { name: 'Show 3 more' }))
    screen.getByRole('button', { name: 'Show less' }).focus()
    vi.mocked(api.listJobs).mockResolvedValue({ available: true, jobs: many.slice(0, 5) })
    await act(async () => vi.advanceTimersByTime(2000))
    await act(async () => undefined)
    expect(screen.queryByRole('button', { name: 'Show less' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'Background jobs' })).toHaveFocus()
  })

  it('hands the keyboard to the heading when the focused row goes', async () => {
    const { api } = await mount([job('a'), job('b')])
    screen.getByRole('button', { name: 'cmd a, Running' }).focus()
    vi.mocked(api.listJobs).mockResolvedValue({ available: true, jobs: [job('b')] })
    await act(async () => vi.advanceTimersByTime(2000))
    await act(async () => undefined)
    expect(screen.queryByRole('button', { name: 'cmd a, Running' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'Background jobs' })).toHaveFocus()
  })

  // One arm for the section, as the team board has (Ruling R19).
  it('arms one job stop at a time', async () => {
    const { user } = await mount([job('a'), job('b')])
    await user.click(screen.getByRole('button', { name: 'Stop cmd a' }))
    expect(screen.getByRole('button', { name: 'Confirm stopping cmd a' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Stop cmd b' }))
    expect(screen.getByRole('button', { name: 'Confirm stopping cmd b' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Stop cmd a' }), 'the other arm went').toBeInTheDocument()
  })

  it('takes a stop that finds the job gone quietly', async () => {
    const { api, panel, user } = await mount([job('a')])
    vi.mocked(api.killJob).mockRejectedValue(new HttpError(404, 'unknown_job', 'no such background job in this session'))
    await user.click(screen.getByRole('button', { name: 'Stop cmd a' }))
    await user.click(screen.getByRole('button', { name: 'Confirm stopping cmd a' }))
    await act(async () => undefined)
    expect(panel.toasts.get()).toEqual([])
    expect(api.listJobs).toHaveBeenCalledTimes(2)
  })
})
