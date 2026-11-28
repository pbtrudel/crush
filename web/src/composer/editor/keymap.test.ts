import { fireEvent } from '@testing-library/react'
import type { LexicalEditor } from 'lexical'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createComposerEditor, registerComposerCore } from './editor'
import { compositionWindow, registerSubmitKeys } from './keymap'

let editor: LexicalEditor
let root: HTMLDivElement
let clock = 0
const submit = vi.fn()
let canSubmit = true
let stop: () => void

beforeEach(() => {
  root = document.createElement('div')
  root.contentEditable = 'true'
  document.body.append(root)
  editor = createComposerEditor()
  editor.setRootElement(root)
  const core = registerComposerCore(editor)
  const keys = registerSubmitKeys(editor, { canSubmit: () => canSubmit, submit }, () => clock)
  stop = () => {
    keys()
    core()
  }
  submit.mockClear()
  canSubmit = true
  clock = 1000
})

afterEach(() => {
  stop()
  editor.setRootElement(null)
  root.remove()
})

function enter(init: KeyboardEventInit = {}): boolean {
  return fireEvent.keyDown(root, { key: 'Enter', ...init })
}

describe('registerSubmitKeys', () => {
  it('submits on Enter and keeps the browser from adding a line', () => {
    expect(enter()).toBe(false)
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('leaves Shift+Enter to the editor as a line break', () => {
    enter({ shiftKey: true })
    expect(submit).not.toHaveBeenCalled()
  })

  it('swallows Enter without sending while the composer cannot submit', () => {
    canSubmit = false
    expect(enter()).toBe(false)
    expect(submit).not.toHaveBeenCalled()
  })

  // The composition cases: an Enter that commits an IME candidate is not a
  // send, however the engine reports it.
  it('ignores an Enter the event reports as composing', () => {
    enter({ isComposing: true })
    expect(submit).not.toHaveBeenCalled()
  })

  it('ignores the legacy composition key code', () => {
    enter({ keyCode: 229 })
    expect(submit).not.toHaveBeenCalled()
  })

  it('ignores an Enter right after compositionend, as Safari sends it', () => {
    fireEvent.compositionEnd(root)
    clock += compositionWindow - 1
    enter()
    expect(submit).not.toHaveBeenCalled()
    clock += 2
    enter()
    expect(submit).toHaveBeenCalledTimes(1)
  })
})
