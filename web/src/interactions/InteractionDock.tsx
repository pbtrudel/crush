import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'

import { useToasts } from '../app/toasts'
import { isTurnActive } from '../chat/toolStatus'
import composerStyles from '../composer/Composer.module.css'
import { ownerSession, permissionCount, permissionFor, questionFor, type AppState, type AppStore } from '../store/app'
import { useStore, type Store } from '../store/store'
import { ApprovalCard } from './ApprovalCard'
import styles from './InteractionDock.module.css'
import { QuestionCard } from './QuestionCard'
import { progressFor, type QuestionProgress } from './questions'
import type { Resolver } from './resolve'

export interface InteractionDockProps {
  sessionId: string | null
  store: Store<AppState> & AppStore
  resolver: Resolver
  // onCardClosed hands the focus back to the editor: the last card left
  // while it held the focus.
  onCardClosed(): void
  // onStop cancels the open session's turn. The composer's own Stop is
  // hidden with it, so the dock carries one while a card stands in.
  onStop?(): void
}

export const approvalArrivalText = 'Crush is waiting for your approval.'
export const questionArrivalText = 'Crush has a question for you.'

// takesFocus reports whether a new card may take the focus: the person was
// in the composer the card hides, nowhere at all, or on the card before it.
function takesFocus(previousHadFocus: boolean): boolean {
  const active = document.activeElement
  return (
    previousHadFocus ||
    active === null ||
    active === document.body ||
    (active instanceof Element && active.closest('[data-composer]') !== null)
  )
}

// FocusLifetime reports, when it unmounts, whether the focus was inside its
// node at that moment (Ruling M6). A deleted component's layout effect
// cleanup runs before React detaches its node, so containment is read from
// the DOM while the focus is still there. A removed node's blur is no help:
// Chrome moves the focus to the body without firing one.
function FocusLifetime({
  node,
  onLeave,
  children,
}: {
  node: RefObject<HTMLElement>
  onLeave(held: boolean): void
  children: ReactNode
}) {
  const report = useRef(onLeave)
  report.current = onLeave
  useLayoutEffect(
    () => () => {
      report.current(node.current !== null && node.current.contains(document.activeElement))
    },
    [node],
  )
  return <>{children}</>
}

