import { useEffect, useRef, useState } from 'react'

import type { SessionStatus } from '../api/wire'
import type { FinishPart } from '../chat/parts'
import { isTurnActive } from '../chat/toolStatus'
import styles from './Conversation.module.css'

// replyAnnouncement answers what the status should say after a status
// change: a sentence when a live turn ends, '' when one starts, null to
// keep what it says. A pending interaction is a live turn, so the agent
// waiting for the person and running again is no end to announce.
export function replyAnnouncement(
  previous: SessionStatus | undefined,
  next: SessionStatus | undefined,
  finish: FinishPart | null,
): string | null {
  const wasLive = isTurnActive(previous)
  const isLive = isTurnActive(next)
  if (!wasLive && isLive) {
    return ''
  }
  if (!wasLive || isLive) {
    return null
  }
  if (finish?.reason === 'canceled') {
    return 'Reply canceled.'
  }
  if (finish?.reason === 'error') {
    return 'Reply failed.'
  }
  return 'Reply finished.'
}

export interface ReplyStatusProps {
  status: SessionStatus | undefined
  finish: FinishPart | null
}

// ReplyStatus is the log's one announcement. The previous status lives in a
// ref the effect reads and writes in one step, so StrictMode's second mount
// run sees an unchanged status and says nothing.
export default function ReplyStatus({ status, finish }: ReplyStatusProps) {
  const [text, setText] = useState('')
  const previous = useRef(status)
  useEffect(() => {
    const said = replyAnnouncement(previous.current, status, finish)
    previous.current = status
    if (said !== null) {
      setText(said)
    }
  }, [status, finish])
  return (
    <p role="status" aria-live="polite" aria-label="Reply status" className={styles.srOnly}>
      {text}
    </p>
  )
}
