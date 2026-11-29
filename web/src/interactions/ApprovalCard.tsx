import { clsx } from 'clsx'
import { forwardRef, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'

import type { PermissionRequest } from '../api/wire'
import { isComposingKey } from '../composer/editor/keymap'
import type { GrantAction } from './api'
import styles from './ApprovalCard.module.css'
import PermissionDetail from './PermissionDetail'

export interface ApprovalCardProps {
  request: PermissionRequest
  // position and total count the requests waiting for this session.
  position: number
  total: number
  // subagent says a subagent of the session asked, not the session itself.
  subagent: boolean
  // onAnswer settles one answer: it resolves once the request is handled
  // and rejects for a failure the person can retry.
  onAnswer(action: GrantAction): Promise<void>
}

// reflexMs is how long the card ignores Enter and Escape after it appears,
// and again after the last printable key on it: a key pressed by reflex, or
// as an IME commits, cannot answer for the person (Ruling M4).
const reflexMs = 600

// titleCase capitalises every word of an MCP name, the way the terminal's
// stringext.Capitalize does: underscores and dashes become spaces.
function titleCase(name: string): string {
  return name
    .replace(/[_-]/g, ' ')
    .replace(/(^|\s)(\p{Ll})/gu, (_whole, before: string, letter: string) => `${before}${letter.toUpperCase()}`)
}

// toolLabel names a tool the way the terminal does: an MCP tool as
// "Server → Tool" (internal/ui/dialog/permissions.go renderToolName), any
// other with underscores and dashes as spaces and a capital first letter.
function toolLabel(name: string): string {
  const mcp = /^mcp_([^_]+)_(.+)$/.exec(name)
  if (mcp !== null) {
    return `${titleCase(mcp[1])} → ${titleCase(mcp[2])}`
  }
  const spaced = name.replace(/[_-]/g, ' ')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

// inField reports a key that belongs to a text field inside the card.
function inField(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('input, textarea, select, [contenteditable]') !== null
}

// printable reports a key that writes a character. A modifier-only key, an
// arrow or a shortcut does not restart the reflex window.
function printable(event: KeyboardEvent<HTMLElement>): boolean {
  return event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey
}

// ApprovalCard asks for one permission. Enter allows and Escape denies from
// the card, and Enter denies a flagged request, as the terminal's dialog
// starts on Deny for one. A held key, an IME commit and a key pressed
// within the reflex window send nothing. Buttons use aria-disabled, not
// disabled, so the focus stays where it is.
export const ApprovalCard = forwardRef<HTMLElement, ApprovalCardProps>(function ApprovalCard(
  { request, position, total, subagent, onAnswer },
  ref,
) {
  const titleId = useId()
  const hintId = useId()
  const [busy, setBusy] = useState(false)
  const waiting = useRef(false)
  const mounted = useRef(true)
  // activeId is the request the card shows now: an answer that settles after
  // the card took another request must not clear that request's state.
  const activeId = useRef(request.id)
  // started and lastPrintable are timestamps, compared on keydown: no timer
  // runs, so a second mount under StrictMode cannot leave one behind.
  const started = useRef(performance.now())
  const lastPrintable = useRef(Number.NEGATIVE_INFINITY)
  // compositionEnded holds from compositionend to the next keyup: Safari
  // delivers the Enter that committed a composition after compositionend.
  const compositionEnded = useRef(false)
  const requestId = request.id

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // A new request starts the card, its state and its reflex window over. A
  // frame that replaces the request object alone does not: the reset is
  // keyed on the id, never on object identity.
  useEffect(() => {
    activeId.current = requestId
    started.current = performance.now()
    lastPrintable.current = Number.NEGATIVE_INFINITY
    waiting.current = false
    setBusy(false)
  }, [requestId])

  const danger = request.danger !== ''

  // answer settles one answer. A click on an approving button is refused
  // for the card's first window, because the card takes the composer's place
  // where Send and Stop sat; Deny is always available. The catch only clears
  // the state of the request the answer was sent for.
  const answer = (action: GrantAction, fromClick = false) => {
    if (waiting.current) {
      return
    }
    if (fromClick && action !== 'deny' && performance.now() - started.current < reflexMs) {
      return
    }
    const id = activeId.current
    waiting.current = true
    setBusy(true)
    onAnswer(action).catch(() => {
      if (mounted.current && activeId.current === id) {
        waiting.current = false
        setBusy(false)
      }
    })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const at = performance.now()
    // A focused button answers its own Enter and Space, and Chromium fires a
    // click per auto-repeat keydown. The card swallows that default action
    // while a held key, an IME commit or the reflex window says the press was
    // not meant for the button; otherwise the button acts.
    if (
      event.target instanceof Element &&
      event.target.closest('button, a[href]') !== null &&
      (event.key === 'Enter' || event.key === ' ')
    ) {
      if (
        !event.defaultPrevented &&
        (event.repeat ||
          isComposingKey(event.nativeEvent) ||
          compositionEnded.current ||
          at - Math.max(started.current, lastPrintable.current) < reflexMs)
      ) {
        event.preventDefault()
      }
      return
    }
    // A printable key restarts the window wherever it was typed on the card.
    if (printable(event)) {
      lastPrintable.current = at
    }
    if (event.defaultPrevented || inField(event.target)) {
      return
    }
    if (event.key !== 'Enter' && event.key !== 'Escape') {
      return
    }
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
      return
    }
    // A held key and an IME commit never answer, however long the card has
    // shown.
    if (event.repeat || isComposingKey(event.nativeEvent) || compositionEnded.current) {
      return
    }
    if (at - Math.max(started.current, lastPrintable.current) < reflexMs) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    answer(event.key === 'Enter' && !danger ? 'allow' : 'deny')
  }

  const strip = `${subagent ? 'A subagent is waiting for approval' : 'Waiting for approval'}${total > 1 ? ` · ${position} of ${total}` : ''}`
  const headline = `Allow ${toolLabel(request.tool_name)} to ${request.action === '' ? 'run' : request.action}?`

  return (
    <section
      ref={ref}
      className={styles.root}
      aria-labelledby={titleId}
      aria-describedby={hintId}
      aria-busy={busy}
      tabIndex={-1}
      data-approval={request.id}
      onKeyDown={onKeyDown}
      onKeyUpCapture={() => {
        compositionEnded.current = false
      }}
      onCompositionEndCapture={() => {
        compositionEnded.current = true
      }}
    >
      <div className={clsx(styles.card, danger && styles.danger)}>
        <p className={styles.strip}>{strip}</p>
        <div className={styles.body} role="group" aria-label="Approval details" tabIndex={0}>
          <h2 id={titleId} className={styles.headline}>
            {headline}
          </h2>
          {danger ? <p className={styles.warning}>Potentially dangerous: {request.danger}</p> : null}
          {request.description === '' ? null : <p className={styles.description}>{request.description}</p>}
          <PermissionDetail request={request} />
        </div>
        <div className={styles.actions}>
          <button
            type="button"
            className={clsx(styles.button, styles.reject)}
            aria-disabled={busy}
            onClick={() => answer('deny')}
          >
            Deny
          </button>
          <button
            type="button"
            className={clsx(styles.button, styles.approve)}
            aria-disabled={busy}
            onClick={() => answer('allow_session', true)}
          >
            Allow for session
          </button>
          <button
            type="button"
            className={clsx(styles.allow, styles.approve)}
            aria-disabled={busy}
            onClick={() => answer('allow', true)}
          >
            Allow
          </button>
        </div>
        <p id={hintId} className={styles.hint}>
          {danger ? 'Enter or Escape denies' : 'Enter allows, Escape denies'}
        </p>
      </div>
    </section>
  )
})
