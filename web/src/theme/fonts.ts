import { useEffect } from 'react'
import { z } from 'zod'

import '../api/wire'
import { createStore, useStore, type Store } from '../store/store'

export interface FontSizes {
  text: number
  code: number
  terminal: number
}

export const fontsKey = 'crush.fonts'

// defaultFonts are DSH's: 14 px text, 11 px code, 13 px terminal.
export const defaultFonts: FontSizes = { text: 14, code: 11, terminal: 13 }

export const fontRanges: Record<keyof FontSizes, [number, number]> = {
  text: [12, 20],
  code: [10, 16],
  terminal: [10, 18],
}

const keys = Object.keys(defaultFonts) as (keyof FontSizes)[]

// clampFonts reads any value as sizes: each key a whole pixel size in its
// range, and the default for a key that is missing or not a number.
export function clampFonts(value: unknown): FontSizes {
  const record = z.record(z.string(), z.unknown()).safeParse(value)
  const out = { ...defaultFonts }
  if (!record.success) {
    return out
  }
  for (const key of keys) {
    const size = record.data[key]
    if (typeof size === 'number' && Number.isFinite(size)) {
      const [low, high] = fontRanges[key]
      out[key] = Math.min(high, Math.max(low, Math.round(size)))
    }
  }
  return out
}

export function readFonts(storage: Storage): FontSizes {
  try {
    const raw = storage.getItem(fontsKey)
    return raw === null ? { ...defaultFonts } : clampFonts(JSON.parse(raw))
  } catch {
    return { ...defaultFonts }
  }
}

const properties: Record<keyof FontSizes, string> = {
  text: '--crush-font-size-text',
  code: '--crush-font-size-code',
  terminal: '--crush-font-size-terminal',
}

// applyFonts sets the sizes as the root's custom properties: CSSOM, not a
// style attribute, so the page CSP holds.
export function applyFonts(root: HTMLElement, sizes: FontSizes): void {
  for (const key of keys) {
    root.style.setProperty(properties[key], `${sizes[key]}px`)
  }
}

export interface FontStore extends Store<FontSizes> {
  change(key: keyof FontSizes, size: number): void
  reset(): void
}

export function createFontStore(storage: Storage): FontStore {
  const store = createStore<FontSizes>(readFonts(storage))
  const save = (sizes: FontSizes | null) => {
    try {
      if (sizes === null) {
        storage.removeItem(fontsKey)
      } else {
        storage.setItem(fontsKey, JSON.stringify(sizes))
      }
    } catch {
      // A blocked storage keeps the sizes for the page only.
    }
  }
  return Object.assign(store, {
    change: (key: keyof FontSizes, size: number) => {
      const next = clampFonts({ ...store.get(), [key]: size })
      store.set(next)
      save(next)
    },
    reset: () => {
      store.set({ ...defaultFonts })
      save(null)
    },
  })
}

// useApplyFonts keeps the root's sizes in step with the store.
export function useApplyFonts(store: FontStore): void {
  const sizes = useStore(store, (state) => state)
  useEffect(() => applyFonts(document.documentElement, sizes), [sizes])
}
