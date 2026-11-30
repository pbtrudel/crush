import { clsx } from 'clsx'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'

import { isComposingKey } from '../composer/editor/keymap'
import { land } from '../interactions/focus'
import { rightToggle, type RightDismissReason } from '../right/control'
import {
  applyTheme,
  readPreference,
  resolveTheme,
  writePreference,
  type ThemePreference,
} from '../theme/theme'
import styles from './AppFrame.module.css'
import {
  clampRightWidth,
  defaultRightWidth,
  rightMaxWidth,
  rightMinWidth,
  rightSideMinWidth,
} from './rightWidth'
import { clampSidebarWidth, sidebarDefaultWidth, sidebarRailWidth } from './sidebarWidth'

export interface AppFrameProps {
  sidebar: ReactNode
  // foot is the sidebar's last row: the settings trigger. It shows in the
  // rail too, so settings stay one press away with the sidebar collapsed.
  foot?: ReactNode
  right?: ReactNode
  // onRightDismiss closes the side panel. Below the breakpoint the panel
  // lays over the conversation, and Escape asks for it the way it closes
  // the drawer. The reason travels with the ask: a card arrival is the only
  // one that hands the focus to the card (Ruling R17).
  onRightDismiss?: (reason?: RightDismissReason) => void
  // status is the connection row, rendered under the banner and above the
  // columns: the shell owns what it says, the frame owns where it goes.
  status?: ReactNode
  children: ReactNode
  // covered reports that a dialog stands over the frame. The drawer closes
  // with it: the dialog takes the focus, and the drawer's Tab trap must
  // not keep a key of its own behind it (Ruling M7).
  covered?: boolean
  // storage carries the theme preference; a test injects an in-memory one and
  // the browser falls back to localStorage.
  storage?: Storage
  // requests is the session on screen and how many permission and question
  // cards wait for it. One arriving while an overlay stands dismisses it, so
  // the card is not behind it (Ruling R14); the count is keyed by the
  // session, so opening one that already waits is not an arrival.
  requests?: CardRequests
}

// CardRequests is the card count of the session the shell shows. A session
// without one carries its own count: the frame compares the two, never a
// count from one session with a count from another.
export interface CardRequests {
  session: string | null
  count: number
}

const noCardRequests: CardRequests = { session: null, count: 0 }

// SessionChoiceContext carries the callback a sidebar calls when the person
// picks a session. The frame takes the sidebar as an element, so the callback
// cannot arrive as a prop; outside a frame the default does nothing.
const SessionChoiceContext = createContext<() => void>(() => undefined)

// useSessionChoice is what a sidebar calls once a session is selected. In a
// narrow window the frame closes the drawer the session was picked in and
// moves the focus to the conversation it revealed; in a wide one it does
// nothing.
export function useSessionChoice(): () => void {
  return useContext(SessionChoiceContext)
}

const narrowQuery = '(max-width: 767px)'
const darkQuery = '(prefers-color-scheme: dark)'
const panelId = 'crush-sidebar'
const rightId = 'crush-right'
// rightKeyStep is how far an arrow key moves the side panel's edge.
const rightKeyStep = 16
const focusableSelector =
  'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'

// resolveStorage never lets a blocked storage throw out of the frame: the
// preference then lasts for the page only.
function resolveStorage(storage?: Storage): Storage | undefined {
  if (storage) {
    return storage
  }
  try {
    return window.localStorage as Storage | undefined
  } catch {
    return undefined
  }
}

function storedPreference(storage: Storage | undefined): ThemePreference {
  if (!storage) {
    return 'system'
  }
  try {
    return readPreference(storage)
  } catch {
    return 'system'
  }
}

function rememberPreference(storage: Storage | undefined, preference: ThemePreference): void {
  if (!storage) {
    return
  }
  try {
    writePreference(preference, storage)
  } catch {
    // A blocked storage keeps the preference for the page only.
  }
}

