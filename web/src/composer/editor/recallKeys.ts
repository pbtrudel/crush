import { mergeRegister } from '@lexical/utils'
import {
  $addUpdateTag,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_HIGH,
  KEY_ARROW_DOWN_COMMAND,
  KEY_ARROW_UP_COMMAND,
  type LexicalEditor,
} from 'lexical'

import type { Draft } from '../draft'
import type { Recall } from '../recall'
import { $readDraft, $writeDraft } from './editor'

// recallTag marks the updates recall itself writes, so the listener below
// can tell a recalled prompt from the person editing one.
export const recallTag = 'crush-recall'

// $caretAt reports a collapsed caret at the very start or end of the
// draft: only there does an arrow key leave the text and walk the list.
// An empty block is both edges at once.
function $caretAt(edge: 'start' | 'end'): boolean {
  const selection = $getSelection()
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
    return false
  }
  const root = $getRoot()
  const point = selection.anchor
  const block = edge === 'start' ? root.getFirstChild() : root.getLastChild()
  if (block === null) {
    return true
  }
  if (point.type === 'element') {
    const node = point.getNode()
    if (node === root) {
      return edge === 'start' ? point.offset === 0 : point.offset === root.getChildrenSize()
    }
    return node === block && point.offset === (edge === 'start' ? 0 : node.getChildrenSize())
  }
  const leaf = edge === 'start' ? root.getFirstDescendant() : root.getLastDescendant()
  if (leaf === null || point.key !== leaf.getKey()) {
    return false
  }
  return edge === 'start' ? point.offset === 0 : point.offset === leaf.getTextContentSize()
}

// isPlainArrow reports an arrow key the walk may take. A modified arrow
// selects text or makes a larger move, so it stays with the browser.
function isPlainArrow(event: KeyboardEvent | null): event is KeyboardEvent {
  return event !== null && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey
}

// registerRecallKeys binds ArrowUp at the start and ArrowDown at the end
// to the recall walk. Once the walk is active the arrows keep walking
// without the caret needing to reach an edge first; an edit ends the walk.
// They run at high priority, below the trigger menu's critical arrows, so
// an open menu keeps its keys.
export function registerRecallKeys(editor: LexicalEditor, recall: Recall): () => void {
  const step = (event: KeyboardEvent | null, next: Draft | null): boolean => {
    if (next === null) {
      return false
    }
    event?.preventDefault()
    editor.update(
      () => {
        $addUpdateTag(recallTag)
        $writeDraft(next)
      },
      { discrete: true, tag: recallTag },
    )
    return true
  }
  return mergeRegister(
    editor.registerCommand(
      KEY_ARROW_UP_COMMAND,
      (event) => {
        if (!isPlainArrow(event) || !(recall.walking() || $caretAt('start'))) {
          return false
        }
        return step(event, recall.older($readDraft()))
      },
      COMMAND_PRIORITY_HIGH,
    ),
    editor.registerCommand(
      KEY_ARROW_DOWN_COMMAND,
      (event) => {
        if (!isPlainArrow(event) || !(recall.walking() || $caretAt('end'))) {
          return false
        }
        return step(event, recall.newer())
      },
      COMMAND_PRIORITY_HIGH,
    ),
    editor.registerUpdateListener(({ tags, dirtyLeaves, dirtyElements }) => {
      // An edit the person made ends the walk: the edited text is the new
      // draft, and ArrowUp starts again from it.
      if (!tags.has(recallTag) && (dirtyLeaves.size > 0 || dirtyElements.size > 0)) {
        recall.reset()
      }
    }),
  )
}
