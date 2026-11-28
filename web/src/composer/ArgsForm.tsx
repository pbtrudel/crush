import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'

import { isComposingEvent } from './editor/keymap'
import type { ArgsRequest } from './picks'
import styles from './Composer.module.css'

export interface ArgsFormProps {
  request: ArgsRequest
  onDone(): void
}

// maxArgumentChars matches the gateway's 64 KiB argument cap closely
// enough for a text field; the gateway's own check is the real one.
const maxArgumentChars = 64 * 1024

// ArgsForm asks for a command's arguments over the editor, the browser's
// form of the TUI's argument dialog. Escape cancels; Run checks the
// required fields before it sends anything. Enter submits too, unless it is
// the Enter that closes an IME composition.
export default function ArgsForm({ request, onDone }: ArgsFormProps) {
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  // lastCompositionEnd is when the inputs last ended a composition. Safari
  // delivers the Enter that closes one after compositionend, so the form
  // measures the window itself.
  const lastCompositionEnd = useRef(Number.NEGATIVE_INFINITY)
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(request.args.map((arg) => [arg.id, request.initial?.[arg.id] ?? ''])),
  )
  const [missing, setMissing] = useState<string | null>(null)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const blank = request.args.find((arg) => arg.required && (values[arg.id] ?? '').trim() === '')
    if (blank !== undefined) {
      setMissing(blank.id)
      document.getElementById(`${id}-${blank.id}`)?.focus()
      return
    }
    onDone()
    void request.run(values)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      onDone()
      return
    }
    if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) {
      return
    }
    // The implicit submission Enter starts is replaced by one explicit
    // submit, so the composition guard has a single place to refuse it.
    event.preventDefault()
    if (isComposingEvent(event.nativeEvent, performance.now() - lastCompositionEnd.current)) {
      return
    }
    form.current?.requestSubmit()
  }

  return (
    <form
      ref={form}
      className={styles.cardAbove}
      aria-label={`Arguments for ${request.title}`}
      onSubmit={submit}
      onKeyDown={onKeyDown}
      onCompositionEnd={() => {
        lastCompositionEnd.current = performance.now()
      }}
    >
      <div className={styles.fields}>
        {request.args.map((arg, index) => {
          const fieldId = `${id}-${arg.id}`
          const hintId = arg.description !== '' ? `${fieldId}-hint` : undefined
          const errorId = missing === arg.id ? `${fieldId}-error` : undefined
          return (
            <div key={arg.id} className={styles.field}>
              <label htmlFor={fieldId}>
                {arg.title}
                {arg.required ? ' (required)' : ''}
              </label>
              <input
                id={fieldId}
                value={values[arg.id] ?? ''}
                maxLength={maxArgumentChars}
                aria-describedby={[hintId, errorId].filter(Boolean).join(' ') || undefined}
                aria-invalid={errorId !== undefined ? true : undefined}
                // The first field takes the focus so the form reads as the
                // next step of the pick.
                autoFocus={index === 0}
                onChange={(event) => setValues((current) => ({ ...current, [arg.id]: event.target.value }))}
              />
              {hintId !== undefined ? (
                <span id={hintId} className={styles.fieldHint}>
                  {arg.description}
                </span>
              ) : null}
              {errorId !== undefined ? (
                <span id={errorId} className={styles.fieldError}>
                  {arg.title} is required
                </span>
              ) : null}
            </div>
          )
        })}
      </div>
      <div className={styles.actions}>
        <button type="submit" className={styles.send}>
          Run
        </button>
        <button type="button" className={styles.stop} onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  )
}
