import type { KeyboardEvent } from 'react'

import { isComposingEvent } from '../composer/editor/keymap'

// reflexMs appears in Rulings M4 and M16: a card replaces the composer
// where Send and Stop sat, so a key or a click that may have been aimed at
// the composer must not answer for the person for this long after the card
// appears, and again after the last printable key on it.
export const reflexMs = 600

// inField reports a key that belongs to a text field inside a card.
export function inField(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('input, textarea, select, [contenteditable]') !== null
}

// buttonTarget reports a key aimed at a button or link, whose own Enter or
// Space would activate it.
export function buttonTarget(event: KeyboardEvent<HTMLElement>): boolean {
  return event.target instanceof Element && event.target.closest('button, a[href]') !== null
}

// printable reports a key that writes a character. A modifier-only key, an
// arrow or a shortcut does not restart the reflex window.
export function printable(event: KeyboardEvent<HTMLElement>): boolean {
  return event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey
}

// withinReflex reports a press inside the card's window: it is measured from
// the later of the card's appearance and the last printable key on it.
export function withinReflex(at: number, started: number, lastPrintable: number): boolean {
  return at - Math.max(started, lastPrintable) < reflexMs
}

// swallowButtonKey swallows a button's own Enter or Space while a held key,
// an IME commit or the reflex window says the press was not meant for it.
// Chromium fires a click per auto-repeat keydown on a focused button, so
// this must prevent the default action, not just ignore a click later.
export function swallowButtonKey(
  event: KeyboardEvent<HTMLElement>,
  at: number,
  started: number,
  lastPrintable: number,
  composing: boolean,
): void {
  if (!event.defaultPrevented && (event.repeat || composing || withinReflex(at, started, lastPrintable))) {
    event.preventDefault()
  }
}

// fieldEnter is Enter in a text field of a dialog or a form: the person's
// own submit, once an IME commit, the Safari window just after
// compositionend and a held key are ruled out (Ruling M7). It always
// swallows the key, so the field never takes it for a newline, and only
// then calls act for a press that is the person's. lastComposedAt is the
// field's last compositionend, in the same clock as performance.now.
export function fieldEnter(
  event: KeyboardEvent<HTMLInputElement>,
  lastComposedAt: number,
  act: () => void,
): void {
  if (event.key !== 'Enter') {
    return
  }
  const at = performance.now()
  if (isComposingEvent(event.nativeEvent, at - lastComposedAt)) {
    // The IME owns a key it is still composing; the committing Enter a
    // Safari sends just after compositionend is a plain keydown, so the
    // form would submit it unless it is stopped here.
    if (!event.nativeEvent.isComposing) {
      event.preventDefault()
    }
    return
  }
  event.preventDefault()
  if (event.repeat) {
    return
  }
  act()
}

// buttonKey is a focused button's own Enter or Space in a dialog or a form:
// the swallow above, with the key that would activate the button read
// first. composing is a function because a dialog counts the IME window
// from its own compositionend, and nothing needs it for a key that does not
// activate the button (Rulings M16 and M19).
export function buttonKey(
  event: KeyboardEvent<HTMLElement>,
  started: number,
  lastPrintable: number,
  composing: () => boolean,
): void {
  if (event.key !== 'Enter' && event.key !== ' ') {
    return
  }
  swallowButtonKey(event, performance.now(), started, lastPrintable, composing())
}
