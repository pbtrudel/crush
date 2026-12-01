import {
  useCallback,
  useEffect,
  useId,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'

import type { ModelInfo } from '../api/wire'
import { isAbort } from '../api/abort'
import { errorText, useToasts } from '../app/toasts'
import type { ComposerApi } from './api'
import { keyCommit, usePopover, useRadioArrows } from './ModelPicker'
import styles from './Picker.module.css'
import { usePending } from './usePending'

// hasReasoning answers whether the model has a control to offer: effort
// levels, or the think switch for a model that reasons without them.
function hasReasoning(model: ModelInfo): boolean {
  return model.can_reason || model.effort_levels.length > 0
}

// reasoningLabel names the current value on the trigger. A model that
// offers levels names its effort; a model that reasons without them names
// the think switch.
export function reasoningLabel(model: ModelInfo): string {
  if (model.effort_levels.length > 0) {
    return model.reasoning_effort !== '' ? `Effort: ${model.reasoning_effort}` : 'Effort'
  }
  return model.think ? 'Thinking: on' : 'Thinking: off'
}

// Optimistic is the value a click chose while its request is in flight.
// The controls follow the model the gateway reports, so the click would
// snap back until the answer landed without it.
type Optimistic = { effort: string } | { think: boolean }

// chosenEffort is the level to draw checked: an arrow preview first, then
// the optimistic choice, then the effort the gateway reports.
function chosenEffort(model: ModelInfo, optimistic: Optimistic | null, preview: string | null): string {
  if (preview !== null) {
    return preview
  }
  if (optimistic !== null && 'effort' in optimistic) {
    return optimistic.effort
  }
  return model.reasoning_effort
}

// chosenThink is chosenEffort for the think switch.
function chosenThink(model: ModelInfo, optimistic: Optimistic | null): boolean {
  if (optimistic !== null && 'think' in optimistic) {
    return optimistic.think
  }
  return model.think
}

export interface ReasoningPickerProps {
  model: ModelInfo
  api: Pick<ComposerApi, 'setReasoning'>
  // generation answers the store's model counter. It is read when a change
  // starts and again when its answer lands: a model_changed frame since
  // then has already written a newer model, so the answer is dropped.
  generation(): number
  onModel(info: ModelInfo): void
  // openRequest opens the menu each time it changes.
  openRequest?: number
}

// ReasoningPicker offers the model's reasoning effort, or its think switch
// for a model that reasons without levels. It is the same popover as the
// model picker: Escape is taken only while the panel is open, the radios
// commit on a click, Enter or Space, and the arrows only preview.
export default function ReasoningPicker({ model, api, generation, onModel, openRequest }: ReasoningPickerProps) {
  const popover = usePopover(openRequest)
  const toasts = useToasts()
  const panelId = useId()
  const arrows = useRadioArrows(`${panelId}-effort`)
  // One change at a time: the guard a second press reads before the render
  // that marks the controls aria-disabled has committed.
  const { pending, start, finish, mounted } = usePending()
  const [optimistic, setOptimistic] = useState<Optimistic | null>(null)
  const shown = hasReasoning(model)

  // A model the gateway names, or a fresh open, retires an arrow preview
  // and an optimistic choice: the checked control follows the model again.
  useEffect(() => {
    arrows.reset()
    setOptimistic(null)
  }, [arrows.reset, model.id, model.provider, model.reasoning_effort, model.think, popover.open])

  // A model that loses reasoning closes the panel it can no longer drive.
  useEffect(() => {
    if (!shown) {
      popover.dismiss()
    }
  }, [popover.dismiss, shown])

  // Opening moves the focus into the panel, onto the checked level or the
  // think switch, and stays where the person put it.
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
    const checked = panel.querySelector<HTMLInputElement>('input[type="radio"]:checked')
    const target = checked ?? panel.querySelector<HTMLInputElement>('input[type="checkbox"]')
    if (target !== null) {
      target.focus()
      return
    }
    panel.focus()
  }, [popover.open, popover.panelRef])

  // apply sends one change. The request is built only once the guard is
  // clear: a second press that slipped past the marked controls must not
  // reach the gateway. While the change is in flight every control is
  // aria-disabled; a refusal is toasted in the gateway's words and leaves
  // the value as it was. An answer a model frame overtook is dropped, and
  // an abort is the caller's own doing and is never toasted.
  const apply = useCallback(
    (request: () => Promise<ModelInfo>, chosen: Optimistic | null) => {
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
        })
        .catch((cause: unknown) => {
          if (mounted() && !isAbort(cause)) {
            toasts.push('error', errorText(cause))
          }
        })
        .finally(() => {
          setOptimistic(null)
          finish()
        })
    },
    [finish, generation, mounted, onModel, start, toasts],
  )

  // chooseEffort sends one level. Choosing what is already the effort
  // changes nothing.
  const chooseEffort = useCallback(
    (level: string) => {
      arrows.reset()
      if (level === model.reasoning_effort) {
        return
      }
      apply(() => api.setReasoning({ effort: level }), { effort: level })
    },
    [api, apply, arrows.reset, model.reasoning_effort],
  )

  // chooseThink sends one think state. A toggle always changes something.
  const chooseThink = useCallback(
    (think: boolean) => {
      apply(() => api.setReasoning({ think }), { think })
    },
    [api, apply],
  )

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    popover.onKeyDown(event)
    arrows.onKeyDown(event)
  }

  // A focus that leaves for a real target ends the popover, as the model
  // picker's does; a focus that moves between the controls keeps it open,
  // and a null target is the pointer handler's to close.
  const onBlur = (event: ReactFocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget
    if (!(next instanceof Node) || event.currentTarget.contains(next)) {
      return
    }
    arrows.forget()
    popover.dismiss()
  }

  if (!shown) {
    return null
  }

  return (
    <div
      className={styles.picker}
      onKeyDown={onKeyDown}
      onKeyUp={arrows.onKeyUp}
      onBlur={onBlur}
      onPointerDown={arrows.forget}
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
        {reasoningLabel(model)}
      </button>
      {popover.open ? (
        <div
          ref={popover.panelRef}
          id={panelId}
          role="dialog"
          aria-label="Reasoning"
          aria-busy={pending}
          tabIndex={-1}
          className={styles.panel}
        >
          {model.effort_levels.length > 0 ? (
            <fieldset className={styles.group}>
              <legend className={styles.legend}>Reasoning effort</legend>
              {model.effort_levels.map((level) => (
                <label key={level} className={styles.option}>
                  <input
                    type="radio"
                    name={`${panelId}-effort`}
                    checked={chosenEffort(model, optimistic, arrows.preview) === level}
                    aria-disabled={pending || undefined}
                    onChange={() => {
                      // An arrow moved the group: show it checked until a
                      // click, Enter or Space chooses it.
                      if (arrows.takes()) {
                        arrows.previewAt(level)
                        return
                      }
                      chooseEffort(level)
                    }}
                    onClick={() => {
                      // A click chooses a radio the arrows already moved:
                      // the group is checked, so no change event follows.
                      if (arrows.preview === level) {
                        chooseEffort(level)
                      }
                    }}
                    onKeyDown={(event) => {
                      if (keyCommit(event)) {
                        chooseEffort(level)
                      }
                    }}
                  />
                  {level}
                </label>
              ))}
            </fieldset>
          ) : (
            <label className={styles.option}>
              <input
                type="checkbox"
                checked={chosenThink(model, optimistic)}
                aria-disabled={pending || undefined}
                onChange={(event) => {
                  chooseThink(event.target.checked)
                }}
                onKeyDown={(event) => {
                  if (keyCommit(event)) {
                    chooseThink(!model.think)
                  }
                }}
              />
              Think before answering
            </label>
          )}
        </div>
      ) : null}
    </div>
  )
}
