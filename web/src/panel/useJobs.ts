import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { JobList, PanelApi } from './api'

// jobsPollMs is how often an open panel reads the job list again once the
// read before it settled.
export const jobsPollMs = 2000

// jobsBackoffMaxMs caps the wait after a run of failed reads: a gateway
// that keeps refusing is asked less often (Ruling R16).
const jobsBackoffMaxMs = 30_000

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

// sameList answers whether an answer draws the same rows as the list the
// panel holds. The poll runs every two seconds, so an unchanged answer
// must not hand a section a new object to re-render (Ruling R16). The
// compare walks the parsed answer, extra fields included.
function sameList(left: JobList | null, right: JobList): boolean {
  return left !== null && JSON.stringify(left) === JSON.stringify(right)
}

// useJobs reads a session's background jobs while the panel shows and a
// section asks for them: at once, jobsPollMs after each read settles, and
// on refresh. Scheduling the next read after the last one settles is what
// lets a read slower than the interval land instead of piling up, and a
// failure leans off rather than hammering the gateway (2 s, 4 s, 8 s, up
// to jobsBackoffMaxMs, back to jobsPollMs as soon as one lands). It stops
// for good once the gateway says the list is not available (the jobs run
// in a server process), and pauses while the document is hidden, reading
// again as the tab comes back (Ruling R6d). An unmount aborts the read in
// flight and stops the clock. The client lives in a ref, so a shell that
// builds a new one costs no read; a new session starts from nothing.
export function useJobs(api: PanelApi, sessionId: string, enabled: boolean): JobsView {
  const [list, setList] = useState<JobList | null>(null)
  const [failed, setFailed] = useState(false)
  const [refreshes, setRefreshes] = useState(0)
  const refresh = useCallback(() => setRefreshes((count) => count + 1), [])
  // A new session is a new question: what the last one answered says
  // nothing about it, and neither does its failure. Adjusting the state
  // during render, guarded on the previous session, costs no extra pass and
  // repeats harmlessly under StrictMode.
  const [watched, setWatched] = useState(sessionId)
  if (watched !== sessionId) {
    setWatched(sessionId)
    setList(null)
    setFailed(false)
  }
  // latestApi is the client the next read asks: a fresh object on every
  // render must not restart the watch (Ruling R16).
  const latestApi = useRef(api)
  latestApi.current = api
  const unavailable = list !== null && !list.available
  useEffect(() => {
    if (!enabled || unavailable) {
      return
    }
    let alive = true
    let paused = document.hidden
    let controller: AbortController | null = null
    let timer: number | undefined
    let wait = jobsPollMs
    const read = () => {
      timer = undefined
      controller?.abort()
      const own = new AbortController()
      controller = own
      latestApi.current
        .listJobs(sessionId, own.signal)
        .then((answer) => {
          // An answer whose read was aborted, or whose panel went, is stale
          // and must not land (Ruling R16).
          if (!alive || own.signal.aborted) {
            return
          }
          setList((current) => (sameList(current, answer) ? current : answer))
          setFailed(false)
          wait = jobsPollMs
          // A list that is not available is the gateway saying the jobs run
          // in another process: the poll stops for good (Ruling R6d).
          if (answer.available) {
            schedule()
          }
        })
        .catch((cause: unknown) => {
          // An abort is this effect's own doing: the panel went, or the tab
          // hid. It is not news, so it neither fails the read nor reaches a
          // toast.
          if (!alive || isAbort(cause)) {
            return
          }
          setFailed(true)
          schedule()
          wait = Math.min(wait * 2, jobsBackoffMaxMs)
        })
    }
    const schedule = () => {
      if (alive && !paused && timer === undefined) {
        timer = window.setTimeout(read, wait)
      }
    }
    const pause = () => {
      paused = true
      window.clearTimeout(timer)
      timer = undefined
      controller?.abort()
    }
    const start = () => {
      if (paused) {
        paused = false
        read()
      }
    }
    if (!paused) {
      read()
    }
    const onVisibility = () => (document.hidden ? pause() : start())
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      alive = false
      pause()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [enabled, refreshes, sessionId, unavailable])
  return useMemo(() => ({ list, failed, refresh }), [failed, list, refresh])
}
