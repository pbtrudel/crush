import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type KeyboardEvent } from 'react'

import { topDialog } from '../interactions/focus'
import { toastLifetime, type Toast, type Toasts } from './toasts'
import styles from './Toaster.module.css'

export interface ToasterProps {
  toasts: Toasts
}

// focusMain hands the focus a dismissed toast held back to the page: the
// dialog on top when one stands, because the shell behind it is inert and
// cannot take it, or the shell's content region otherwise.
function focusMain(): void {
  const top = topDialog()
  if (top !== null) {
    top.focus()
    return
  }
  const region = document.querySelector('main')
  if (region instanceof HTMLElement) {
    region.focus()
  }
}

interface ToastItemProps {
  toast: Toast
  onDismiss(id: number): void
}

// ToastItem owns its own timer: created and cleared by one effect, so
// StrictMode's second run replaces it instead of leaking the first. Hovering
// or focusing inside holds the clock, so a toast cannot vanish under a
// person about to read or dismiss it; leaving restarts the full lifetime.
function ToastItem({ toast, onDismiss }: ToastItemProps) {
  const item = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (toast.tone !== 'info') {
      return
    }
    const node = item.current
    if (node === null) {
      return
    }
    let timer: number | undefined
    // A bumped toast re-runs this effect on the same element, so the pointer
    // and focus it already holds are read back rather than forgotten.
    let hovered = node.matches(':hover')
    let focused = node.contains(document.activeElement)
    const clear = () => {
      if (timer !== undefined) {
        window.clearTimeout(timer)
        timer = undefined
      }
    }
    const schedule = () => {
      clear()
      if (hovered || focused) {
        return
      }
      timer = window.setTimeout(() => onDismiss(toast.id), toastLifetime)
    }
    const enter = () => {
      hovered = true
      clear()
    }
    const leave = () => {
      hovered = false
      schedule()
    }
    const focusIn = () => {
      focused = true
      clear()
    }
    const focusOut = (event: FocusEvent) => {
      if (node.contains(event.relatedTarget as Node | null)) {
        return
      }
      focused = false
      schedule()
    }
    node.addEventListener('mouseenter', enter)
    node.addEventListener('mouseleave', leave)
    node.addEventListener('focusin', focusIn)
    node.addEventListener('focusout', focusOut)
    schedule()
    return () => {
      clear()
      node.removeEventListener('mouseenter', enter)
      node.removeEventListener('mouseleave', leave)
      node.removeEventListener('focusin', focusIn)
      node.removeEventListener('focusout', focusOut)
    }
  }, [toast, onDismiss])

  // A layout cleanup runs before React removes the card, while the focused
  // button is still in the document, so this is where its focus goes next.
  useLayoutEffect(() => {
    const node = item.current
    return () => {
      if (node !== null && node.contains(document.activeElement)) {
        focusMain()
      }
    }
  }, [])

  return (
    <div ref={item} className={toast.tone === 'error' ? styles.error : styles.toast}>
      <span className={styles.text}>{toast.text}</span>
      {toast.action === undefined ? null : (
        // While a modal stands, its Tab trap keeps the keyboard inside it:
        // the action is mouse-reachable only (Ruling M22).
        <button
          type="button"
          className={styles.action}
          onClick={() => {
            toast.action?.run()
            onDismiss(toast.id)
          }}
        >
          {toast.action.label}
        </button>
      )}
      <button type="button" className={styles.dismiss} aria-label="Dismiss" onClick={() => onDismiss(toast.id)} />
    </div>
  )
}

// Toaster is the tab's notification stack. Info toasts sit in a polite
// status region and errors in an alert region, so a screen reader hears an
// error at once and a result when it is free. Both regions are always in the
// tree, even while empty, so the first toast that lands is announced.
export default function Toaster({ toasts }: ToasterProps) {
  const items = useSyncExternalStore(toasts.subscribe, toasts.get)
  const info = items.filter((toast) => toast.tone === 'info')
  const errors = items.filter((toast) => toast.tone === 'error')
  // A keydown reaches the section only from a focused descendant, so Escape
  // acts only while the focus is inside the toast region.
  const dismissNewest = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape') {
      return
    }
    const newest = items[items.length - 1]
    if (newest !== undefined) {
      toasts.dismiss(newest.id)
    }
  }
  return (
    <section className={styles.region} aria-label="Notifications" onKeyDown={dismissNewest}>
      {/* Plain divs: a list role would be overridden by the live role, and
          its items would lose their list. */}
      <div role="alert" className={styles.stack}>
        {errors.map((toast) => (
          <ToastItem key={toast.id} toast={toast} onDismiss={toasts.dismiss} />
        ))}
      </div>
      <div role="status" aria-live="polite" className={styles.stack}>
        {info.map((toast) => (
          <ToastItem key={toast.id} toast={toast} onDismiss={toasts.dismiss} />
        ))}
      </div>
    </section>
  )
}
