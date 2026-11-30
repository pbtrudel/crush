// focus.ts is where the focus goes when the element that held it goes away:
// a dialog hands it back to its opener, or to the composer, and a notice
// hands it to the composer or the conversation when its Hide removes the
// button. While a dialog stands the shell behind it is inert, so it cannot
// take the focus. land is the one hand-back every layer uses, and
// useFocusLeave is the layout-effect cleanup that reports whether a card
// still held the focus when it went.
import { useLayoutEffect, useRef, type RefObject } from 'react'

// topDialog is the dialog the keyboard belongs to: the last open
// [role="dialog"][aria-modal="true"] that no inert wrapper covers. A dialog
// that opens under another one is inert and is not it.
export function topDialog(): HTMLElement | null {
  const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')]
  return dialogs.filter((dialog) => dialog.closest('[inert]') === null).pop() ?? null
}

// editor is the composer's text box. It takes the focus when the opener
// has gone by the time a dialog closes.
function editor(): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    '[data-composer] [contenteditable="true"], [data-composer] [role="textbox"]',
  )
}

// shownEditor is the editor while the composer is on screen: a card in the
// dock conceals the composer with display:none, and an element that is not
// rendered cannot take a focus at all.
function shownEditor(): HTMLElement | null {
  const composer = document.querySelector<HTMLElement>('[data-composer]')
  const shown = composer !== null && composer.getAttribute('data-concealed') !== 'true'
  return shown ? editor() : null
}

// dockCard is the root of the request the dock shows: the card that stands
// in for the concealed composer, and what a side panel that goes while such
// a card arrives hands the keyboard to (Ruling R17).
export function dockCard(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-interactions] section[tabindex="-1"]')
}

// land puts the focus on an element that can actually take it, and reports
// nothing: a removed node drops the focus to the body in Chrome without
// firing a blur, so a hand-back that names a hidden element would leave the
// keyboard on the page itself. The preferred element wins when it takes the
// focus; otherwise the live dialog, the waiting card, the composer's editor
// (only while the composer shows) and the conversation follow, in that
// order (Ruling M27). Focusing a display:none element is a no-op, which is
// how a candidate below is tried.
export function land(preferred: HTMLElement | null): void {
  const candidates = [
    preferred,
    topDialog(),
    dockCard(),
    shownEditor(),
    document.querySelector<HTMLElement>('[role="log"]'),
  ]
  for (const candidate of candidates) {
    if (candidate === null) {
      continue
    }
    candidate.focus()
    if (document.activeElement === candidate) {
      return
    }
  }
}

// useFocusLeave reports, when the component unmounts, whether the focus was
// inside its node at that moment (Ruling M6). A deleted component's layout
// effect cleanup runs before React detaches its node, so containment is read
// from the DOM while the focus is still there. A removed node's blur is no
// help: Chrome moves the focus to the body without firing one.
export function useFocusLeave(
  node: RefObject<HTMLElement | null>,
  onLeave: (held: boolean) => void,
): void {
  // The callback is read through a ref, so a parent re-render with a fresh
  // closure does not rerun the effect that owns the hand-back.
  const report = useRef(onLeave)
  report.current = onLeave
  useLayoutEffect(
    () => () => {
      report.current(node.current !== null && node.current.contains(document.activeElement))
    },
    [node],
  )
}
