import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from 'react'

import type { ModelInfo } from '../api/wire'
import { errorText, useToasts } from '../app/toasts'
import type { ComposerApi, ModelChoice } from './api'
import { isComposingKey } from './editor/keymap'
import styles from './Picker.module.css'
import { usePending } from './usePending'

// usePopover is the open state of a toolbar popover: Escape and a press
// outside close it, and closing hands the focus back to its button when the
// focus was in the popover. The listeners live in one effect, so StrictMode's
// second run replaces them and a close or an unmount removes the only live
// pair.
export function usePopover(): {
  open: boolean
  toggle(): void
  close(): void
  dismiss(): void
  onKeyDown(event: ReactKeyboardEvent<HTMLElement>): void
  triggerRef: RefObject<HTMLButtonElement>
  panelRef: RefObject<HTMLDivElement>
} {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const close = useCallback(() => {
    const active = document.activeElement
    const panel = panelRef.current
    const trigger = triggerRef.current
    // A close the person asked for hands the focus back to the trigger; a
    // close that follows the focus already leaving does not steal it from
    // wherever the person went.
    const refocus =
      active === null || active === document.body || active === trigger || (panel !== null && panel.contains(active))
    setOpen(false)
    if (refocus) {
      trigger?.focus()
    }
  }, [])
  const dismiss = useCallback(() => setOpen(false), [])
  const toggle = useCallback(() => setOpen((value) => !value), [])
  // onKeyDown is the picker wrapper's key handler. Escape is taken only
  // while the panel is open: on the closed button it is the composer's,
  // where it dismisses a card above the editor as it would without a
  // picker.
  const onKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      if (!open) {
        return
      }
      // An Escape that closes an IME composition, or that a control inside
      // the panel already took, is not the popover's.
      if (event.key !== 'Escape' || event.defaultPrevented || isComposingKey(event.nativeEvent)) {
        return
      }
      event.preventDefault()
      close()
    },
    [close, open],
  )
  useEffect(() => {
    if (!open) {
      return
    }
    const onKey = (event: KeyboardEvent) => {
      // An Escape that closes an IME composition, or that a control inside
      // the panel already took, is not the popover's.
      if (event.key !== 'Escape' || event.defaultPrevented || isComposingKey(event)) {
        return
      }
      event.preventDefault()
      close()
    }
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node
      if (!panelRef.current?.contains(target) && !triggerRef.current?.contains(target)) {
        dismiss()
      }
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [close, dismiss, open])
  return { open, toggle, close, dismiss, onKeyDown, triggerRef, panelRef }
}

// modelLabel names the model on the trigger. The effort is shown only while
// the model offers levels, so a stale effort a switch left behind never
// names a control the new model does not have.
export function modelLabel(model: ModelInfo): string {
  const name = model.name !== '' ? model.name : model.id
  if (model.effort_levels.length > 0 && model.reasoning_effort !== '') {
    return `${name} · ${model.reasoning_effort}`
  }
  if (model.can_reason && model.think) {
    return `${name} · thinking`
  }
  return name
}

// Optimistic is the value a click chose while its request is in flight.
// The radios follow the model the gateway reports, so the click would snap
// back until the answer landed without it.
interface Optimistic {
  group: 'model' | 'effort'
  value: string
}

// isChosen reports the model radio to draw checked: an arrow preview first,
// then the optimistic choice, then the model the gateway reports.
function isChosen(model: ModelInfo, optimistic: Optimistic | null, provider: string, id: string): boolean {
  if (optimistic?.group === 'model') {
    return optimistic.value === `${provider}/${id}`
  }
  return provider === model.provider && id === model.id
}

// isEffortChosen is isChosen for the reasoning effort group.
function isEffortChosen(model: ModelInfo, optimistic: Optimistic | null, level: string): boolean {
  if (optimistic?.group === 'effort') {
    return optimistic.value === level
  }
  return level === model.reasoning_effort
}

export interface ModelPickerProps {
  model: ModelInfo
  api: Pick<ComposerApi, 'providers' | 'selectModel' | 'setReasoning'>
  // generation answers the store's model counter. It is read when a change
  // starts and again when its answer lands: a model_changed frame since
  // then has already written a newer model, so the answer is dropped.
  generation(): number
  onModel(info: ModelInfo): void
  // onSignIn opens the sign-in dialog; the panel's last row offers it.
  onSignIn?(): void
}

interface ProviderGroup {
  provider: string
  name: string
  choices: ModelChoice[]
}

