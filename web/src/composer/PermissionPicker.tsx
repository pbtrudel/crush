import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'

import type { PermissionMode } from './api'
import { keyCommit, usePopover, useRadioArrows } from './ModelPicker'
import styles from './Picker.module.css'
import { usePending } from './usePending'

interface PermissionOption {
  mode: PermissionMode
  label: string
  detail: string
}

// The two modes the browser can enter. Sysadmin is a mode the terminal sets
// on purpose: when it is active the picker shows it and offers the others,
// so the browser can leave it but never enter it.
const modes: PermissionOption[] = [
  { mode: 'normal', label: 'Ask', detail: 'Ask before a tool changes anything' },
  { mode: 'yolo', label: 'Auto-approve', detail: 'Approve every tool call without asking' },
]

// permissionLabel names the current mode on the trigger. An unknown mode a
// later gateway adds is shown as the safe one it cannot be confused with.
export function permissionLabel(mode: string): string {
  if (mode === 'sysadmin') {
    return 'Sysadmin'
  }
  return modes.find((entry) => entry.mode === mode)?.label ?? 'Ask'
}

export interface PermissionPickerProps {
  mode: string
  // onChange asks the gateway for a mode. The answer carries no mode of its
  // own: permission_mode_changed is what moves the picker, so the trigger
  // keeps naming the mode the gateway last reported.
  onChange(mode: PermissionMode): void | Promise<unknown>
}

// PermissionPicker offers Crush's permission modes. It is the same popover
// as the model picker: Escape is taken only while the panel is open, so with
// the picker shut the key stays the composer's. The radios commit on a
// click, Enter or Space; the arrows only preview, as a native group does.
export default function PermissionPicker({ mode, onChange }: PermissionPickerProps) {
  const popover = usePopover()
  const panelId = useId()
  const group = `${panelId}-mode`
  const arrows = useRadioArrows(group)
  // One change at a time: the guard a second press reads before the render
  // that marks the radios aria-disabled has committed.
  const { pending, holds, start, finish, mounted } = usePending()
  // optimistic is the mode a click chose while its request is in flight.
  // The radios follow the mode the gateway reports, so the click would snap
  // back until the frame landed without it; a finish or a frame clears it.
  const [optimistic, setOptimistic] = useState<PermissionMode | null>(null)
  // openRef answers whether the panel is still open when a late answer
  // lands, without making the answer handler depend on a render.
  const openRef = useRef(popover.open)
  openRef.current = popover.open

  // A mode the gateway reports, or a fresh open, retires an arrow preview
  // and an optimistic choice: the checked radio follows the mode again.
  useEffect(() => {
    arrows.reset()
    setOptimistic(null)
  }, [arrows.reset, mode, popover.open])

  // Opening moves the focus into the panel, onto the checked radio. A
  // sysadmin radio is disabled (it can be left, never entered), so the first
  // mode the browser can enter takes the focus then; the arrows still reach
  // the others.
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
    const target =
      checked !== null && !checked.disabled
        ? checked
        : panel.querySelector<HTMLInputElement>('input[type="radio"]:not(:disabled)')
    if (target !== null) {
      target.focus()
      return
    }
    panel.focus()
  }, [popover.open, popover.panelRef])

  // The panel closes when the answer lands, and a refusal is the caller's
  // toast; the trigger keeps its mode either way.
  const closeAfterAnswer = useCallback(() => {
    if (openRef.current) {
      popover.close()
    }
  }, [popover.close])

  // choose sends one mode. The request is built only once the guard is
  // clear: a second press that slipped past the marked radios must not reach
  // the gateway.
  const choose = useCallback(
    (entry: PermissionOption) => {
      if (holds()) {
        return
      }
      arrows.reset()
      if (entry.mode === mode) {
        popover.close()
        return
      }
      if (!start()) {
        return
      }
      setOptimistic(entry.mode)
      let request: Promise<unknown>
      try {
        request = Promise.resolve(onChange(entry.mode))
      } catch (cause) {
        setOptimistic(null)
        finish()
        if (mounted()) {
          closeAfterAnswer()
        }
        throw cause
      }
      void request
        .catch(() => undefined)
        .finally(() => {
          setOptimistic(null)
          finish()
          if (mounted()) {
            closeAfterAnswer()
          }
        })
    },
    [arrows.reset, closeAfterAnswer, finish, holds, mode, mounted, onChange, popover.close, start],
  )

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    popover.onKeyDown(event)
    arrows.onKeyDown(event)
  }

  // A focus that leaves for a real target ends the popover, as the model
  // picker's does; a focus that moves between the radios keeps it open, and
  // a null target is the pointer handler's to close.
  const onBlur = (event: ReactFocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget
    if (!(next instanceof Node) || event.currentTarget.contains(next)) {
      return
    }
    arrows.forget()
    popover.dismiss()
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
        Permissions: {permissionLabel(mode)}
      </button>
      {popover.open ? (
        <div
          ref={popover.panelRef}
          id={panelId}
          role="dialog"
          aria-label="Permissions"
          aria-busy={pending}
          tabIndex={-1}
          className={styles.panel}
        >
          <fieldset className={styles.group}>
            <legend className={styles.legend}>Permissions</legend>
            {modes.map((entry) => (
              <label key={entry.mode} className={styles.option}>
                <input
                  type="radio"
                  name={group}
                  checked={
                    arrows.preview !== null
                      ? arrows.preview === entry.mode
                      : optimistic !== null
                        ? optimistic === entry.mode
                        : mode === entry.mode
                  }
                  aria-disabled={pending || undefined}
                  onChange={() => {
                    // An arrow moved the group: show it checked until a
                    // click, Enter or Space chooses it.
                    if (arrows.takes()) {
                      arrows.previewAt(entry.mode)
                      return
                    }
                    choose(entry)
                  }}
                  onClick={() => {
                    // A click chooses a radio the arrows already moved:
                    // the group is checked, so no change event follows.
                    if (arrows.preview === entry.mode) {
                      choose(entry)
                    }
                  }}
                  onKeyDown={(event) => {
                    if (keyCommit(event)) {
                      choose(entry)
                    }
                  }}
                />
                <span>
                  {entry.label}
                  <span className={styles.note}> {entry.detail}</span>
                </span>
              </label>
            ))}
            {mode === 'sysadmin' ? (
              <label className={styles.option}>
                <input type="radio" name={group} checked disabled readOnly />
                <span>
                  Sysadmin
                  <span className={styles.note}> Set in the terminal</span>
                </span>
              </label>
            ) : null}
          </fieldset>
        </div>
      ) : null}
    </div>
  )
}
