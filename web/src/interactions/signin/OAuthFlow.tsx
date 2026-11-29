import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'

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
import { hostOf, webHref } from './links'
import styles from './SignInDialog.module.css'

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
  onDone(state: SignInState): void
  onBack(): void
}

export const cancelledText = 'The sign-in was cancelled.'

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
export function startFlow(api: InteractionApi, store: Store<AppState>, target: SignInTarget): FlowStart {
  const generation = store.get().signInGeneration
  const answer = api.signInStart(target.id)
  void answer.catch(() => undefined)
  return { generation, answer }
}

// expiryText names the time a device code stops working, in the reader's
// own clock, and how long that is from now.
function expiryText(expiresAt: number, now: number): string {
  const time = new Date(expiresAt * 1000).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  const minutes = Math.ceil((expiresAt * 1000 - now) / 60_000)
  if (minutes <= 0) {
    return `The code expires at ${time}.`
  }
  return `The code expires at ${time} (in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}).`
}

// OAuthFlow runs one provider's OAuth sign-in. It starts no flow by
// itself: the request comes from the click that opened the view, or from
// its own Start and Try again buttons. It follows the gateway's frames and
// cancels a waiting flow when the person cancels or closes the dialog; a
// remount never cancels (Ruling M9). A pasted code is a secret like a key:
// it lives in the field's DOM value only until it is sent.
export default function OAuthFlow({
  target,
  api,
  store,
  titleId,
  start = null,
  onDone,
  onBack,
}: OAuthFlowProps) {
  const codeErrorId = useId()
  const toasts = useToasts()
  const flow = useStore(store, (state) => state.signIn)
  // flowId is the flow this view owns. A waiting flow that was already in
  // the store when the view opened is adopted by the render below; a flow
  // this view's request answered is recorded here.
  const [flowId, setFlowId] = useState<string | null>(
    () => waitingFlow(store.get().signIn, target)?.flow_id ?? null,
  )
  const [pending, setPending] = useState<FlowStart | null>(start)
  const [startFailure, setStartFailure] = useState<string | null>(null)
  const [codeRefusal, setCodeRefusal] = useState<string | null>(null)
  // now moves once a minute, so the code's remaining time stays true
  // without a timer re-rendering the view in a storm.
  const [now, setNow] = useState(() => Date.now())
  const code = useRef<HTMLInputElement>(null)
  // sending is the one-request guard for the code form: a second Enter or
  // a click while the code is out must not send it twice.
  const sending = useRef(false)
  // finished is the flow whose done state already reached the dialog: a
  // frame can repeat it, and StrictMode runs the effect twice.
  const finished = useRef<string | null>(null)
  // started is when the view appeared: a submit inside the first moment is
  // a key aimed at the composer the dialog replaced (Ruling M4).
  const started = useRef(performance.now())
  // lastCompositionEnd is when the field's IME composition ended; Safari
  // sends the committing Enter after that event (Ruling M7).
  const lastCompositionEnd = useRef(Number.NEGATIVE_INFINITY)

  const adopted = waitingFlow(flow, target)
  const ownFlow = flow !== null && flow.flow_id === (flowId ?? adopted?.flow_id ?? null) ? flow : null
  const state = ownFlow?.state

  // The request made by the click that opened the view is observed here,
  // never sent here (Ruling M9). Its answer is applied even after the view
  // is gone, because the flow it names is really running; only the view's
  // own state is dropped.
  useEffect(() => {
    if (pending === null) {
      return
    }
    let live = true
    pending.answer.then(
      (answer) => {
        store.applySignIn(answer, pending.generation)
        if (live) {
          setFlowId(answer.flow_id)
        }
      },
      (cause: unknown) => {
        if (live) {
          setStartFailure(errorText(cause))
        }
      },
    )
    return () => {
      live = false
    }
  }, [pending, store])

  // A flow that reached done finishes the dialog once.
  useEffect(() => {
    if (ownFlow === null || ownFlow.state !== 'done' || finished.current === ownFlow.flow_id) {
      return
    }
    finished.current = ownFlow.flow_id
    onDone(ownFlow)
  }, [onDone, ownFlow])

  // A view that goes empties the code field, whatever closed it.
  useEffect(() => {
    const node = code.current
    return () => {
      if (node !== null) {
        node.value = ''
      }
    }
  }, [])

  const expiresAt = state === 'waiting' && ownFlow?.kind === 'device' ? ownFlow.expires_at : undefined

  // The remaining time is recomputed once a minute while a code waits. The
  // interval is cleared on unmount, and StrictMode's second mount owns the
  // one that survives.
  useEffect(() => {
    if (expiresAt === undefined) {
      return
    }
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [expiresAt])

  // A browser flow with a code field offers the field in the flow's own
  // form; the view never takes the focus for it, because the page, not the
  // field, is the first thing the person has to open.
  const codeShown = state === 'waiting' && ownFlow?.kind === 'browser' && ownFlow.code_entry === true

  // startAgain is the view's own start: the Start button and Try again both
  // send the request from their click handler (Ruling M9).
  const startAgain = () => {
    setStartFailure(null)
    setFlowId(null)
    setPending(startFlow(api, store, target))
  }

  // cancel stops a flow the person leaves: only a waiting flow is
  // cancellable, and only the dialog's own cancel path calls this, never a
  // cleanup (Ruling M9).
  const cancel = () => {
    if (ownFlow !== null && ownFlow.state === 'waiting') {
      void api.signInCancel(ownFlow.flow_id).catch((cause: unknown) => toasts.push('error', errorText(cause)))
    }
    if (code.current !== null) {
      code.current.value = ''
    }
    onBack()
  }

  // sendCode reads the field once, empties it before the request leaves,
  // and empties it again on a refusal.
  const sendCode = async () => {
    const node = code.current
    if (node === null || ownFlow === null || sending.current) {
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
    sending.current = true
    try {
      await api.signInCode(ownFlow.flow_id, value)
      setCodeRefusal(null)
    } catch (cause) {
      setCodeRefusal(errorText(cause))
      // The field takes the focus again, so a screen reader reads the
      // refusal it now describes. A dialog that stands over this one owns
      // the focus: an inert field cannot take it.
      if (node.closest('[inert]') === null) {
        node.blur()
        node.focus()
      }
    } finally {
      sending.current = false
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

  const href = ownFlow === null ? null : webHref(ownFlow.verification_url ?? '')
  const idle = ownFlow === null && pending === null && startFailure === null

  return (
    <div className={modal.form}>
      <h2 id={titleId} className={modal.title}>
        Sign in to {target.name}
      </h2>
      {startFailure === null ? null : <p className={modal.error}>{startFailure}</p>}
      {idle ? (
        <>
          <p className={modal.message}>Crush starts the sign-in and shows what to do next.</p>
          <div>
            <button type="button" className={modal.primary} data-autofocus="" onClick={startAgain} onKeyDown={onButtonKey}>
              Start the sign-in
            </button>
          </div>
        </>
      ) : null}
      {ownFlow === null && pending !== null && startFailure === null ? (
        <p className={modal.message}>Starting the sign-in…</p>
      ) : null}
      {state === 'waiting' && ownFlow?.kind === 'device' ? (
        <>
          <p className={modal.message}>Enter this code on the provider&apos;s page:</p>
          <code className={styles.code}>{ownFlow.user_code}</code>
          <div className={styles.row}>
            {href === null ? null : (
              <a className={styles.link} href={href} target="_blank" rel="noopener noreferrer">
                Open {hostOf(href)}
              </a>
            )}
            <span onKeyDownCapture={onButtonKey}>
              <CopyButton text={ownFlow.user_code ?? ''} label="Copy the code" />
            </span>
          </div>
          {expiresAt === undefined ? null : <p className={modal.message}>{expiryText(expiresAt, now)}</p>}
        </>
      ) : null}
      {state === 'waiting' && ownFlow?.kind === 'browser' ? (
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
          {ownFlow.code_entry ? (
            <form className={modal.form} onSubmit={onSubmit}>
              <label className={modal.field}>
                Code from the page
                <input
                  ref={code}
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
                <button type="submit" className={modal.button} onKeyDown={onButtonKey}>
                  Send the code
                </button>
              </div>
            </form>
          ) : null}
        </>
      ) : null}
      {state === 'saving' ? <p className={modal.message}>Saving the sign-in…</p> : null}
      {state === 'error' ? <p className={modal.error}>{ownFlow?.error ?? failedText}</p> : null}
      {state === 'cancelled' ? <p className={modal.message}>{cancelledText}</p> : null}
      {codeShown ? null : (
        <div className={modal.actions}>
          {state === 'error' || state === 'cancelled' || startFailure !== null ? (
            <button type="button" className={modal.primary} onClick={startAgain} onKeyDown={onButtonKey}>
              Try again
            </button>
          ) : null}
          <button type="button" className={modal.button} onClick={cancel} onKeyDown={onButtonKey}>
            {state === 'waiting' ? 'Cancel' : 'Back'}
          </button>
        </div>
      )}
    </div>
  )
}
