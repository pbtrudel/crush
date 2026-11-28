import {
  $createTextNode,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isLineBreakNode,
  $isRangeSelection,
  $isTextNode,
  type TextNode,
} from 'lexical'

import type { DraftPart } from '../draft'
import { $createChipNode, $isChipNode } from '../editor/ChipNode'
import { chipChar } from './detect'
import type { TriggerHit } from './types'

// $projectText reads the draft as one string for trigger detection: a chip
// is one chipChar, a line break or paragraph break is "\n". The caret is
// the collapsed selection's offset in that string, or null.
export function $projectText(): { text: string; caret: number | null } {
  const selection = $getSelection()
  const anchor = $isRangeSelection(selection) && selection.isCollapsed() ? selection.anchor : null
  let text = ''
  let caret: number | null = null
  $getRoot()
    .getChildren()
    .forEach((paragraph, index) => {
      if (index > 0) {
        text += '\n'
      }
      if (!$isElementNode(paragraph)) {
        return
      }
      paragraph.getChildren().forEach((child, position) => {
        if (anchor !== null && caret === null) {
          if (anchor.type === 'element' && anchor.key === paragraph.getKey() && anchor.offset === position) {
            caret = text.length
          } else if (anchor.type === 'text' && anchor.key === child.getKey()) {
            caret = text.length + ($isChipNode(child) ? Math.min(anchor.offset, 1) : anchor.offset)
          }
        }
        text += $isChipNode(child) ? chipChar : $isLineBreakNode(child) ? '\n' : child.getTextContent()
      })
      if (anchor !== null && caret === null && anchor.type === 'element' && anchor.key === paragraph.getKey()) {
        caret = text.length
      }
    })
  return { text, caret }
}

// $locate finds the plain text node and the offset inside it at a
// projection offset. A trigger always starts in one.
function $locate(offset: number): { node: TextNode; offset: number } | null {
  let position = 0
  for (const [index, paragraph] of $getRoot().getChildren().entries()) {
    if (index > 0) {
      position += 1
    }
    if (!$isElementNode(paragraph)) {
      continue
    }
    for (const child of paragraph.getChildren()) {
      const size = $isChipNode(child) || $isLineBreakNode(child) ? 1 : child.getTextContentSize()
      if ($isTextNode(child) && !$isChipNode(child) && offset >= position && offset < position + size) {
        return { node: child, offset: offset - position }
      }
      position += size
    }
  }
  return null
}

// $replaceTrigger swaps the typed trigger (the trigger character and its
// query) for a chip followed by a space, or removes it when part is null.
// The span never crosses a chip or a blank (the detector stops at both),
// so it lies inside one text node. It reports false when the span is gone,
// which happens when the draft changed under an open menu.
export function $replaceTrigger(hit: TriggerHit, part: DraftPart | null): boolean {
  const located = $locate(hit.start)
  if (located === null) {
    return false
  }
  const length = hit.end - hit.start
  // The offsets belong to the projection the menu saw. An edit elsewhere in
  // the draft can shift them, and a stale start must not eat different
  // text: the span has to still read trigger + query. This check runs
  // before any split, so a refused replacement leaves the node untouched.
  const content = located.node.getTextContent()
  if (content.slice(located.offset, located.offset + length) !== `${hit.trigger}${hit.query}`) {
    return false
  }
  const target = located.offset === 0 ? located.node : located.node.splitText(located.offset)[1]
  if (target === undefined) {
    return false
  }
  const span = length < target.getTextContentSize() ? target.splitText(length)[0] : target
  if (part === null || part.kind === 'text') {
    span.spliceText(0, span.getTextContentSize(), '', true)
    return true
  }
  const chip = $createChipNode(part)
  span.replace(chip)
  // A blank already after the chip serves as its separator.
  const next = chip.getNextSibling()
  if ($isTextNode(next) && !$isChipNode(next) && /^\s/.test(next.getTextContent())) {
    next.select(1, 1)
    return true
  }
  const space = $createTextNode(' ')
  chip.insertAfter(space)
  space.select(1, 1)
  return true
}
