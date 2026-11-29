import {
  TextNode,
  type EditorConfig,
  type LexicalNode,
  type LexicalUpdateJSON,
  type NodeKey,
  type SerializedTextNode,
  type Spread,
} from 'lexical'

import { chipLabel, chipPartFrom, type ChipPart, type DraftPart } from '../draft'
import styles from './Editor.module.css'

export type ChipKind = 'mention' | 'skill' | 'command'

// SerializedChipNode's part is optional because importJSON also reads
// malformed or older payloads that may have lost it.
export type SerializedChipNode = Spread<{ part?: ChipPart }, SerializedTextNode>

// ChipNode is one chip: a text node in token mode, so an edit at its edges
// stays outside it and a delete or a half-covering selection removes it
// whole. Its label is real text for copy, and the draft part it stands for
// rides along. The label is also all a screen reader gets: the kind is not
// announced separately in M3.
export class ChipNode extends TextNode {
  __part: ChipPart

  static getType(): string {
    return 'crush-chip'
  }

  static clone(node: ChipNode): ChipNode {
    return new ChipNode(node.__part, node.__text, node.__key)
  }

  // importJSON falls back to plain text when a stored or imported payload
  // has no usable part, so one broken chip cannot fail the whole draft.
  static importJSON(json: SerializedChipNode): LexicalNode {
    const part = chipPartFrom(json?.part)
    if (part === null) {
      return TextNode.importJSON({
        ...json,
        type: 'text',
        mode: 'normal',
        text: typeof json?.text === 'string' ? json.text : '',
      } as SerializedTextNode)
    }
    return $createChipNode(part)
      .updateFromJSON(json as LexicalUpdateJSON<SerializedTextNode>)
      .setMode('token')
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
  const chip = chipPartFrom(part)
  if (chip === null) {
    throw new Error('a chip needs a non-empty label, path, name or id')
  }
  return new ChipNode(chip).setMode('token')
}

export function $isChipNode(node: LexicalNode | null | undefined): node is ChipNode {
  return node instanceof ChipNode
}
