import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'

import { errorText } from '../../app/toasts'
import { isComposingEvent } from '../../composer/editor/keymap'
import type { InteractionApi, SignInTarget } from '../api'
import styles from '../Modal.module.css'
import { swallowButtonKey, withinReflex } from '../reflex'

export interface KeyFormProps {
  target: SignInTarget
  api: InteractionApi
  // titleId is the id the dialog is labelled by: the form's heading takes
  // it, so the dialog keeps its name on every view.
  titleId: string
  onDone(): void
  onBack(): void
}

// KeyForm checks and saves one provider key. The key lives in the field's
// DOM value only until it is sent: read once, the field emptied before the
// request leaves, and emptied again on a refusal or when the form goes. It
// never reaches React state, the store, a toast or the page. A submit in
// the form's first moment is a key aimed at the composer the dialog
// replaced, so it waits for the reflex window (Ruling M4).
export default function KeyForm({ target, api, titleId, onDone, onBack }: KeyFormProps) {
  const errorId = useId()
  const field = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  // waiting is the one-request guard: a second Enter, a Save click or a Back
  // while the check is out must not reach the gateway again.
  const waiting = useRef(false)
  // started is when the form appeared: the reflex window is measured from
  // it, never from a timer, so a StrictMode remount leaves nothing behind
  // (Rulings M4 and M7).
  const started = useRef(performance.now())
  // lastCompositionEnd is when the field's IME composition ended. Safari
  // sends the committing Enter after that event, so the window says which
  // Enter the IME owns (Ruling M7).
  const lastCompositionEnd = useRef(Number.NEGATIVE_INFINITY)

  // A form that goes empties its field, whatever closed it.
  useEffect(() => {
    const node = field.current
    return () => {
      if (node !== null) {
        node.value = ''
      }
    }
  }, [])

  // A form that appears in an open dialog takes the focus, unless the Modal
  // kept it on the dialog because the opener writes text (Ruling M4) or a
  // dialog stands over this one. A form the dialog itself opens on the
  // requested provider is moved into by the dialog.
  useEffect(() => {
    const node = field.current
    if (node === null || node.closest('[inert]') !== null) {
      return
    }
    const dialog = node.closest('[role="dialog"]')
    if (dialog !== null && document.activeElement === dialog) {
      return
    }
    node.focus()
  }, [])

  const clear = () => {
    if (field.current !== null) {
      field.current.value = ''
    }
  }

  const send = async () => {
    const node = field.current
    if (node === null || waiting.current) {
      return
    }
    if (withinReflex(performance.now(), started.current, Number.NEGATIVE_INFINITY)) {
      return
    }
    const key = node.value.trim()
    node.value = ''
    if (key === '') {
      node.focus()
      return
    }
    waiting.current = true
    setBusy(true)
    try {
      await api.signInKey(target.id, key)
      onDone()
    } catch (cause) {
      waiting.current = false
      setBusy(false)
      setRefusal(errorText(cause))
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
    void send()
  }

  // Enter in the key field is the person's own submit, with or without
  // Shift. An Enter that ends an IME composition, one that lands in the
  // Safari window right after compositionend, or one the key repeats is not
  // (Ruling M7).
  const onFieldKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') {
      return
    }
    const at = performance.now()
    if (isComposingEvent(event.nativeEvent, at - lastCompositionEnd.current)) {
      // The IME owns a key it is still composing; the committing Enter a
      // Safari sends just after compositionend is a plain keydown, so the
      // form would submit it unless it is stopped here.
      if (!event.nativeEvent.isComposing) {
        event.preventDefault()
      }
      return
    }
    event.preventDefault()
    if (event.repeat) {
      return
    }
    void send()
  }

  // A focused button answers its own Enter or Space, and Chromium fires a
  // click per auto-repeat keydown. The form swallows that default action
  // while a held key, an IME commit or the reflex window says the press
  // was not meant for it (Ruling M16).
  const onButtonKey = (event: KeyboardEvent<HTMLButtonElement>) => {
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

  // Back never leaves a half-typed key in a field that stays mounted, and
  // it stays blocked while a check is out: the list it would return to
  // belongs to the same request, so the late answer would close it.
  // Escape and Close may end the dialog during the check, because the
  // answer then only toasts (Ruling M20).
  const back = () => {
    if (waiting.current) {
      return
    }
    clear()
    onBack()
  }

  return (
    <form className={styles.form} onSubmit={onSubmit}>
      <h2 id={titleId} className={styles.title}>
        Sign in to {target.name}
      </h2>
      <p className={styles.message}>Crush checks the key with the provider and saves it in your global config.</p>
      <label className={styles.field}>
        API key
        <input
          ref={field}
          className={styles.input}
          type="password"
          autoComplete="off"
          spellCheck={false}
          data-autofocus=""
          data-1p-ignore=""
          data-lpignore="true"
          data-bwignore=""
          data-form-type="other"
          aria-describedby={refusal === null ? undefined : errorId}
          onKeyDown={onFieldKey}
          onCompositionEnd={() => {
            lastCompositionEnd.current = performance.now()
          }}
        />
      </label>
      {refusal === null ? null : (
        <p id={errorId} className={styles.error}>
          {refusal}
        </p>
      )}
      <div className={styles.actions}>
        <button type="button" className={styles.button} aria-disabled={busy} onClick={back} onKeyDown={onButtonKey}>
          Back
        </button>
        <button type="submit" className={styles.primary} aria-disabled={busy} onKeyDown={onButtonKey}>
          {busy ? 'Checking…' : 'Save key'}
        </button>
      </div>
    </form>
  )
}
