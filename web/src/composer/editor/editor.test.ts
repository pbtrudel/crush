import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  TextNode,
  getNearestEditorFromDOMNode,
  PASTE_COMMAND,
  type LexicalEditor,
} from 'lexical'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { normalizeDraft, textDraft, type Draft } from '../draft'
import {
  $createChipNode,
  $isChipNode,
  ChipNode,
  type SerializedChipNode,
} from './ChipNode'
import { createComposerEditor, readDraft, registerComposerCore, writeDraft } from './editor'

let editor: LexicalEditor
let root: HTMLDivElement
let unregister: () => void

beforeEach(() => {
  root = document.createElement('div')
  root.contentEditable = 'true'
  document.body.append(root)
  editor = createComposerEditor()
  editor.setRootElement(root)
  unregister = registerComposerCore(editor)
})

afterEach(() => {
  unregister()
  editor.setRootElement(null)
  root.remove()
})

describe('the composer editor', () => {
  const draft = normalizeDraft([
    { kind: 'command', id: 'note', label: '/note' },
    { kind: 'text', text: ' fix ' },
    { kind: 'mention', path: 'a.go' },
    { kind: 'text', text: '\nthen ' },
    { kind: 'skill', name: 'go-tests' },
  ])

  it('round-trips a draft with chips and line breaks', () => {
    writeDraft(editor, draft)
    expect(readDraft(editor)).toEqual(draft)
    expect(root.textContent).toBe('/note fix @a.gothen /go-tests')
    expect(root.querySelectorAll('[data-chip]')).toHaveLength(3)
  })

  it('makes every chip an atomic token', () => {
    writeDraft(editor, draft)
    editor.getEditorState().read(() => {
      const chips = $getRoot()
        .getAllTextNodes()
        .filter((node) => $isChipNode(node))
      expect(chips).toHaveLength(3)
      expect(chips.every((chip) => chip.isToken())).toBe(true)
    })
  })

  it('gives every chip kind a distinct accessible name', () => {
    writeDraft(editor, draft)
    const names = [...root.querySelectorAll('[data-chip]')].map((chip) =>
      chip.getAttribute('aria-label'),
    )
    expect(names).toEqual(['Command /note', 'File @a.go', 'Skill /go-tests'])
    expect(root.textContent).toBe('/note fix @a.gothen /go-tests')
  })

  it('rejects a chip whose label, path, name or id is blank', () => {
    editor.update(() => {
      expect(() => $createChipNode({ kind: 'command', id: 'note', label: '  ' })).toThrow(
        /non-empty/,
      )
      expect(() => $createChipNode({ kind: 'command', id: '', label: '/note' })).toThrow(
        /non-empty/,
      )
      expect(() => $createChipNode({ kind: 'mention', path: '' })).toThrow(/non-empty/)
      expect(() => $createChipNode({ kind: 'skill', name: ' ' })).toThrow(/non-empty/)
    }, { discrete: true })
  })

  it('drops a chip with a blank identity instead of throwing', () => {
    const broken: Draft = {
      parts: [
        { kind: 'text', text: 'a' },
        { kind: 'mention', path: ' ' },
        { kind: 'skill', name: '' },
        { kind: 'command', id: '', label: '/note' },
        { kind: 'text', text: 'b' },
      ],
    }
    expect(() => writeDraft(editor, broken)).not.toThrow()
    expect(readDraft(editor)).toEqual(textDraft('ab'))
    expect(root.querySelectorAll('[data-chip]')).toHaveLength(0)
  })

  it('round-trips a chip through exportJSON and importJSON', () => {
    writeDraft(editor, draft)
    const exported = editor.getEditorState().read(() => {
      const chip = $getRoot().getAllTextNodes().find($isChipNode)
      if (!chip) {
        throw new Error('expected a chip')
      }
      return chip.exportJSON()
    })
    editor.update(() => {
      const imported = ChipNode.importJSON(exported)
      expect($isChipNode(imported)).toBe(true)
      if ($isChipNode(imported)) {
        expect(imported.exportJSON()).toEqual(exported)
        expect(imported.isToken()).toBe(true)
      }
    }, { discrete: true })
  })

  it('imports a malformed chip as plain text', () => {
    const base: SerializedChipNode = {
      type: 'crush-chip',
      version: 1,
      text: '/note',
      format: 0,
      style: '',
      mode: 'token',
      detail: 0,
    }
    const payloads: SerializedChipNode[] = [
      base,
      { ...base, part: { kind: 'command', id: 'note', label: '' } as SerializedChipNode['part'] },
      { ...base, part: { kind: 'mention', path: ' ' } as SerializedChipNode['part'] },
      { ...base, part: { kind: 'chip' } as unknown as SerializedChipNode['part'] },
    ]
    for (const payload of payloads) {
      editor.update(() => {
        const imported = ChipNode.importJSON(payload)
        expect($isChipNode(imported)).toBe(false)
        expect(imported).toBeInstanceOf(TextNode)
        expect($isTextNode(imported)).toBe(true)
        if ($isTextNode(imported)) {
          expect(imported.getTextContent()).toBe('/note')
          expect(imported.isToken()).toBe(false)
        }
      }, { discrete: true })
    }
  })

  it('leaves the caret at the end of a written draft', () => {
    writeDraft(editor, textDraft('hello'))
    editor.update(
      () => {
        const selection = $getSelection()
        if ($isRangeSelection(selection)) {
          selection.insertText('!')
        }
      },
      { discrete: true },
    )
    expect(readDraft(editor)).toEqual(textDraft('hello!'))
  })

  it('strips a chip placeholder that arrives as text', () => {
    writeDraft(editor, textDraft('a'))
    editor.update(
      () => {
        const selection = $getSelection()
        if ($isRangeSelection(selection)) {
          selection.insertText('\uFFFCb')
        }
      },
      { discrete: true },
    )
    expect(readDraft(editor)).toEqual(textDraft('ab'))
  })

  it('reads an empty editor as an empty draft', () => {
    expect(readDraft(editor).parts).toEqual([])
  })

  it('finds its editor from the root element', () => {
    expect(getNearestEditorFromDOMNode(root)).toBe(editor)
  })

  it('pastes only the plain text when the clipboard carries HTML too', async () => {
    writeDraft(editor, textDraft('say '))
    const original = (globalThis as { ClipboardEvent?: unknown }).ClipboardEvent
    // Lexical matches the event by its constructor's name, not by an
    // instanceof check, and jsdom has no ClipboardEvent to construct.
    const FakeClipboardEvent = class ClipboardEvent {
      readonly clipboardData: { getData(type: string): string }

      constructor(data: Record<string, string>) {
        this.clipboardData = { getData: (type: string) => data[type] ?? '' }
      }

      preventDefault() {}
    }
    ;(globalThis as { ClipboardEvent?: unknown }).ClipboardEvent = FakeClipboardEvent
    try {
      const event = new FakeClipboardEvent({
        'text/html': '<b>bold</b><script>alert(1)</script><img src=x onerror=alert(1)>',
        'text/plain': 'plain',
      })
      expect(
        editor.dispatchCommand(PASTE_COMMAND, event as unknown as ClipboardEvent),
      ).toBe(true)
    } finally {
      if (original === undefined) {
        delete (globalThis as { ClipboardEvent?: unknown }).ClipboardEvent
      } else {
        ;(globalThis as { ClipboardEvent?: unknown }).ClipboardEvent = original
      }
    }
    // The plain-text paste handler commits on the microtask queue rather
    // than in the dispatching update, so let it commit before reading.
    await Promise.resolve()
    expect(readDraft(editor)).toEqual(textDraft('say plain'))
    expect(root.textContent).toBe('say plain')
    expect(root.querySelector('b, strong, script, img, a')).toBeNull()
    expect(root.textContent).not.toContain('bold')
  })
})
