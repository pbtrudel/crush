import { useCallback, useEffect, useMemo, useState } from 'react'

import type { JobList, PanelApi } from './api'

// jobsPollMs is how often an open panel reads the job list again.
export const jobsPollMs = 2000

// JobsView is the panel's one read of the session's background jobs
// (Ruling R6a): the Background jobs section draws it, the roster asks it
// whether that section is empty, and no section polls on its own.
export interface JobsView {
  // list is the last answer, null before the first one arrives.
  list: JobList | null
  // failed is whether the last read failed; the list of the one before
  // stays.
  failed: boolean
  // refresh reads the list again now, as a stop does.
  refresh(): void
}

// noJobs is the view of a panel no section asked to read jobs for.
export const noJobs: JobsView = { list: null, failed: false, refresh: () => undefined }

export function isAbort(cause: unknown): boolean {
  return cause instanceof DOMException && cause.name === 'AbortError'
}

// useJobs reads a session's background jobs while the panel shows and a
// section asks for them: at once, every jobsPollMs and on refresh. It
// stops for good once the gateway says the list is not available (the
// jobs run in a server process), and pauses while the document is hidden,
// reading again as the tab comes back (Ruling R6d). An unmount aborts the
// read in flight and stops the clock. api and sessionId are dependencies,
// so the shell builds the client once rather than on every render.
export function useJobs(api: PanelApi, sessionId: string, enabled: boolean): JobsView {
  const [list, setList] = useState<JobList | null>(null)
  const [failed, setFailed] = useState(false)
  const [refreshes, setRefreshes] = useState(0)
  const refresh = useCallback(() => setRefreshes((count) => count + 1), [])
  const unavailable = list !== null && !list.available
  useEffect(() => {
    if (!enabled || unavailable) {
      return
    }
    let alive = true
    let controller: AbortController | null = null
    let timer: number | undefined
    const read = () => {
      controller?.abort()
      const own = new AbortController()
      controller = own
      api
        .listJobs(sessionId, own.signal)
        .then((answer) => {
          if (alive && !own.signal.aborted) {
            setList(answer)
            setFailed(false)
          }
        })
        .catch((cause: unknown) => {
          // An abort is this effect's own doing: the panel went, or the tab
          // hid. It is not news, so it neither fails the read nor reaches a
          // toast.
          if (alive && !isAbort(cause)) {
            setFailed(true)
          }
        })
    }
    const start = () => {
      if (timer === undefined) {
        read()
        timer = window.setInterval(read, jobsPollMs)
      }
    }
    const pause = () => {
      window.clearInterval(timer)
      timer = undefined
      controller?.abort()
    }
    const onVisibility = () => (document.hidden ? pause() : start())
    if (!document.hidden) {
      start()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      alive = false
      pause()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [api, enabled, refreshes, sessionId, unavailable])
  return useMemo(() => ({ list, failed, refresh }), [failed, list, refresh])
}