// byProvider groups the choices in the gateway's order, by provider id: two
// providers can share a display name, and their models keep their own
// legends.
function byProvider(choices: ModelChoice[]): ProviderGroup[] {
  const groups = new Map<string, ProviderGroup>()
  for (const choice of choices) {
    const group = groups.get(choice.provider)
    if (group !== undefined) {
      group.choices.push(choice)
      continue
    }
    groups.set(choice.provider, {
      provider: choice.provider,
      name: choice.provider_name !== '' ? choice.provider_name : choice.provider,
      choices: [choice],
    })
  }
  return [...groups.values()]
}

// keyCommit answers whether a key chooses the focused control. Arrow keys
// move a radio group without choosing; Enter and Space choose.
export function keyCommit(event: ReactKeyboardEvent<HTMLInputElement>): boolean {
  if (event.key !== 'Enter' && event.key !== ' ') {
    return false
  }
  event.preventDefault()
  return true
}

// isArrowKey names the four keys a native radio group walks with.
function isArrowKey(key: string): boolean {
  return key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight'
}

// arrowOnRadio reports an arrow key aimed at a radio, the one navigation a
// native radio group makes without choosing.
function arrowOnRadio(target: EventTarget | null, key: string): boolean {
  return target instanceof HTMLInputElement && target.type === 'radio' && isArrowKey(key)
}

// RadioArrows is one radio group's arrow preview. A native group moves and
// checks with the arrows, but only a click, Enter or Space chooses; the
// preview draws the arrow's radio checked until a commit clears it or a
// value from the gateway retires it.
//
// The armed flag lasts from an arrow keydown until its keyup, the order
// Chromium uses (keydown, change, keyup); a repeat keydown arms it again,
// and an arrow that moved nothing cannot swallow a later keyless change.
export interface RadioArrows {
  // preview is the value the arrows moved to, or null when the checked
  // value is the one the gateway reports.
  preview: string | null
  // onKeyDown arms the flag for an arrow on this group's radio.
  onKeyDown(event: ReactKeyboardEvent<HTMLElement>): void
  // onKeyUp clears it, with the key that armed it.
  onKeyUp(event: ReactKeyboardEvent<HTMLElement>): void
  // takes reads and clears the flag for the change that follows the key.
  takes(): boolean
  // previewAt records the value the arrows drew checked.
  previewAt(value: string): void
  // reset retires the preview without choosing.
  reset(): void
  // forget clears an armed flag when the focus or the pointer left.
  forget(): void
}

export function useRadioArrows(group: string): RadioArrows {
  const armed = useRef(false)
  const [preview, setPreview] = useState<string | null>(null)
  const onKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      const target = event.target
      if (target instanceof HTMLInputElement && target.name === group && arrowOnRadio(target, event.key)) {
        armed.current = true
        return
      }
      if (event.key === 'Enter' || event.key === ' ') {
        armed.current = false
      }
    },
    [group],
  )
  const onKeyUp = useCallback((event: ReactKeyboardEvent<HTMLElement>) => {
    if (isArrowKey(event.key)) {
      armed.current = false
    }
  }, [])
  const takes = useCallback(() => {
    const moved = armed.current
    armed.current = false
    return moved
  }, [])
  const previewAt = useCallback((value: string) => setPreview(value), [])
  const reset = useCallback(() => setPreview(null), [])
  const forget = useCallback(() => {
    armed.current = false
  }, [])
  return { preview, onKeyDown, onKeyUp, takes, previewAt, reset, forget }
}

