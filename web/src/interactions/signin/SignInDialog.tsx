import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'

import type { SignInState } from '../../api/wire'
import { errorText, useToasts } from '../../app/toasts'
import { isComposingKey } from '../../composer/editor/keymap'
import type { AppState, AppStore } from '../../store/app'
import type { Store } from '../../store/store'
import type { InteractionApi, SignInTarget } from '../api'
import Modal, { writesText } from '../Modal'
import modal from '../Modal.module.css'
import { buttonKey, withinReflex } from '../reflex'
import { announceSignIn, signedInText } from './completion'
import KeyForm from './KeyForm'
import OAuthFlow, { startFlow, waitingFlow, type FlowStart } from './OAuthFlow'
import type { SignInLauncher, SignInRequest } from './launcher'
import { firstOfferedMethod, offeredTargets, rememberProviders } from './providers'
import { abandonStart } from './start'
import styles from './SignInDialog.module.css'

export interface SignInDialogProps {
  api: InteractionApi
  // store is the tab's store: the dialog reads the flow a reload or another
  // tab left waiting before it starts one of its own, cancels it when the
  // dialog closes, and OAuthFlow applies every route answer through it with
  // the signInGeneration captured when the request began (Ruling M9).
  store: Store<AppState> & AppStore
  launcher: SignInLauncher
  // request must be the object launcher.get() returned: the dialog and the
  // watcher compare it by identity, so a copy would close a dialog the
  // launcher still holds open.
  request: SignInRequest
}

export type SignInView =
  | { kind: 'list' }
  | { kind: 'key'; target: SignInTarget }
  | { kind: 'oauth'; target: SignInTarget; start: FlowStart | null }

// askedNote explains an open on a provider the gateway did not offer,
// instead of leaving the person on a list they did not ask for.
const askedNote = 'Crush cannot sign in to that provider here.'

// hasBoth reports a provider the dialog can sign in to either way.
function hasBoth(target: SignInTarget): boolean {
  return target.methods.includes('oauth') && target.methods.includes('api_key')
}

// viewFor opens a provider on its first offered method. The OAuth branch is
// a request-less view: the caller adds the flow its click starts.
function viewFor(target: SignInTarget, method?: string): SignInView {
  const chosen = method ?? firstOfferedMethod(target)
  return chosen === 'oauth' ? { kind: 'oauth', target, start: null } : { kind: 'key', target }
}

