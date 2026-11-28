// Adapted from DeepSeek Harness
// packages/client/ui-input-trigger/src/core/menu.ts at
// 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT, see
// web/THIRD_PARTY_NOTICES.md). Changed: seedGroups and hit are one
// "open" event and a refinement is its own "refine" event; groups carry
// their title; highlighted() answers the picked item; the exact-match
// lookup is gone.
import type { MenuItem, TriggerHit } from './types'

export interface MenuGroup {
  source: string
  title: string
  status: 'pending' | 'ready'
  items: MenuItem[]
}

export interface MenuState {
  open: boolean
  hit: TriggerHit | null
  generation: number
  groups: MenuGroup[]
  highlight: { source: string; index: number } | null
}

export type MenuEvent =
  | { type: 'open'; hit: TriggerHit; sources: readonly { name: string; title: string }[] }
  | { type: 'refine'; hit: TriggerHit }
  | { type: 'settled'; generation: number; source: string; items: MenuItem[] }
  | { type: 'failed'; generation: number; source: string }
  | { type: 'move'; dir: 1 | -1 }
  | { type: 'hover'; source: string; index: number }
  | { type: 'close' }

export const menuClosed: MenuState = { open: false, hit: null, generation: 0, groups: [], highlight: null }

// closed keeps the generation, so a settlement still in flight stays
// droppable after the menu closed.
function closed(state: MenuState): MenuState {
  return state.open || state.groups.length > 0 ? { ...menuClosed, generation: state.generation } : state
}

function firstHighlight(groups: MenuGroup[]): MenuState['highlight'] {
  for (const group of groups) {
    if (group.status === 'ready' && group.items.length > 0) {
      return { source: group.source, index: 0 }
    }
  }
  return null
}

export function validHighlight(highlight: MenuState['highlight'], groups: MenuGroup[]): MenuState['highlight'] {
  if (highlight === null) {
    return null
  }
  const group = groups.find((entry) => entry.source === highlight.source)
  return group !== undefined && group.status === 'ready' && highlight.index < group.items.length ? highlight : null
}

function positions(groups: MenuGroup[]): { source: string; index: number }[] {
  return groups.flatMap((group) =>
    group.status === 'ready' ? group.items.map((_, index) => ({ source: group.source, index })) : [],
  )
}

const allReadyEmpty = (groups: MenuGroup[]) =>
  groups.every((group) => group.status === 'ready' && group.items.length === 0)

// menuReduce is the menu's whole behaviour. A stale or no-op event answers
// the same state, so a subscriber renders nothing new.
export function menuReduce(state: MenuState, event: MenuEvent): MenuState {
  switch (event.type) {
    case 'open':
      return {
        open: true,
        hit: event.hit,
        generation: state.generation + 1,
        groups: event.sources.map((source) => ({ source: source.name, title: source.title, status: 'pending', items: [] })),
        highlight: null,
      }
    case 'refine':
      if (!state.open) {
        return state
      }
      // Stale while revalidating: the old rows stay on screen, fenced off
      // from a pick by their pending status, until the new answers land.
      // No row is active in the meantime, and the settle below starts the
      // next highlight at the first item instead of reviving an old index.
      return {
        ...state,
        hit: event.hit,
        generation: state.generation + 1,
        groups: state.groups.map((group) => ({ ...group, status: 'pending' })),
        highlight: null,
      }
    case 'settled': {
      if (!state.open || event.generation !== state.generation) {
        return state
      }
      if (!state.groups.some((group) => group.source === event.source)) {
        return state
      }
      const groups = state.groups.map((group) =>
        group.source === event.source ? { ...group, status: 'ready' as const, items: event.items } : group,
      )
      if (allReadyEmpty(groups)) {
        return closed(state)
      }
      return { ...state, groups, highlight: validHighlight(state.highlight, groups) ?? firstHighlight(groups) }
    }
    case 'failed': {
      if (!state.open || event.generation !== state.generation) {
        return state
      }
      const groups = state.groups.filter((group) => group.source !== event.source)
      if (groups.length === state.groups.length) {
        return state
      }
      if (groups.length === 0 || allReadyEmpty(groups)) {
        return closed(state)
      }
      return { ...state, groups, highlight: validHighlight(state.highlight, groups) ?? firstHighlight(groups) }
    }
    case 'move': {
      const all = positions(state.groups)
      if (!state.open || all.length === 0) {
        return state
      }
      const current = state.highlight
      const at = current === null ? -1 : all.findIndex((p) => p.source === current.source && p.index === current.index)
      const next = all[at < 0 ? (event.dir === 1 ? 0 : all.length - 1) : (at + event.dir + all.length) % all.length]
      return { ...state, highlight: next }
    }
    case 'hover': {
      if (!state.open) {
        return state
      }
      const target = validHighlight({ source: event.source, index: event.index }, state.groups)
      return target === null ? state : { ...state, highlight: target }
    }
    case 'close':
      return closed(state)
  }
}

// highlighted answers the item a pick would take, or null while nothing
// ready is highlighted.
export function highlighted(state: MenuState): MenuItem | null {
  const current = validHighlight(state.highlight, state.groups)
  if (current === null) {
    return null
  }
  return state.groups.find((group) => group.source === current.source)?.items[current.index] ?? null
}
