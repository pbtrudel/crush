import { forwardRef, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'

import type { QuestionBatch, QuestionItem } from '../api/wire'
import { isComposingEvent } from '../composer/editor/keymap'
import type { QuestionAnswer } from './api'
import styles from './QuestionCard.module.css'
import {
  answersOf,
  emptyQuestionDraft,
  hasConfirmStep,
  isAnswered,
  summaryOf,
  type QuestionDraft,
  type QuestionProgress,
} from './questions'
import { buttonTarget, printable, reflexMs, swallowButtonKey, withinReflex } from './reflex'

export interface QuestionCardProps {
  batch: QuestionBatch
  progress: QuestionProgress
  onProgress(progress: QuestionProgress): void
  onSubmit(answers: QuestionAnswer[]): Promise<void>
  onDismiss(): Promise<void>
}

// QuestionCard asks one batch, a page per question. Next stays disabled
// until the page is answered, so no validation message is needed; a skip
// sends the question's id alone. A batch of more than one question ends on
// a confirm step. Escape dismisses the whole batch, as the terminal's form
// does. Buttons use aria-disabled so the focus stays.
export const QuestionCard = forwardRef<HTMLElement, QuestionCardProps>(function QuestionCard(
  { batch, progress, onProgress, onSubmit, onDismiss },
  ref,
) {
  const titleId = useId()
  const bodyRef = useRef<HTMLDivElement>(null)
  const primaryRef = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)
  const waiting = useRef(false)
  const mounted = useRef(true)
  // activeId is the batch the card shows now: an answer that settles after
  // the card took another batch must not clear that batch's state.
  const activeId = useRef(batch.id)
  // started, lastPrintable and lastCompositionEnd are timestamps compared on
  // keydown: no timer runs, so a second mount under StrictMode cannot leave
  // one behind (Rulings M4 and M7).
  const started = useRef(performance.now())
  const lastPrintable = useRef(Number.NEGATIVE_INFINITY)
  const lastCompositionEnd = useRef(Number.NEGATIVE_INFINITY)
  // pageShownAt is when the page on screen appeared. A click on the review's
  // Submit is refused for a window from it, so the second click of a double
  // click on the last page's Next cannot send through the review.
  const pageShownAt = useRef(performance.now())
  // shownIndex is the page the focus effect last saw, so a page turn moves
  // the focus and the first appearance does not take it from the dock.
  const shownIndex = useRef<number | null>(null)
  const batchId = batch.id

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // A new batch starts the card, its state and its reflex window over. A
  // frame that replaces the batch object alone does not: the reset is keyed
  // on the id, never on object identity.
  useEffect(() => {
    activeId.current = batchId
    started.current = performance.now()
    lastPrintable.current = Number.NEGATIVE_INFINITY
    lastCompositionEnd.current = Number.NEGATIVE_INFINITY
    pageShownAt.current = performance.now()
    waiting.current = false
    setBusy(false)
  }, [batchId])

  // A page turn moves the focus to the page's checked choice or its first
  // field, so a keyboard user continues where the question starts, and
  // restarts the review's click window. The card itself keeps the focus when
  // it first appears: the dock focuses it.
  useLayoutEffect(() => {
    const previous = shownIndex.current
    shownIndex.current = progress.index
    if (previous === null || previous === progress.index) {
      return
    }
    pageShownAt.current = performance.now()
    const body = bodyRef.current
    const field =
      body?.querySelector<HTMLElement>('input:checked') ?? body?.querySelector<HTMLElement>('textarea, input')
    ;(field ?? primaryRef.current)?.focus()
  }, [batchId, progress.index])

  const count = batch.questions.length
  const confirming = progress.index >= count
  const item: QuestionItem | undefined = batch.questions[progress.index]
  const draft = progress.drafts[progress.index] ?? emptyQuestionDraft
  const last = progress.index === count - 1

  // run settles one request. The waiting ref refuses a second send while the
  // first is in flight; the catch only clears the state of the batch the
  // request was sent for, so a failure lets the person try again.
  const run = (request: () => Promise<void>) => {
    if (waiting.current) {
      return
    }
    const id = activeId.current
    waiting.current = true
    setBusy(true)
    request().catch(() => {
      if (mounted.current && activeId.current === id) {
        waiting.current = false
        setBusy(false)
      }
    })
  }
  const submit = (next: QuestionProgress) => run(() => onSubmit(answersOf(batch, next)))
  const dismiss = () => run(onDismiss)

  const write = (patch: Partial<QuestionDraft>) => {
    const drafts = progress.drafts.map((entry, at) =>
      at === progress.index ? { ...entry, ...patch, skipped: false } : entry,
    )
    onProgress({ index: progress.index, drafts })
  }

  // advance leaves the page: to the next question, to the confirm step, or
  // straight to the gateway for a one-question batch.
  const advance = (next: QuestionProgress) => {
    if (next.index + 1 < count) {
      onProgress({ ...next, index: next.index + 1 })
    } else if (hasConfirmStep(batch)) {
      onProgress({ ...next, index: count })
    } else {
      submit(next)
    }
  }

  const onNext = () => {
    if (busy || item === undefined || !isAnswered(item, draft)) {
      return
    }
    advance(progress)
  }

  const onSkip = () => {
    if (busy) {
      return
    }
    const drafts = progress.drafts.map((entry, at) =>
      at === progress.index ? { ...emptyQuestionDraft, skipped: true } : entry,
    )
    advance({ index: progress.index, drafts })
  }

  // A click on the button that sends the batch is refused for the card's
  // first window, because the card takes the composer's place where Send
  // sat (Ruling M16), and the review's Submit for a window from when the
  // review appeared. Dismiss, Skip and Back act at once.
  const onPrimary = () => {
    if (busy) {
      return
    }
    const at = performance.now()
    if ((confirming || last) && at - started.current < reflexMs) {
      return
    }
    if (confirming && at - pageShownAt.current < reflexMs) {
      return
    }
    if (confirming) {
      submit(progress)
      return
    }
    onNext()
  }

  // Enter in a text field is the person's own next gesture and takes the
  // typed answer with it; the printable-key restart does not apply to it,
  // but the mount window and a held key do (Ruling M17), and an IME commit
  // is never an answer (Ruling M7). A Safari commit arrives as an Enter
  // after compositionend.
  const onFieldKey = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey) {
      return
    }
    const at = performance.now()
    if (isComposingEvent(event.nativeEvent, at - lastCompositionEnd.current)) {
      return
    }
    event.preventDefault()
    if (event.repeat || at - started.current < reflexMs) {
      return
    }
    onNext()
  }

  const onCardKey = (event: KeyboardEvent<HTMLElement>) => {
    const at = performance.now()
    const composing = isComposingEvent(event.nativeEvent, at - lastCompositionEnd.current)
    // A focused button answers its own Enter and Space, and Chromium fires a
    // click per auto-repeat keydown. The card swallows that default action
    // while a held key, an IME commit or the reflex window says the press was
    // not meant for the button; otherwise the button acts (Ruling M16).
    if (buttonTarget(event) && (event.key === 'Enter' || event.key === ' ')) {
      swallowButtonKey(event, at, started.current, lastPrintable.current, composing)
      return
    }
    // A printable key restarts the window wherever it was typed on the card.
    if (printable(event)) {
      lastPrintable.current = at
    }
    if (event.defaultPrevented || event.key !== 'Escape') {
      return
    }
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
      return
    }
    if (event.repeat || composing || withinReflex(at, started.current, lastPrintable.current)) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    dismiss()
  }

  const heading = confirming ? batch.confirm_title || 'Send these answers?' : (item?.question ?? '')
  const name = `${batch.id}-${progress.index}`

  return (
    <section
      ref={ref}
      className={styles.root}
      aria-labelledby={titleId}
      aria-busy={busy}
      tabIndex={-1}
      data-question={batch.id}
      onKeyDown={onCardKey}
      onCompositionEndCapture={() => {
        lastCompositionEnd.current = performance.now()
      }}
    >
      <div className={styles.card}>
        <div className={styles.header}>
          <span className={styles.eyebrow}>{confirming ? 'Review your answers' : item?.label || 'Crush has a question'}</span>
          <button type="button" className={styles.dismiss} aria-disabled={busy} onClick={dismiss}>
            Dismiss the questions
          </button>
        </div>
        <div ref={bodyRef} className={styles.body} role="group" aria-label="Question details" tabIndex={0}>
          <h2 id={titleId} className={styles.title}>
            {heading}
          </h2>
          {confirming ? (
            <>
              {batch.confirm_description === '' ? null : <p className={styles.description}>{batch.confirm_description}</p>}
              <ol className={styles.summary}>
                {batch.questions.map((entry, index) => (
                  <li key={entry.id}>
                    {entry.question}{' '}
                    <span className={styles.summaryAnswer}>{summaryOf(entry, progress.drafts[index] ?? emptyQuestionDraft)}</span>
                  </li>
                ))}
              </ol>
            </>
          ) : item === undefined ? null : (
            <>
              {item.description === '' ? null : <p className={styles.description}>{item.description}</p>}
              <QuestionFields item={item} draft={draft} name={name} onWrite={write} onFieldKey={onFieldKey} />
            </>
          )}
        </div>
        <div className={styles.footer}>
          {count > 1 ? (
            <span className={styles.progress}>
              {confirming ? (
                'Review'
              ) : (
                <>
                  <span aria-hidden="true">
                    {progress.index + 1} / {count}
                  </span>
                  <span className={styles.visuallyHidden}>
                    Question {progress.index + 1} of {count}
                  </span>
                </>
              )}
            </span>
          ) : null}
          <div className={styles.actions}>
            {progress.index > 0 ? (
              <button
                type="button"
                className={styles.button}
                aria-disabled={busy}
                onClick={() => !busy && onProgress({ ...progress, index: progress.index - 1 })}
              >
                Back
              </button>
            ) : null}
            {confirming ? (
              <button ref={primaryRef} type="button" className={styles.primary} aria-disabled={busy} onClick={onPrimary}>
                Submit
              </button>
            ) : (
              <>
                <button type="button" className={styles.button} aria-disabled={busy} onClick={onSkip}>
                  Skip
                </button>
                <button
                  ref={primaryRef}
                  type="button"
                  className={styles.primary}
                  aria-disabled={busy || item === undefined || !isAnswered(item, draft)}
                  onClick={onPrimary}
                >
                  {last && !hasConfirmStep(batch) ? 'Submit' : 'Next'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  )
})

interface QuestionFieldsProps {
  item: QuestionItem
  draft: QuestionDraft
  name: string
  onWrite(patch: Partial<QuestionDraft>): void
  onFieldKey(event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>): void
}

// QuestionFields draws one question's controls: native radios and checkboxes
// in a fieldset, so the browser owns the arrow keys and the screen reader
// owns the group, and a text field for typed answers.
function QuestionFields({ item, draft, name, onWrite, onFieldKey }: QuestionFieldsProps) {
  const descriptionPrefix = useId()
  if (item.type === 'free_text') {
    return (
      <label className={styles.field}>
        Your answer
        <textarea
          className={styles.input}
          rows={3}
          value={draft.text}
          onChange={(event) => onWrite({ text: event.target.value })}
          onKeyDown={onFieldKey}
        />
      </label>
    )
  }
  if (item.type === 'yes_no') {
    return (
      <fieldset className={styles.options}>
        <legend className={styles.visuallyHidden}>{item.question}</legend>
        {[true, false].map((value) => (
          <label key={String(value)} className={styles.option}>
            <input type="radio" name={name} checked={draft.yes === value} onChange={() => onWrite({ yes: value })} />
            <span className={styles.optionLabel}>{value ? 'Yes' : 'No'}</span>
          </label>
        ))}
      </fieldset>
    )
  }
  const multi = item.type === 'multi_choice'
  return (
    <>
      <fieldset className={styles.options}>
        <legend className={styles.visuallyHidden}>{item.question}</legend>
        {item.choices.map((choice) => {
          const descriptionId = `${descriptionPrefix}-${choice.id}`
          const checked = draft.selected.includes(choice.id) && (multi || draft.text.trim() === '')
          return (
            <label key={choice.id} className={styles.option}>
              <input
                type={multi ? 'checkbox' : 'radio'}
                name={name}
                checked={checked}
                aria-describedby={choice.description === '' ? undefined : descriptionId}
                onChange={() =>
                  onWrite(
                    multi
                      ? {
                          selected: draft.selected.includes(choice.id)
                            ? draft.selected.filter((id) => id !== choice.id)
                            : [...draft.selected, choice.id],
                        }
                      : { selected: [choice.id], text: '' },
                  )
                }
              />
              <span className={styles.optionLabel}>{choice.label}</span>
              {choice.description === '' ? null : (
                <span id={descriptionId} className={styles.optionDescription}>
                  {choice.description}
                </span>
              )}
            </label>
          )
        })}
      </fieldset>
      <label className={styles.field}>
        Another answer
        <input
          className={styles.input}
          type="text"
          value={draft.text}
          onChange={(event) => onWrite(multi ? { text: event.target.value } : { text: event.target.value, selected: [] })}
          onKeyDown={onFieldKey}
        />
      </label>
    </>
  )
}
