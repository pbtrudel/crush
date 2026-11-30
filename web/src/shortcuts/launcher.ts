import { createContext, useContext } from 'react'

// ShortcutsLauncher opens and closes the reference. Its value is the open's
// own number, which keys the dialog, or null while it is closed.
export interface ShortcutsLauncher {
  get(): number | null
  open(): void
  close(): void
  toggle(): void
  subscribe(listener: () => void): () => void
}

// createShortcutsLauncher is the tab's one reference switch: the Mod+/ key
// and the Settings row both open it, and it tells its subscribers once per
// change.
export function createShortcutsLauncher(): ShortcutsLauncher {
  let open: number | null = null
  let next = 1
  const listeners = new Set<() => void>()
  const set = (value: number | null) => {
    if (value === open) {
      return
    }
    open = value
    for (const listener of listeners) {
      listener()
    }
  }
  const launcher: ShortcutsLauncher = {
    get: () => open,
    open: () => {
      if (open === null) {
        set(next)
        next += 1
      }
    },
    close: () => set(null),
    toggle: () => (open === null ? launcher.open() : launcher.close()),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
  return launcher
}

const inert: ShortcutsLauncher = {
  get: () => null,
  open: () => undefined,
  close: () => undefined,
  toggle: () => undefined,
  subscribe: () => () => undefined,
}

// ShortcutsContext carries the launcher to the controls that open it: the
// Settings section's row, and anything else that wants the reference.
export const ShortcutsContext = createContext<ShortcutsLauncher>(inert)

export function useShortcuts(): ShortcutsLauncher {
  return useContext(ShortcutsContext)
}
