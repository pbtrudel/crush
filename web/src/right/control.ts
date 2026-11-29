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

// RightDismissReason says why the side panel is closing: 'card' when a
// permission or question card arrived for the session on screen, and null
// for every other close. Only an arrival hands the focus to the card; the
// rest hand it to the header toggle (Ruling R17).
export type RightDismissReason = 'card' | null

export const RightPanelContext = createContext<RightPanelControl | null>(null)

export function useRightPanel(): RightPanelControl | null {
  return useContext(RightPanelContext)
}

// rightToggle is the header button the focus goes back to when the panel
// goes while holding it.
export function rightToggle(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-right-toggle]')
}
