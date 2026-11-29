import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'

import type { AwsSso } from '../api/wire'
import { useToasts } from '../app/toasts'
import { touchPrompt, type AppState, type AppStore } from '../store/app'
import { useStore, type Store } from '../store/store'
import { handBack } from './focus'
import styles from './GlobalNotices.module.css'
import { hostOf, webHref } from './signin/links'

export const touchArrivalText = 'Touch your security key to continue.'
export const awsArrivalText = 'AWS needs you to sign in: open the link in the AWS card.'

// AwsCard is one AWS SSO refresh's notice. A new refresh mounts its own
// card (the parent keys it on the store's count), and a card that goes
// while one of its controls holds the focus hands it back before React
// detaches the node (Ruling M6).
function AwsCard({ aws, onHide }: { aws: AwsSso; onHide(): void }) {
  const card = useRef<HTMLElement>(null)
  // The cleanup runs while the node is still in the DOM, so the focus it
  // is about to lose can be read there: a result, a Hide or a superseding
  // refresh must not leave it on the body.
  useLayoutEffect(
    () => () => {
      if (card.current !== null && card.current.contains(document.activeElement)) {
        handBack()
      }
    },
    [],
  )
  const titleId = useId()
  const href = webHref(aws.url)
  return (
    <section ref={card} className={styles.notice} aria-labelledby={titleId} data-notice="aws">
      <h2 id={titleId} className={styles.title}>
        Refreshing AWS credentials
      </h2>
      <p className={styles.message}>
        Crush is running <code className={styles.command}>{aws.command}</code>
      </p>
      <div className={styles.row}>
        {aws.url === '' ? (
          <p className={styles.message}>Waiting for the sign-in address…</p>
        ) : href === null ? (
          <span className={styles.address}>{aws.url}</span>
        ) : (
          <span className={styles.page}>
            <a className={styles.link} href={href} target="_blank" rel="noopener noreferrer">
              Open the AWS sign-in page
            </a>
            <span className={styles.host}>{hostOf(href)}</span>
          </span>
        )}
        <button type="button" className={styles.button} onClick={onHide}>
          Hide
        </button>
      </div>
    </section>
  )
}

// GlobalNotices shows what waits on the person outside any session: a
// security key touch, which only the key can answer, and an AWS SSO
// refresh, which runs in the terminal and only needs its page opened. Each
// arrival is an info toast said once; the refresh's card carries its
// command and a link, and its Hide puts it away for this refresh only. No
// dialog and no live region of their own: the toast is the announcement.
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

  const aws = useStore(store, (state) => state.awsSso)
  const refresh = useStore(store, (state) => state.awsSsoRefresh)
  // hidden is the refresh the person hid; the next refresh, even with the
  // same command, is a new card.
  const [hidden, setHidden] = useState<number | null>(null)
  // awsAnnounced is the refresh counts the tab has already toasted: a frame
  // that replaces the refresh object, a bootstrap applied again while it
  // still runs, and StrictMode's second effect run are the same news. A
  // refresh the tab never saw gets the next count and is announced.
  const awsAnnounced = useRef(new Set<number>())
  const awsRefresh = aws === null ? null : refresh
  useEffect(() => {
    if (awsRefresh === null || awsAnnounced.current.has(awsRefresh)) {
      return
    }
    awsAnnounced.current.add(awsRefresh)
    toasts.push('info', awsArrivalText)
  }, [awsRefresh, toasts])
  const showAws = aws !== null && hidden !== refresh
  if (touch === null && !showAws) {
    return null
  }
  return (
    <div className={styles.notices}>
      {touch === null ? null : (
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
      )}
      {showAws && aws !== null ? (
        <AwsCard key={refresh} aws={aws} onHide={() => setHidden(refresh)} />
      ) : null}
    </div>
  )
}
