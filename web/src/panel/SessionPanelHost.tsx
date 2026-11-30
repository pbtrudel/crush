import {
  Component,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'

import { isComposingKey } from '../composer/editor/keymap'
import { land, useFocusLeave } from '../interactions/focus'
import { useStore } from '../store/store'
import { panelId, panelToggle, useSessionPanel, type SessionPanelServices } from './control'
import type { PanelSectionDef } from './sections'
import styles from './SessionPanel.module.css'
import { dockWidth, presentationOf, type Presentation } from './visibility'

// The sections are one chunk of their own: a tab that never shows the
// panel never loads them.
const SessionPanel = lazy(() => import('./SessionPanel'))

interface BoundaryProps {
  onFailed(): void
  children: ReactNode
}

interface BoundaryState {
  failed: boolean
}

class PanelBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { failed: false }

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true }
  }

  // A chunk that failed to load has something to say, docked too.
  componentDidCatch() {
    this.props.onFailed()
  }

  render() {
    if (this.state.failed) {
      return <p className={styles.note}>The session panel could not load. Reload the page to try again.</p>
    }
    return this.props.children
  }
}

export interface SessionPanelHostProps {
  // sections replaces the roster in a test.
  sections?: readonly PanelSectionDef[]
}

// SessionPanelHost is the first-paint half of the session panel. It sits
// over the conversation body, measures it, and shows the panel docked in
// its end gutter or laid over the transcript.
export default function SessionPanelHost({ sections }: SessionPanelHostProps) {
  const panel = useSessionPanel()
  return panel === null ? null : <Host key={panel.sessionId} panel={panel} sections={sections} />
}

function Host({ panel, sections }: { panel: SessionPanelServices; sections?: readonly PanelSectionDef[] }) {
  const layer = useRef<HTMLDivElement>(null)
  const presentation = useStore(panel.visibility, (view) => presentationOf(view, panel.sessionId))
  const { visibility, sessionId } = panel

  // The body's width decides whether the panel docks. Without a
  // ResizeObserver the panel only ever lays over the transcript.
  useEffect(() => {
    const node = layer.current
    if (node === null || typeof ResizeObserver === 'undefined') {
      visibility.reportFit(false)
      return
    }
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        visibility.reportFit(entry.contentRect.width >= dockWidth)
      }
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [visibility])

  const dismiss = useCallback(() => visibility.closeOverlay(sessionId), [sessionId, visibility])

  // The overlay belongs to the session it was opened for: the one the tab
  // leaves does not keep it, so coming back does not find it standing.
  useEffect(() => () => visibility.closeOverlay(sessionId), [sessionId, visibility])

  // The overlay closes on Escape and on a press outside it; the toggle and
  // an open menu count as inside. An Escape that is held, composing or
  // already taken (the composer takes one it acted on), or one under a
  // modal, is not the panel's (Rulings R8, R11).
  useEffect(() => {
    if (presentation !== 'overlay') {
      return
    }
    const inside = (target: EventTarget | null) =>
      target instanceof Element &&
      (document.getElementById(panelId)?.contains(target) === true ||
        panelToggle()?.contains(target) === true ||
        target.closest('[role="menu"]') !== null ||
        // A dialog stands over the panel: a press in it is not a press on
        // the transcript behind, so the overlay stays and its opener is
        // still there when the dialog closes.
        target.closest('[role="dialog"][aria-modal="true"]') !== null)
    const onPointerDown = (event: PointerEvent) => {
      if (!inside(event.target)) {
        dismiss()
      }
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || isComposingKey(event)) {
        return
      }
      if (layer.current?.closest('[inert]') !== null) {
        return
      }
      event.preventDefault()
      dismiss()
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [dismiss, presentation])

  return (
    <div ref={layer} className={styles.layer} data-session-panel-layer="">
      {presentation === 'hidden' ? null : (
        <PanelAside panel={panel} presentation={presentation} dismiss={dismiss} sections={sections} />
      )}
    </div>
  )
}

interface PanelAsideProps {
  panel: SessionPanelServices
  presentation: Exclude<Presentation, 'hidden'>
  dismiss(): void
  sections?: readonly PanelSectionDef[]
}

// PanelAside mounts only while the panel shows, so its layout-effect
// cleanup is where a panel that goes with the focus inside hands it to
// the toggle (Rulings M6, M27). A docked panel stays hidden until the
// chunk says a section has something to show, so an empty session never
// flashes an empty box and the conversation keeps its width (Ruling R6a).
function PanelAside({ panel, presentation, dismiss, sections }: PanelAsideProps) {
  const aside = useRef<HTMLElement>(null)
  const [content, setContent] = useState(false)
  const { visibility } = panel
  // What the chunk reported is also the toggle's business: a panel with
  // nothing to show is answered with the overlay instead of the docked
  // preference (Ruling R17).
  const report = useCallback(
    (has: boolean) => {
      setContent(has)
      visibility.reportContent(panel.sessionId, has)
    },
    [visibility, panel.sessionId],
  )
  const failed = useCallback(() => report(true), [report])
  // An aside that goes leaves nothing behind for the session that follows,
  // and nothing of the next session's either: the switch mounts the new
  // aside before this cleanup runs, so it clears only its own report.
  useEffect(() => () => visibility.clearContent(panel.sessionId), [visibility, panel.sessionId])
  useFocusLeave(aside, (held) => {
    if (held) {
      queueMicrotask(() => land(panelToggle()))
    }
  })
  const shows = presentation === 'overlay' || content
  // A docked aside that goes hidden takes the focus with it, and no unmount
  // reports that: the toggle takes it, as it does for a panel that goes
  // (Rulings M6, M27). A hidden node cannot be asked whether it held the
  // focus, and a browser drops the focus as it hides, so the record is kept
  // as the focus moves. It is a document-level focusin, not one on the
  // aside: every focus anywhere says whether it is inside, so a keyboard
  // that moved to the composer (or nowhere) can never be taken by a panel
  // that empties later.
  const heldFocus = useRef(false)
  useEffect(() => {
    const node = aside.current
    if (node === null) {
      return
    }
    const record = (event: FocusEvent) => {
      heldFocus.current = node.contains(event.target as Node)
    }
    document.addEventListener('focusin', record)
    return () => document.removeEventListener('focusin', record)
  }, [])
  useLayoutEffect(() => {
    if (shows) {
      return
    }
    const stillHeld = aside.current?.contains(document.activeElement) ?? false
    if (!heldFocus.current && !stillHeld) {
      return
    }
    heldFocus.current = false
    land(panelToggle())
  }, [shows])
  return (
    <aside
      ref={aside}
      id={panelId}
      className={styles.panel}
      aria-label="Session panel"
      data-session-panel={presentation}
      hidden={!shows}
      tabIndex={-1}
    >
      <PanelBoundary onFailed={failed}>
        <Suspense
          fallback={presentation === 'overlay' ? <p className={styles.note}>Loading the session panel…</p> : null}
        >
          <SessionPanel
            panel={panel}
            dismiss={dismiss}
            presentation={presentation}
            onContent={report}
            sections={sections}
          />
        </Suspense>
      </PanelBoundary>
    </aside>
  )
}