export default function AppFrame({
  sidebar,
  foot,
  right,
  status,
  children,
  covered = false,
  storage,
  requests = noCardRequests,
  onRightDismiss,
}: AppFrameProps) {
  const [collapsed, setCollapsed] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [narrow, setNarrow] = useState(() => window.matchMedia(narrowQuery).matches)
  const [width, setWidth] = useState(sidebarDefaultWidth)
  // rightWidth is null until the first drag: the CSS default sizes the
  // panel until the person chooses a width.
  const [rightWidth, setRightWidth] = useState<number | null>(null)
  const [viewport, setViewport] = useState(() => window.innerWidth)
  const store = resolveStorage(storage)
  const [preference, setPreference] = useState<ThemePreference>(() => storedPreference(store))
  const frame = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const main = useRef<HTMLElement>(null)
  const aside = useRef<HTMLElement>(null)
  // focusMain records that the drawer closed because a session was picked, so
  // the next render moves the focus into the conversation.
  const focusMain = useRef(false)
  // askedDrawer records that opening the drawer already asked for the
  // panel's close, so a caller that keeps it open is not asked again.
  const askedDrawer = useRef(false)
  const leftWidth = collapsed ? sidebarRailWidth : width
  // The chosen width is kept as the person left it and clamped at render:
  // collapsing the sidebar or narrowing the window moves the bounds, and
  // the panel follows them without another drag.
  const shownRight = rightWidth === null ? null : clampRightWidth(rightWidth, viewport, leftWidth)

  // The width rides a custom property on the frame element, so a drag updates
  // the layout without re-rendering the tree and the CSP sees no inline
  // style attribute in the markup.
  useEffect(() => {
    frame.current?.style.setProperty('--crush-sidebar-width', `${width}px`)
  }, [width])

  // The side panel's width rides the frame the same way; until the first
  // drag the sheet's default sizes it, so the property stays off.
  useEffect(() => {
    if (shownRight === null) {
      frame.current?.style.removeProperty('--crush-right-width')
    } else {
      frame.current?.style.setProperty('--crush-right-width', `${shownRight}px`)
    }
  }, [shownRight])

  // The breakpoint is a live query: a window narrowed past it opens the
  // sidebar as a drawer, and a window widened past it goes back to columns
  // and closes a drawer left open.
  useEffect(() => {
    const media = window.matchMedia(narrowQuery)
    const onChange = () => {
      setNarrow(media.matches)
      if (!media.matches) {
        setDrawerOpen(false)
      }
    }
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  // The theme follows the preference, and while the preference is system it
  // follows the operating system too. The listener comes off on unmount.
  useEffect(() => {
    const media = window.matchMedia(darkQuery)
    const paint = (value: ThemePreference) => {
      applyTheme(document.documentElement, resolveTheme(value, media.matches))
    }
    paint(preference)
    const onChange = () => {
      if (preference === 'system') {
        paint('system')
      }
    }
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [preference])

  // A dialog covers the frame with a focus trap of its own: the drawer
  // closes so nothing behind the dialog keeps a key (Ruling M7). The focus
  // belongs to the dialog, so this does not run closeDrawer's hand-back.
  useEffect(() => {
    if (covered) {
      setDrawerOpen(false)
    }
  }, [covered])

  // stopDrag releases the listeners of the drag in progress, if any.
  const stopDrag = useRef<(() => void) | null>(null)
  useEffect(() => () => stopDrag.current?.(), [])

  // track installs a drag's four window listeners; releasing, cancelling
  // or unmounting takes them off, so a drag that ends outside the window
  // still cleans up.
  const track = (
    event: ReactPointerEvent<HTMLDivElement>,
    move: (moveEvent: PointerEvent) => void,
  ) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      window.removeEventListener('lostpointercapture', stop)
      stopDrag.current = null
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
    window.addEventListener('lostpointercapture', stop)
    stopDrag.current = stop
  }

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return
    }
    event.preventDefault()
    const originX = event.clientX
    const originWidth = width
    track(event, (moveEvent) => setWidth(clampSidebarWidth(originWidth + (moveEvent.clientX - originX))))
  }

  // The right edge drags the other way: moving left widens the panel.
  const startRightResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return
    }
    event.preventDefault()
    // The bounds are the live window's, however long ago the last resize
    // event fired.
    setViewport(window.innerWidth)
    const originX = event.clientX
    const originWidth = aside.current?.getBoundingClientRect().width ?? 0
    track(event, (moveEvent) =>
      setRightWidth(
        clampRightWidth(originWidth - (moveEvent.clientX - originX), window.innerWidth, leftWidth),
      ),
    )
  }

  // A keyboard drag moves the edge the way a divider's arrows do, with
  // Home and End for the bounds; a held key or an IME commit never repeats
  // it (Ruling R8).
  const resizeRightFromKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const arrow = event.key === 'ArrowLeft' || event.key === 'ArrowRight'
    if (!arrow && event.key !== 'Home' && event.key !== 'End') {
      return
    }
    if (event.defaultPrevented || event.repeat || isComposingKey(event.nativeEvent)) {
      return
    }
    event.preventDefault()
    const live = window.innerWidth
    const measured = Math.round(aside.current?.getBoundingClientRect().width ?? 0)
    const origin = shownRight ?? (measured > 0 ? measured : defaultRightWidth(live, leftWidth))
    let next: number
    switch (event.key) {
      case 'Home':
        next = rightMinWidth
        break
      case 'End':
        next = rightMaxWidth(live, leftWidth)
        break
      case 'ArrowLeft':
        next = origin + rightKeyStep
        break
      default:
        next = origin - rightKeyStep
    }
    setRightWidth(clampRightWidth(next, live, leftWidth))
    setViewport(live)
  }

  const choosePreference = (event: ChangeEvent<HTMLSelectElement>) => {
    const next = event.target.value as ThemePreference
    rememberPreference(store, next)
    applyTheme(document.documentElement, resolveTheme(next, window.matchMedia(darkQuery).matches))
    setPreference(next)
  }

  // Closing the drawer returns focus to the opener outside it, so the next
  // Tab starts where the user left off instead of on <body>.
  const closeDrawer = () => {
    setDrawerOpen(false)
    opener.current?.focus()
  }

  // A session picked in the drawer is behind the conversation it opens, so
  // the drawer goes. The focus follows the pick instead of returning to the
  // opener.
  const chooseSession = useCallback(() => {
    if (!narrow || !drawerOpen) {
      return
    }
    focusMain.current = true
    setDrawerOpen(false)
  }, [drawerOpen, narrow])

  // The overlay's Close button sits beside the column, so the column's own
  // hand-back cannot measure it: the frame hands the focus to the header
  // toggle itself (Rulings M6, M27).
  const closeRightOverlay = () => {
    if (onRightDismiss === undefined) {
      return
    }
    onRightDismiss()
    queueMicrotask(() => land(rightToggle()))
  }

  const drawerModal = narrow && drawerOpen
  // Ruling R15: the panel takes a column only while the window holds the
  // sidebar (its width, or the rail), the conversation's 400 px, the
  // panel's 320 px and the two rules; otherwise it lays over the
  // conversation the way it does below the drawer breakpoint, and the
  // conversation goes inert behind it.
  const hasRight = right !== undefined && right !== null
  const fitsSideBySide = viewport >= rightSideMinWidth(leftWidth)
  const rightOverlay = hasRight && (narrow || !fitsSideBySide)
  // The focus move waits for the render that drops inert: a browser will not
  // focus an inert element, and the conversation is inert while the drawer is
  // modal.
  useEffect(() => {
    if (!focusMain.current || drawerModal) {
      return
    }
    focusMain.current = false
    main.current?.focus()
  }, [drawerModal])

  // The drawer is modal: focus moves to its first control, Tab cycles inside
  // it, and Escape closes it and returns focus to the opener outside it.
  useEffect(() => {
    if (!narrow || !drawerOpen || panel.current === null) {
      return
    }
    const element = panel.current
    const controls = () => [...element.querySelectorAll<HTMLElement>(focusableSelector)]
    const firstControl = controls()[0]
    ;(firstControl ?? element).focus()
    const onKey = (event: KeyboardEvent) => {
      // A control inside the drawer (the rename box) can handle Escape
      // itself; the drawer must not close under it.
      if (event.defaultPrevented) {
        return
      }
      if (event.key === 'Escape') {
        closeDrawer()
        return
      }
      if (event.key !== 'Tab') {
        return
      }
      const focusable = controls()
      if (focusable.length === 0) {
        event.preventDefault()
        element.focus()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const active = document.activeElement
      if (active === element || !element.contains(active)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
        return
      }
      if (event.shiftKey && active === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && active === last) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawerOpen, narrow])

  // Escape closes the overlay, unless a control inside it handled the key
  // first, the key is held or belongs to an IME, or a layer stands over the
  // panel (Ruling R8).
  useEffect(() => {
    if (!rightOverlay || onRightDismiss === undefined) {
      return
    }
    const onKey = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.key !== 'Escape' ||
        event.repeat ||
        isComposingKey(event) ||
        covered ||
        drawerModal
      ) {
        return
      }
      onRightDismiss()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [covered, drawerModal, onRightDismiss, rightOverlay])

  // The drawer is the top layer, so it and the overlay never stand
  // together: opening the drawer asks for the panel's close.
  useEffect(() => {
    if (!drawerModal) {
      askedDrawer.current = false
      return
    }
    if (!rightOverlay || onRightDismiss === undefined || askedDrawer.current) {
      return
    }
    askedDrawer.current = true
    onRightDismiss()
  }, [drawerModal, onRightDismiss, rightOverlay])

  // The bounds follow the window: a resize records the viewport, and the
  // render clamps the chosen width against it and decides whether the
  // panel takes a column (Ruling R15). A panel that appears after a resize
  // reads the window it opens in.
  useEffect(() => {
    if (!hasRight) {
      return
    }
    setViewport(window.innerWidth)
    const onResize = () => setViewport(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [hasRight])

  // Opening the overlay takes the focus: the conversation behind it is
  // inert, so a focus left there would go nowhere. A panel that already
  // holds the focus keeps it, where it was. The tab in use comes first
  // (Ruling R17), then the panel's first control: the frame's own close
  // control is never the place to start.
  useEffect(() => {
    if (!rightOverlay) {
      return
    }
    const element = aside.current
    if (element === null || element.contains(document.activeElement)) {
      return
    }
    const selected = element.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    const first =
      selected ??
      [...element.querySelectorAll<HTMLElement>(focusableSelector)].find(
        (control) => !control.matches('[data-overlay-close]'),
      )
    ;(first ?? element).focus()
  }, [rightOverlay])

  // Ruling R14: a permission or question card arriving for the session on
  // screen dismisses the overlay, which would otherwise stand in front of
  // the card it asks the person to answer, whatever the window's width.
  // seenRequests is what the last commit showed, so only an arrival asks;
  // the session in it keeps a switch from reading as one.
  const seenRequests = useRef(requests)
  useEffect(() => {
    const previous = seenRequests.current
    seenRequests.current = requests
    const arrived = previous.session === requests.session && requests.count > previous.count
    if (!arrived || !rightOverlay || onRightDismiss === undefined) {
      return
    }
    onRightDismiss('card')
  }, [onRightDismiss, requests, rightOverlay])

  const sidebarHidden = narrow ? !drawerOpen : collapsed
  const rightNow = shownRight ?? defaultRightWidth(viewport, leftWidth)
  const rightMax = rightMaxWidth(viewport, leftWidth)
  // React 18 does not know the inert attribute, so it arrives as an unknown
  // string attribute: any value other than undefined means inert.
  const inert = drawerModal || rightOverlay ? { inert: '' } : {}

  return (
    <SessionChoiceContext.Provider value={chooseSession}>
      <div className={styles.app}>
        <div className={styles.banner}>
          {narrow ? (
            <button
              ref={opener}
              type="button"
              className={styles.opener}
              onClick={() => setDrawerOpen(true)}
              aria-label="Open sidebar"
              aria-controls={panelId}
              aria-expanded={drawerOpen}
            >
              »
            </button>
          ) : null}
          <p className={styles.bannerText}>Preview: the new web UI is incomplete</p>
          <label className={styles.theme}>
            <span>Theme</span>
            <select className={styles.themeSelect} value={preference} onChange={choosePreference}>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
              <option value="system">System</option>
            </select>
          </label>
        </div>
        {status}
        <div
          ref={frame}
          className={styles.frame}
          data-testid="app-frame"
          data-collapsed={collapsed ? 'true' : 'false'}
          data-drawer={drawerOpen ? 'true' : 'false'}
          data-right-overlay={rightOverlay ? 'true' : 'false'}
        >
          <div
            ref={panel}
            id={panelId}
            data-testid="sidebar-panel"
            className={clsx(styles.sidebar, collapsed && !narrow && styles.rail, narrow && drawerOpen && styles.drawer)}
            tabIndex={-1}
            role={drawerModal ? 'dialog' : undefined}
            aria-modal={drawerModal ? true : undefined}
            aria-label={drawerModal ? 'Sessions' : undefined}
          >
            <button
              type="button"
              className={styles.collapse}
              onClick={() => (narrow ? closeDrawer() : setCollapsed((value) => !value))}
              aria-label={narrow ? 'Close sidebar' : collapsed ? 'Open sidebar' : 'Collapse sidebar'}
              aria-expanded={narrow ? drawerOpen : !collapsed}
              aria-controls={panelId}
            >
              {narrow ? '«' : collapsed ? '»' : '«'}
            </button>
            {sidebarHidden ? null : sidebar}
            {foot === undefined ? null : (
              <div className={styles.foot} data-rail={collapsed && !narrow ? 'true' : 'false'}>
                {foot}
              </div>
            )}
          </div>
          <div
            className={styles.resizer}
            role="separator"
            aria-label="Resize sidebar"
            aria-orientation="vertical"
            onPointerDown={startResize}
          />
          {/* tabIndex lets a dismissed alert move focus to the region it
              left behind instead of dropping it to the body. */}
          <main ref={main} className={styles.center} tabIndex={-1} {...inert}>
            {children}
          </main>
          {hasRight ? (
            <>
              <div
                className={styles.rightResizer}
                role="separator"
                aria-label="Resize side panel"
                aria-orientation="vertical"
                aria-valuemin={rightMinWidth}
                aria-valuemax={rightMax}
                aria-valuenow={rightNow}
                tabIndex={0}
                onPointerDown={startRightResize}
                onKeyDown={resizeRightFromKey}
              />
              <aside
                ref={aside}
                id={rightId}
                className={styles.right}
                aria-label="Side panel"
                data-overlay={rightOverlay ? 'true' : 'false'}
                tabIndex={-1}
              >
                {rightOverlay && onRightDismiss !== undefined ? (
                  <div className={styles.rightHead}>
                    <button
                      type="button"
                      className={styles.rightClose}
                      data-overlay-close=""
                      aria-label="Close the side panel"
                      onClick={closeRightOverlay}
                    >
                      Close
                    </button>
                  </div>
                ) : null}
                {right}
              </aside>
            </>
          ) : null}
        </div>
      </div>
    </SessionChoiceContext.Provider>
  )
}
