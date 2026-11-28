import { createEmptyHistoryState, registerHistory } from '@lexical/history'
import { mergeRegister } from '@lexical/utils'
import {
  CAN_REDO_COMMAND,
  CAN_UNDO_COMMAND,
  CLEAR_HISTORY_COMMAND,
  COMMAND_PRIORITY_CRITICAL,
  type LexicalEditor,
} from 'lexical'

// extrasMarker is the string the budget check looks for: it must live in
// a lazy chunk and never in first paint. The root carries it once the
// chunk has registered, which is also how a test knows it loaded.
export const extrasMarker = 'crush-lazy:composer-extras'

// historyMergeDelay is how long contiguous typing merges into one undo
// step, DSH's value.
const historyMergeDelay = 1000

// registerExtras installs the plugins the composer does not need for its
// first keystroke: the undo history (and, from Task 10, the trigger
// listener).
export function registerExtras(editor: LexicalEditor): () => void {
  const history = createEmptyHistoryState()
  // The chunk lands after the composer's first paint, by which time the
  // stored draft is already in the editor. That state is the baseline the
  // first edit is undone to; without it Lexical makes the first edit the
  // baseline and it cannot be undone.
  history.current = { editor, editorState: editor.getEditorState() }
  editor.getRootElement()?.setAttribute('data-extras', extrasMarker)
  return mergeRegister(
    registerHistory(editor, history, historyMergeDelay),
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