// SignInDialog lists the providers Crush can sign in to and runs one
// sign-in. It opens on the provider it was asked for, once the list says
// how that provider signs in. A dialog that opened while the person was
// typing keeps the focus the Modal put on it, so the first key they type is
// not the provider's (Ruling M4); a provider they pick afterwards moves the
// focus into the form it opens.
export default function SignInDialog({ api, store, launcher, request }: SignInDialogProps) {
  const titleId = useId()
  const toasts = useToasts()
  const [targets, setTargets] = useState<SignInTarget[] | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [view, setView] = useState<SignInView>({ kind: 'list' })
  // oauthStop is the mounted OAuth view's stop function. The dialog's close
  // and method-switch paths call it, so only the flow that view owns is
  // cancelled (Ruling M9, fix round).
  const oauthStop = useRef<(() => void) | null>(null)
  // started is when the dialog appeared: an Escape or a Close in its first
  // moment may have been aimed at the composer, so it waits for the reflex
  // window, never a timer (Rulings M7 and M19).
  const started = useRef(performance.now())
  // openerWritesText is what the Modal saw when the dialog opened. It is
  // read at the first render, before the Modal places the focus.
  const openerWritesText = useRef(writesText(document.activeElement))
  // picked says the form came from the person's click or Enter, not from
  // the provider the launcher asked for.
  const picked = useRef(false)
  // returning is the provider whose view a Back or a Cancel just left. A
  // list that shows again focuses that provider's own row, so the focus
  // never falls to the body under a dialog that is still open (Escape and
  // Tab keep reaching it).
  const returning = useRef<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    api.signInProviders(controller.signal).then(
      (list) => {
        if (controller.signal.aborted) {
          return
        }
        const offered = offeredTargets(list)
        rememberProviders(offered)
        setTargets(offered)
        setNote(null)
        // A flow that still waits, from a reload or another tab, is picked
        // up instead of replaced by a second start. The person's own
        // provider wins over a flow for another one.
        const waiting = store.get().signIn
        const resumed =
          waiting !== null &&
          waiting.state === 'waiting' &&
          (request.provider === null || waiting.provider === request.provider)
            ? offered.find((target) => target.id === waiting.provider)
            : undefined
        const asked = offered.find((target) => target.id === request.provider)
        const askedView = asked === undefined ? null : viewFor(asked)
        // A request the opener's click already began wins over a flow that
        // merely waits (Ruling M21): that is the one the person asked for.
        if (askedView !== null && askedView.kind === 'oauth' && request.start) {
          setView({ ...askedView, start: request.start })
          return
        }
        if (resumed !== undefined) {
          setView({ kind: 'oauth', target: resumed, start: null })
          return
        }
        if (askedView !== null) {
          // A start the provider's offered method no longer shows has no
          // view of its own; it must not wait invisibly.
          abandonStart(api, store, toasts, request.start)
          setView(askedView)
          return
        }
        if (request.provider !== null) {
          setNote(askedNote)
          abandonStart(api, store, toasts, request.start)
        }
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) {
          setFailure(errorText(cause))
          abandonStart(api, store, toasts, request.start)
        }
      },
    )
    return () => controller.abort()
  }, [api, request, store, toasts])

  // A start the dialog never gave to a view is abandoned when the dialog
  // goes (Ruling M21): its answer cancels the flow it created instead of
  // leaving one waiting that nobody can see. A StrictMode remount, and a
  // request the launcher still names, are not a close.
  useEffect(() => {
    return () => {
      const start = request.start ?? null
      if (start === null || launcher.get() === request) {
        return
      }
      if (view.kind === 'oauth' && view.start === start) {
        return
      }
      abandonStart(api, store, toasts, start)
    }
  }, [api, launcher, request, store, toasts, view])

  // A form the person opens takes the focus. One that opens on the provider
  // the launcher asked for keeps the Modal's choice when the opener writes
  // text (Ruling M4). An OAuth view with a Start button focuses it; one
  // that is already starting focuses the dialog itself, so a key pressed
  // on the way in lands nowhere and Escape still reaches the dialog.
  useEffect(() => {
    const dialog = document.getElementById(titleId)?.closest('[role="dialog"]') ?? null
    if (!(dialog instanceof HTMLElement) || dialog.closest('[inert]') !== null) {
      return
    }
    if (view.kind === 'list') {
      // The list a view came back to focuses the provider it came from; a
      // list that simply appears is the Modal's to focus.
      const left = returning.current
      returning.current = null
      if (left === null) {
        return
      }
      const row = [...dialog.querySelectorAll<HTMLElement>('[data-provider]')].find(
        (node) => node.getAttribute('data-provider') === left,
      )
      ;(row ?? dialog).focus()
      return
    }
    if (!picked.current && openerWritesText.current) {
      return
    }
    const target = dialog.querySelector<HTMLElement>('[data-autofocus]') ?? dialog
    target.focus()
  }, [titleId, view])

  // openView builds a provider's view and, for OAuth, sends the flow request
  // from the click handler that asked for it (Ruling M9). A flow already
  // waiting for the provider is picked up instead.
  const openView = (target: SignInTarget, method?: string): SignInView => {
    const next = viewFor(target, method)
    if (next.kind !== 'oauth') {
      return next
    }
    return waitingFlow(store.get().signIn, next.target) === null
      ? { ...next, start: startFlow(api, store, next.target) }
      : next
  }

  const close = () => {
    if (withinReflex(performance.now(), started.current, Number.NEGATIVE_INFINITY)) {
      return
    }
    // The mounted OAuth view stops the flow it owns; a view whose flow was
    // replaced has nothing of its own to stop (fix round, Ruling M9).
    oauthStop.current?.()
    launcher.close()
  }

  const pick = (target: SignInTarget) => {
    picked.current = true
    setView(openView(target))
  }

  // back leaves a view for the list and names the provider the list has to
  // focus.
  const back = (target: SignInTarget) => {
    returning.current = target.id
    setView({ kind: 'list' })
  }

  // The switch leaves the method on screen for the other one: a waiting
  // flow is cancelled, and a flow to switch to starts from this click.
  const switchMethod = () => {
    if (view.kind === 'list') {
      return
    }
    picked.current = true
    const target = view.target
    if (view.kind === 'oauth') {
      oauthStop.current?.()
      setView({ kind: 'key', target })
      return
    }
    setView(openView(target, 'oauth'))
  }

  // The answer belongs to the dialog that asked: a person who closed it and
  // opened another one keeps the new one open (Ruling M20). The flow's own
  // provider name is the one to toast when it has one, and a flow the
  // watcher already announced is not toasted twice.
  const done = (target: SignInTarget, state?: SignInState) => {
    if (state === undefined || announceSignIn(state.flow_id)) {
      toasts.push('info', signedInText(state?.provider_name || target.name))
    }
    if (launcher.get() === request) {
      launcher.close()
    }
  }

  // A focused button answers its own Enter or Space, and Chromium fires a
  // click per auto-repeat keydown. The dialog swallows that default action
  // while a held key or an IME commit says the press was not meant for it
  // (Ruling M16).
  const onButtonKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    buttonKey(event, started.current, Number.NEGATIVE_INFINITY, () => isComposingKey(event.nativeEvent))
  }

  return (
    <Modal labelledBy={titleId} onEscape={close}>
      {view.kind === 'key' ? (
        <KeyForm
          target={view.target}
          api={api}
          titleId={titleId}
          onDone={() => done(view.target)}
          onBack={() => back(view.target)}
        />
      ) : null}
      {view.kind === 'oauth' ? (
        <OAuthFlow
          key={view.target.id}
          target={view.target}
          api={api}
          store={store}
          titleId={titleId}
          start={view.start}
          stopRef={oauthStop}
          onDone={(state) => done(view.target, state)}
          onBack={() => back(view.target)}
        />
      ) : null}
      {view.kind === 'list' ? (
        <div className={modal.form}>
          <h2 id={titleId} className={modal.title}>
            Sign in to a provider
          </h2>
          {failure !== null ? <p className={modal.error}>{failure}</p> : null}
          {note !== null ? <p className={modal.message}>{note}</p> : null}
          {targets === null && failure === null ? <p className={modal.message}>Loading providers…</p> : null}
          {targets !== null && targets.length === 0 ? (
            <p className={modal.message}>No provider can be signed in to here.</p>
          ) : null}
          {targets === null || targets.length === 0 ? null : (
            <ul className={styles.list}>
              {targets.map((target) => (
                <li key={target.id}>
                  <button
                    type="button"
                    className={styles.provider}
                    data-provider={target.id}
                    onClick={() => pick(target)}
                    onKeyDown={onButtonKey}
                  >
                    {target.name}
                    {target.configured ? <span className={styles.status}> Configured</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className={modal.actions}>
            <button type="button" className={modal.button} onClick={close} onKeyDown={onButtonKey}>
              Close
            </button>
          </div>
        </div>
      ) : null}
      {view.kind !== 'list' && hasBoth(view.target) ? (
        <div className={modal.actions}>
          <button type="button" className={modal.button} onClick={switchMethod} onKeyDown={onButtonKey}>
            {view.kind === 'key' ? "Use the provider's sign-in page instead" : 'Use an API key instead'}
          </button>
        </div>
      ) : null}
    </Modal>
  )
}
