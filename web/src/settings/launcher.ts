import { createContext, useContext } from 'react'

export type SettingsSectionId = 'general' | 'models' | 'systems' | 'config' | 'shortcuts'

// SettingsRequest is the open dialog: the open's own number, which keys
// the dialog so a fresh open starts its sections over, and the section
// on screen.
export interface SettingsRequest {
  id: number
  section: SettingsSectionId
}

export interface SettingsLauncher {
  get(): SettingsRequest | null
  open(section?: SettingsSectionId): void
  // select switches the open dialog's section; it does nothing while the
  // dialog is closed.
  select(section: SettingsSectionId): void
  close(): void
  subscribe(listener: () => void): () => void
}

// createSettingsLauncher is the tab's one settings switch: the sidebar's
// trigger and a toast action open it; App renders the dialog while it is
// open.
export function createSettingsLauncher(): SettingsLauncher {
  let request: SettingsRequest | null = null
  let next = 1
  const listeners = new Set<() => void>()
  const set = (value: SettingsRequest | null) => {
    if (value === request) {
      return
    }
    request = value
    for (const listener of listeners) {
      listener()
    }
  }
  return {
    get: () => request,
    open: (section = 'general') => {
      const id = next
      next += 1
      set({ id, section })
    },
    select: (section) => {
      if (request !== null && request.section !== section) {
        set({ ...request, section })
      }
    },
    close: () => set(null),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

const inert: SettingsLauncher = {
  get: () => null,
  open: () => undefined,
  select: () => undefined,
  close: () => undefined,
  subscribe: () => () => undefined,
}

export const SettingsContext = createContext<SettingsLauncher>(inert)

export function useSettings(): SettingsLauncher {
  return useContext(SettingsContext)
}
