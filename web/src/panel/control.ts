import { createContext, useContext, type RefObject } from 'react'

import type { Toasts } from '../app/toasts'
import { land, useFocusLeave } from '../interactions/focus'
import type { AppState, AppStore } from '../store/app'
import type { Store } from '../store/store'
import type { PanelApi } from './api'
import type { PanelVisibility } from './visibility'

// SessionPanelServices is what the toggle, the host and every section
// read: the session on screen, the app store, the panel's client, the
// shared visibility and the tab's toasts. The shell builds it once per
// session; without one (a unit test, no session open) nothing renders.
export interface SessionPanelServices {
  sessionId: string
  store: Store<AppState> & AppStore
  api: PanelApi
  visibility: PanelVisibility
  toasts: Toasts
}

export const SessionPanelContext = createContext<SessionPanelServices | null>(null)

export function useSessionPanel(): SessionPanelServices | null {
  return useContext(SessionPanelContext)
}

export const panelId = 'crush-session-panel'

// panelToggle is the header button the focus goes back to when the panel
// goes while holding it.
export function panelToggle(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-session-panel-toggle]')
}

// landInPanel hands the focus to a section's heading after a control in
// it went. An empty section draws nothing (Ruling R6a), so when the
// control was the section's last row the heading went with it, and the
// toggle takes the focus instead (Ruling R6b); so it does when the
// heading is in a panel that no longer shows. A heading that cannot take
// the focus leaves the active element where it was, which is how that is
// told apart from one that can.
// useGone hands a section's heading the keyboard when a row goes with the
// focus inside it: a task or a teammate can leave the board, a job its list,
// and no blur follows the removal (Rulings R6b, M27).
export function useGone(headingId: string, node: RefObject<HTMLElement | null>): void {
  useFocusLeave(node, (held) => {
    if (held) {
      queueMicrotask(() => landInPanel(headingId))
    }
  })
}

export function landInPanel(headingId: string): void {
  const heading = document.getElementById(headingId)
  heading?.focus()
  if (heading === null || document.activeElement !== heading) {
    land(panelToggle())
  }
}
