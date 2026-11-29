import { useEffect, useRef, useState } from 'react'

import type { SessionStatus } from '../api/wire'
import type { FinishPart } from '../chat/parts'
import { isTurnActive } from '../chat/toolStatus'
import styles from './Conversation.module.css'

// replySettleMs is how long a turn end waits for the message that carries
// its finish. The gateway publishes the status and the message from
// different brokers, so the finish can land just after the end; a short
// settle lets the status say the right word once instead of correcting it.
export const replySettleMs = 300

// replySentence is what the status says for one ended turn.
function replySentence(finish: FinishPart | null): string {
  if (finish?.reason === 'canceled') {
    return 'Reply canceled.'
  }
  if (finish?.reason === 'error') {
    return 'Reply failed.'
  }
  return 'Reply finished.'
}

// replyAnnouncement answers what the status should say after a status
// change: a sentence when a live turn ends, '' when one starts, null to
// keep what it says. A pending interaction is a live turn, so the agent
// waiting for the person and running again is no end to announce. A
// missing session row is no end either: the log may not know the session
// yet, so the status stays quiet.
export function replyAnnouncement(
  previous: SessionStatus | undefined,
  next: SessionStatus | undefined,
  finish: FinishPart | null,
): string | null {
  if (next === undefined) {
    return null
  }
  const wasLive = isTurnActive(previous)
  const isLive = isTurnActive(next)
  if (!wasLive && isLive) {
    return ''
  }
  if (!wasLive || isLive) {
    return null
  }
  return replySentence(finish)
}

// endedFinish answers the finish a turn end can speak. A tool_use finish
// hands the turn to a tool: the reply has not ended, so it is treated like
// a finish that has not arrived and settles for the one that has.
function endedFinish(finish: FinishPart | null): FinishPart | null {
  return finish !== null && finish.reason === 'tool_use' ? null : finish
}

export interface ReplyStatusProps {
  status: SessionStatus | undefined
  finish: FinishPart | null
}

// ReplyStatus is the log's one announcement. The previous status lives in a
// ref the effect reads and writes in one step, so StrictMode's second mount
// run sees an unchanged status and says nothing. A turn that ends with its
// finish speaks at once; one that ends before the finish lands settles for
// replySettleMs, and the finish that arrives inside that window is the word
// it speaks. A tool_use finish is not an end and settles the same way. Once
// spoken, a later finish change while the session stays idle is not a new
// end and is never spoken again. The settle timer lives in one effect, so a
// new turn, a session switch or an unmount clears it.
export default function ReplyStatus({ status, finish }: ReplyStatusProps) {
  const [text, setText] = useState('')
  // settling is a turn end whose finish has not arrived yet: the sentence
  // waits for the finish or the settle timeout.
  const [settling, setSettling] = useState(false)
  const previous = useRef(status)
  useEffect(() => {
    if (status === undefined) {
      return
    }
    const ended = endedFinish(finish)
    const said = replyAnnouncement(previous.current, status, ended)
    previous.current = status
    if (said === '') {
      setSettling(false)
      setText('')
      return
    }
    if (said !== null) {
      if (ended === null) {
        setSettling(true)
      } else {
        setSettling(false)
        setText(said)
      }
      return
    }
    // The finish of the turn that just ended landed while the session was
    // already idle: it is the word this turn end speaks.
    if (settling && !isTurnActive(status) && ended !== null) {
      setSettling(false)
      setText(replySentence(ended))
    }
  }, [status, finish, settling])
  useEffect(() => {
    if (!settling) {
      return
    }
    const timer = window.setTimeout(() => {
      setSettling(false)
      setText('Reply finished.')
    }, replySettleMs)
    return () => window.clearTimeout(timer)
  }, [settling])
  return (
    <p role="status" aria-live="polite" aria-label="Reply status" className={styles.srOnly}>
      {text}
    </p>
  )
}
