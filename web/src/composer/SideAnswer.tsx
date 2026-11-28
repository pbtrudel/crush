import { useCallback, useEffect, useRef } from 'react'

import Markdown from '../chat/markdown/Markdown'
import styles from './Composer.module.css'

export interface SideAnswerProps {
  question: string
  answer: string
  onClose(): void
}

// SideAnswer shows a side question's answer over the editor. Neither the
// question nor the answer joins the conversation, so they live here and go
// when the card closes. It adds no live region of its own: the answer is
// reading matter the person asked for, not an announcement.
export default function SideAnswer({ question, answer, onClose }: SideAnswerProps) {
  // The focus that was on the editor (or another card) when this one
  // appeared goes back there on close, even if another card stays open.
  const returnTo = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const active = document.activeElement
    returnTo.current = active instanceof HTMLElement ? active : null
  }, [])

  const close = useCallback(() => {
    onClose()
    const target = returnTo.current
    if (target !== null && target.isConnected) {
      target.focus()
    }
  }, [onClose])

  // The latest handler, so the listener below is registered once and still
  // closes through the current prop. Escape shuts the card wherever the
  // focus is, unless the editor's menu took the key first.
  const latest = useRef(close)
  latest.current = close
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) {
        return
      }
      event.preventDefault()
      latest.current()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  return (
    <section className={styles.cardAbove} aria-label="Side question">
      <div className={styles.answerHead}>
        <p className={styles.answerQuestion}>{question}</p>
        <button type="button" className={styles.link} aria-label="Close the side answer" onClick={close}>
          Close
        </button>
      </div>
      <div className={styles.answer}>
        <Markdown source={answer} />
      </div>
    </section>
  )
}