// InteractionDock shows the selected session's waiting request: its first
// permission, then its first question batch. The composer below it is
// concealed by the container while a card shows; nothing here unmounts it.
export default function InteractionDock({
  sessionId,
  store,
  resolver,
  onCardClosed,
  onStop,
}: InteractionDockProps) {
  const permission = useStore(store, (state) => permissionFor(state, sessionId))
  const total = useStore(store, (state) => permissionCount(state, sessionId))
  const question = useStore(store, (state) => questionFor(state, sessionId))
  const questions = useStore(store, (state) => state.questions)
  const status = useStore(store, (state) => state.sessions.find((row) => row.id === sessionId)?.status)
  const toasts = useToasts()
  // progress is each batch's page and answers, in memory only, so a session
  // switch and back finds them as the person left them. Nothing here reads
  // or writes a draft.
  const [progress] = useState(() => new Map<string, QuestionProgress>())
  const [, redraw] = useState(0)
  // dock is the focus the dock owns. A card leaving hands the focus back
  // only when the focus was still somewhere in here, so the Stop the dock
  // carries counts too, not the card alone (Ruling M6).
  const dock = useRef<HTMLDivElement>(null)
  // card is the section a new card focuses, and the one a leaving Stop
  // hands its focus to.
  const card = useRef<HTMLElement>(null)
  const stop = useRef<HTMLButtonElement>(null)
  // heldFocus is the last card's answer, reported by FocusLifetime as it
  // leaves: whether the focus was still somewhere in the dock when it went.
  const heldFocus = useRef(false)
  // previousSession tells an arrival from opening a session that already
  // held a card: only an arrival is announced.
  const previousSession = useRef(sessionId)
  // announced is the request ids the dock has already toasted, so a card is
  // announced once, however many times its effect runs (StrictMode's
  // double mount included).
  const announced = useRef(new Set<string>())

  const key = permission !== null ? `p:${permission.id}` : question !== null ? `q:${question.id}` : null

  const leave = useCallback((held: boolean) => {
    heldFocus.current = held
  }, [])

  // A Stop that leaves under the focus hands it to the card that stays:
  // the button unmounts on its own when the turn settles, and the card it
  // stood beside cannot take the key otherwise.
  const stopLeft = useCallback((held: boolean) => {
    if (held) {
      card.current?.focus()
    }
  }, [])

  // The focus decision belongs to the card that just appeared, and the
  // hand-back to the one that just left. Only a new card runs it; a frame
  // that replaces the request object alone keeps the focus where it is.
  useLayoutEffect(() => {
    const navigated = previousSession.current !== sessionId
    previousSession.current = sessionId
    if (key === null) {
      if (heldFocus.current) {
        heldFocus.current = false
        onCardClosed()
      }
      return
    }
    // The card root, never its first control: the question card's own field
    // Enter guard depends on the focus starting on the section.
    if (takesFocus(heldFocus.current)) {
      card.current?.focus()
      return
    }
    // A card that was already waiting in the session the person opened was
    // not an arrival: only a card that appears in the session already on
    // screen is announced.
    if (navigated) {
      return
    }
    if (!announced.current.has(key)) {
      announced.current.add(key)
      toasts.push('info', key.startsWith('p:') ? approvalArrivalText : questionArrivalText)
    }
  }, [key, sessionId, onCardClosed, toasts])

  // A batch that left the store, answered here or elsewhere, takes its
  // answers with it.
  useEffect(() => {
    for (const id of progress.keys()) {
      if (!questions.some((entry) => entry.id === id)) {
        progress.delete(id)
      }
    }
  }, [progress, questions])

  // The Stop stands only while a card does; without one the composer is
  // back and carries its own. The turn says whether there is anything to
  // stop.
  const stopShown = onStop !== undefined && key !== null && isTurnActive(status)

  // Each card is keyed by its request id, so the next request always mounts
  // its own card instead of inheriting the focus and the state of the one
  // that was answered. The focus lifetime is the dock root, not the card
  // section: the Stop inside it is the dock's focus too.
  return (
    <div ref={dock} className={styles.dock} data-interactions="">
      {permission !== null ? (
        <FocusLifetime key={`p:${permission.id}`} node={dock} onLeave={leave}>
          <ApprovalCard
            ref={card}
            request={permission}
            position={1}
            total={total}
            subagent={permission.session_id !== ownerSession(permission)}
            onAnswer={(action) => resolver.permission(permission, action)}
          />
        </FocusLifetime>
      ) : question !== null ? (
        <FocusLifetime key={`q:${question.id}`} node={dock} onLeave={leave}>
          <QuestionCard
            ref={card}
            batch={question}
            progress={progressFor(question, progress.get(question.id))}
            onProgress={(next) => {
              progress.set(question.id, next)
              redraw((tick) => tick + 1)
            }}
            onSubmit={(answers) => resolver.answer(question, answers)}
            onDismiss={() => resolver.dismiss(question)}
          />
        </FocusLifetime>
      ) : null}
      {/* The Stop looks like the composer's own, whose ink the composer
          colour test pins; the composer that offered it is concealed. It
          carries its own focus lifetime, so the focus it holds when it
          leaves goes to the card that stays. */}
      {stopShown ? (
        <FocusLifetime node={stop} onLeave={stopLeft}>
          <div className={styles.actions}>
            <button ref={stop} type="button" className={composerStyles.stop} onClick={() => onStop?.()}>
              Stop
            </button>
          </div>
        </FocusLifetime>
      ) : null}
    </div>
  )
}
