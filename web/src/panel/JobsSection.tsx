import { clsx } from 'clsx'
import { useEffect, useId, useMemo, useRef, useState } from 'react'

import { errorText } from '../app/toasts'
import { land, useFocusLeave } from '../interactions/focus'
import Terminal from '../tools/Terminal'
import { isUnknownJob, type Job, type JobOutput } from './api'
import { landInPanel, useGone } from './control'
import Fold, { foldLimit, foldable } from './Fold'
import { jobElapsed, jobLabel, jobProgress, jobsEmpty, jobState, jobStatusText, orderJobs, outputPollMs } from './jobs'
import styles from './JobsSection.module.css'
import { useNow } from './runs'
import type { PanelSectionDef, PanelSectionProps } from './sections'
import panelStyles from './SessionPanel.module.css'
import { useTwoPress, type TwoPress } from './twoPress'
import { isAbort } from '../api/abort'

// JobsProgress is the count beside the title, read from the panel's one
// job read like the body.
function JobsProgress({ jobs }: PanelSectionProps) {
  const progress = jobProgress(jobs.list?.jobs ?? [])
  return progress === '' ? null : <span>{progress}</span>
}

function JobsBody(props: PanelSectionProps) {
  const { panel, headingId, jobs: view } = props
  const [expanded, setExpanded] = useState<string | null>(null)
  const [unfolded, setUnfolded] = useState(false)
  const jobs = orderJobs(view.list?.jobs ?? [])
  const now = useNow(jobs.some((job) => !job.done))
  // One arm for the section (Ruling R19): a running job is what it can stop.
  const stop = useTwoPress(useMemo(() => new Set(jobs.filter((job) => !job.done).map((job) => job.id)), [jobs]))
  // A stop says what it did and refreshes; where the keyboard goes is the
  // stop's own business, since only it knows whether it held the focus
  // (Ruling R21).
  const stopped = (job: Job, outcome: 'stopped' | 'stopping' | 'gone') => {
    if (outcome === 'stopped') {
      panel.toasts.push('info', `Stopped ${jobLabel(job)}.`)
    } else if (outcome === 'stopping') {
      panel.toasts.push('info', `${jobLabel(job)} is stopping.`)
    }
    view.refresh()
  }
  const folds = foldable(jobs.length)
  const shown = folds && !unfolded ? jobs.slice(0, foldLimit) : jobs
  return (
    <div className={styles.jobs}>
      {view.failed ? <p className={styles.notice}>The job list could not be refreshed.</p> : null}
      <ul className={styles.list}>
        {shown.map((job) => (
          <JobRow
            key={job.id}
            job={job}
            now={now}
            headingId={headingId}
            expanded={expanded === job.id}
            onToggle={() => setExpanded((current) => (current === job.id ? null : job.id))}
            onStopped={(outcome) => stopped(job, outcome)}
            panel={panel}
            stop={stop}
          />
        ))}
      </ul>
      {folds ? (
        <Fold
          headingId={headingId}
          expanded={unfolded}
          hidden={jobs.length - foldLimit}
          onToggle={() => setUnfolded((value) => !value)}
        />
      ) : null}
    </div>
  )
}

interface JobRowProps {
  job: Job
  now: number
  headingId: string
  expanded: boolean
  onToggle(): void
  onStopped(outcome: 'stopped' | 'stopping' | 'gone'): void
  panel: PanelSectionProps['panel']
  // stop is the section's one arm (Ruling R19).
  stop: TwoPress
}

function JobRow({ job, now, headingId, expanded, onToggle, onStopped, panel, stop }: JobRowProps) {
  const outputId = useId()
  const node = useRef<HTMLLIElement>(null)
  const rowButton = useRef<HTMLButtonElement>(null)
  const label = jobLabel(job)
  const status = jobStatusText(job)
  // A row that goes with the focus inside it hands the keyboard to the
  // section's heading (Rulings R6b, M27).
  useGone(headingId, node)
  // A Stop that goes because its job ended hands the keyboard to its row
  // (Ruling R11); a row that went too hands it to the heading (Ruling R6b).
  const leaveStop = () => {
    const row = rowButton.current
    if (row !== null && row.isConnected) {
      land(row)
    } else {
      landInPanel(headingId)
    }
  }
  return (
    <li ref={node}>
      <div className={styles.rowLine}>
        <button
          ref={rowButton}
          type="button"
          className={styles.row}
          aria-expanded={expanded}
          aria-controls={expanded ? outputId : undefined}
          aria-label={`${label}, ${status}`}
          onClick={onToggle}
        >
          <span className={styles.glyph} aria-hidden="true">
            <span className={panelStyles.dot} data-state={jobState(job)} />
          </span>
          <span className={styles.label}>{label}</span>
          <span className={styles.duration}>{jobElapsed(job, now)}</span>
        </button>
        {job.done ? null : (
          <StopControl job={job} label={label} panel={panel} stop={stop} onStopped={onStopped} onGone={leaveStop} />
        )}
        <span className={clsx(styles.chevron, expanded && styles.chevronOpen)} aria-hidden="true">
          ▾
        </span>
      </div>
      {expanded ? <JobOutputPanel id={outputId} job={job} panel={panel} /> : null}
    </li>
  )
}

