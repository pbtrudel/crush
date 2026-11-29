import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type MutableRefObject,
} from 'react'

import { clsx } from 'clsx'

import type { SignInState } from '../../api/wire'
import { errorText, useToasts } from '../../app/toasts'
import CopyButton from '../../chat/CopyButton'
import { isComposingEvent } from '../../composer/editor/keymap'
import type { AppState, AppStore } from '../../store/app'
import { useStore, type Store } from '../../store/store'
import type { InteractionApi, SignInTarget } from '../api'
import modal from '../Modal.module.css'
import { swallowButtonKey, withinReflex } from '../reflex'
import { watchSignIn } from './completion'
import { hostOf, webHref } from './links'
import styles from './SignInDialog.module.css'
import { abandonStart, isStartAbandoned } from './start'

// FlowStart is a flow request in flight. generation is the signInGeneration
// read when the request left (Ruling M9): a signin frame that landed since
// is newer, whichever flow it names, so the answer is dropped instead of
// overwriting it.
export interface FlowStart {
  generation: number
  answer: Promise<SignInState>
}

export interface OAuthFlowProps {
  target: SignInTarget
  api: InteractionApi
  store: Store<AppState> & AppStore
  titleId: string
  // start is the request the dialog sent from the click that picked the
  // provider (Ruling M9). It is null when a flow already waits for the
  // provider, a flow the view picks up from the store, and when the dialog
  // opened on the provider directly: the view then offers its own button.
  start?: FlowStart | null
  // stopRef carries this view's stop function to the dialog, which calls it
  // from its own close and method-switch paths. Only the flow this view
  // owns is stopped; the store's current flow is never taken for it.
  stopRef?: MutableRefObject<(() => void) | null>
  onDone(state: SignInState): void
  onBack(): void
}

export const cancelledText = 'The sign-in was cancelled.'
export const replacedText = 'The sign-in was replaced by another one.'

// failedText stands in for a flow that ended without the gateway's own
// sentence, which every error frame carries.
const failedText = 'The sign-in did not finish. Try again.'

// waitingFlow answers the flow for target that still waits for the person,
// or null. A flow another tab started is one to pick up, never one to
// replace with a second start.
export function waitingFlow(flow: SignInState | null, target: SignInTarget): SignInState | null {
  return flow !== null && flow.provider === target.id && flow.state === 'waiting' ? flow : null
}

// startFlow sends a flow request from the caller's click handler, as
// Ruling M9 requires, and captures the generation its answer belongs to.
// The refusal is observed by the view; this catch only keeps a request
// whose view never mounted from becoming an unhandled rejection.
export function startFlow(
  api: Pick<InteractionApi, 'signInStart'>,
  store: Pick<Store<AppState>, 'get'>,
  target: SignInTarget,
): FlowStart {
  const generation = store.get().signInGeneration
  const answer = api.signInStart(target.id)
  void answer.catch(() => undefined)
  return { generation, answer }
}

// expiryText names the time a device code stops working, in the reader's
// own clock, and how long that is from now. A code past its time says so.
function expiryText(expiresAt: number, now: number): string {
  const minutes = Math.ceil((expiresAt * 1000 - now) / 60_000)
  if (minutes <= 0) {
    return 'The code has expired.'
  }
  const time = new Date(expiresAt * 1000).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  return `The code expires at ${time} (in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}).`
}

