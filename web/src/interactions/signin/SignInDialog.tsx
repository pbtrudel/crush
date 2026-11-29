import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'

import { errorText, useToasts } from '../../app/toasts'
import { isComposingKey } from '../../composer/editor/keymap'
import type { AppState, AppStore } from '../../store/app'
import type { Store } from '../../store/store'
import type { InteractionApi, SignInTarget } from '../api'
import Modal from '../Modal'
import modal from '../Modal.module.css'
import { swallowButtonKey, withinReflex } from '../reflex'
import KeyForm from './KeyForm'
import type { SignInLauncher, SignInRequest } from './launcher'
import styles from './SignInDialog.module.css'

export interface SignInDialogProps {
  api: InteractionApi
  // store is the tab's store: Task 11 reads the OAuth flow from it and
  // reads the signInGeneration M9 captures before passing a route's answer
  // to applySignIn. A key sign-in answers with a result, not a flow state,
  // so there is nothing here to apply.
  store: Store<AppState> & AppStore
  launcher: SignInLauncher
  request: SignInRequest
}

export type SignInView = { kind: 'list' } | { kind: 'key'; target: SignInTarget }

// offeredMethods are the methods this dialog can run. Task 11 widens it.
export const offeredMethods: readonly string[] = ['api_key']

export function signedInText(name: string): string {
  return `Signed in to ${name}.`
}

// viewFor opens a provider on its default method the dialog can run.
function viewFor(target: SignInTarget): SignInView {
  return { kind: 'key', target }
}

// textEntry is what the Modal treats as writing text (Ruling M4).
const textEntry = 'input, textarea, [contenteditable="true"]'

// writesText reports a focus that would take a key typed on the way in.
function writesText(node: Element | null): boolean {
  return node !== null && node.closest(textEntry) !== null
}

// SignInDialog lists the providers Crush can sign in to and runs one
// sign-in. It opens on the provider it was asked for, once the list says
// how that provider signs in. A dialog that opened while the person was
// typing keeps the focus the Modal put on it, so the first key they type
// is not the provider's (Ruling M4); a provider they pick afterwards moves
// the focus into the key form.
export default function SignInDialog({ api, launcher, request }: SignInDialogProps) {
  const titleId = useId()
  const toasts = useToasts()
  const [targets, setTargets] = useState<SignInTarget[] | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [view, setView] = useState<SignInView>({ kind: 'list' })
  // started is when the dialog appeared: an Escape or a Close in its first
  // moment may have been aimed at the composer, so it waits for the reflex
  // window, never a timer (Rulings M7 and M19).
  const started = useRef(performance.now())
  // openerWritesText is what the Modal saw when the dialog opened. It is
  // read at the first render, before the Modal places the focus.
  const openerWritesText = useRef(writesText(document.activeElement))
  // picked says the key form came from the person's click or Enter, not
  // from the provider the launcher asked for.
  const picked = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    api.signInProviders(controller.signal).then(
      (list) => {
        if (controller.signal.aborted) {
          return
        }
        const offered = list.filter((target) => target.methods.some((method) => offeredMethods.includes(method)))
        setTargets(offered)
        const asked = offered.find((target) => target.id === request.provider)
        if (asked !== undefined) {
          setView(viewFor(asked))
        }
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) {
          setFailure(errorText(cause))
        }
      },
    )
    return () => controller.abort()
  }, [api, request.provider])

  // A key form the person chose takes the focus. One that opens on the
  // provider the launcher asked for keeps the Modal's choice when the
  // opener writes text (Ruling M4).
  useEffect(() => {
    if (view.kind !== 'key') {
      return
    }
    if (!picked.current && openerWritesText.current) {
      return
    }
    const dialog = document.getElementById(titleId)?.closest('[role="dialog"]') ?? null
    if (dialog === null || dialog.closest('[inert]') !== null) {
      return
    }
    dialog.querySelector<HTMLInputElement>('input')?.focus()
  }, [titleId, view])

  const close = useCallback(() => {
    if (withinReflex(performance.now(), started.current, Number.NEGATIVE_INFINITY)) {
      return
    }
    launcher.close()
  }, [launcher])

  const pick = (target: SignInTarget) => {
    picked.current = true
    setView(viewFor(target))
  }

  const done = (target: SignInTarget) => {
    toasts.push('info', signedInText(target.name))
    launcher.close()
  }

  // A focused button answers its own Enter or Space, and Chromium fires a
  // click per auto-repeat keydown. The dialog swallows that default action
  // while a held key or an IME commit says the press was not meant for it
  // (Ruling M16).
  const onButtonKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return
    }
    swallowButtonKey(
      event,
      performance.now(),
      started.current,
      Number.NEGATIVE_INFINITY,
      isComposingKey(event.nativeEvent),
    )
  }

  return (
    <Modal labelledBy={titleId} onEscape={close}>
      {view.kind === 'key' ? (
        <KeyForm
          target={view.target}
          api={api}
          titleId={titleId}
          onDone={() => done(view.target)}
          onBack={() => setView({ kind: 'list' })}
        />
      ) : (
        <div className={modal.form}>
          <h2 id={titleId} className={modal.title}>
            Sign in to a provider
          </h2>
          {failure !== null ? <p className={modal.error}>{failure}</p> : null}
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
                    onClick={() => pick(target)}
                    onKeyDown={onButtonKey}
                  >
                    {target.name}
                    {target.configured ? <span className={styles.status}> Signed in</span> : null}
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
      )}
    </Modal>
  )
}
