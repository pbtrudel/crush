// focus.ts is where the focus goes when the element that held it goes away
// while a dialog stands: the shell behind the dialog is inert, so it cannot
// take the focus.

// topDialog is the dialog the keyboard belongs to: the last open
// [role="dialog"][aria-modal="true"] that no inert wrapper covers. A dialog
// that opens under another one is inert and is not it.
export function topDialog(): HTMLElement | null {
  const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')]
  return dialogs.filter((dialog) => dialog.closest('[inert]') === null).pop() ?? null
}
