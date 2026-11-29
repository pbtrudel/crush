import { registerPlainText } from '@lexical/plain-text'
import { mergeRegister } from '@lexical/utils'
import {
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isLineBreakNode,
  $isRangeSelection,
  $isTextNode,
  COMMAND_PRIORITY_LOW,
  KEY_ARROW_LEFT_COMMAND,
  KEY_ARROW_RIGHT_COMMAND,
  SELECTION_CHANGE_COMMAND,
  TextNode,
  createEditor,
  type LexicalEditor,
} from 'lexical'

import { normalizeDraft, sanitizeText, type Draft, type DraftPart } from '../draft'
import { $createChipNode, $isChipNode, ChipNode } from './ChipNode'
import styles from './Editor.module.css'

// createComposerEditor makes one editor for one composer. It throws on an
// internal error, as DSH's does: a broken editor must not keep accepting
// keystrokes it can no longer represent.
export function createComposerEditor(): LexicalEditor {
  return createEditor({
    namespace: 'crush-composer',
    nodes: [ChipNode],
    theme: { paragraph: styles.paragraph },
    onError: (error) => {
      throw error
    },
  })
}

// $stepOverChip moves a collapsed arrow across a whole chip in one press.
// Lexical's token mode keeps a chip one editing unit, but the browser's
// caret still walks into its label, where the next keystroke would replace
// the chip: the arrows step over it here instead. Ctrl and Alt (a word move
// on macOS) are taken at a chip too, or a word move would stick at its
// edge; Shift (a selection) and Meta (a line move) stay the browser's, and
// a range that half covers a chip already deletes it whole. It answers
// false for every key it does not take, so the browser keeps the rest.
export function $stepOverChip(event: KeyboardEvent | null, backward: boolean): boolean {
  if (event === null || event.isComposing || event.keyCode === 229) {
    return false
  }
  // Ctrl and Alt are word moves: they cross a chip at its edges, or the
  // word move sticks there. Shift extends a selection and Meta moves to a
  // line end, both the browser's.
  if (event.shiftKey || event.metaKey) {
    return false
  }
  const selection = $getSelection()
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
    return false
  }
  const anchor = selection.anchor
  if (anchor.type !== 'text') {
    return false
  }
  const node = anchor.getNode()
  if (!$isTextNode(node)) {
    return false
  }
  const size = node.getTextContentSize()
  if ($isChipNode(node)) {
    // Inside the label the arrow heads for the far edge in its direction;
    // a caret already there is left to the browser, which leaves the chip.
    if (backward ? anchor.offset > 0 : anchor.offset < size) {
      event.preventDefault()
      const edge = backward ? 0 : size
      selection.setTextNodeRange(node, edge, node, edge)
      return true
    }
    return false
  }
  // A caret at the edge of a text node next to a chip steps across it.
  const atEdge = backward ? anchor.offset === 0 : anchor.offset === size
  const sibling = backward ? node.getPreviousSibling() : node.getNextSibling()
  if (!atEdge || !$isChipNode(sibling)) {
    return false
  }
  event.preventDefault()
  const edge = backward ? 0 : sibling.getTextContentSize()
  sibling.select(edge, edge)
  return true
}

// Caret is one collapsed text position, the part of a selection the snap
// reads to tell which side a word move came from.
interface Caret {
  key: string
  offset: number
}

// $chipOppositeEdge answers the edge a word move that entered this chip has
// to leave by, or null when the previous caret says nothing about the chip.
// A previous caret at the chip's own edge, or at the shared edge of the text
// right before or after it, went into the label from that side: the word
// move must cross the chip, not snap back to the edge it started from.
function $chipOppositeEdge(chip: ChipNode, previous: Caret | null): number | null {
  if (previous === null) {
    return null
  }
  const node = $getNodeByKey(previous.key)
  if (!$isTextNode(node)) {
    return null
  }
  if ($isChipNode(node)) {
    if (node.getKey() !== chip.getKey()) {
      return null
    }
    const size = chip.getTextContentSize()
    if (previous.offset === 0) {
      return size
    }
    if (previous.offset === size) {
      return 0
    }
    return null
  }
  const size = node.getTextContentSize()
  // The text right before the chip at its end, or the text right after it
  // at its start, is the edge the caret left the chip's side at.
  const next = node.getNextSibling()
  if ($isChipNode(next) && next.getKey() === chip.getKey() && previous.offset === size) {
    return chip.getTextContentSize()
  }
  const before = node.getPreviousSibling()
  if ($isChipNode(before) && before.getKey() === chip.getKey() && previous.offset === 0) {
    return 0
  }
  return null
}

