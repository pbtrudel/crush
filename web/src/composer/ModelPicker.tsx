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
import type { ComposerApi, ModelChoice, ProviderList } from './api'
import { isComposingEvent, isComposingKey } from './editor/keymap'
import styles from './Picker.module.css'
import { usePending } from './usePending'

// usePopover is the open state of a toolbar popover: Escape and a press
// outside close it, and closing hands the focus back to its button when the
// focus was in the popover. The listeners live in one effect, so StrictMode's
// second run replaces them and a close or an unmount removes the only live
// pair. openRequest is a counter: each change opens the popover, which is how
// the / menu's Switch Model and Select Reasoning Effort reach it.
export function usePopover(openRequest?: number): {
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
  const seenRequest = useRef(openRequest)
  useEffect(() => {
    if (openRequest === undefined || openRequest === seenRequest.current) {
      return
    }
    seenRequest.current = openRequest
    setOpen(true)
  }, [openRequest])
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

// modelLabel names the model on the trigger. The effort and the think
// switch live in their own menu beside this one.
export function modelLabel(model: ModelInfo): string {
  return model.name !== '' ? model.name : model.id
}

// Optimistic is the model a click chose while its request is in flight.
// The radios follow the model the gateway reports, so the click would snap
// back until the answer landed without it.
type Optimistic = string

// isChosen reports the model radio to draw checked: an arrow preview first,
// then the optimistic choice, then the model the gateway reports.
function isChosen(model: ModelInfo, optimistic: Optimistic | null, provider: string, id: string): boolean {
  if (optimistic !== null) {
    return optimistic === `${provider}/${id}`
  }
  return provider === model.provider && id === model.id
}

// maxRecent caps the Recent group, as the config caps its own list.
const maxRecent = 5

// matchesFilter reports whether a choice matches the search text by name,
// id or provider name, case aside. An empty or blank search keeps every
// choice.
function matchesFilter(choice: ModelChoice, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (needle === '') {
    return true
  }
  return [choice.name, choice.id, choice.provider_name].some((field) => field.toLowerCase().includes(needle))
}

// recentChoices builds the Recent group: the gateway's list, newest first,
// without entries the choices no longer offer and without repeats. The
// current model is always there: when the list lacks it, it goes first.
// The group keeps at most five rows.
function recentChoices(list: ProviderList, model: ModelInfo): ModelChoice[] {
  const byKey = new Map<string, ModelChoice>()
  for (const choice of list.choices) {
    byKey.set(`${choice.provider}/${choice.id}`, choice)
  }
  const picked: ModelChoice[] = []
  const seen = new Set<string>()
  for (const entry of list.recent) {
    const key = `${entry.provider}/${entry.id}`
    const choice = byKey.get(key)
    if (choice === undefined || seen.has(key)) {
      continue
    }
    seen.add(key)
    picked.push(choice)
  }
  const currentKey = `${model.provider}/${model.id}`
  const current = byKey.get(currentKey)
  if (current !== undefined && !seen.has(currentKey)) {
    picked.unshift(current)
  }
  return picked.slice(0, maxRecent)
}

export interface ModelPickerProps {
  model: ModelInfo
  api: Pick<ComposerApi, 'providers' | 'selectModel'>
  // generation answers the store's model counter. It is read when a change
  // starts and again when its answer lands: a model_changed frame since
  // then has already written a newer model, so the answer is dropped.
  generation(): number
  onModel(info: ModelInfo): void
  // onSignIn opens the sign-in dialog; the panel's last row offers it.
  onSignIn?(): void
  // openRequest opens the menu each time it changes.
  openRequest?: number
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

export default function ModelPicker({ model, api, generation, onModel, onSignIn, openRequest }: ModelPickerProps) {
  const popover = usePopover(openRequest)
  const toasts = useToasts()
  const panelId = useId()
  const [listing, setListing] = useState<ProviderList | null>(null)
  const [failed, setFailed] = useState(false)
  // query is the search text. It empties when the menu closes, so every
  // open starts with the whole list.
  const [query, setQuery] = useState('')
  // One change at a time: the guard a second press reads before the render
  // that marks the controls aria-disabled has committed.
  const { pending, start, finish, mounted } = usePending()
  const [optimistic, setOptimistic] = useState<Optimistic | null>(null)
  // The Recent group and the provider groups are separate radio groups, so
  // one model can be checked in both without two radios sharing a name.
  // Each group keeps its own arrow preview.
  const recentArrows = useRadioArrows(`${panelId}-recent`)
  const modelArrows = useRadioArrows(`${panelId}-model`)
  // openRef answers whether the panel is still open when a late answer
  // lands, without making the answer handler depend on a render.
  const openRef = useRef(popover.open)
  // lastCompositionEnd is when the search box's composition ended: an Enter
  // that arrives right after it is Safari closing the composition, not a
  // choice.
  const lastCompositionEnd = useRef(Number.NEGATIVE_INFINITY)
  openRef.current = popover.open

  const choices = listing?.choices ?? null
  const visibleRecent =
    listing === null ? [] : recentChoices(listing, model).filter((choice) => matchesFilter(choice, query))
  const groups =
    listing === null
      ? []
      : byProvider(listing.choices)
          .map((group) => ({ ...group, choices: group.choices.filter((choice) => matchesFilter(choice, query)) }))
          .filter((group) => group.choices.length > 0)
  // firstMatch is the model Enter in the search box chooses: the first row
  // the menu draws, Recent before the providers.
  const firstMatch: ModelChoice | undefined = visibleRecent[0] ?? groups[0]?.choices[0]
  const noMatch = listing !== null && query.trim() !== '' && visibleRecent.length === 0 && groups.length === 0

  // A model the gateway names (a frame or a route answer), or a fresh open,
  // retires an arrow preview and an optimistic choice: the checked radio
  // follows the model again. A close empties the search.
  useEffect(() => {
    recentArrows.reset()
    modelArrows.reset()
    setOptimistic(null)
    if (!popover.open) {
      setQuery('')
    }
  }, [model.id, model.provider, modelArrows.reset, popover.open, recentArrows.reset])

  // The choices are read each time the panel opens, never cached: a sign-in
  // in the terminal can add a provider between two opens. Closing the panel
  // or leaving the picker aborts the read; an aborted read sets nothing and
  // toasts nothing.
  useEffect(() => {
    if (!popover.open) {
      return
    }
    const controller = new AbortController()
    setListing(null)
    setFailed(false)
    api.providers(controller.signal).then(
      (list) => {
        if (!controller.signal.aborted) {
          setListing(list)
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

  // Opening starts the menu at the top: the search box takes the focus and
  // the list scrolls back to its first row.
  useEffect(() => {
    if (!popover.open) {
      return
    }
    const panel = popover.panelRef.current
    if (panel === null) {
      return
    }
    panel.scrollTop = 0
    panel.querySelector<HTMLInputElement>('input[type="search"]')?.focus()
  }, [popover.open, popover.panelRef])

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

  // commit switches to one choice. Choosing what is already the model
  // changes nothing.
  const commit = (choice: ModelChoice, arrows: RadioArrows) => {
    arrows.reset()
    if (choice.provider === model.provider && choice.id === model.id) {
      return
    }
    apply(() => api.selectModel(choice.provider, choice.id), true, `${choice.provider}/${choice.id}`)
  }

  // onSearchKeyDown walks from the filter into the list, and Enter chooses
  // the first row the menu draws. Enter on the current model closes the
  // menu without a request.
  const onSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      const first = popover.panelRef.current?.querySelector<HTMLInputElement>('input[type="radio"]')
      if (first !== null && first !== undefined) {
        event.preventDefault()
        first.focus()
      }
      return
    }
    if (event.key !== 'Enter') {
      return
    }
    // An Enter in the composer's form would send the draft. It is the
    // search's only when it is not closing an IME composition.
    event.preventDefault()
    if (isComposingEvent(event.nativeEvent, performance.now() - lastCompositionEnd.current)) {
      return
    }
    if (firstMatch === undefined) {
      return
    }
    recentArrows.reset()
    modelArrows.reset()
    if (firstMatch.provider === model.provider && firstMatch.id === model.id) {
      popover.close()
      return
    }
    apply(() => api.selectModel(firstMatch.provider, firstMatch.id), true, `${firstMatch.provider}/${firstMatch.id}`)
  }

  const onPickerKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    popover.onKeyDown(event)
    // The groups move and check natively; only a click, Enter or Space
    // chooses.
    recentArrows.onKeyDown(event)
    modelArrows.onKeyDown(event)
  }

  const onPickerKeyUp = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    recentArrows.onKeyUp(event)
    modelArrows.onKeyUp(event)
  }

  const onPickerBlur = (event: ReactFocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget
    // An arrow moving inside a group blurs one radio for another before its
    // change arrives; only a focus that leaves the picker retires the flag.
    if (!(next instanceof Node) || event.currentTarget.contains(next)) {
      return
    }
    recentArrows.forget()
    modelArrows.forget()
    // A focus that leaves for a real target ends the popover without asking
    // for the focus back. A null target (the focused element went away) and
    // a press on the page are the pointer handler's to close.
    popover.dismiss()
  }

  // renderChoice draws one model row. A Recent row names its provider, so
  // the two rows for one model read apart.
  const renderChoice = (choice: ModelChoice, arrows: RadioArrows, name: string, withProvider: boolean) => {
    const value = `${choice.provider}/${choice.id}`
    return (
      <label key={`${name}/${value}`} className={styles.option}>
        <input
          type="radio"
          name={name}
          checked={
            arrows.preview !== null ? arrows.preview === value : isChosen(model, optimistic, choice.provider, choice.id)
          }
          aria-disabled={pending || undefined}
          onChange={() => {
            if (arrows.takes()) {
              arrows.previewAt(value)
              return
            }
            commit(choice, arrows)
          }}
          onClick={() => {
            // A click chooses a radio the arrows already moved: the group is
            // checked, so no change event follows.
            if (arrows.preview === value) {
              commit(choice, arrows)
            }
          }}
          onKeyDown={(event) => {
            if (keyCommit(event)) {
              commit(choice, arrows)
            }
          }}
        />
        {choice.name !== '' ? choice.name : choice.id}
        {withProvider ? (
          <span className={styles.note}> ({choice.provider_name !== '' ? choice.provider_name : choice.provider})</span>
        ) : null}
      </label>
    )
  }

  return (
    <div
      className={styles.picker}
      onKeyDown={onPickerKeyDown}
      onKeyUp={onPickerKeyUp}
      onBlur={onPickerBlur}
      onPointerDown={() => {
        recentArrows.forget()
        modelArrows.forget()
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
          <input
            type="search"
            className={styles.search}
            aria-label="Search models"
            placeholder="Search models"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onCompositionEnd={() => {
              lastCompositionEnd.current = performance.now()
            }}
            onKeyDown={onSearchKeyDown}
          />
          {listing === null && !failed ? <p className={styles.note}>Loading models…</p> : null}
          {failed ? <p className={styles.note}>The models could not be listed.</p> : null}
          {choices !== null && choices.length === 0 && query.trim() === '' ? (
            <p className={styles.note}>No configured provider offers a model.</p>
          ) : null}
          {noMatch ? <p className={styles.note}>No model matches.</p> : null}
          {visibleRecent.length > 0 ? (
            <fieldset className={styles.group}>
              <legend className={styles.legend}>Recent</legend>
              {visibleRecent.map((choice) => renderChoice(choice, recentArrows, `${panelId}-recent`, true))}
            </fieldset>
          ) : null}
          {groups.map((group) => (
            <fieldset key={group.provider} className={styles.group}>
              <legend className={styles.legend}>{group.name}</legend>
              {group.choices.map((choice) => renderChoice(choice, modelArrows, `${panelId}-model`, false))}
            </fieldset>
          ))}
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
