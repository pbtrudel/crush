import { createEmptyHistoryState, registerHistory } from '@lexical/history'
import { mergeRegister } from '@lexical/utils'
import {
  CAN_REDO_COMMAND,
  CAN_UNDO_COMMAND,
  CLEAR_HISTORY_COMMAND,
  COMMAND_PRIORITY_CRITICAL,
  type LexicalEditor,
} from 'lexical'

import { detectTrigger } from '../triggers/detect'
import { registerMenuKeys, type MenuKeys } from '../triggers/menuKeys'
import { $projectText } from '../triggers/projection'
import type { TriggerHit } from '../triggers/types'
import { draftTag } from './editor'
import { recallTag } from './recallKeys'

// extrasMarker is the string the budget check looks for: it must live in
// a lazy chunk and never in first paint. The root carries it once the
// chunk has registered, which is also how a test knows it loaded.
export const extrasMarker = 'crush-lazy:composer-extras'

// historyMergeDelay is how long contiguous typing merges into one undo
// step, DSH's value.
const historyMergeDelay = 1000

// ExtrasHandlers are the composer's side of the lazy plugins. Both members
// are stable for the life of one editor, so registering the chunk once
// never resets the undo history.
export interface ExtrasHandlers {
  // changed says whether this update edited the draft; a selection-only
  // update can move the caret without being a new search.
  onTrigger(hit: TriggerHit | null, changed: boolean): void
  menu: MenuKeys
}

// registerExtras installs the plugins the composer does not need for its
// first keystroke: the undo history, the trigger listener and the menu
// keys.
export function registerExtras(editor: LexicalEditor, handlers: ExtrasHandlers): () => void {
  const history = createEmptyHistoryState()
  // The chunk lands after the composer's first paint, by which time the
  // stored draft is already in the editor. That state is the baseline the
  // first edit is undone to; without it Lexical makes the first edit the
  // baseline and it cannot be undone.
  history.current = { editor, editorState: editor.getEditorState() }
  editor.getRootElement()?.setAttribute('data-extras', extrasMarker)
  return mergeRegister(
    registerHistory(editor, history, historyMergeDelay),
    registerMenuKeys(editor, handlers.menu),
    // Every update re-reads the trigger at the caret; the menu hook drops
    // an unchanged hit, so a caret blink costs one scan of the draft. A
    // recalled prompt and a programmatic draft write are not the person
    // typing: the menu closes and never opens on them.
    editor.registerUpdateListener(({ editorState, tags, dirtyElements, dirtyLeaves }) => {
      if (tags.has(recallTag) || tags.has(draftTag)) {
        handlers.onTrigger(null, false)
        return
      }
      const { text, caret } = editorState.read($projectText)
      const changed = dirtyElements.size > 0 || dirtyLeaves.size > 0
      handlers.onTrigger(caret === null ? null : detectTrigger(text, caret), changed)
    }),
    // The composer clears the history when the session changes. Starting
    // again from the new session's draft keeps the first edit in it
    // undoable, and still leaves no step that reaches the session left
    // behind.
    editor.registerCommand(
      CLEAR_HISTORY_COMMAND,
      () => {
        history.undoStack = []
        history.redoStack = []
        history.current = { editor, editorState: editor.getEditorState() }
        editor.dispatchCommand(CAN_REDO_COMMAND, false)
        editor.dispatchCommand(CAN_UNDO_COMMAND, false)
        return true
      },
      COMMAND_PRIORITY_CRITICAL,
    ),
    () => {
      editor.getRootElement()?.removeAttribute('data-extras')
    },
  )
}
