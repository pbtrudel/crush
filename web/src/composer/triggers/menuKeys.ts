import { mergeRegister } from '@lexical/utils'
import {
  COMMAND_PRIORITY_CRITICAL,
  KEY_ARROW_DOWN_COMMAND,
  KEY_ARROW_UP_COMMAND,
  KEY_ENTER_COMMAND,
  KEY_ESCAPE_COMMAND,
  KEY_TAB_COMMAND,
  type LexicalEditor,
} from 'lexical'

import { isComposingEvent } from '../editor/keymap'

export interface MenuKeys {
  isOpen(): boolean
  move(dir: 1 | -1): void
  pick(): void
  close(): void
}

// registerMenuKeys gives an open menu the arrows, Enter, Tab and Escape at
// critical priority, ahead of the submit and recall handlers. An Enter with
// nothing ready to pick is still swallowed: it must not send "/comp" half
// typed. A key that belongs to an IME composition is left alone, with the
// same 10 ms Safari window the submit guard uses. The action runs after the
// key's update, because a pick edits the editor.
export function registerMenuKeys(editor: LexicalEditor, keys: MenuKeys): () => void {
  let lastCompositionEnd = Number.NEGATIVE_INFINITY
  const onCompositionEnd = () => {
    lastCompositionEnd = performance.now()
  }
  const take = (event: KeyboardEvent | null, run: () => void): boolean => {
    if (!keys.isOpen()) {
      return false
    }
    if (event !== null && isComposingEvent(event, performance.now() - lastCompositionEnd)) {
      return false
    }
    event?.preventDefault()
    queueMicrotask(run)
    return true
  }
  return mergeRegister(
    editor.registerRootListener((root, previous) => {
      previous?.removeEventListener('compositionend', onCompositionEnd)
      root?.addEventListener('compositionend', onCompositionEnd)
    }),
    editor.registerCommand(KEY_ARROW_DOWN_COMMAND, (event) => take(event, () => keys.move(1)), COMMAND_PRIORITY_CRITICAL),
    editor.registerCommand(KEY_ARROW_UP_COMMAND, (event) => take(event, () => keys.move(-1)), COMMAND_PRIORITY_CRITICAL),
    editor.registerCommand(KEY_ENTER_COMMAND, (event) => take(event, keys.pick), COMMAND_PRIORITY_CRITICAL),
    editor.registerCommand(KEY_TAB_COMMAND, (event) => take(event, keys.pick), COMMAND_PRIORITY_CRITICAL),
    editor.registerCommand(KEY_ESCAPE_COMMAND, (event) => take(event, keys.close), COMMAND_PRIORITY_CRITICAL),
  )
}
