import { useCallback, useEffect, useRef, type KeyboardEvent } from 'react'

import Markdown from '../chat/markdown/Markdown'
import { isComposingKey } from './editor/keymap'
import styles from './Composer.module.css'

export interface SideAnswerProps {
  question: string
  answer: string
  onClose(): void
}

// SideAnswer shows a side question's answer over the editor. Neither the
// question nor the answer joins the conversation, so they live here and go
// when the card closes. It adds no live region of its own: the answer is
// reading matter the person asked for, not an announcement. Escape is the
// composer's key, not the document's, so the drawer and the toasts keep
// theirs.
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

  // Escape with the focus inside the card closes it through the same path
  // as the button, focus restore included. The key is taken here so the
  // composer's own Escape cannot unmount the card without giving the focus
  // back, and the drawer and the toasts never see it.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || isComposingKey(event.nativeEvent)) {
      return
    }
    event.preventDefault()
    close()
  }

  return (
    <section className={styles.cardAbove} aria-label="Side question" onKeyDown={onKeyDown}>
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