// $snapCaretOutOfChip keeps a caret out of a chip's label: a collapsed caret
// strictly inside one moves to an edge, so the next keystroke edits beside
// the chip instead of replacing it. A word move that entered the label from
// one side exits the other (see $chipOppositeEdge); a click chooses the edge
// it is nearest, whatever the caret was before. A range selection stays as
// the person drew it; deleting half of a chip already removes it whole.
function $snapCaretOutOfChip(previous: Caret | null, wordMove: boolean): void {
  const selection = $getSelection()
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
    return
  }
  const anchor = selection.anchor
  if (anchor.type !== 'text') {
    return
  }
  const node = anchor.getNode()
  if (!$isChipNode(node)) {
    return
  }
  const size = node.getTextContentSize()
  // Only a caret strictly inside the label snaps; an edge is already out,
  // and snapping it again would flip it to the other edge for good.
  if (anchor.offset === 0 || anchor.offset === size) {
    return
  }
  const opposite = wordMove ? $chipOppositeEdge(node, previous) : null
  const edge = opposite ?? (anchor.offset <= size / 2 ? 0 : size)
  if (anchor.offset !== edge) {
    selection.setTextNodeRange(node, edge, node, edge)
  }
}

// registerComposerCore installs the behaviour the editor needs before the
// first keystroke: plain-text editing, a transform that strips the chip
// placeholder from any text node, however the text arrived (typing, paste,
// an IME, a recalled prompt), and the arrows and clicks that keep the caret
// out of a chip.
export function registerComposerCore(editor: LexicalEditor): () => void {
  // wordMove says the selection change being committed came from a Ctrl or
  // Alt arrow. The snap crosses a chip only for a word move; a click is the
  // person choosing an edge and takes the nearest one. caret is where the
  // last selection change left a collapsed caret, read only for a word move.
  let wordMove = false
  const caret: { current: Caret | null } = { current: null }
  const $collapsedCaret = (): Caret | null => {
    const selection = $getSelection()
    if (!$isRangeSelection(selection) || !selection.isCollapsed() || selection.anchor.type !== 'text') {
      return null
    }
    return { key: selection.anchor.key, offset: selection.anchor.offset }
  }
  const clearWordMove = () => {
    wordMove = false
  }
  const trackWordMove = (event: KeyboardEvent) => {
    wordMove =
      (event.ctrlKey || event.altKey) &&
      !event.shiftKey &&
      !event.metaKey &&
      (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
  }
  return mergeRegister(
    editor.registerRootListener((root, previous) => {
      previous?.removeEventListener('pointerdown', clearWordMove)
      previous?.removeEventListener('keydown', trackWordMove)
      root?.addEventListener('pointerdown', clearWordMove)
      root?.addEventListener('keydown', trackWordMove)
    }),
    registerPlainText(editor),
    editor.registerNodeTransform(TextNode, (node) => {
      const text = node.getTextContent()
      const clean = sanitizeText(text)
      if (clean !== text) {
        node.setTextContent(clean)
      }
    }),
    editor.registerCommand(
      KEY_ARROW_LEFT_COMMAND,
      (event) => $stepOverChip(event, true),
      COMMAND_PRIORITY_LOW,
    ),
    editor.registerCommand(
      KEY_ARROW_RIGHT_COMMAND,
      (event) => $stepOverChip(event, false),
      COMMAND_PRIORITY_LOW,
    ),
    editor.registerCommand(
      SELECTION_CHANGE_COMMAND,
      () => {
        $snapCaretOutOfChip(caret.current, wordMove)
        caret.current = $collapsedCaret()
        // Other listeners still get the change: this one only moves a
        // caret that the DOM put inside a chip.
        return false
      },
      COMMAND_PRIORITY_LOW,
    ),
  )
}

// $readDraft reads the editor as a draft: paragraphs and line breaks are
// newlines, chips are their parts.
export function $readDraft(): Draft {
  const parts: DraftPart[] = []
  $getRoot()
    .getChildren()
    .forEach((paragraph, index) => {
      if (index > 0) {
        parts.push({ kind: 'text', text: '\n' })
      }
      if (!$isElementNode(paragraph)) {
        return
      }
      for (const child of paragraph.getChildren()) {
        if ($isChipNode(child)) {
          parts.push(child.getPart())
        } else if ($isLineBreakNode(child)) {
          parts.push({ kind: 'text', text: '\n' })
        } else if ($isTextNode(child)) {
          parts.push({ kind: 'text', text: child.getTextContent() })
        }
      }
    })
  return normalizeDraft(parts)
}

export function readDraft(editor: LexicalEditor): Draft {
  return editor.getEditorState().read($readDraft)
}

// $writeDraft replaces the editor's content with a draft in one paragraph,
// newlines as line breaks, the way plain-text Enter writes them, and puts
// the caret at the end.
export function $writeDraft(draft: Draft): void {
  const paragraph = $createParagraphNode()
  for (const part of normalizeDraft(draft.parts).parts) {
    if (part.kind !== 'text') {
      paragraph.append($createChipNode(part))
      continue
    }
    part.text.split('\n').forEach((line, index) => {
      if (index > 0) {
        paragraph.append($createLineBreakNode())
      }
      if (line !== '') {
        paragraph.append($createTextNode(line))
      }
    })
  }
  $getRoot().clear().append(paragraph)
  paragraph.selectEnd()
}

// draftTag marks the programmatic draft writes (a loaded session draft, a
// send that clears the composer, a restored draft). The trigger listener
// must never read a trigger out of one of these: they are not the person
// typing.
export const draftTag = 'crush-draft'

export function writeDraft(editor: LexicalEditor, draft: Draft): void {
  editor.update(() => $writeDraft(draft), { discrete: true, tag: draftTag })
}
