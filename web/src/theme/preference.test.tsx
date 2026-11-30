import { act, render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { memoryStorage } from '../app/storage'
import { setMediaQueryMatches } from '../test/mediaQueries'
import { createThemeStore, usePaintTheme, type ThemeStore } from './preference'

function Painter({ store }: { store: ThemeStore }) {
  usePaintTheme(store)
  return null
}

describe('createThemeStore', () => {
  it('reads the stored preference and writes a new one', () => {
    const storage = memoryStorage({ 'crush.theme': 'dark' })
    const store = createThemeStore(storage)
    expect(store.get()).toBe('dark')
    let heard = 0
    store.subscribe(() => {
      heard += 1
    })
    store.set('light')
    expect(store.get()).toBe('light')
    expect(storage.getItem('crush.theme')).toBe('light')
    expect(heard).toBe(1)
    store.set('light')
    expect(heard, 'the same preference changes nothing').toBe(1)
  })

  it('reads a corrupt or missing preference as system', () => {
    expect(createThemeStore(memoryStorage({ 'crush.theme': 'neon' })).get()).toBe('system')
    expect(createThemeStore(undefined).get()).toBe('system')
  })

  it('keeps a preference a blocked storage refused, for the page', () => {
    const blocked = { ...memoryStorage(), setItem: () => { throw new Error('blocked') } } as Storage
    const store = createThemeStore(blocked)
    store.set('dark')
    expect(store.get()).toBe('dark')
  })
})

describe('usePaintTheme', () => {
  it('paints the preference and follows the system while it is system', () => {
    const store = createThemeStore(memoryStorage())
    setMediaQueryMatches('(prefers-color-scheme: dark)', false)
    render(<Painter store={store} />)
    expect(document.documentElement.dataset.dsTheme).toBe('light')
    act(() => setMediaQueryMatches('(prefers-color-scheme: dark)', true))
    expect(document.documentElement.dataset.dsTheme).toBe('dark')
    act(() => store.set('light'))
    expect(document.documentElement.dataset.dsTheme).toBe('light')
    act(() => setMediaQueryMatches('(prefers-color-scheme: dark)', false))
    act(() => setMediaQueryMatches('(prefers-color-scheme: dark)', true))
    expect(document.documentElement.dataset.dsTheme, 'an explicit preference ignores the system').toBe('light')
  })
})
