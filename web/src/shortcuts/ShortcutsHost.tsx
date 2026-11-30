import { Component, Suspense, lazy, useEffect, useId, type ReactNode } from 'react'

import { isComposingKey } from '../composer/editor/keymap'
import { topDialog } from '../interactions/focus'
import Modal from '../interactions/Modal'
import { isMacPlatform, isReferenceChord } from './keys'
import type { ShortcutsLauncher } from './launcher'
import styles from './Reference.module.css'

const ShortcutsReference = lazy(() => import('./ShortcutsReference'))

// ReferenceBoundary keeps a chunk that fails to load from taking the tab
// down with it: the dialog says it could not load and Escape still closes
// it.
class ReferenceBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (this.state.failed) {
      return <p className={styles.empty}>The shortcuts could not load. Reload the page to try again.</p>
    }
    return this.props.children
  }
}

// useShortcutKeys binds Mod+/ on the window: it opens the reference, and
// closes it while it is the dialog on top. A held key, a key another
// handler already took, an IME composition and any other dialog leave it
// alone (Ruling R8); the composer has no use for the chord, so it works
// there too.
export function useShortcutKeys(launcher: ShortcutsLauncher, mac: boolean = isMacPlatform()): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || isComposingKey(event) || !isReferenceChord(event, mac)) {
        return
      }
      // Settings is the one dialog the chord reaches through (Ruling R28):
      // it opens the reference over Settings, and the same chord closes it.
      // Every other dialog owns the keyboard.
      const top = topDialog()
      if (
        top !== null &&
        top.querySelector('[data-shortcuts-reference], [data-settings-dialog]') === null
      ) {
        return
      }
      event.preventDefault()
      launcher.toggle()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [launcher, mac])
}

// ShortcutsHost is the reference's first-paint half: the Modal, so the focus
// is recorded and the shell goes inert in the commit that opens it, around
// the lazy list.
export default function ShortcutsHost({ launcher }: { launcher: ShortcutsLauncher }) {
  const titleId = useId()
  return (
    <Modal labelledBy={titleId} onEscape={() => launcher.close()}>
      <div className={styles.contents} data-shortcuts-reference="">
        <div className={styles.header}>
          <h2 id={titleId} className={styles.title}>
            Keyboard shortcuts
          </h2>
        </div>
        <ReferenceBoundary>
          <Suspense fallback={<p className={styles.empty}>Loading the shortcuts…</p>}>
            <ShortcutsReference />
          </Suspense>
        </ReferenceBoundary>
      </div>
    </Modal>
  )
}