// OAuthFlow runs one provider's OAuth sign-in. It starts no flow by
// itself: the request comes from the click that opened the view, or from
// its own Start and Try again buttons. It owns the flow its request or its
// pickup named, follows that flow's frames and no other, and cancels a
// waiting flow only through the dialog's close and switch paths, never a
// cleanup (Ruling M9). A pasted code is a secret like a key: it lives in
// the field's DOM value only until it is sent.
export default function OAuthFlow({
  target,
  api,
  store,
  titleId,
  start = null,
  stopRef,
  onDone,
  onBack,
}: OAuthFlowProps) {
  const codeErrorId = useId()
  const toasts = useToasts()
  const flow = useStore(store, (state) => state.signIn)
  // flowId is the flow this view owns: one already waiting when the view
  // opened, one it picks up later, or the one its request answered. It is
  // never moved to another flow's id. A request the opener's click already
  // began wins over a flow that merely waits (Ruling M21): that flow is
  // what the store names when the answer lands.
  const [flowId, setFlowId] = useState<string | null>(() =>
    start === null ? (waitingFlow(store.get().signIn, target)?.flow_id ?? null) : null,
  )
  const [pending, setPending] = useState<FlowStart | null>(start)
  const [startFailure, setStartFailure] = useState<string | null>(null)
  const [codeRefusal, setCodeRefusal] = useState<string | null>(null)
  // checking is the owned flow whose code has been sent: the button says so
  // and a second send never leaves until the flow moves on or another flow
  // replaces it.
  const checking = useRef<string | null>(null)
  const [checkingShown, setCheckingShown] = useState(false)
  // now moves once a minute, so the code's remaining time stays true
  // without a timer re-rendering the view in a storm.
  const [now, setNow] = useState(() => Date.now())
  const code = useRef<HTMLInputElement | null>(null)
  // finished is the flow whose done state already reached the dialog: a
  // frame can repeat it, and StrictMode runs the effect twice.
  const finished = useRef<string | null>(null)
  // started is when the view appeared: a submit inside the first moment is
  // a key aimed at the composer the dialog replaced (Ruling M4).
  const started = useRef(performance.now())
  // lastCompositionEnd is when the field's IME composition ended; Safari
  // sends the committing Enter after that event (Ruling M7).
  const lastCompositionEnd = useRef(Number.NEGATIVE_INFINITY)
  // lastOwn keeps the last state the owned flow showed. When another flow
  // takes the store over, that state is what the view still reports: an
  // ended sign-in, never "Starting…" forever.
  const lastOwn = useRef<SignInState | null>(null)
  // answered is the request whose answer this view has handled. A close
  // after it landed settles the flow it created through the flow id, not
  // through the request again.
  const answered = useRef<FlowStart | null>(null)

  const matched = flow !== null && flowId !== null && flow.flow_id === flowId ? flow : null
  const replaced = flowId !== null && matched === null
  // ended is what the view says about a flow it no longer follows: the last
  // state it saw, or nothing when it never saw one.
  const ended = replaced ? lastOwn.current : matched
  const state = ended?.state

  // A waiting flow that appears after the view opened (another tab, a
  // resumed bootstrap) becomes the flow this view owns. A start in flight
  // is not interrupted by it: its own answer names the flow.
  useEffect(() => {
    if (flowId !== null || pending !== null) {
      return
    }
    const waiting = waitingFlow(flow, target)
    if (waiting !== null) {
      setFlowId(waiting.flow_id)
    }
  }, [flow, flowId, pending, target])

  // The last state of the owned flow survives the store moving on.
  useEffect(() => {
    if (matched !== null) {
      lastOwn.current = matched
    }
  }, [matched])

  // The request made by the click that opened the view is observed here,
  // never sent here (Ruling M9). Its answer is applied even after the view
  // is gone, because the flow it names is really running; only the view's
  // own state is dropped. A request the close or switch path abandoned is
  // settled by that path (start.ts), never adopted here.
  useEffect(() => {
    if (pending === null) {
      return
    }
    let live = true
    pending.answer.then(
      (answer) => {
        // StrictMode's second effect observes the same answer again, and
        // it is the live one: applying the answer twice writes the same
        // state, while the marker tells the close path it landed.
        answered.current = pending
        if (isStartAbandoned(pending)) {
          return
        }
        store.applySignIn(answer, pending.generation)
        if (live) {
          setFlowId(answer.flow_id)
        }
      },
      (cause: unknown) => {
        if (live && !isStartAbandoned(pending)) {
          setStartFailure(errorText(cause))
        }
      },
    )
    return () => {
      live = false
    }
  }, [pending, store])

  // A flow that reached done finishes the dialog once, from the store's
  // current state for the flow this view owns.
  useEffect(() => {
    if (matched === null || matched.state !== 'done' || finished.current === matched.flow_id) {
      return
    }
    finished.current = matched.flow_id
    onDone(matched)
  }, [matched, onDone])

  // A code the field no longer shows takes its value with it, however the
  // field leaves the page.
  const holdCode = useCallback((node: HTMLInputElement | null) => {
    if (node === null && code.current !== null) {
      code.current.value = ''
    }
    code.current = node
  }, [])

  const expiresAt = matched?.state === 'waiting' && matched.kind === 'device' ? matched.expires_at : undefined

  // The remaining time is read again when the code appears and recomputed
  // once a minute afterwards. The interval is cleared on unmount, and
  // StrictMode's second mount owns the one that survives.
  useEffect(() => {
    if (expiresAt === undefined) {
      return
    }
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [expiresAt])

  // A code sent for the owned flow keeps the form checking until that flow
  // leaves waiting or another flow takes its place.
  useEffect(() => {
    if (checking.current === null) {
      return
    }
    if (matched !== null && matched.flow_id === checking.current && matched.state === 'waiting') {
      return
    }
    checking.current = null
    setCheckingShown(false)
  }, [matched])

  // stop is the close intent the dialog lifts through stopRef: it cancels
  // only the flow this view owns and still shows waiting, and it notes a
  // flow the gateway is already saving so its done still speaks. A request
  // still in flight is abandoned, and its answer settles what it created
  // (start.ts).
  const stop = () => {
    if (pending !== null && answered.current !== pending) {
      abandonStart(api, store, toasts, pending)
    }
    if (flowId === null) {
      return
    }
    const current = store.get().signIn
    if (current === null || current.flow_id !== flowId) {
      return
    }
    if (current.state === 'waiting') {
      void api.signInCancel(flowId).catch((cause: unknown) => toasts.push('error', errorText(cause)))
      return
    }
    if (current.state === 'saving') {
      watchSignIn(flowId)
    }
  }

  // The dialog calls this view's stop from its close and method-switch
  // paths. The cleanup only lets the door close behind the view; it never
  // cancels a flow (Ruling M9).
  useEffect(() => {
    if (stopRef === undefined) {
      return
    }
    stopRef.current = stop
    return () => {
      if (stopRef.current === stop) {
        stopRef.current = null
      }
    }
  })

  // A browser flow with a code field offers the field in the flow's own
  // form; the view never takes the focus for it, because the page, not the
  // field, is the first thing the person has to open.
  const codeShown = matched?.state === 'waiting' && matched.kind === 'browser' && matched.code_entry === true

  // startAgain is the view's own start: the Start button and Try again both
  // send the request from their click handler (Ruling M9).
  const startAgain = () => {
    setStartFailure(null)
    setFlowId(null)
    lastOwn.current = null
    checking.current = null
    setCheckingShown(false)
    setPending(startFlow(api, store, target))
  }

  // cancel is the view's own close button: the same stop the dialog uses,
  // then back to the list.
  const cancel = () => {
    stop()
    if (code.current !== null) {
      code.current.value = ''
    }
    onBack()
  }

  // sendCode reads the field once, empties it before the request leaves,
  // and empties it again on a refusal.
  const sendCode = async () => {
    const node = code.current
    if (node === null || matched === null || checking.current !== null) {
      return
    }
    if (withinReflex(performance.now(), started.current, Number.NEGATIVE_INFINITY)) {
      node.focus()
      return
    }
    const value = node.value.trim()
    node.value = ''
    if (value === '') {
      node.focus()
      return
    }
    checking.current = matched.flow_id
    setCheckingShown(true)
    try {
      await api.signInCode(matched.flow_id, value)
      setCodeRefusal(null)
    } catch (cause) {
      checking.current = null
      setCheckingShown(false)
      setCodeRefusal(errorText(cause))
      // The field takes the focus again, so a screen reader reads the
      // refusal it now describes. A dialog that stands over this one owns
      // the focus: an inert field cannot take it.
      if (node.closest('[inert]') === null) {
        node.blur()
        node.focus()
      }
    }
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    void sendCode()
  }

  // Enter in the code field is the person's own submit, with or without
  // Shift. An Enter that ends an IME composition, one that lands in the
  // Safari window right after compositionend, or one the key repeats is
  // not (Ruling M7).
  const onFieldKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') {
      return
    }
    const at = performance.now()
    if (isComposingEvent(event.nativeEvent, at - lastCompositionEnd.current)) {
      if (!event.nativeEvent.isComposing) {
        event.preventDefault()
      }
      return
    }
    event.preventDefault()
    if (event.repeat) {
      return
    }
    void sendCode()
  }

  // A focused button answers its own Enter or Space, and Chromium fires a
  // click per auto-repeat keydown. The view swallows that default action
  // while a held key, an IME commit or the reflex window says the press
  // was not meant for it (Rulings M16 and M19).
  const onButtonKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return
    }
    const at = performance.now()
    swallowButtonKey(
      event,
      at,
      started.current,
      Number.NEGATIVE_INFINITY,
      isComposingEvent(event.nativeEvent, at - lastCompositionEnd.current),
    )
  }

  const href = matched === null ? null : webHref(matched.verification_url ?? '')
  const idle = flowId === null && pending === null && startFailure === null
  // A start on this provider replaces the gateway's one flow, so an idle
  // view says what it would stop before the person commits to it.
  const otherWaiting =
    idle && flow !== null && flow.state === 'waiting' && flow.provider !== target.id ? flow : null
  const actionsShown = !codeShown && matched?.state !== 'saving' && matched?.state !== 'done'

  return (
    <div className={modal.form}>
      <h2 id={titleId} className={modal.title}>
        Sign in to {target.name}
      </h2>
      {startFailure === null ? null : <p className={modal.error}>{startFailure}</p>}
      {idle ? (
        <>
          <p className={modal.message}>Crush starts the sign-in and shows what to do next.</p>
          {otherWaiting === null ? null : (
            <p className={modal.message}>
              This stops the sign-in to {otherWaiting.provider_name || otherWaiting.provider} that is waiting.
            </p>
          )}
          <div>
            <button type="button" className={modal.primary} data-autofocus="" onClick={startAgain} onKeyDown={onButtonKey}>
              Start the sign-in
            </button>
          </div>
        </>
      ) : null}
      {flowId === null && pending !== null && startFailure === null ? (
        <p className={modal.message}>Starting the sign-in…</p>
      ) : null}
      {matched?.state === 'waiting' && matched.kind === 'device' ? (
        <>
          <p className={modal.message}>Enter this code on the provider&apos;s page:</p>
          <code className={styles.code}>{matched.user_code}</code>
          <div className={styles.row}>
            {href === null ? null : (
              <a className={styles.link} href={href} target="_blank" rel="noopener noreferrer">
                Open {hostOf(href)}
              </a>
            )}
            <span onKeyDownCapture={onButtonKey}>
              <CopyButton text={matched.user_code ?? ''} label="Copy the code" />
            </span>
          </div>
          {expiresAt === undefined ? null : <p className={modal.message}>{expiryText(expiresAt, now)}</p>}
        </>
      ) : null}
      {matched?.state === 'waiting' && matched.kind === 'browser' ? (
        <>
          <p className={modal.message}>Finish the sign-in on the provider&apos;s page.</p>
          {href === null ? null : (
            <p className={clsx(styles.row, modal.message)}>
              <a className={styles.link} href={href} target="_blank" rel="noopener noreferrer">
                Open the sign-in page
              </a>
              <span className={styles.host}>{hostOf(href)}</span>
            </p>
          )}
          {matched.code_entry ? (
            <form className={modal.form} onSubmit={onSubmit}>
              <label className={modal.field}>
                Code from the page
                <input
                  ref={holdCode}
                  className={modal.input}
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  data-1p-ignore=""
                  data-lpignore="true"
                  data-bwignore=""
                  data-form-type="other"
                  aria-describedby={codeRefusal === null ? undefined : codeErrorId}
                  onKeyDown={onFieldKey}
                  onCompositionEnd={() => {
                    lastCompositionEnd.current = performance.now()
                  }}
                />
              </label>
              {codeRefusal === null ? null : (
                <p id={codeErrorId} className={modal.error}>
                  {codeRefusal}
                </p>
              )}
              <div className={modal.actions}>
                <button type="button" className={modal.button} onClick={cancel} onKeyDown={onButtonKey}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className={modal.button}
                  aria-disabled={checkingShown}
                  onKeyDown={onButtonKey}
                >
                  {checkingShown ? 'Checking the code…' : 'Send the code'}
                </button>
              </div>
            </form>
          ) : null}
        </>
      ) : null}
      {matched?.state === 'saving' ? <p className={modal.message}>Saving the sign-in…</p> : null}
      {state === 'error' ? <p className={modal.error}>{ended?.error ?? failedText}</p> : null}
      {state === 'cancelled' ? <p className={modal.message}>{cancelledText}</p> : null}
      {replaced && state !== 'error' && state !== 'cancelled' ? <p className={modal.message}>{replacedText}</p> : null}
      {actionsShown ? (
        <div className={modal.actions}>
          {state === 'error' || state === 'cancelled' || replaced || startFailure !== null ? (
            <button type="button" className={modal.primary} onClick={startAgain} onKeyDown={onButtonKey}>
              Try again
            </button>
          ) : null}
          <button type="button" className={modal.button} onClick={cancel} onKeyDown={onButtonKey}>
            {matched?.state === 'waiting' ? 'Cancel' : 'Back'}
          </button>
        </div>
      ) : null}
    </div>
  )
}
