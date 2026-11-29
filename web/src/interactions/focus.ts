// focus.ts is where the focus goes when the element that held it goes away:
// a dialog hands it back to its opener, or to the composer, and a notice
// hands it to the composer or the conversation when its Hide removes the
// button. While a dialog stands the shell behind it is inert, so it cannot
// take the focus.

// topDialog is the dialog the keyboard belongs to: the last open
// [role="dialog"][aria-modal="true"] that no inert wrapper covers. A dialog
// that opens under another one is inert and is not it.
export function topDialog(): HTMLElement | null {
  const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')]
  return dialogs.filter((dialog) => dialog.closest('[inert]') === null).pop() ?? null
}

// editor is the composer's text box. It takes the focus when the opener
// has gone by the time a dialog closes.
export function editor(): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    '[data-composer] [contenteditable="true"], [data-composer] [role="textbox"]',
  )
}

// handBack moves the focus off a control that is about to unmount, before
// the commit that removes it: the composer's editor while it is on screen,
// or the conversation log that stands behind the notice when a card has
// concealed the composer.
export function handBack(): void {
  const composer = document.querySelector<HTMLElement>('[data-composer]')
  const shown = composer !== null && composer.getAttribute('data-concealed') !== 'true'
  const target = (shown ? editor() : null) ?? document.querySelector<HTMLElement>('[role="log"]')
  target?.focus()
}
