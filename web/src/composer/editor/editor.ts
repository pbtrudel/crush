import { registerPlainText } from '@lexical/plain-text'
import { mergeRegister } from '@lexical/utils'
import {
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $isElementNode,
  $isLineBreakNode,
  $isTextNode,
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

// registerComposerCore installs the behaviour the editor needs before the
// first keystroke: plain-text editing, and a transform that strips the
// chip placeholder from any text node, however the text arrived (typing,
// paste, an IME, a recalled prompt).
export function registerComposerCore(editor: LexicalEditor): () => void {
  return mergeRegister(
    registerPlainText(editor),
    editor.registerNodeTransform(TextNode, (node) => {
      const text = node.getTextContent()
      const clean = sanitizeText(text)
      if (clean !== text) {
        node.setTextContent(clean)
      }
    }),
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
