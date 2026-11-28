import { useEffect, useSyncExternalStore } from 'react'

import { toastLifetime, type Toast, type Toasts } from './toasts'
import styles from './Toaster.module.css'

export interface ToasterProps {
  toasts: Toasts
}

// ToastItem owns its own timer: created and cleared by one effect, so
// StrictMode's second run replaces it instead of leaking the first.
function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss(id: number): void }) {
  useEffect(() => {
    if (toast.tone !== 'info') {
      return
    }
    const timer = window.setTimeout(() => onDismiss(toast.id), toastLifetime)
    return () => window.clearTimeout(timer)
  }, [toast, onDismiss])
  return (
    <div className={toast.tone === 'error' ? styles.error : styles.toast}>
      <span className={styles.text}>{toast.text}</span>
      <button type="button" className={styles.dismiss} aria-label={`Dismiss: ${toast.text}`} onClick={() => onDismiss(toast.id)}>
        ×
      </button>
    </div>
  )
}

// Toaster is the tab's notification stack. Info toasts sit in a polite
// status region and errors in an alert region, so a screen reader hears an
// error at once and a result when it is free.
export default function Toaster({ toasts }: ToasterProps) {
  const items = useSyncExternalStore(toasts.subscribe, toasts.get)
  const info = items.filter((toast) => toast.tone === 'info')
  const errors = items.filter((toast) => toast.tone === 'error')
  return (
    <section className={styles.region} aria-label="Notifications">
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
