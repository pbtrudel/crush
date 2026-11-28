import {
  TextNode,
  type EditorConfig,
  type LexicalNode,
  type LexicalUpdateJSON,
  type NodeKey,
  type SerializedTextNode,
  type Spread,
} from 'lexical'

import { chipLabel, type DraftPart } from '../draft'
import styles from './Editor.module.css'

export type ChipKind = 'mention' | 'skill' | 'command'

type ChipPart = Exclude<DraftPart, { kind: 'text' }>

type SerializedChipNode = Spread<{ part: ChipPart }, SerializedTextNode>

// ChipNode is one chip: a text node in token mode, so the caret steps over
// it and Backspace removes it whole, and its label is real text for copy
// and screen readers. The draft part it stands for rides along.
export class ChipNode extends TextNode {
  __part: ChipPart

  static getType(): string {
    return 'crush-chip'
  }

  static clone(node: ChipNode): ChipNode {
    return new ChipNode(node.__part, node.__text, node.__key)
  }

  static importJSON(json: SerializedChipNode): ChipNode {
    return $createChipNode(json.part).updateFromJSON(json as LexicalUpdateJSON<SerializedTextNode>)
  }

  constructor(part: ChipPart, text?: string, key?: NodeKey) {
    super(text ?? chipLabel(part), key)
    this.__part = part
  }

  exportJSON(): SerializedChipNode {
    return { ...super.exportJSON(), type: 'crush-chip', part: this.__part }
  }

  createDOM(config: EditorConfig): HTMLElement {
    const element = super.createDOM(config)
    element.classList.add(styles.chip)
    element.dataset.chip = this.__part.kind
    element.spellcheck = false
    return element
  }

  isTextEntity(): boolean {
    return true
  }

  canInsertTextBefore(): boolean {
    return false
  }

  canInsertTextAfter(): boolean {
    return false
  }

  getPart(): ChipPart {
    return this.getLatest().__part
  }
}

export function $createChipNode(part: DraftPart): ChipNode {
  if (part.kind === 'text') {
    throw new Error('a text part is not a chip')
  }
  return new ChipNode(part).setMode('token')
}

export function $isChipNode(node: LexicalNode | null | undefined): node is ChipNode {
  return node instanceof ChipNode
}
