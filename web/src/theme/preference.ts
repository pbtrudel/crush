import { useEffect, useSyncExternalStore } from 'react'

import { applyTheme, readPreference, resolveTheme, writePreference, type ThemePreference } from './theme'

const darkQuery = '(prefers-color-scheme: dark)'

// ThemeStore is the tab's one theme preference: Settings writes it and the
// frame paints it.
export interface ThemeStore {
  get(): ThemePreference
  set(preference: ThemePreference): void
  subscribe(listener: () => void): () => void
}

// createThemeStore reads the stored preference once. A storage that is
// missing or refuses keeps the preference for the page.
export function createThemeStore(storage: Storage | undefined): ThemeStore {
  let current: ThemePreference = storage === undefined ? 'system' : readPreference(storage)
  const listeners = new Set<() => void>()
  return {
    get: () => current,
    set: (preference) => {
      if (preference === current) {
        return
      }
      current = preference
      if (storage !== undefined) {
        try {
          writePreference(preference, storage)
        } catch {
          // A blocked storage keeps the preference for the page only.
        }
      }
      for (const listener of listeners) {
        listener()
      }
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

// usePaintTheme paints the preference on the root, and while it is system
// follows the operating system; the listener comes off with the effect.
export function usePaintTheme(store: ThemeStore): ThemePreference {
  const preference = useSyncExternalStore(store.subscribe, store.get)
  useEffect(() => {
    const media = window.matchMedia(darkQuery)
    const paint = () => applyTheme(document.documentElement, resolveTheme(preference, media.matches))
    paint()
    const onChange = () => {
      if (preference === 'system') {
        paint()
      }
    }
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [preference])
  return preference
}
