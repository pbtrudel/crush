import { createContext, useContext } from 'react'

import type { TabKind } from './tabs'

// RightPanelControl is how the rest of the page reaches the side panel of
// the session on screen: the header toggle and the chat's file actions.
export interface RightPanelControl {
  isOpen: boolean
  // workingDir is the gateway's working directory, which tool paths are
  // measured against before the chat offers to open one.
  workingDir: string
  toggle(): void
  // open shows kind/target in the focused pane, opens the panel and moves
  // the focus to the tab.
  open(kind: TabKind, target: string): void
}

export const RightPanelContext = createContext<RightPanelControl | null>(null)

export function useRightPanel(): RightPanelControl | null {
  return useContext(RightPanelContext)
}

// rightToggle is the header button the focus goes back to when the panel
// goes while holding it.
export function rightToggle(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-right-toggle]')
}
