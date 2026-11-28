import { act, fireEvent } from '@testing-library/react'
import type { LexicalEditor } from 'lexical'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createComposerEditor, registerComposerCore } from '../editor/editor'
import { registerMenuKeys, type MenuKeys } from './menuKeys'

let editor: LexicalEditor
let root: HTMLDivElement
let stop: () => void
let open = true
const keys = {
  isOpen: () => open,
  move: vi.fn(),
  pick: vi.fn(),
  close: vi.fn(),
}

beforeEach(() => {
  root = document.createElement('div')
  root.contentEditable = 'true'
  document.body.append(root)
  editor = createComposerEditor()
  editor.setRootElement(root)
  const core = registerComposerCore(editor)
  const menu = registerMenuKeys(editor, keys as MenuKeys)
  stop = () => {
    menu()
    core()
  }
  keys.move.mockClear()
  keys.pick.mockClear()
  keys.close.mockClear()
  open = true
})

afterEach(() => {
  stop()
  editor.setRootElement(null)
  root.remove()
})

describe('registerMenuKeys', () => {
  it('moves the highlight on the arrows while open', async () => {
    fireEvent.keyDown(root, { key: 'ArrowDown' })
    fireEvent.keyDown(root, { key: 'ArrowUp' })
    await act(async () => undefined)
    expect(keys.move.mock.calls).toEqual([[1], [-1]])
  })

  it('picks on Enter and Tab while open', async () => {
    fireEvent.keyDown(root, { key: 'Enter' })
    fireEvent.keyDown(root, { key: 'Tab' })
    await act(async () => undefined)
    expect(keys.pick).toHaveBeenCalledTimes(2)
  })

  it('closes on Escape while open', async () => {
    fireEvent.keyDown(root, { key: 'Escape' })
    await act(async () => undefined)
    expect(keys.close).toHaveBeenCalledTimes(1)
  })

  it('leaves every key alone while closed', async () => {
    open = false
    fireEvent.keyDown(root, { key: 'ArrowDown' })
    fireEvent.keyDown(root, { key: 'Enter' })
    fireEvent.keyDown(root, { key: 'Escape' })
    await act(async () => undefined)
    expect(keys.move).not.toHaveBeenCalled()
    expect(keys.pick).not.toHaveBeenCalled()
    expect(keys.close).not.toHaveBeenCalled()
  })
})
