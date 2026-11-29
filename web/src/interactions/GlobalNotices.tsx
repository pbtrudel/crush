import { useEffect, useId, useRef, useState } from 'react'

import { useToasts } from '../app/toasts'
import { touchPrompt, type AppState, type AppStore } from '../store/app'
import { useStore, type Store } from '../store/store'
import { handBack } from './focus'
import styles from './GlobalNotices.module.css'
import { hostOf, webHref } from './signin/links'

export const touchArrivalText = 'Touch your security key to continue.'
export const awsArrivalText = 'AWS needs you to sign in: open the link in the AWS card.'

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
  const awsTitleId = useId()
  // hidden is the refresh the person hid; a refresh with another command
  // is a new one and shows again.
  const [hidden, setHidden] = useState<string | null>(null)
  const awsCommand = aws?.command ?? null
  // awsAnnounced is the refresh commands the tab has already toasted: a
  // frame that replaces the refresh, or a bootstrap re-applied while it
  // still runs, is the same news and StrictMode's second effect run too.
  const awsAnnounced = useRef(new Set<string>())
  useEffect(() => {
    if (awsCommand === null || awsAnnounced.current.has(awsCommand)) {
      return
    }
    awsAnnounced.current.add(awsCommand)
    toasts.push('info', awsArrivalText)
  }, [awsCommand, toasts])
  const showAws = aws !== null && hidden !== aws.command
  // webHref answers a page to open, or null: an address that is not a web
  // page is shown as the text it is, never as a link.
  const awsHref = aws === null ? null : webHref(aws.url)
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
        <section className={styles.notice} aria-labelledby={awsTitleId} data-notice="aws">
          <h2 id={awsTitleId} className={styles.title}>
            Refreshing AWS credentials
          </h2>
          <p className={styles.message}>
            Crush is running <code className={styles.command}>{aws.command}</code>
          </p>
          <div className={styles.row}>
            {aws.url === '' ? (
              <p className={styles.message}>Waiting for the sign-in address…</p>
            ) : awsHref === null ? (
              <span className={styles.address}>{aws.url}</span>
            ) : (
              <span className={styles.page}>
                <a className={styles.link} href={awsHref} target="_blank" rel="noopener noreferrer">
                  Open the AWS sign-in page
                </a>
                <span className={styles.host}>{hostOf(awsHref)}</span>
              </span>
            )}
            <button
              type="button"
              className={styles.button}
              onClick={() => {
                // The button goes with the card: the focus it holds moves
                // before the commit that takes it away.
                handBack()
                setHidden(aws.command)
              }}
            >
              Hide
            </button>
          </div>
        </section>
      ) : null}
    </div>
  )
}
