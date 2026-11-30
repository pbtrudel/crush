import {
  Component,
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'

import { useStore } from '../store/store'
import { tabBodies, type TabBodies } from './bodies'
import {
  activateTab,
  closePane,
  closeTab,
  focusPane,
  moveToOtherPane,
  openTab,
  paneOf,
  resizeSplit,
  retargetTab,
  splitPane,
  type DockLayout,
} from './dock'
import GuideTab from './GuideTab'
import { layoutOf, type RightLayouts } from './layouts'
import Pane from './Pane'
import type { RightServices } from './services'
import { tabDomId, type TabKind, type TabRecord } from './tabs'
import styles from './Dock.module.css'

// rightPanelMarker is the budget check's marker for this lazy chunk.
export const rightPanelMarker = 'crush-lazy:right-panel'

// focusedPane is the pane that holds the keyboard, or null when nothing in
// the dock does.
function focusedPane(): number | null {
  const pane = document.activeElement?.closest('[data-pane]')
  return pane instanceof HTMLElement ? Number(pane.dataset.pane) : null
}

interface BodyBoundaryState {
  failed: boolean
}

// BodyBoundary keeps a body that throws inside its own tab: the strip,
// the other pane and the rest of the page go on, and the tab says it could
// not be shown rather than the panel failing to load. It starts over when
// another tab takes its place, because the panel keys it by the tab.
class BodyBoundary extends Component<{ children: ReactNode }, BodyBoundaryState> {
  state: BodyBoundaryState = { failed: false }

  static getDerivedStateFromError(): BodyBoundaryState {
    return { failed: true }
  }

  render() {
    if (this.state.failed) {
      return <p className={styles.empty}>This tab could not be shown.</p>
    }
    return this.props.children
  }
}

export interface RightPanelProps {
  sessionId: string
  layouts: RightLayouts
  services: RightServices
  // focusPending asks for the focused pane's active tab to take the focus;
  // onFocused says it has.
  focusPending: boolean
  onFocused(): void
  onCollapse(): void
  // bodies is the body registry; a test passes its own.
  bodies?: TabBodies
}

// RightPanel is the dock: one or two panes of tabs from the session's
// layout. Every change goes through the layouts store, which saves it.
export default function RightPanel({
  sessionId,
  layouts,
  services,
  focusPending,
  onFocused,
  onCollapse,
  bodies = tabBodies,
}: RightPanelProps) {
  const layout = useStore(layouts, (state) => layoutOf(state, sessionId))
  const panes = useRef<HTMLDivElement>(null)
  // focusTab names the tab the next commit hands the focus to: a close or
  // a move by keyboard, a split or a guide pick leaves it on a control
  // that is gone otherwise.
  const focusTab = useRef<string | null>(null)
  const stopDrag = useRef<(() => void) | null>(null)
  // A drag holds its share here and writes the layout once, when the
  // pointer is up (Ruling R13): a move must not touch storage.
  const dragged = useRef<number | null>(null)
  const [dragSplit, setDragSplit] = useState<number | null>(null)

  // apply runs one change against the current layout and answers it, so
  // a handler can read where the focus belongs next.
  const apply = useCallback(
    (change: (current: DockLayout) => DockLayout): DockLayout => {
      const next = change(layouts.layoutFor(sessionId))
      layouts.update(sessionId, () => next)
      return next
    },
    [layouts, sessionId],
  )

  useEffect(() => {
    const share = dragSplit ?? layout.split
    panes.current?.style.setProperty('--dock-split', `${Math.round(share * 1000) / 10}%`)
  }, [dragSplit, layout.split])

  useEffect(() => {
    if (!focusPending) {
      return
    }
    const current = layouts.layoutFor(sessionId)
    const pane = current.panes[current.focused] ?? current.panes[0]
    document.getElementById(tabDomId(pane.active))?.focus()
    onFocused()
  }, [focusPending, layouts, onFocused, sessionId])

  // Runs after every commit, and acts once per request.
  useEffect(() => {
    const id = focusTab.current
    if (id === null) {
      return
    }
    focusTab.current = null
    document.getElementById(tabDomId(id))?.focus()
  })

  useEffect(() => () => stopDrag.current?.(), [])

  const close = (id: string, keyboard: boolean) => {
    const current = layouts.layoutFor(sessionId)
    const pane = paneOf(current, id)
    // A chip that goes while it is the one in use, or holds the keyboard,
    // leaves neither behind: its pane's new active tab takes the focus,
    // whichever way the close came (R17).
    const inUse =
      keyboard ||
      current.panes[pane]?.active === id ||
      document.activeElement === document.getElementById(tabDomId(id))
    const next = apply((layout) => closeTab(layout, id))
    if (inUse) {
      focusTab.current = (next.panes[pane] ?? next.panes[0]).active
    }
  }

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const element = panes.current
    if (event.button !== 0 || element === null) {
      return
    }
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const box = element.getBoundingClientRect()
    const move = (moveEvent: PointerEvent) => {
      if (box.width <= 0) {
        return
      }
      // The clamp is the layout's, so the share shown is the share saved.
      const share = resizeSplit(layouts.layoutFor(sessionId), (moveEvent.clientX - box.left) / box.width).split
      dragged.current = share
      setDragSplit(share)
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      window.removeEventListener('lostpointercapture', stop)
      stopDrag.current = null
      const share = dragged.current
      dragged.current = null
      setDragSplit(null)
      if (share !== null) {
        apply((current) => resizeSplit(current, share))
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
    window.addEventListener('lostpointercapture', stop)
    stopDrag.current = stop
  }

  const available = (Object.keys(bodies) as TabKind[]).filter((kind) => kind !== 'preview')

  // openIn opens a tab from a body in pane `from`: in the other pane when
  // there are two, beside it otherwise. Ruling R19: when the tab lands in
  // the pane that held the focus, it takes the focus, so opening a preview
  // from the tree never drops the keyboard to the body.
  const openIn = (from: number, kind: TabKind, target: string) => {
    const current = layouts.layoutFor(sessionId)
    const pane = current.panes.length === 2 ? 1 - from : from
    const held = focusedPane()
    const next = apply((layout) => openTab(layout, kind, target, { pane }))
    if (held === pane) {
      focusTab.current = next.panes[pane]?.active ?? null
    }
  }

  const body = (tab: TabRecord, paneIndex: number) => {
    if (tab.kind === 'guide') {
      return (
        <GuideTab
          available={available}
          onPick={(kind) => {
            const next = apply((current) => openTab(current, kind, '', { replace: tab.id }))
            focusTab.current = next.panes[next.focused].active
          }}
        />
      )
    }
    const Body = bodies[tab.kind]
    if (Body === undefined) {
      return <p className={styles.empty}>This tab cannot be shown.</p>
    }
    return (
      <Body
        key={tab.id}
        tab={tab}
        sessionId={sessionId}
        services={services}
        open={(kind, target) => openIn(paneIndex, kind, target)}
        retarget={(target) => apply((current) => retargetTab(current, tab.id, target))}
      />
    )
  }

  return (
    <div className={styles.panel} data-lazy={rightPanelMarker}>
      <div ref={panes} className={styles.panes} data-split={layout.panes.length === 2 ? 'true' : 'false'}>
        {layout.panes.map((pane, index) => (
          <Fragment key={index}>
            {index === 1 ? (
              <div
                className={styles.divider}
                role="separator"
                aria-label="Resize panes"
                aria-orientation="vertical"
                onPointerDown={startResize}
              />
            ) : null}
            <Pane
              layout={layout}
              index={index}
              onActivate={(id) => apply((current) => activateTab(current, id))}
              onClose={close}
              onMove={(id) => {
                apply((current) => moveToOtherPane(current, id))
                focusTab.current = id
              }}
              onSplit={() => {
                const next = apply(splitPane)
                focusTab.current = next.panes[next.panes.length - 1].active
              }}
              onClosePane={() => {
                const next = apply((current) => closePane(current, index))
                focusTab.current = next.panes[0].active
              }}
              onCollapse={onCollapse}
              onFocusPane={() => apply((current) => focusPane(current, index))}
            >
              <BodyBoundary key={pane.active}>{body(layout.tabs[pane.active], index)}</BodyBoundary>
            </Pane>
          </Fragment>
        ))}
      </div>
    </div>
  )
}
