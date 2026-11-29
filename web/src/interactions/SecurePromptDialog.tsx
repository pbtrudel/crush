import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'

import type { SecurePrompt } from '../api/wire'
import { errorText, useToasts } from '../app/toasts'
import { isComposingEvent } from '../composer/editor/keymap'
import type { AppState, AppStore } from '../store/app'
import type { Store } from '../store/store'
import { isNotPending, type InteractionApi } from './api'
import Modal from './Modal'
import styles from './Modal.module.css'
import { withinReflex } from './reflex'

export interface SecurePromptDialogProps {
  prompt: SecurePrompt
  api: InteractionApi
  store: Store<AppState> & AppStore
}

export const secureExpiredText = 'The prompt was already answered or has expired.'

export function secretLabel(kind: string): string {
  if (kind === 'pin') {
    return 'PIN'
  }
  if (kind === 'password') {
    return 'Password'
  }
  return 'Passphrase'
}

// SecurePromptDialog answers one GPG or SSH prompt. The secret lives in the
// field's DOM value only until it is sent: read once, the field emptied, the
// request made. It never reaches React state, the store or a toast. A submit
// in the dialog's first moment is a key or a click aimed at the composer it
// replaced, so it waits for the reflex window (Ruling M4).
export default function SecurePromptDialog({ prompt, api, store }: SecurePromptDialogProps) {
  const titleId = useId()
  const messageId = useId()
  const retryId = useId()
  const field = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const waiting = useRef(false)
  // started is when this prompt appeared: the reflex window is measured
  // from it, never from a timer, so a StrictMode remount leaves nothing
  // behind (Rulings M4 and M7).
  const started = useRef(performance.now())
  // lastCompositionEnd is when the field's IME composition ended. Safari
  // sends the committing Enter after that event, so the window says which
  // Enter the IME owns (Ruling M7).
  const lastCompositionEnd = useRef(Number.NEGATIVE_INFINITY)
  const toasts = useToasts()
  const confirm = prompt.kind === 'confirm'
  const promptKey = `${prompt.source}:${prompt.id}`

  // A different prompt starts the dialog, its field and its reflex window
  // over. A frame that replaces the prompt object alone (a touch beside
  // it, say) keeps what the person has typed: the reset is keyed on the
  // source and id, never on object identity (Task 9 carry).
  useEffect(() => {
    started.current = performance.now()
    waiting.current = false
    setBusy(false)
    if (field.current !== null) {
      field.current.value = ''
    }
  }, [promptKey])

  // A wrong passphrase comes back as the same prompt with a retry line. The
  // field takes the focus again, so a screen reader reads the line it now
  // describes, and a typed answer is never carried into the retry.
  useEffect(() => {
    if (prompt.retry === '') {
      return
    }
    const node = field.current
    if (node === null) {
      return
    }
    node.blur()
    node.focus()
  }, [prompt.retry])

  // A dialog that closes empties its field, whatever closed it.
  useEffect(() => {
    const node = field.current
    return () => {
      if (node !== null) {
        node.value = ''
      }
    }
  }, [])

  const settle = async (request: () => Promise<void>) => {
    if (waiting.current) {
      return
    }
    waiting.current = true
    setBusy(true)
    try {
      await request()
      store.resolveSecurePrompt(prompt.source, prompt.id)
    } catch (cause) {
      if (isNotPending(cause)) {
        store.resolveSecurePrompt(prompt.source, prompt.id)
        toasts.push('info', secureExpiredText)
        return
      }
      toasts.push('error', errorText(cause))
      waiting.current = false
      setBusy(false)
      field.current?.focus()
    }
  }

  // send is the one submit path: the form's own submit (a click on Unlock
  // or Yes) and the field's Enter both come through it, so the reflex
  // window and the one-request guard cover either.
  const send = () => {
    if (waiting.current) {
      return
    }
    if (withinReflex(performance.now(), started.current, Number.NEGATIVE_INFINITY)) {
      return
    }
    if (confirm) {
      void settle(() => api.answerSecure(prompt.source, prompt.id, null))
      return
    }
    const node = field.current
    if (node === null) {
      return
    }
    const secret = node.value
    node.value = ''
    void settle(() => api.answerSecure(prompt.source, prompt.id, secret))
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    send()
  }

  // Enter in the field is the person's own submit. An Enter that ends an
  // IME composition, one that lands in the Safari window right after
  // compositionend, or one the key repeats is not, and the form must not
  // answer it either (Rulings M4 and M7).
  const onFieldKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.shiftKey) {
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
    send()
  }

  const onCancel = () => {
    if (field.current !== null) {
      field.current.value = ''
    }
    void settle(() => api.cancelSecure(prompt.source, prompt.id))
  }

  return (
    <Modal labelledBy={titleId} describedBy={messageId} busy={busy} onEscape={onCancel}>
      <form className={styles.form} onSubmit={onSubmit}>
        <h2 id={titleId} className={styles.title}>
          {prompt.title}
        </h2>
        <p id={messageId} className={styles.message}>
          {prompt.message}
        </p>
        {prompt.details.length === 0 ? null : (
          <ul className={styles.details}>
            {prompt.details.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
        )}
        {prompt.retry === '' ? null : (
          <p id={retryId} className={styles.error}>
            {prompt.retry}
          </p>
        )}
        {confirm ? null : (
          <label className={styles.field}>
            {secretLabel(prompt.kind)}
            <input
              ref={field}
              className={styles.input}
              type="password"
              autoComplete="off"
              spellCheck={false}
              data-autofocus=""
              aria-describedby={prompt.retry === '' ? undefined : retryId}
              onKeyDown={onFieldKey}
              onCompositionEnd={() => {
                lastCompositionEnd.current = performance.now()
              }}
            />
          </label>
        )}
        <div className={styles.actions}>
          <button type="button" className={styles.button} aria-disabled={busy} onClick={onCancel}>
            {confirm ? 'No' : 'Cancel'}
          </button>
          <button
            type="submit"
            className={styles.primary}
            aria-disabled={busy}
            data-autofocus={confirm ? '' : undefined}
          >
            {confirm ? 'Yes' : 'Unlock'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
