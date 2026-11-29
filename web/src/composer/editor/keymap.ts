// The composition guard is adapted from DeepSeek Harness
// packages/client/ui-conversation/src/client/input/editor/keymap.ts at
// 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT, see
// web/THIRD_PARTY_NOTICES.md). Changed: only the Enter gesture is kept
// here (menus, recall and paste live in later handlers), the 10 ms Safari
// window is a timestamp comparison instead of a timer, and the guard is
// exported for the composer's other key handlers.
import { mergeRegister } from '@lexical/utils'
import { COMMAND_PRIORITY_HIGH, KEY_ENTER_COMMAND, type LexicalEditor } from 'lexical'

// compositionWindow is how long after compositionend an Enter still counts
// as closing the composition: Safari delivers that keydown after the end.
export const compositionWindow = 10

export interface SubmitHandlers {
  canSubmit(): boolean
  submit(): void
}

// isComposingEvent reads every signal an engine gives for a keydown that
// belongs to an IME composition. sinceEnd is how long ago the last
// compositionend fired.
export function isComposingEvent(event: KeyboardEvent, sinceEnd: number): boolean {
  // keyCode 229 is the legacy composition signal some engines send without
  // isComposing.
  return event.isComposing || event.keyCode === 229 || sinceEnd < compositionWindow
}

// isComposingKey is isComposingEvent for a key handler outside the editor.
// Those handlers track no compositionend, so only the event's own signals
// can say the key belongs to an IME.
export function isComposingKey(event: KeyboardEvent): boolean {
  return isComposingEvent(event, Number.POSITIVE_INFINITY)
}

// registerSubmitKeys makes plain Enter submit. Shift+Enter falls through to
// the plain-text binding, which inserts a line break; an Enter while the
// composer cannot submit is swallowed, so it never adds a stray line.
export function registerSubmitKeys(
  editor: LexicalEditor,
  handlers: SubmitHandlers,
  now: () => number = () => performance.now(),
): () => void {
  let lastCompositionEnd = Number.NEGATIVE_INFINITY
  const onCompositionEnd = () => {
    lastCompositionEnd = now()
  }
  return mergeRegister(
    editor.registerRootListener((root, previous) => {
      previous?.removeEventListener('compositionend', onCompositionEnd)
      root?.addEventListener('compositionend', onCompositionEnd)
    }),
    editor.registerCommand(
      KEY_ENTER_COMMAND,
      (event) => {
        if (event === null || event.shiftKey) {
          return false
        }
        if (isComposingEvent(event, now() - lastCompositionEnd)) {
          return false
        }
        event.preventDefault()
        if (handlers.canSubmit()) {
          handlers.submit()
        }
        return true
      },
      COMMAND_PRIORITY_HIGH,
    ),
  )
}
