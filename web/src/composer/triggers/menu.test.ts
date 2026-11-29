import { describe, expect, it } from 'vitest'

import { highlighted, menuClosed, menuReduce, type MenuState } from './menu'
import type { MenuItem } from './types'

const hit = { trigger: '/' as const, query: 'no', start: 0, end: 3 }
const sources = [
  { name: 'actions', title: 'Crush' },
  { name: 'commands', title: 'Commands' },
]

function item(id: string): MenuItem {
  return { id, label: `/${id}`, detail: '', pick: { kind: 'action', action: 'note' } }
}

function opened(): MenuState {
  return menuReduce(menuClosed, { type: 'open', hit, sources })
}

describe('menuReduce', () => {
  it('opens a new generation with one pending group per source', () => {
    const state = opened()
    expect(state.open).toBe(true)
    expect(state.generation).toBe(1)
    expect(state.groups.map((group) => [group.source, group.status])).toEqual([
      ['actions', 'pending'],
      ['commands', 'pending'],
    ])
    expect(highlighted(state)).toBeNull()
  })

  it('settles a group and highlights its first item', () => {
    const state = menuReduce(opened(), { type: 'settled', generation: 1, source: 'actions', items: [item('note')] })
    expect(highlighted(state)?.id).toBe('note')
  })

  it('drops a settlement from an older generation', () => {
    const refined = menuReduce(opened(), { type: 'refine', hit: { ...hit, query: 'not' } })
    const stale = menuReduce(refined, { type: 'settled', generation: 1, source: 'actions', items: [item('x')] })
    expect(stale).toBe(refined)
  })

  it('closes once every group settled empty, and on a failure that leaves nothing', () => {
    let state = menuReduce(opened(), { type: 'settled', generation: 1, source: 'actions', items: [] })
    expect(state.open).toBe(true)
    state = menuReduce(state, { type: 'settled', generation: 1, source: 'commands', items: [] })
    expect(state.open).toBe(false)
    const failed = menuReduce(menuReduce(opened(), { type: 'failed', generation: 1, source: 'actions' }), {
      type: 'failed',
      generation: 1,
      source: 'commands',
    })
    expect(failed.open).toBe(false)
  })

  it('cycles the highlight across groups, both ways', () => {
    let state = menuReduce(opened(), { type: 'settled', generation: 1, source: 'actions', items: [item('a')] })
    state = menuReduce(state, { type: 'settled', generation: 1, source: 'commands', items: [item('b')] })
    state = menuReduce(state, { type: 'move', dir: 1 })
    expect(highlighted(state)?.id).toBe('b')
    state = menuReduce(state, { type: 'move', dir: 1 })
    expect(highlighted(state)?.id).toBe('a')
    state = menuReduce(state, { type: 'move', dir: -1 })
    expect(highlighted(state)?.id).toBe('b')
    state = menuReduce(state, { type: 'hover', source: 'actions', index: 0 })
    expect(highlighted(state)?.id).toBe('a')
  })

  it('resets the highlight to the first item after a refined query settles', () => {
    let state = menuReduce(opened(), { type: 'settled', generation: 1, source: 'actions', items: [item('a'), item('b')] })
    state = menuReduce(state, { type: 'settled', generation: 1, source: 'commands', items: [] })
    state = menuReduce(state, { type: 'move', dir: 1 })
    expect(highlighted(state)?.id).toBe('b')
    state = menuReduce(state, { type: 'refine', hit: { ...hit, query: 'x' } })
    expect(state.highlight).toBeNull()
    state = menuReduce(state, { type: 'settled', generation: state.generation, source: 'actions', items: [item('c'), item('d')] })
    expect(highlighted(state)?.id).toBe('c')
  })

  it('keeps the items on screen while a refined query is fetched', () => {
    const settled = menuReduce(opened(), { type: 'settled', generation: 1, source: 'actions', items: [item('note')] })
    const refined = menuReduce(settled, { type: 'refine', hit: { ...hit, query: 'not' } })
    expect(refined.groups[0].items).toHaveLength(1)
    expect(refined.groups[0].status).toBe('pending')
    // A pending group fences its stale rows off from a pick.
    expect(highlighted(refined)).toBeNull()
  })
})
