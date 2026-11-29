import { useLayoutEffect, useRef } from 'react'

import { errorText, useToasts } from '../app/toasts'
import type { ComposerApi } from '../composer/api'
import { shellRunFor, type AppState, type AppStore, type ShellRun } from '../store/app'
import { useStore, type Store } from '../store/store'
import Terminal from '../tools/Terminal'
import styles from './LiveShell.module.css'

export interface LiveShellProps {
  sessionId: string | null
  store: Store<AppState> & AppStore
  api: Pick<ComposerApi, 'cancelShell'>
  // onClosed hands the focus back to the editor when the card goes while it
  // held the focus (Ruling M6): the container focuses its editor with it.
  onClosed?(): void
}

// LiveShell draws the newest ! command running in the session on screen, in
// its own card between the log and the dock. The log keeps the finished run
// as its persisted shell_command row; this card is only the run while it
// streams. It is not modal: a card in the dock below takes the composer's
// place, and this one stays visible above it.
export default function LiveShell({ sessionId, store, api, onClosed }: LiveShellProps) {
  // The selector answers this session's run alone, so a chunk streamed in
  // another session leaves this component alone (and the log around it,
  // whose selectors see no change either).
  const run = useStore(store, (state) => shellRunFor(state, sessionId))
  if (run === null) {
    return null
  }
  // The run id keys the card, so the next run mounts its own and the one that
  // leaves reports the focus it held.
  return <ShellCard key={run.runId} run={run} api={api} onClosed={onClosed} />
}

interface ShellCardProps {
  run: ShellRun
  api: Pick<ComposerApi, 'cancelShell'>
  onClosed?(): void
}

function ShellCard({ run, api, onClosed }: ShellCardProps) {
  const toasts = useToasts()
  const card = useRef<HTMLElement>(null)
  // sent is the one Stop this card sends. It stays set after the route
  // answers, because the run is still live until its end frame, and a second
  // DELETE would be refused as an unknown run; a refused stop releases it so
  // the person can try again, and the toast says why.
  const sent = useRef(false)
  // The hand-back reads the callback through a ref, so a parent re-render
  // with a fresh closure does not rerun the effect that owns it.
  const report = useRef(onClosed)
  report.current = onClosed
  // The card goes when the run ends, which can be under the focus (the Stop
  // was just pressed). A removed node drops the focus to the body in Chrome
  // without firing a blur, so containment is read here, while the node
  // still stands (Ruling M6). StrictMode's throw-away mount finds the focus
  // elsewhere and reports nothing.
  useLayoutEffect(
    () => () => {
      if (card.current !== null && card.current.contains(document.activeElement)) {
        report.current?.()
      }
    },
    [],
  )
  return (
    <section ref={card} className={styles.shell} aria-label="Shell command" aria-busy="true">
      <Terminal command={run.command} output={run.output} />
      <div className={styles.row}>
        <span className={styles.status}>Running in the working directory…</span>
        <button
          type="button"
          className={styles.stop}
          onClick={() => {
            if (sent.current) {
              return
            }
            sent.current = true
            api.cancelShell(run.runId).catch((cause: unknown) => {
              sent.current = false
              toasts.push('error', errorText(cause))
            })
          }}
        >
          Stop the command
        </button>
      </div>
    </section>
  )
}