interface StopControlProps {
  job: Job
  label: string
  panel: PanelSectionProps['panel']
  stop: TwoPress
  onStopped(outcome: 'stopped' | 'stopping' | 'gone'): void
  onGone(): void
}

// StopControl is a running job's two-press Stop. It is its own component so
// its unmount, when the job ends, can hand the keyboard on -- and only when
// it held it as it went (Rulings R11, R21).
function StopControl({ job, label, panel, stop, onStopped, onGone }: StopControlProps) {
  const node = useRef<HTMLButtonElement>(null)
  const state = stop.stateOf(job.id)
  useFocusLeave(node, (held) => {
    if (held) {
      queueMicrotask(onGone)
    }
  })
  const armed = state === 'armed'
  return (
    <button
      ref={node}
      type="button"
      className={clsx(styles.stop, state === 'failed' && styles.stopFailed)}
      data-state={state}
      aria-label={armed ? `Confirm stopping ${label}` : state === 'failed' ? `Stopping ${label} failed` : `Stop ${label}`}
      aria-disabled={state === 'pending' ? true : undefined}
      onClick={() =>
        stop.press(job.id, async () => {
          try {
            onStopped(await panel.api.killJob(panel.sessionId, job.id))
            return true
          } catch (cause) {
            if (isUnknownJob(cause)) {
              // The person wanted it gone, and it is (Ruling R12).
              onStopped('gone')
              return true
            }
            panel.toasts.push('error', errorText(cause))
            return false
          }
        })
      }
    >
      {armed ? <span className={styles.stopLabel}>Stop</span> : state === 'failed' ? <span className={styles.stopLabel}>Failed</span> : '■'}
    </button>
  )
}

// JobOutputPanel reads a job's output while it is open: every
// outputPollMs while the job runs, once when it has ended.
function JobOutputPanel({ id, job, panel }: { id: string; job: Job; panel: PanelSectionProps['panel'] }) {
  const [output, setOutput] = useState<JobOutput | null>(null)
  const [failed, setFailed] = useState(false)
  const { api, sessionId } = panel
  useEffect(() => {
    let alive = true
    let paused = document.hidden
    let controller: AbortController | null = null
    let timer: number | undefined
    const read = () => {
      timer = undefined
      const own = new AbortController()
      controller = own
      api
        .jobOutput(sessionId, job.id, own.signal)
        .then((answer) => {
          if (!alive || own.signal.aborted) {
            return
          }
          setOutput(answer)
          setFailed(false)
          schedule()
        })
        .catch((cause: unknown) => {
          if (!alive || isAbort(cause)) {
            return
          }
          setFailed(true)
          schedule()
        })
    }
    // The next read is asked for a second after the last one settles, so a
    // read slower than the interval lands instead of being chased, and only
    // one is ever in flight (Ruling R16). A finished job is read once: its
    // output cannot change.
    const schedule = () => {
      if (alive && !paused && !job.done && timer === undefined) {
        timer = window.setTimeout(read, outputPollMs)
      }
    }
    // A hidden tab reads nothing; the read in flight is dropped rather than
    // kept waiting, and coming back reads at once (Ruling R6d).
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
  }, [api, job.done, job.id, sessionId])
  return (
    <div id={id} className={styles.output}>
      {failed ? <p className={styles.notice}>The output could not be read.</p> : null}
      {output?.truncated === true ? <p className={styles.notice}>Showing the last 64 KiB.</p> : null}
      {output === null ? (
        failed ? null : <p className={styles.notice}>Reading the output…</p>
      ) : output.output === '' ? (
        <p className={styles.notice}>No output yet.</p>
      ) : (
        <Terminal command={job.command} output={output.output} follow={!job.done} maxLines={400} />
      )}
    </div>
  )
}

export const jobsSection: PanelSectionDef = {
  id: 'jobs',
  title: 'Background jobs',
  Body: JobsBody,
  Progress: JobsProgress,
  readsJobs: true,
  isEmpty: (_state, _sessionId, jobs) => jobsEmpty(jobs),
}