export default function ModelPicker({ model, api, generation, onModel, onSignIn }: ModelPickerProps) {
  const popover = usePopover()
  const toasts = useToasts()
  const panelId = useId()
  const [choices, setChoices] = useState<ModelChoice[] | null>(null)
  const [failed, setFailed] = useState(false)
  // One change at a time: the guard a second press reads before the render
  // that marks the controls aria-disabled has committed.
  const { pending, start, finish, mounted } = usePending()
  const [optimistic, setOptimistic] = useState<Optimistic | null>(null)
  // The arrows move one group without choosing it. Each group keeps its
  // own armed flag and preview: an arrow on a model is not the effort's.
  const modelArrows = useRadioArrows(`${panelId}-model`)
  const effortArrows = useRadioArrows(`${panelId}-effort`)
  // openRef answers whether the panel is still open when a late answer
  // lands, without making the answer handler depend on a render.
  const openRef = useRef(popover.open)
  openRef.current = popover.open

  // A model the gateway names (a frame or a route answer), or a fresh open,
  // retires an arrow preview and an optimistic choice: the checked radio
  // follows the model again.
  useEffect(() => {
    modelArrows.reset()
    effortArrows.reset()
    setOptimistic(null)
  }, [effortArrows.reset, model.id, model.provider, model.reasoning_effort, modelArrows.reset, popover.open])

  // The choices are read each time the panel opens, never cached: a sign-in
  // in the terminal can add a provider between two opens. Closing the panel
  // or leaving the picker aborts the read; an aborted read sets nothing and
  // toasts nothing.
  useEffect(() => {
    if (!popover.open) {
      return
    }
    const controller = new AbortController()
    setChoices(null)
    setFailed(false)
    api.providers(controller.signal).then(
      (list) => {
        if (!controller.signal.aborted) {
          setChoices(list)
        }
      },
      (cause: unknown) => {
        if (controller.signal.aborted) {
          return
        }
        setFailed(true)
        toasts.push('error', errorText(cause))
      },
    )
    return () => controller.abort()
  }, [api, popover.open, toasts])

  // Opening moves the focus into the panel. It lands on the checked model
  // radio once the choices arrive, and stays where the person put it if
  // they already tabbed to a reasoning control while the list loaded.
  useEffect(() => {
    if (!popover.open) {
      return
    }
    const panel = popover.panelRef.current
    if (panel === null) {
      return
    }
    const active = document.activeElement
    if (active !== null && active !== panel && panel.contains(active)) {
      return
    }
    const checked = panel.querySelector<HTMLInputElement>('input[type="radio"][name$="-model"]:checked')
    if (checked !== null) {
      checked.focus()
      return
    }
    if (choices === null) {
      panel.focus()
    }
  }, [choices, popover.open, popover.panelRef])

  // apply sends one change. The request is built only once the guard is
  // clear: a second press that slipped past the marked controls must not
  // reach the gateway. While the change is in flight every control is
  // aria-disabled; a refusal is toasted in the gateway's words and leaves
  // the model as it was. An answer a model frame overtook is dropped, and a
  // switch closes the panel only while it is still open.
  const apply = useCallback(
    (request: () => Promise<ModelInfo>, closeAfter: boolean, chosen: Optimistic | null = null) => {
      if (!start()) {
        return
      }
      setOptimistic(chosen)
      const started = generation()
      request()
        .then((info) => {
          if (!mounted()) {
            return
          }
          if (generation() === started) {
            onModel(info)
          }
          if (closeAfter && openRef.current) {
            popover.close()
          }
        })
        .catch((cause: unknown) => {
          if (mounted()) {
            toasts.push('error', errorText(cause))
          }
        })
        .finally(() => {
          setOptimistic(null)
          finish()
        })
    },
    [finish, generation, mounted, onModel, popover.close, start, toasts],
  )

  const onPickerKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    popover.onKeyDown(event)
    // The group moves and checks natively; only a click, Enter or Space
    // chooses.
    modelArrows.onKeyDown(event)
    effortArrows.onKeyDown(event)
  }

  const onPickerKeyUp = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    modelArrows.onKeyUp(event)
    effortArrows.onKeyUp(event)
  }

  const onPickerBlur = (event: ReactFocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget
    // An arrow moving inside the group blurs one radio for another before
    // its change arrives; only a focus that leaves the picker retires the
    // flag.
    if (!(next instanceof Node) || event.currentTarget.contains(next)) {
      return
    }
    modelArrows.forget()
    effortArrows.forget()
    // A focus that leaves for a real target ends the popover without asking
    // for the focus back. A null target (the focused element went away) and
    // a press on the page are the pointer handler's to close.
    popover.dismiss()
  }

  return (
    <div
      className={styles.picker}
      onKeyDown={onPickerKeyDown}
      onKeyUp={onPickerKeyUp}
      onBlur={onPickerBlur}
      onPointerDown={() => {
        modelArrows.forget()
        effortArrows.forget()
      }}
    >
      <button
        ref={popover.triggerRef}
        type="button"
        className={styles.trigger}
        aria-haspopup="dialog"
        aria-expanded={popover.open}
        aria-controls={popover.open ? panelId : undefined}
        aria-busy={pending}
        onClick={popover.toggle}
      >
        Model: {modelLabel(model)}
      </button>
      {popover.open ? (
        <div
          ref={popover.panelRef}
          id={panelId}
          role="dialog"
          aria-label="Model"
          aria-busy={pending}
          tabIndex={-1}
          className={styles.panel}
        >
          {choices === null && !failed ? <p className={styles.note}>Loading models…</p> : null}
          {failed ? <p className={styles.note}>The models could not be listed.</p> : null}
          {choices !== null && choices.length === 0 ? (
            <p className={styles.note}>No configured provider offers a model.</p>
          ) : null}
          {byProvider(choices ?? []).map((group) => (
            <fieldset key={group.provider} className={styles.group}>
              <legend className={styles.legend}>{group.name}</legend>
              {group.choices.map((choice) => (
                <label key={`${choice.provider}/${choice.id}`} className={styles.option}>
                  <input
                    type="radio"
                    name={`${panelId}-model`}
                    checked={
                      modelArrows.preview !== null
                        ? modelArrows.preview === `${choice.provider}/${choice.id}`
                        : isChosen(model, optimistic, choice.provider, choice.id)
                    }
                    aria-disabled={pending || undefined}
                    onChange={() => {
                      if (modelArrows.takes()) {
                        modelArrows.previewAt(`${choice.provider}/${choice.id}`)
                        return
                      }
                      modelArrows.reset()
                      apply(() => api.selectModel(choice.provider, choice.id), true, {
                        group: 'model',
                        value: `${choice.provider}/${choice.id}`,
                      })
                    }}
                    onClick={() => {
                      // A click chooses a radio the arrows already moved:
                      // the group is checked, so no change event follows.
                      if (modelArrows.preview === `${choice.provider}/${choice.id}`) {
                        modelArrows.reset()
                        apply(() => api.selectModel(choice.provider, choice.id), true, {
                          group: 'model',
                          value: `${choice.provider}/${choice.id}`,
                        })
                      }
                    }}
                    onKeyDown={(event) => {
                      if (!keyCommit(event)) {
                        return
                      }
                      // Choosing what is already the model changes nothing.
                      if (choice.provider === model.provider && choice.id === model.id) {
                        modelArrows.reset()
                        return
                      }
                      modelArrows.reset()
                      apply(() => api.selectModel(choice.provider, choice.id), true, {
                        group: 'model',
                        value: `${choice.provider}/${choice.id}`,
                      })
                    }}
                  />
                  {choice.name !== '' ? choice.name : choice.id}
                </label>
              ))}
            </fieldset>
          ))}
          {model.effort_levels.length > 0 ? (
            <fieldset className={styles.group}>
              <legend className={styles.legend}>Reasoning effort</legend>
              {model.effort_levels.map((level) => (
                <label key={level} className={styles.option}>
                  <input
                    type="radio"
                    name={`${panelId}-effort`}
                    checked={
                      effortArrows.preview !== null
                        ? effortArrows.preview === level
                        : isEffortChosen(model, optimistic, level)
                    }
                    aria-disabled={pending || undefined}
                    onChange={() => {
                      if (effortArrows.takes()) {
                        effortArrows.previewAt(level)
                        return
                      }
                      effortArrows.reset()
                      apply(() => api.setReasoning({ effort: level }), false, { group: 'effort', value: level })
                    }}
                    onClick={() => {
                      // A click chooses a radio the arrows already moved:
                      // the group is checked, so no change event follows.
                      if (effortArrows.preview === level) {
                        effortArrows.reset()
                        apply(() => api.setReasoning({ effort: level }), false, { group: 'effort', value: level })
                      }
                    }}
                    onKeyDown={(event) => {
                      if (!keyCommit(event)) {
                        return
                      }
                      // Choosing what is already the effort changes nothing.
                      if (level === model.reasoning_effort) {
                        effortArrows.reset()
                        return
                      }
                      effortArrows.reset()
                      apply(() => api.setReasoning({ effort: level }), false, { group: 'effort', value: level })
                    }}
                  />
                  {level}
                </label>
              ))}
            </fieldset>
          ) : model.can_reason ? (
            <label className={styles.option}>
              <input
                type="checkbox"
                checked={model.think}
                aria-disabled={pending || undefined}
                onChange={(event) => {
                  const think = event.target.checked
                  apply(() => api.setReasoning({ think }), false)
                }}
                onKeyDown={(event) => {
                  if (keyCommit(event)) {
                    const think = !model.think
                    apply(() => api.setReasoning({ think }), false)
                  }
                }}
              />
              Think before answering
            </label>
          ) : null}
          {onSignIn === undefined ? null : (
            <button
              type="button"
              className={styles.footer}
              onClick={() => {
                // The panel closes first, so the focus is back on the
                // picker button for the dialog to return it to.
                popover.close()
                onSignIn()
              }}
            >
              Sign in to a provider…
            </button>
          )}
        </div>
      ) : null}
    </div>
  )
}
