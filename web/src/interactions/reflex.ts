import type { KeyboardEvent } from 'react'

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
