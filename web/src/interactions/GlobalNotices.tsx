import { useEffect, useId, useRef } from 'react'

import { useToasts } from '../app/toasts'
import { touchPrompt, type AppState, type AppStore } from '../store/app'
import { useStore, type Store } from '../store/store'
import styles from './GlobalNotices.module.css'

export const touchArrivalText = 'Touch your security key to continue.'

// GlobalNotices shows what waits on the person outside any session: a
// security key touch, which only the key can answer, so the notice has no
// control and an info toast says it arrived once.
export default function GlobalNotices({ store }: { store: Store<AppState> & AppStore }) {
  const touch = useStore(store, touchPrompt)
  const toasts = useToasts()
  const touchTitleId = useId()
  const touchId = touch === null ? null : `${touch.source}:${touch.id}`
  // announced is the touch ids the tab has already toasted: a frame that
  // replaces the touch object, or a key touched again, is the same news.
  const announced = useRef(new Set<string>())
  useEffect(() => {
    if (touchId === null || announced.current.has(touchId)) {
      return
    }
    announced.current.add(touchId)
    toasts.push('info', touchArrivalText)
  }, [toasts, touchId])
  if (touch === null) {
    return null
  }
  return (
    <div className={styles.notices}>
      <section className={styles.notice} aria-labelledby={touchTitleId} data-notice="touch">
        <h2 id={touchTitleId} className={styles.title}>
          {touch.title}
        </h2>
        <p className={styles.message}>{touch.message}</p>
        {touch.details.map((line, index) => (
          <p key={index} className={styles.message}>
            {line}
          </p>
        ))}
      </section>
    </div>
  )
}
