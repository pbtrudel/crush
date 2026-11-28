import { act, fireEvent } from '@testing-library/react'
import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  getNearestEditorFromDOMNode,
  type LexicalEditor,
} from 'lexical'

// editorIn answers the editor bound to a composer's textbox. jsdom cannot
// type into a contenteditable the way a browser does, so tests drive the
// editor's own API and keep the DOM events for the keys.
export function editorIn(element: HTMLElement): LexicalEditor {
  const editor = getNearestEditorFromDOMNode(element)
  if (editor === null) {
    throw new Error('no Lexical editor is bound to this element')
  }
  return editor
}

// typeText inserts text at the caret, putting it at the end first when
// the editor has no selection yet.
export function typeText(element: HTMLElement, text: string): void {
  act(() => {
    editorIn(element).update(
      () => {
        let selection = $getSelection()
        if (!$isRangeSelection(selection)) {
          $getRoot().selectEnd()
          selection = $getSelection()
        }
        if ($isRangeSelection(selection)) {
          selection.insertText(text)
        }
      },
      { discrete: true },
    )
  })
}

export function pressKey(element: HTMLElement, key: string, init: KeyboardEventInit = {}): void {
  act(() => {
    fireEvent.keyDown(element, { key, ...init })
  })
}
