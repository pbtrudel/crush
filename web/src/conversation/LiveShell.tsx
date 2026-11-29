import { useRef, useState } from 'react'

import { errorText, useToasts } from '../app/toasts'
import { isUnknownRun, type ComposerApi } from '../composer/api'
import { land, useFocusLeave } from '../interactions/focus'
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
  // It follows land, which has already moved the focus off the card, so the
  // editor it reaches is the one on screen (Ruling M27).
  onClosed?(): void
}

// LiveShell draws the newest ! command running in the session on screen, in
// its own card between the log and the dock. The log keeps the finished run
// as its persisted shell_command row; this card is only the run while it
// streams, from its newest line. It is not modal: a card in the dock below
// takes the composer's place, and this one stays visible above it.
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
  // sent is the one Stop this card sends, and stopping is what the button
  // says while it stands. The flag stays set after the route answers,
  // because the run is still live until its end frame and a second DELETE
  // would be refused as an unknown run; a refused stop releases both so the
  // person can try again, and the toast says why.
  const sent = useRef(false)
  const [stopping, setStopping] = useState(false)
  // The card goes when the run ends, which can be under the focus (the Stop
  // was just pressed). A removed node drops the focus to the body in Chrome
  // without firing a blur, so containment is read here, while the node
  // still stands (Ruling M6). The focus it hands on goes to whatever can
  // take it: a waiting card that conceals the composer, else the editor
  // (Ruling M27). StrictMode's throw-away mount finds the focus elsewhere
  // and reports nothing.
  useFocusLeave(card, (held) => {
    if (!held) {
      return
    }
    land(null)
    onClosed?.()
  })
  const stop = () => {
    if (sent.current) {
      return
    }
    sent.current = true
    setStopping(true)
    api.cancelShell(run.runId).catch((cause: unknown) => {
      // The run is over already, so its end frame either came or is on its
      // way: there is nothing left to stop and nothing to report.
      if (isUnknownRun(cause)) {
        return
      }
      sent.current = false
      setStopping(false)
      toasts.push('error', errorText(cause))
    })
  }
  return (
    <section ref={card} className={styles.shell} aria-label="Shell command" aria-busy="true">
      <Terminal command={run.command} output={run.output} follow />
      <div className={styles.row}>
        {/* A run another tab started carries no command: the frames do not
            have one, and the card must not claim to run it here. */}
        <span className={styles.status}>
          {run.command === '' ? 'Started elsewhere' : 'Running in the working directory…'}
        </span>
        <button
          type="button"
          className={styles.stop}
          aria-disabled={stopping ? true : undefined}
          onClick={stop}
        >
          {stopping ? 'Stopping…' : 'Stop the command'}
        </button>
      </div>
    </section>
  )
}
