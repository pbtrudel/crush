import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'

import type { PermissionMode } from './api'
import { keyCommit, usePopover, useRadioArrows } from './ModelPicker'
import styles from './Picker.module.css'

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
  const [pending, setPending] = useState(false)
  // pendingRef is the guard a second press reads before the render that
  // marks the radios aria-disabled has committed.
  const pendingRef = useRef(false)
  // openRef answers whether the panel is still open when a late answer
  // lands, without making the answer handler depend on a render.
  const openRef = useRef(popover.open)
  openRef.current = popover.open
  // mounted keeps a route answer from writing into a picker that went away.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // A mode the gateway reports, or a fresh open, retires an arrow preview:
  // the checked radio follows the mode again.
  useEffect(() => {
    arrows.reset()
  }, [arrows.reset, mode, popover.open])

  // Opening moves the focus into the panel, onto the checked radio. A
  // sysadmin radio is disabled (it can be left, never entered), so the panel
  // itself takes the focus then and the arrows can still reach the others.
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
    if (checked !== null && !checked.disabled) {
      checked.focus()
      return
    }
    panel.focus()
  }, [popover.open, popover.panelRef])

  const settle = useCallback(() => {
    pendingRef.current = false
    if (!mounted.current) {
      return
    }
    setPending(false)
    if (openRef.current) {
      popover.close()
    }
  }, [popover.close])

  // choose sends one mode. The request is built only once the guard is
  // clear: a second press that slipped past the marked radios must not reach
  // the gateway. The panel closes when the answer lands, and a refusal is
  // the caller's toast; the trigger keeps its mode either way.
  const choose = useCallback(
    (entry: PermissionOption) => {
      if (pendingRef.current) {
        return
      }
      arrows.reset()
      if (entry.mode === mode) {
        popover.close()
        return
      }
      pendingRef.current = true
      setPending(true)
      let request: Promise<unknown>
      try {
        request = Promise.resolve(onChange(entry.mode))
      } catch (cause) {
        settle()
        throw cause
      }
      void request.catch(() => undefined).finally(settle)
    },
    [arrows.reset, mode, onChange, popover.close, settle],
  )

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    popover.onKeyDown(event)
    arrows.onKeyDown(event)
  }

  return (
    <div
      className={styles.picker}
      onKeyDown={onKeyDown}
      onKeyUp={arrows.onKeyUp}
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
                    arrows.preview !== null ? arrows.preview === entry.mode : mode === entry.mode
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
