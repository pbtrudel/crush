import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $isElementNode,
  $isTextNode,
  type LexicalEditor,
} from 'lexical'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { normalizeDraft } from '../draft'
import { $createChipNode } from '../editor/ChipNode'
import { createComposerEditor, readDraft, registerComposerCore } from '../editor/editor'
import { chipChar } from './detect'
import { $projectText, $replaceTrigger } from './projection'

let editor: LexicalEditor
let root: HTMLDivElement
let off: () => void

beforeEach(() => {
  root = document.createElement('div')
  root.contentEditable = 'true'
  document.body.append(root)
  editor = createComposerEditor()
  editor.setRootElement(root)
  off = registerComposerCore(editor)
})

afterEach(() => {
  off()
  editor.setRootElement(null)
  root.remove()
})

function seed(text: string, caret: number) {
  editor.update(
    () => {
      const paragraph = $createParagraphNode()
      const node = $createTextNode(text)
      paragraph.append(node)
      $getRoot().clear().append(paragraph)
      node.select(caret, caret)
    },
    { discrete: true },
  )
}

describe('the trigger projection', () => {
  it('counts a chip as one placeholder character and reads the caret', () => {
    editor.update(
      () => {
        const paragraph = $createParagraphNode()
        const tail = $createTextNode(' and @x')
        paragraph.append($createTextNode('Fix '), $createChipNode({ kind: 'mention', path: 'a.go' }), tail)
        $getRoot().clear().append(paragraph)
        tail.select(7, 7)
      },
      { discrete: true },
    )
    expect(editor.getEditorState().read($projectText)).toEqual({ text: `Fix ${chipChar} and @x`, caret: 12 })
  })

  it('replaces the typed trigger with a chip and a space', () => {
    seed('Fix @pars and more', 9)
    editor.update(() => {
      $replaceTrigger({ trigger: '@', query: 'pars', start: 4, end: 9 }, { kind: 'mention', path: 'parser.go' })
    }, { discrete: true })
    expect(readDraft(editor)).toEqual(
      normalizeDraft([{ kind: 'text', text: 'Fix ' }, { kind: 'mention', path: 'parser.go' }, { kind: 'text', text: ' and more' }]),
    )
    expect(editor.getEditorState().read($projectText).caret).toBe(6)
  })

  it('refuses a stale span that no longer starts at the trigger', () => {
    seed('Fix @pars and more', 9)
    // An edit before the trigger shifts the offsets the open menu captured.
    editor.update(
      () => {
        const paragraph = $getRoot().getFirstChild()
        const node = $isElementNode(paragraph) ? paragraph.getFirstChild() : null
        if ($isTextNode(node)) {
          node.spliceText(0, 0, 'Oh ', true)
        }
      },
      { discrete: true },
    )
    const before = readDraft(editor)
    let changed = true
    editor.update(() => {
      changed = $replaceTrigger({ trigger: '@', query: 'pars', start: 4, end: 9 }, { kind: 'mention', path: 'parser.go' })
    }, { discrete: true })
    expect(changed).toBe(false)
    expect(readDraft(editor)).toEqual(before)
    // A failed replacement must not split the text node either.
    const leaves = editor.getEditorState().read(() => {
      const paragraph = $getRoot().getFirstChild()
      return $isElementNode(paragraph) ? paragraph.getChildrenSize() : 0
    })
    expect(leaves).toBe(1)
  })

  it('removes the typed trigger when the pick leaves no chip', () => {
    seed('/comp rest', 5)
    editor.update(() => {
      $replaceTrigger({ trigger: '/', query: 'comp', start: 0, end: 5 }, null)
    }, { discrete: true })
    expect(editor.getEditorState().read($projectText)).toEqual({ text: ' rest', caret: 0 })
  })
})
