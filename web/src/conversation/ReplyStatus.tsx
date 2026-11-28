import { useEffect, useRef, useState } from 'react'

import type { SessionStatus } from '../api/wire'
import type { FinishPart } from '../chat/parts'
import { isTurnActive } from '../chat/toolStatus'
import styles from './Conversation.module.css'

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

export interface ReplyStatusProps {
  status: SessionStatus | undefined
  finish: FinishPart | null
}

// ReplyStatus is the log's one announcement. The previous status lives in a
// ref the effect reads and writes in one step, so StrictMode's second mount
// run sees an unchanged status and says nothing. ended is the turn end the
// status has spoken for: the gateway does not serialize the message and
// status frames, so the finish can land after the end, and the sentence is
// corrected in place rather than a second end announced.
export default function ReplyStatus({ status, finish }: ReplyStatusProps) {
  const [text, setText] = useState('')
  const previous = useRef(status)
  const ended = useRef(false)
  useEffect(() => {
    if (status === undefined) {
      return
    }
    const said = replyAnnouncement(previous.current, status, finish)
    const wasLive = isTurnActive(previous.current)
    previous.current = status
    if (said !== null) {
      ended.current = wasLive && !isTurnActive(status)
      setText(said)
      return
    }
    if (ended.current && !isTurnActive(status)) {
      setText(replySentence(finish))
    }
  }, [status, finish])
  if (status === undefined) {
    return null
  }
  return (
    <p role="status" aria-live="polite" aria-label="Reply status" className={styles.srOnly}>
      {text}
    </p>
  )
}
