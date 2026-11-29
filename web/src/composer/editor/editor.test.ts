import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  KEY_ARROW_LEFT_COMMAND,
  KEY_ARROW_RIGHT_COMMAND,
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
import {
  $stepOverChip,
  createComposerEditor,
  readDraft,
  registerComposerCore,
  writeDraft,
} from './editor'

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

  it('leaves a chip without a separate accessible name', () => {
    writeDraft(editor, draft)
    const names = [...root.querySelectorAll('[data-chip]')].map((chip) =>
      chip.getAttribute('aria-label'),
    )
    expect(names).toEqual([null, null, null])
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

  // A caret never rests inside a chip: a click (or an arrow) that lands
  // strictly inside one snaps to its nearer edge, so the next keystroke
  // edits beside the chip instead of replacing it.
  describe('a caret at a chip', () => {
    const label = '@internal/parser/parser.go'

    function carets() {
      const selection = $getSelection()
      if (!$isRangeSelection(selection)) {
        throw new Error('expected a range selection')
      }
      const node = selection.anchor.getNode()
      return {
        collapsed: selection.isCollapsed(),
        chip: $isChipNode(node),
        offset: selection.anchor.offset,
        size: node.getTextContentSize(),
      }
    }

    function chipOf(): ChipNode {
      const chip = $getRoot().getAllTextNodes().find($isChipNode)
      if (chip === undefined) {
        throw new Error('expected a chip')
      }
      return chip
    }

    function arrow(key: 'ArrowLeft' | 'ArrowRight', init: KeyboardEventInit = {}): KeyboardEvent {
      return new KeyboardEvent('keydown', { key, cancelable: true, ...init })
    }

    // surrounded writes a chip between two text nodes and returns the
    // trailing text node's key.
    function surrounded() {
      writeDraft(
        editor,
        normalizeDraft([
          { kind: 'text', text: 'ab' },
          { kind: 'mention', path: 'internal/parser/parser.go' },
          { kind: 'text', text: ' cd' },
        ]),
      )
    }

    it('snaps a collapsed caret inside a chip to its nearer edge', () => {
      surrounded()
      const size = label.length
      editor.update(
        () => {
          chipOf().select(4, 4)
        },
        { discrete: true },
      )
      expect(editor.getEditorState().read(carets)).toMatchObject({ chip: true, offset: 0, size })
      editor.update(
        () => {
          chipOf().select(size - 4, size - 4)
        },
        { discrete: true },
      )
      expect(editor.getEditorState().read(carets)).toMatchObject({ chip: true, offset: size, size })
    })

    it('leaves a range selection that half covers a chip alone', () => {
      surrounded()
      editor.update(
        () => {
          chipOf().select(3, 9)
        },
        { discrete: true },
      )
      expect(editor.getEditorState().read(carets)).toMatchObject({
        collapsed: false,
        offset: 3,
      })
    })

    it('steps the arrows over a chip whole', async () => {
      surrounded()
      const size = label.length

      // From the chip's right edge, one left arrow lands on its left edge.
      editor.update(
        () => {
          chipOf().select(size, size)
        },
        { discrete: true },
      )
      const left = arrow('ArrowLeft')
      expect(editor.dispatchCommand(KEY_ARROW_LEFT_COMMAND, left)).toBe(true)
      expect(left.defaultPrevented).toBe(true)
      // The command's update commits on the microtask queue.
      await Promise.resolve()
      expect(editor.getEditorState().read(carets)).toMatchObject({ chip: true, offset: 0 })
      // The caret is before the chip: typing there leaves it whole.
      editor.update(
        () => {
          const selection = $getSelection()
          if ($isRangeSelection(selection)) {
            selection.insertText('A')
          }
        },
        { discrete: true },
      )
      expect(readDraft(editor).parts).toEqual([
        { kind: 'text', text: 'abA' },
        { kind: 'mention', path: 'internal/parser/parser.go' },
        { kind: 'text', text: ' cd' },
      ])

      // From the chip's left edge, one right arrow lands on its right edge.
      editor.update(
        () => {
          chipOf().select(0, 0)
        },
        { discrete: true },
      )
      const right = arrow('ArrowRight')
      expect(editor.dispatchCommand(KEY_ARROW_RIGHT_COMMAND, right)).toBe(true)
      await Promise.resolve()
      expect(editor.getEditorState().read(carets)).toMatchObject({ chip: true, offset: size })
    })

    // The text node beside a chip is the other place a plain arrow starts;
    // the command moves the selection across the whole chip at once.
    it('steps across a chip from the text beside it', () => {
      surrounded()
      const size = label.length
      editor.update(
        () => {
          const chip = chipOf()
          const after = chip.getNextSibling()
          if (!$isTextNode(after)) {
            throw new Error('expected the trailing text')
          }
          after.select(0, 0)
          const event = arrow('ArrowLeft')
          expect($stepOverChip(event, true)).toBe(true)
          expect(event.defaultPrevented).toBe(true)
          const selection = $getSelection()
          if (!$isRangeSelection(selection)) {
            throw new Error('expected a range selection')
          }
          expect(selection.anchor.key).toBe(chip.getKey())
          expect(selection.anchor.offset).toBe(0)

          chip.select(0, 0)
          const before = chip.getPreviousSibling()
          if (!$isTextNode(before)) {
            throw new Error('expected the leading text')
          }
          before.select(before.getTextContentSize(), before.getTextContentSize())
          const forward = arrow('ArrowRight')
          expect($stepOverChip(forward, false)).toBe(true)
          if (!$isRangeSelection($getSelection())) {
            throw new Error('expected a range selection')
          }
          const moved = $getSelection()
          if ($isRangeSelection(moved)) {
            expect(moved.anchor.key).toBe(chip.getKey())
            expect(moved.anchor.offset).toBe(size)
          }
        },
        { discrete: true },
      )
    })

    // Ctrl (and Alt on macOS) moves by a word: at a chip they cross it
    // whole like a plain arrow, instead of sticking at its edge.
    it('steps word moves over a chip too', async () => {
      surrounded()
      const size = label.length

      editor.update(
        () => {
          chipOf().select(size, size)
        },
        { discrete: true },
      )
      const wordLeft = arrow('ArrowLeft', { ctrlKey: true })
      expect(editor.dispatchCommand(KEY_ARROW_LEFT_COMMAND, wordLeft)).toBe(true)
      expect(wordLeft.defaultPrevented).toBe(true)
      await Promise.resolve()
      expect(editor.getEditorState().read(carets)).toMatchObject({ chip: true, offset: 0 })

      const optionRight = arrow('ArrowRight', { altKey: true })
      expect(editor.dispatchCommand(KEY_ARROW_RIGHT_COMMAND, optionRight)).toBe(true)
      await Promise.resolve()
      expect(editor.getEditorState().read(carets)).toMatchObject({ chip: true, offset: size })

      // At the far edge the key is the browser's, so a word move leaves the
      // chip instead of sticking.
      expect(editor.dispatchCommand(KEY_ARROW_RIGHT_COMMAND, arrow('ArrowRight', { ctrlKey: true }))).toBe(false)
      editor.update(
        () => {
          chipOf().select(0, 0)
        },
        { discrete: true },
      )
      expect(editor.dispatchCommand(KEY_ARROW_LEFT_COMMAND, arrow('ArrowLeft', { ctrlKey: true }))).toBe(false)
      // Shift extends a selection and Meta is a line move: both stay.
      expect(
        editor.dispatchCommand(KEY_ARROW_LEFT_COMMAND, arrow('ArrowLeft', { ctrlKey: true, shiftKey: true })),
      ).toBe(false)
      expect(
        editor.dispatchCommand(KEY_ARROW_RIGHT_COMMAND, arrow('ArrowRight', { altKey: true, metaKey: true })),
      ).toBe(false)
    })

    // A word move can land strictly inside the label. When it started at
    // one edge of the chip (or at the boundary of the text beside it) it
    // must exit the opposite edge, not snap back to where it started.
    it('sends a word move that enters a chip out the opposite edge', () => {
      surrounded()
      const size = label.length

      // The caret sits at the chip's right edge when the word move starts.
      editor.update(
        () => {
          chipOf().select(size, size)
        },
        { discrete: true },
      )
      root.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', ctrlKey: true, bubbles: true }))
      editor.update(
        () => {
          chipOf().select(size - 3, size - 3)
        },
        { discrete: true },
      )
      expect(editor.getEditorState().read(carets)).toMatchObject({ chip: true, offset: 0 })

      // From its left edge, the opposite: out the right edge even though
      // the nearest edge is the left one.
      editor.update(
        () => {
          chipOf().select(0, 0)
        },
        { discrete: true },
      )
      root.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true }))
      editor.update(
        () => {
          chipOf().select(3, 3)
        },
        { discrete: true },
      )
      expect(editor.getEditorState().read(carets)).toMatchObject({ chip: true, offset: size })
    })

    // A pointerdown ends a word move: a click chooses the edge it is
    // nearest, even when the caret was at the far edge just before.
    it('forgets a word move when a click arrives', () => {
      surrounded()
      const size = label.length
      editor.update(
        () => {
          chipOf().select(size, size)
        },
        { discrete: true },
      )
      root.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', ctrlKey: true, bubbles: true }))
      root.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      editor.update(
        () => {
          chipOf().select(size - 3, size - 3)
        },
        { discrete: true },
      )
      expect(editor.getEditorState().read(carets)).toMatchObject({ chip: true, offset: size })
    })

    // A click takes the edge it is nearest, whatever the caret was before.
    it('keeps the nearest edge for a click', () => {
      root.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      surrounded()
      const size = label.length
      editor.update(
        () => {
          const after = $getRoot().getLastDescendant()
          if (!$isTextNode(after) || $isChipNode(after)) {
            throw new Error('expected the trailing text')
          }
          after.select(1, 1)
        },
        { discrete: true },
      )
      editor.update(
        () => {
          chipOf().select(size - 3, size - 3)
        },
        { discrete: true },
      )
      expect(editor.getEditorState().read(carets)).toMatchObject({ chip: true, offset: size })
    })

    it('leaves modified arrows and range selections to the browser', () => {
      surrounded()
      editor.update(
        () => {
          chipOf().select(3, 9)
        },
        { discrete: true },
      )
      const shift = arrow('ArrowLeft', { shiftKey: true })
      expect(editor.dispatchCommand(KEY_ARROW_LEFT_COMMAND, shift)).toBe(false)
      expect(shift.defaultPrevented).toBe(false)
      expect(editor.dispatchCommand(KEY_ARROW_LEFT_COMMAND, arrow('ArrowLeft'))).toBe(false)
      expect(editor.getEditorState().read(carets)).toMatchObject({ collapsed: false, offset: 3 })

      editor.update(
        () => {
          chipOf().select(0, 0)
        },
        { discrete: true },
      )
      const meta = arrow('ArrowRight', { metaKey: true })
      expect(editor.dispatchCommand(KEY_ARROW_RIGHT_COMMAND, meta)).toBe(false)
      expect(editor.getEditorState().read(carets)).toMatchObject({ chip: true, offset: 0 })
    })

    it('leaves arrows that are not beside a chip to the browser', () => {
      surrounded()
      editor.update(
        () => {
          const before = $getRoot().getFirstDescendant()
          if (!$isTextNode(before) || $isChipNode(before)) {
            throw new Error('expected the leading text')
          }
          before.select(0, 0)
        },
        { discrete: true },
      )
      expect(editor.dispatchCommand(KEY_ARROW_LEFT_COMMAND, arrow('ArrowLeft'))).toBe(false)
      expect(editor.dispatchCommand(KEY_ARROW_RIGHT_COMMAND, arrow('ArrowRight'))).toBe(false)
    })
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
