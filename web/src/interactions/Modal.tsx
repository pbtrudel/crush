import { clsx } from 'clsx'
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'

import { isComposingKey } from '../composer/editor/keymap'
import { land, topDialog } from './focus'
import styles from './Modal.module.css'

export interface ModalProps {
  labelledBy: string
  describedBy?: string
  busy?: boolean
  // wide is the settings size: a large panel whose own sheet lays out its
  // inside, with no padding of the Modal's.
  wide?: boolean
  onEscape?(): void
  children: ReactNode
}

// follows reports whether later stands after earlier in the document.
function follows(later: HTMLElement, earlier: HTMLElement): boolean {
  return (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
}

const focusable =
  'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'

// textEntry is the selector for an element that writes text: a key typed
// on the way into the dialog would land there, so the dialog takes the
// focus itself instead of the field it just put under it (Ruling M4). A
// dialog that opens over a text entry asks writesText the same question.
const textEntry = 'input, textarea, [contenteditable="true"]'

// writesText reports a focus that would take a key typed on the way in.
export function writesText(node: Element | null): boolean {
  return node !== null && node.closest(textEntry) !== null
}

// connectedOpener is the element the dialog gives the focus back to: the
// one that had it before, unless that is the page itself or something the
// dialog already contains.
function connectedOpener(active: Element | null, dialog: Element): HTMLElement | null {
  if (!(active instanceof HTMLElement) || active === document.body || active === document.documentElement) {
    return null
  }
  return dialog.contains(active) ? null : active
}

// Modal is the one dialog layer: the secure prompt and the sign-in dialog.
// The app shell behind it is made inert by App, so Tab only has the
// dialog to walk; the trap below keeps it from leaving through the
// toasts, which stay live outside the shell. The focus it takes and gives
// back is decided once per mount, so StrictMode's second run keeps it.
export default function Modal({
  labelledBy,
  describedBy,
  busy = false,
  wide = false,
  onEscape,
  children,
}: ModalProps) {
  const dialog = useRef<HTMLDivElement>(null)
  // opening is where the focus came from and where it goes first. It is a
  // ref, not state: nothing here renders from it, and the second mount
  // under StrictMode must not decide again from the focus it just placed.
  const opening = useRef<{ opener: HTMLElement | null; target: HTMLElement } | null>(null)

  useLayoutEffect(() => {
    const node = dialog.current
    if (node === null) {
      return
    }
    if (opening.current === null) {
      const active = document.activeElement
      const target = writesText(active) ? node : (node.querySelector<HTMLElement>('[data-autofocus]') ?? node)
      opening.current = { opener: connectedOpener(active, node), target }
    }
    // A dialog that opens under another one is inert: it must not take the
    // focus from the dialog on top, but it still records where the focus
    // came from, so its close can hand it back once it is live.
    if (node.closest('[inert]') === null) {
      opening.current.target.focus()
    }
    return () => {
      const back = opening.current?.opener ?? null
      // The shell may still be inert while this runs; the focus moves once
      // the commit that closes the dialog has made it live again. A
      // StrictMode remount leaves the dialog connected, so its first
      // cleanup must not take the focus away.
      queueMicrotask(() => {
        if (node.isConnected) {
          return
        }
        // A dialog that took the focus in the same commit owns it now: one
        // prompt closing as the next arrives must not pull the focus back
        // out to its own opener.
        const active = document.activeElement
        if (active instanceof Element && active.closest('[role="dialog"][aria-modal="true"]') !== null) {
          return
        }
        const opener = back !== null && back.isConnected ? back : null
        // A dialog that stands and does not hold the opener is the one the
        // keyboard belongs to: an opener outside it (a toast action, say)
        // must not take the focus back while it is live (Task 13 carry).
        const top = topDialog()
        const preferred = top !== null && (opener === null || !top.contains(opener)) ? top : opener
        // The opener can be hidden under a card that conceals the composer,
        // so land falls through to whatever can take the focus (Ruling M27).
        land(preferred)
      })
    }
  }, [])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      // An Escape that ends a composition, or one the key repeats, is not
      // a decision (Ruling M7).
      if (isComposingKey(event.nativeEvent) || event.repeat) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      onEscape?.()
      return
    }
    if (event.key !== 'Tab') {
      return
    }
    // The frame's own window handlers (the drawer's Tab trap) sit above
    // the dialog and must not act on a key that belongs to it (Ruling M7).
    event.stopPropagation()
    const node = dialog.current
    if (node === null) {
      return
    }
    const items = [...node.querySelectorAll<HTMLElement>(focusable)]
    if (items.length === 0) {
      event.preventDefault()
      return
    }
    const first = items[0]
    const last = items[items.length - 1]
    const active = document.activeElement
    if (event.shiftKey && (active === first || active === node)) {
      event.preventDefault()
      last.focus()
      return
    }
    if (!event.shiftKey && active === last) {
      event.preventDefault()
      first.focus()
      return
    }
    if (active !== null && items.includes(active as HTMLElement)) {
      // A Tab between two items is the browser's business.
      return
    }
    // The focus is on something the tab order skips (a heading a hand-back
    // put it on, Ruling R21): the wrap follows where it sits, so the dialog
    // still holds the keyboard.
    const from = active as HTMLElement | null
    const following = from === null ? items : items.filter((item) => follows(item, from))
    const preceding = from === null ? items : items.filter((item) => follows(from, item))
    event.preventDefault()
    const target = event.shiftKey ? (preceding[preceding.length - 1] ?? last) : (following[0] ?? first)
    target.focus()
  }

  return (
    <div className={styles.backdrop}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        aria-busy={busy}
        tabIndex={-1}
        className={clsx(styles.dialog, wide && styles.wide)}
        onKeyDown={onKeyDown}
      >
        {children}
      </div>
    </div>
  )
}
