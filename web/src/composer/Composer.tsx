import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'

import type { SessionStatus } from '../api/wire'
import { draftText, isDraftEmpty, type Draft } from './draft'
import { ContentEditable } from './editor/ContentEditable'
import editorStyles from './editor/Editor.module.css'
import { registerSubmitKeys } from './editor/keymap'
import QueueStrip from './QueueStrip'
import { useComposerEditor } from './useComposerEditor'
import styles from './Composer.module.css'

// Submission is one send: the draft, and the files attached to it.
export interface Submission {
  draft: Draft
  files: File[]
}

export interface ComposerProps {
  sessionId: string | null
  status: SessionStatus | undefined
  queued: string[]
  agentReady: boolean
  storage: Storage
  onSubmit(submission: Submission): Promise<boolean>
  onStop(): void
  onClearQueue(): void
  // toolbar holds the pickers (Tasks 14 to 16); above holds the cards
  // that sit over the editor (Tasks 11, 12 and 16).
  toolbar?: ReactNode
  above?: ReactNode
}

// canSend says whether a draft has something to send. The gateway refuses
// a prompt with no text, so a draft of blanks, or only a skill chip, waits.
function canSend(draft: Draft): boolean {
  return !isDraftEmpty(draft) && draftText(draft) !== ''
}

export default function Composer({
  sessionId,
  status,
  queued,
  agentReady,
  storage,
  onSubmit,
  onStop,
  onClearQueue,
  toolbar,
  above,
}: ComposerProps) {
  const { editor, draft, clear } = useComposerEditor(storage, sessionId)
  const [sending, setSending] = useState(false)
  // inFlight is read by the key handler, which outlives renders; the state
  // above only drives the button.
  const inFlight = useRef(false)
  const hintId = useId()
  const running = status === 'running' || status === 'pending_interaction'
  const ready = agentReady && canSend(draft) && !sending
  // currentSession follows the selection; the submit below captures the
  // session it sent for, so a send that finishes after a switch does not
  // clear the next session's draft.
  const currentSession = useRef(sessionId)
  currentSession.current = sessionId

  const submitRef = useRef<() => void>(() => undefined)
  submitRef.current = () => {
    if (inFlight.current || !agentReady || !canSend(draft)) {
      return
    }
    inFlight.current = true
    setSending(true)
    const target = sessionId
    void onSubmit({ draft, files: [] })
      .then((sent) => {
        if (sent && currentSession.current === target) {
          clear()
        }
      })
      .finally(() => {
        inFlight.current = false
        setSending(false)
      })
  }

  useEffect(
    () =>
      registerSubmitKeys(editor, {
        canSubmit: () => !inFlight.current,
        submit: () => submitRef.current(),
      }),
    [editor],
  )

  const onFormSubmit = (event: FormEvent) => {
    event.preventDefault()
    submitRef.current()
  }

  return (
    // The cards above the editor (argument forms, the plan handoff) carry
    // forms of their own, and a form may not nest in another, so they sit
    // beside the composer's form rather than inside it.
    <div className={styles.composer}>
      {above}
      <QueueStrip queued={queued} onClear={onClearQueue} />
      <form className={styles.form} aria-label="Composer" onSubmit={onFormSubmit}>
        <div className={styles.card}>
          <div className={editorStyles.wrap}>
            <ContentEditable
              editor={editor}
              editable
              className={editorStyles.root}
              aria-label="Message"
              aria-placeholder="Ask Crush to do something"
              aria-describedby={hintId}
            />
            {isDraftEmpty(draft) ? (
              <span className={editorStyles.placeholder} aria-hidden="true">
                Ask Crush to do something
              </span>
            ) : null}
          </div>
          <div className={styles.toolbar}>
            <div className={styles.tools}>{toolbar}</div>
            {running ? (
              <button type="button" className={styles.stop} onClick={onStop}>
                Stop
              </button>
            ) : null}
            <button
              type="submit"
              className={styles.send}
              disabled={!ready}
              title={agentReady ? undefined : 'Crush is starting'}
            >
              {running ? 'Queue' : 'Send'}
            </button>
          </div>
        </div>
        <p id={hintId} className={styles.hint}>
          Enter to send, Shift+Enter for a new line
        </p>
      </form>
    </div>
  )
}
