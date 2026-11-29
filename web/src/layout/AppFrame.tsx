import { clsx } from 'clsx'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'

import {
  applyTheme,
  readPreference,
  resolveTheme,
  writePreference,
  type ThemePreference,
} from '../theme/theme'
import styles from './AppFrame.module.css'
import { clampSidebarWidth, sidebarDefaultWidth } from './sidebarWidth'

export interface AppFrameProps {
  sidebar: ReactNode
  right?: ReactNode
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
}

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

export default function AppFrame({ sidebar, right, status, children, covered = false, storage }: AppFrameProps) {
  const [collapsed, setCollapsed] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [narrow, setNarrow] = useState(() => window.matchMedia(narrowQuery).matches)
  const [width, setWidth] = useState(sidebarDefaultWidth)
  const store = resolveStorage(storage)
  const [preference, setPreference] = useState<ThemePreference>(() => storedPreference(store))
  const frame = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const main = useRef<HTMLElement>(null)
  // focusMain records that the drawer closed because a session was picked, so
  // the next render moves the focus into the conversation.
  const focusMain = useRef(false)

  // The width rides a custom property on the frame element, so a drag updates
  // the layout without re-rendering the tree and the CSP sees no inline
  // style attribute in the markup.
  useEffect(() => {
    frame.current?.style.setProperty('--crush-sidebar-width', `${width}px`)
  }, [width])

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

  // A drag installs four window listeners; releasing, cancelling or unmounting
  // takes them off, so a drag that ends outside the window still cleans up.
  const stopDrag = useRef<(() => void) | null>(null)
  useEffect(() => () => stopDrag.current?.(), [])

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return
    }
    event.preventDefault()
    const target = event.currentTarget
    const pointerId = event.pointerId
    const originX = event.clientX
    const originWidth = width
    target.setPointerCapture(pointerId)
    const move = (moveEvent: PointerEvent) => {
      setWidth(clampSidebarWidth(originWidth + (moveEvent.clientX - originX)))
    }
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

  const drawerModal = narrow && drawerOpen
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

  const sidebarHidden = narrow ? !drawerOpen : collapsed
  // React 18 does not know the inert attribute, so it arrives as an unknown
  // string attribute: any value other than undefined means inert.
  const inert = drawerModal ? { inert: '' } : {}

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
          {right ? <aside className={styles.right}>{right}</aside> : null}
        </div>
      </div>
    </SessionChoiceContext.Provider>
  )
}
