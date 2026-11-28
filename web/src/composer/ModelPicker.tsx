import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react'

import type { ModelInfo } from '../api/wire'
import { errorText, useToasts } from '../app/toasts'
import type { ComposerApi, ModelChoice } from './api'
import styles from './Picker.module.css'

// usePopover is the open state of a toolbar popover: Escape and a press
// outside close it, and closing hands the focus back to its button. The
// listeners live in one effect, so StrictMode's second run replaces them
// and a close or an unmount removes the only live pair.
export function usePopover(): {
  open: boolean
  toggle(): void
  close(): void
  triggerRef: RefObject<HTMLButtonElement>
  panelRef: RefObject<HTMLDivElement>
} {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const close = useCallback(() => {
    setOpen(false)
    triggerRef.current?.focus()
  }, [])
  const toggle = useCallback(() => setOpen((value) => !value), [])
  useEffect(() => {
    if (!open) {
      return
    }
    const onKey = (event: KeyboardEvent) => {
      // An Escape that closes an IME composition, or that a control inside
      // the panel already took, is not the popover's.
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) {
        return
      }
      event.preventDefault()
      close()
    }
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node
      if (!panelRef.current?.contains(target) && !triggerRef.current?.contains(target)) {
        setOpen(false)
      }
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [open, close])
  return { open, toggle, close, triggerRef, panelRef }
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

export interface ModelPickerProps {
  model: ModelInfo
  api: Pick<ComposerApi, 'providers' | 'selectModel' | 'setReasoning'>
  onModel(info: ModelInfo): void
}

// byProvider groups the choices in the gateway's order.
function byProvider(choices: ModelChoice[]): [string, ModelChoice[]][] {
  const groups = new Map<string, ModelChoice[]>()
  for (const choice of choices) {
    const name = choice.provider_name !== '' ? choice.provider_name : choice.provider
    groups.set(name, [...(groups.get(name) ?? []), choice])
  }
  return [...groups.entries()]
}

export default function ModelPicker({ model, api, onModel }: ModelPickerProps) {
  const popover = usePopover()
  const toasts = useToasts()
  const panelId = useId()
  const [choices, setChoices] = useState<ModelChoice[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [pending, setPending] = useState(false)
  // pendingRef is the guard a second change reads before the render that
  // disables the controls has committed.
  const pendingRef = useRef(false)
  // mounted keeps a route answer from writing into a picker that went away.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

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

  const settle = useCallback((next: boolean) => {
    pendingRef.current = next
    if (mounted.current) {
      setPending(next)
    }
  }, [])

  // apply sends one change. The request is built only once the guard is
  // clear: a second press that slipped past the disabled controls must not
  // reach the gateway. While the change is in flight every control is
  // disabled; a refusal is toasted in the gateway's words and leaves the
  // model as it was. A switch closes the panel only once its answer arrived.
  const apply = useCallback(
    (request: () => Promise<ModelInfo>, closeAfter: boolean) => {
      if (pendingRef.current) {
        return
      }
      settle(true)
      request()
        .then((info) => {
          if (!mounted.current) {
            return
          }
          onModel(info)
          if (closeAfter) {
            popover.close()
          }
        })
        .catch((cause: unknown) => {
          if (mounted.current) {
            toasts.push('error', errorText(cause))
          }
        })
        .finally(() => settle(false))
    },
    [onModel, popover.close, settle, toasts],
  )

  return (
    <div className={styles.picker}>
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
          onKeyDown={(event) => {
            // Enter on a radio inside the composer's form would submit it;
            // a picker changes on the control's own change event only.
            if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
              event.preventDefault()
            }
          }}
        >
          {choices === null && !failed ? <p className={styles.note}>Loading models…</p> : null}
          {failed ? <p className={styles.note}>The models could not be listed.</p> : null}
          {choices !== null && choices.length === 0 ? (
            <p className={styles.note}>No configured provider offers a model.</p>
          ) : null}
          {byProvider(choices ?? []).map(([provider, list]) => (
            <fieldset key={provider} className={styles.group}>
              <legend className={styles.legend}>{provider}</legend>
              {list.map((choice) => (
                <label key={`${choice.provider}/${choice.id}`} className={styles.option}>
                  <input
                    type="radio"
                    name={`${panelId}-model`}
                    checked={choice.provider === model.provider && choice.id === model.id}
                    disabled={pending}
                    onChange={() => apply(() => api.selectModel(choice.provider, choice.id), true)}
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
                    checked={level === model.reasoning_effort}
                    disabled={pending}
                    onChange={() => apply(() => api.setReasoning({ effort: level }), false)}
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
                disabled={pending}
                onChange={(event) => {
                  const think = event.target.checked
                  apply(() => api.setReasoning({ think }), false)
                }}
              />
              Think before answering
            </label>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
