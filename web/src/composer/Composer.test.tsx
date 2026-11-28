import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_CRITICAL,
  KEY_ARROW_DOWN_COMMAND,
  UNDO_COMMAND,
} from 'lexical'
import { StrictMode } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { memoryStorage } from '../app/storage'
import { emptyDraft, normalizeDraft, textDraft } from './draft'
import { extrasMarker } from './editor/extras'
import { readDraft, writeDraft } from './editor/editor'
import { loadDraft, saveDraft } from './drafts'
import Composer, { type ComposerProps } from './Composer'
import { editorIn, pressKey, typeText } from './testing'

function props(overrides: Partial<ComposerProps> = {}): ComposerProps {
  return {
    sessionId: 's1',
    status: 'idle',
    queued: [],
    agentReady: true,
    storage: memoryStorage(),
    onSubmit: vi.fn(async () => true),
    onStop: vi.fn(),
    onClearQueue: vi.fn(),
    ...overrides,
  }
}

function box(): HTMLElement {
  return screen.getByRole('textbox', { name: 'Message' })
}

describe('Composer', () => {
  it('sends the draft on Enter and clears it once sent', async () => {
    const onSubmit = vi.fn(async () => true)
    render(<Composer {...props({ onSubmit })} />)
    typeText(box(), 'Port the parser')
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(onSubmit).toHaveBeenCalledWith({ draft: textDraft('Port the parser'), files: [] })
    expect(readDraft(editorIn(box())).parts).toEqual([])
  })

  it('sends one prompt while the first send is in flight', async () => {
    let finish: (sent: boolean) => void = () => undefined
    const onSubmit = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)))
    render(<Composer {...props({ onSubmit })} />)
    typeText(box(), 'once')
    pressKey(box(), 'Enter')
    pressKey(box(), 'Enter')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
    await act(async () => finish(true))
  })

  it('keeps the draft when the send fails', async () => {
    render(<Composer {...props({ onSubmit: vi.fn(async () => false) })} />)
    typeText(box(), 'keep me')
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(readDraft(editorIn(box()))).toEqual(textDraft('keep me'))
  })

  it('reads the draft when the send starts, not when it rendered', () => {
    const onSubmit = vi.fn(async () => false)
    render(<Composer {...props({ onSubmit })} />)
    typeText(box(), 'typed')
    // The edit lands in the editor and the key arrives before React has
    // painted the new draft, as a paste or an IME commit can.
    act(() => {
      editorIn(box()).update(
        () => {
          const selection = $getSelection()
          if ($isRangeSelection(selection)) {
            selection.insertText(' more')
          }
        },
        { discrete: true },
      )
      fireEvent.keyDown(box(), { key: 'Enter' })
    })
    expect(onSubmit).toHaveBeenCalledWith({ draft: textDraft('typed more'), files: [] })
  })

  it('leaves text typed after the send in the editor', async () => {
    let finish: (sent: boolean) => void = () => undefined
    const onSubmit = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)))
    render(<Composer {...props({ onSubmit })} />)
    typeText(box(), 'sent')
    pressKey(box(), 'Enter')
    typeText(box(), ' more')
    await act(async () => finish(true))
    expect(readDraft(editorIn(box()))).toEqual(textDraft('sent more'))
  })

  it('clears the sent draft in its own session when the reply lands after a switch', async () => {
    let finish: (sent: boolean) => void = () => undefined
    const onSubmit = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)))
    const storage = memoryStorage()
    saveDraft(storage, 's2', textDraft('second session'))
    const view = render(<Composer {...props({ storage, sessionId: 's1', onSubmit })} />)
    typeText(box(), 'sent to one')
    pressKey(box(), 'Enter')
    view.rerender(<Composer {...props({ storage, sessionId: 's2', onSubmit })} />)
    expect(readDraft(editorIn(box()))).toEqual(textDraft('second session'))
    await act(async () => finish(true))
    view.rerender(<Composer {...props({ storage, sessionId: 's1', onSubmit })} />)
    expect(readDraft(editorIn(box())).parts).toEqual([])
    expect(loadDraft(storage, 's2')).toEqual(textDraft('second session'))
  })

  it('clears the stored draft when a send finishes after the composer unmounts', async () => {
    let finish: (sent: boolean) => void = () => undefined
    const onSubmit = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)))
    const storage = memoryStorage()
    const view = render(<Composer {...props({ storage, onSubmit })} />)
    typeText(box(), 'sent before leaving')
    pressKey(box(), 'Enter')
    view.unmount()
    expect(loadDraft(storage, 's1')).toEqual(textDraft('sent before leaving'))
    await act(async () => finish(true))
    expect(loadDraft(storage, 's1')).toEqual(emptyDraft)
  })

  it('sends from another session while one send is pending', async () => {
    const finishes: ((sent: boolean) => void)[] = []
    const onSubmit = vi.fn(() => new Promise<boolean>((resolve) => finishes.push(resolve)))
    const storage = memoryStorage()
    const view = render(<Composer {...props({ storage, sessionId: 's1', onSubmit })} />)
    typeText(box(), 'one')
    pressKey(box(), 'Enter')
    view.rerender(<Composer {...props({ storage, sessionId: 's2', onSubmit })} />)
    typeText(box(), 'two')
    pressKey(box(), 'Enter')
    expect(onSubmit).toHaveBeenCalledTimes(2)
    await act(async () => finishes.forEach((finish) => finish(true)))
  })

  it('focuses the editor and marks the form busy around a send', async () => {
    let finish: (sent: boolean) => void = () => undefined
    const onSubmit = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)))
    render(<Composer {...props({ onSubmit })} />)
    typeText(box(), 'send me')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(screen.getByRole('form', { name: 'Composer' })).toHaveAttribute('aria-busy', 'true')
    await act(async () => finish(true))
    expect(box()).toHaveFocus()
    expect(screen.getByRole('form', { name: 'Composer' })).toHaveAttribute('aria-busy', 'false')
  })

  it('keeps the draft across a remount, per session', () => {
    const storage = memoryStorage()
    const { unmount } = render(<Composer {...props({ storage })} />)
    typeText(box(), 'half a thought')
    // The autosave is debounced; unloading flushes it, as a closed tab does.
    unmount()
    expect(loadDraft(storage, 's1')).toEqual(textDraft('half a thought'))
    render(<Composer {...props({ storage, sessionId: 's2' })} />)
    expect(readDraft(editorIn(box())).parts).toEqual([])
  })

  it('reads the stored draft back on mount', () => {
    const storage = memoryStorage()
    const first = render(<Composer {...props({ storage })} />)
    typeText(box(), 'back again')
    first.unmount()
    render(<Composer {...props({ storage })} />)
    expect(readDraft(editorIn(box()))).toEqual(textDraft('back again'))
  })

  it('writes a pending edit under its own session and loads the next one', () => {
    const storage = memoryStorage()
    saveDraft(storage, 's2', textDraft('second session'))
    const view = render(<Composer {...props({ storage, sessionId: 's1' })} />)
    typeText(box(), 'pending on one')
    view.rerender(<Composer {...props({ storage, sessionId: 's2' })} />)
    expect(loadDraft(storage, 's1')).toEqual(textDraft('pending on one'))
    expect(readDraft(editorIn(box()))).toEqual(textDraft('second session'))
  })

  it('queues and offers Stop while the session runs', async () => {
    const onStop = vi.fn()
    render(<Composer {...props({ status: 'running', onStop })} />)
    typeText(box(), 'and the tests')
    expect(screen.getByRole('button', { name: 'Queue' })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(onStop).toHaveBeenCalled()
  })

  it('cannot send an empty draft or before the agent is ready', () => {
    const { rerender } = render(<Composer {...props()} />)
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    rerender(<Composer {...props({ agentReady: false })} />)
    typeText(box(), 'hello')
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
  })

  it('shows the queue and clears it', async () => {
    const onClearQueue = vi.fn()
    render(<Composer {...props({ queued: ['and the tests', 'then the docs'], onClearQueue })} />)
    const queue = screen.getByRole('region', { name: 'Queued prompts' })
    expect(queue).toHaveTextContent('2 prompts queued')
    expect(queue).toHaveTextContent('then the docs')
    await userEvent.click(screen.getByRole('button', { name: 'Clear queue' }))
    expect(onClearQueue).toHaveBeenCalled()
  })

  it('recalls the previous prompts with ArrowUp at the start', () => {
    render(<Composer {...props({ history: ['third', 'second'] })} />)
    typeText(box(), 'mine')
    // The caret is at the end; ArrowUp there is a normal caret move.
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('mine'))
    act(() => editorIn(box()).update(() => $getRoot().selectStart(), { discrete: true }))
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('third'))
    act(() => editorIn(box()).update(() => $getRoot().selectEnd(), { discrete: true }))
    pressKey(box(), 'ArrowDown')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('mine'))
  })

  it('makes a recalled prompt the draft once it is edited', () => {
    render(<Composer {...props({ history: ['third', 'second'] })} />)
    pressKey(box(), 'ArrowUp')
    typeText(box(), ' again')
    act(() => editorIn(box()).update(() => $getRoot().selectEnd(), { discrete: true }))
    pressKey(box(), 'ArrowDown')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('third again'))
  })

  it('loads the undo history lazily, and undo then works', async () => {
    render(<Composer {...props()} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), 'oops')
    await act(async () => {
      editorIn(box()).dispatchCommand(UNDO_COMMAND, undefined)
    })
    expect(readDraft(editorIn(box())).parts).toEqual([])
  })

  it('keeps the undo history across renders and a streamed delta', async () => {
    const storage = memoryStorage()
    const onSubmit = vi.fn(async () => true)
    const view = render(<Composer {...props({ storage, history: ['one'] })} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), 'first')
    // A streamed delta re-renders the composer with a new history array and
    // a new status; the history chunk must stay registered once.
    view.rerender(<Composer {...props({ storage, history: ['one'], status: 'running', onSubmit })} />)
    view.rerender(<Composer {...props({ storage, history: ['newest', 'one'], status: 'idle', onSubmit })} />)
    await act(async () => {
      editorIn(box()).dispatchCommand(UNDO_COMMAND, undefined)
    })
    expect(readDraft(editorIn(box())).parts).toEqual([])
  })

  it('registers the undo history once under StrictMode', async () => {
    render(
      <StrictMode>
        <Composer {...props()} />
      </StrictMode>,
    )
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), 'oops')
    await act(async () => {
      editorIn(box()).dispatchCommand(UNDO_COMMAND, undefined)
    })
    expect(readDraft(editorIn(box())).parts).toEqual([])
  })

  it('starts the recall walk over in another session', () => {
    const storage = memoryStorage()
    const view = render(<Composer {...props({ storage, sessionId: 's1', history: ['from one'] })} />)
    typeText(box(), 'mine')
    act(() => editorIn(box()).update(() => $getRoot().selectStart(), { discrete: true }))
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('from one'))
    view.rerender(<Composer {...props({ storage, sessionId: 's2', history: ['from two'] })} />)
    act(() => editorIn(box()).update(() => $getRoot().selectStart(), { discrete: true }))
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('from two'))
    // Walking forward lands on the new session's own empty draft, never the
    // one stashed in the session left behind.
    act(() => editorIn(box()).update(() => $getRoot().selectEnd(), { discrete: true }))
    pressKey(box(), 'ArrowDown')
    expect(readDraft(editorIn(box())).parts).toEqual([])
  })

  it('undoes the first edit made after a session switch', async () => {
    const storage = memoryStorage()
    const view = render(<Composer {...props({ storage, sessionId: 's1' })} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    view.rerender(<Composer {...props({ storage, sessionId: 's2' })} />)
    typeText(box(), 'second session edit')
    await act(async () => {
      editorIn(box()).dispatchCommand(UNDO_COMMAND, undefined)
    })
    expect(readDraft(editorIn(box())).parts).toEqual([])
  })

  it('does not undo into another session', async () => {
    const storage = memoryStorage()
    const view = render(<Composer {...props({ storage, sessionId: 's1' })} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), 'from one')
    view.rerender(<Composer {...props({ storage, sessionId: 's2' })} />)
    await act(async () => {
      editorIn(box()).dispatchCommand(UNDO_COMMAND, undefined)
    })
    expect(readDraft(editorIn(box())).parts).toEqual([])
  })

  it('keeps the person\'s draft in storage across a session switch mid-walk', () => {
    const storage = memoryStorage()
    const view = render(<Composer {...props({ storage, sessionId: 's1', history: ['third'] })} />)
    typeText(box(), 'long draft')
    act(() => editorIn(box()).update(() => $getRoot().selectStart(), { discrete: true }))
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('third'))
    view.rerender(<Composer {...props({ storage, sessionId: 's2', history: ['third'] })} />)
    expect(loadDraft(storage, 's1')).toEqual(textDraft('long draft'))
    view.rerender(<Composer {...props({ storage, sessionId: 's1', history: ['third'] })} />)
    expect(readDraft(editorIn(box()))).toEqual(textDraft('long draft'))
  })

  it('keeps the person\'s draft in storage when the page hides mid-walk', () => {
    const storage = memoryStorage()
    render(<Composer {...props({ storage, history: ['third'] })} />)
    typeText(box(), 'long draft')
    act(() => editorIn(box()).update(() => $getRoot().selectStart(), { discrete: true }))
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('third'))
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    expect(loadDraft(storage, 's1')).toEqual(textDraft('long draft'))
  })

  it('drops a delivered draft out of the walk when its send resolves mid-walk', async () => {
    let finish: (sent: boolean) => void = () => undefined
    const onSubmit = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)))
    const storage = memoryStorage()
    render(<Composer {...props({ storage, history: ['third'], onSubmit })} />)
    typeText(box(), 'mine')
    pressKey(box(), 'Enter')
    act(() => editorIn(box()).update(() => $getRoot().selectStart(), { discrete: true }))
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('third'))
    await act(async () => finish(true))
    // The walk's stash is the prompt the send delivered: it must not come
    // back through the arrows or through storage.
    expect(readDraft(editorIn(box()))).toEqual(textDraft('third'))
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    expect(loadDraft(storage, 's1')).toEqual(emptyDraft)
    act(() => editorIn(box()).update(() => $getRoot().selectEnd(), { discrete: true }))
    pressKey(box(), 'ArrowDown')
    expect(readDraft(editorIn(box()))).toEqual(emptyDraft)
  })

  it('keeps a draft typed during the send in the walk', async () => {
    let finish: (sent: boolean) => void = () => undefined
    const onSubmit = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)))
    const storage = memoryStorage()
    render(<Composer {...props({ storage, history: ['third'], onSubmit })} />)
    typeText(box(), 'mine')
    pressKey(box(), 'Enter')
    typeText(box(), ' more')
    act(() => editorIn(box()).update(() => $getRoot().selectStart(), { discrete: true }))
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('third'))
    await act(async () => finish(true))
    expect(readDraft(editorIn(box()))).toEqual(textDraft('third'))
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    expect(loadDraft(storage, 's1')).toEqual(textDraft('mine more'))
    act(() => editorIn(box()).update(() => $getRoot().selectEnd(), { discrete: true }))
    pressKey(box(), 'ArrowDown')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('mine more'))
  })

  it('puts the stashed draft back when a recalled prompt is sent', async () => {
    const storage = memoryStorage()
    render(<Composer {...props({ storage, history: ['third'] })} />)
    typeText(box(), 'long draft')
    act(() => editorIn(box()).update(() => $getRoot().selectStart(), { discrete: true }))
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('third'))
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    // Sending the recalled entry delivered "third", not the person's own
    // draft: the draft comes back instead of being lost with the walk.
    expect(readDraft(editorIn(box()))).toEqual(textDraft('long draft'))
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    expect(loadDraft(storage, 's1')).toEqual(textDraft('long draft'))
  })

  it('leaves a modified arrow to the browser while walking', () => {
    render(<Composer {...props({ history: ['third', 'second'] })} />)
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('third'))
    pressKey(box(), 'ArrowUp', { shiftKey: true })
    expect(readDraft(editorIn(box()))).toEqual(textDraft('third'))
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('second'))
  })

  it('does not recall on a modified arrow at the start', () => {
    render(<Composer {...props({ history: ['third'] })} />)
    typeText(box(), 'mine')
    act(() => editorIn(box()).update(() => $getRoot().selectStart(), { discrete: true }))
    pressKey(box(), 'ArrowUp', { shiftKey: true })
    expect(readDraft(editorIn(box()))).toEqual(textDraft('mine'))
  })

  it('keeps walking on repeated arrow presses', () => {
    render(<Composer {...props({ history: ['third', 'second'] })} />)
    typeText(box(), 'mine')
    act(() => editorIn(box()).update(() => $getRoot().selectStart(), { discrete: true }))
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('third'))
    // The caret sits at the end of the recalled text; the walk still owns
    // the arrows.
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('second'))
    pressKey(box(), 'ArrowDown')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('third'))
    pressKey(box(), 'ArrowDown')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('mine'))
  })

  it('appends to a recalled prompt and starts the walk over from the edit', () => {
    render(<Composer {...props({ history: ['third', 'second'] })} />)
    pressKey(box(), 'ArrowUp')
    typeText(box(), ' again')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('third again'))
    // The edit ended the walk: Up at the end is a plain caret move.
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('third again'))
    // From the start the edited draft is the one stashed for the walk.
    act(() => editorIn(box()).update(() => $getRoot().selectStart(), { discrete: true }))
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('third'))
    act(() => editorIn(box()).update(() => $getRoot().selectEnd(), { discrete: true }))
    pressKey(box(), 'ArrowDown')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('third again'))
  })

  it('does not let undo bring back a sent prompt', async () => {
    render(<Composer {...props({ onSubmit: vi.fn(async () => true) })} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), 'sent')
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    await act(async () => {
      editorIn(box()).dispatchCommand(UNDO_COMMAND, undefined)
    })
    expect(readDraft(editorIn(box())).parts).toEqual([])
  })

  it('restores a stashed draft that carries a chip', () => {
    const mine = normalizeDraft([
      { kind: 'text', text: 'see ' },
      { kind: 'mention', path: 'a.go' },
    ])
    render(<Composer {...props({ history: ['third'] })} />)
    act(() => writeDraft(editorIn(box()), mine))
    act(() => editorIn(box()).update(() => $getRoot().selectStart(), { discrete: true }))
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('third'))
    act(() => editorIn(box()).update(() => $getRoot().selectEnd(), { discrete: true }))
    pressKey(box(), 'ArrowDown')
    expect(readDraft(editorIn(box()))).toEqual(mine)
  })

  it('recalls a multi-line prompt and a mention as plain text', () => {
    render(<Composer {...props({ history: ['first line\nsecond line', 'look at @a.go'] })} />)
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('first line\nsecond line'))
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('look at @a.go'))
    expect(box().querySelector('[data-chip]')).toBeNull()
  })

  const noteSource = {
    name: 'actions',
    title: 'Crush',
    trigger: '/' as const,
    fetch: async (query: string) =>
      ['note', 'export']
        .filter((id) => id.startsWith(query))
        .map((id) => ({ id, label: `/${id}`, detail: '', pick: { kind: 'action' as const, action: id as 'note' } })),
  }

  const parserSource = {
    name: 'files',
    title: 'Files',
    trigger: '@' as const,
    fetch: async (query: string) =>
      [
        {
          id: 'internal/parser.go',
          label: 'parser.go',
          detail: 'internal',
          pick: { kind: 'mention' as const, path: 'internal/parser.go' },
        },
      ].filter((item) => item.label.startsWith(query) || item.detail.startsWith(query)),
  }

  const twoFiles = {
    name: 'files',
    title: 'Files',
    trigger: '@' as const,
    fetch: async () => [
      {
        id: 'internal/parser.go',
        label: 'parser.go',
        detail: 'internal',
        pick: { kind: 'mention' as const, path: 'internal/parser.go' },
      },
      {
        id: 'internal/parse.ts',
        label: 'parse.ts',
        detail: 'internal',
        pick: { kind: 'mention' as const, path: 'internal/parse.ts' },
      },
    ],
  }

  async function openMenu(text: string) {
    await waitFor(() => expect(box()).toHaveAttribute('data-extras'))
    typeText(box(), text)
    return screen.findByRole('listbox', { name: 'Commands' })
  }

  it('opens the / menu, moves through it and picks with Enter without sending', async () => {
    const onPick = vi.fn()
    const onSubmit = vi.fn(async () => true)
    render(<Composer {...props({ sources: [noteSource], onPick, onSubmit })} />)
    const list = await openMenu('/')
    expect(within(list).getAllByRole('option').map((option) => option.textContent)).toEqual(['/note', '/export'])
    expect(box()).toHaveAttribute('aria-activedescendant', within(list).getAllByRole('option')[0].id)
    pressKey(box(), 'ArrowDown')
    await act(async () => undefined)
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(onPick).toHaveBeenCalledWith({ kind: 'action', action: 'export' }, expect.anything())
    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('closes the menu on Escape, keeps the focus and leaves the caret in place', async () => {
    render(<Composer {...props({ sources: [noteSource] })} />)
    box().focus()
    await openMenu('/n')
    pressKey(box(), 'Escape')
    await act(async () => undefined)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(box()).toHaveFocus()
    typeText(box(), 'x')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('/nx'))
  })

  it('closes the menu when nothing matches', async () => {
    render(<Composer {...props({ sources: [noteSource] })} />)
    await openMenu('/n')
    typeText(box(), 'zz')
    await act(async () => undefined)
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('lets a pick swap the typed trigger for a chip', async () => {
    render(
      <Composer
        {...props({
          sources: [noteSource],
          onPick: (_pick, editor) => editor.replace({ kind: 'command', id: 'note', label: '/note' }),
        })}
      />,
    )
    await openMenu('/no')
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(readDraft(editorIn(box())).parts[0]).toEqual({ kind: 'command', id: 'note', label: '/note' })
  })

  it('opens @ as a Files menu and leaves an inline / as text', async () => {
    render(<Composer {...props({ sources: [noteSource, parserSource] })} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras'))
    typeText(box(), 'see @pa')
    const files = await screen.findByRole('listbox', { name: 'Files' })
    expect(within(files).getByRole('option')).toHaveTextContent('parser.go')
    pressKey(box(), 'Escape')
    await act(async () => undefined)
    typeText(box(), ' and /no')
    await act(async () => undefined)
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('does not pick on Enter right after a composition ends', async () => {
    const onPick = vi.fn()
    render(<Composer {...props({ sources: [noteSource], onPick })} />)
    await openMenu('/')
    const clock = vi.spyOn(performance, 'now')
    try {
      clock.mockReturnValue(1000)
      fireEvent.compositionEnd(box())
      clock.mockReturnValue(1005)
      pressKey(box(), 'Enter')
      await act(async () => undefined)
      expect(onPick).not.toHaveBeenCalled()
    } finally {
      clock.mockRestore()
    }
  })

  it('keeps Tab from picking during the composition window, then picks', async () => {
    const onPick = vi.fn()
    render(<Composer {...props({ sources: [noteSource], onPick })} />)
    await openMenu('/')
    const clock = vi.spyOn(performance, 'now')
    try {
      clock.mockReturnValue(1000)
      fireEvent.compositionEnd(box())
      clock.mockReturnValue(1005)
      pressKey(box(), 'Tab')
      await act(async () => undefined)
      expect(onPick).not.toHaveBeenCalled()
      expect(screen.getByRole('listbox')).toBeVisible()
      clock.mockReturnValue(1020)
      pressKey(box(), 'Tab')
      await act(async () => undefined)
      expect(onPick).toHaveBeenCalledTimes(1)
    } finally {
      clock.mockRestore()
    }
  })

  it('moves the open menu with the arrows instead of walking history, then recalls once closed', async () => {
    render(<Composer {...props({ sources: [twoFiles], history: ['look at @pars', 'older prompt'] })} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras'))
    // The recalled prompt carries a live @ at the caret, so the menu opens
    // while the recall walk is still active: both handlers want the arrows.
    pressKey(box(), 'ArrowUp')
    const list = await screen.findByRole('listbox', { name: 'Files' })
    const options = within(list).getAllByRole('option')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('look at @pars'))
    expect(box()).toHaveAttribute('aria-activedescendant', options[0].id)
    pressKey(box(), 'ArrowDown')
    await act(async () => undefined)
    expect(box()).toHaveAttribute('aria-activedescendant', options[1].id)
    expect(readDraft(editorIn(box()))).toEqual(textDraft('look at @pars'))
    pressKey(box(), 'ArrowUp')
    await act(async () => undefined)
    expect(box()).toHaveAttribute('aria-activedescendant', options[0].id)
    expect(readDraft(editorIn(box()))).toEqual(textDraft('look at @pars'))
    pressKey(box(), 'Escape')
    await act(async () => undefined)
    expect(screen.queryByRole('listbox')).toBeNull()
    pressKey(box(), 'ArrowUp')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('older prompt'))
  })

  it('loads the extras once across typing and a streamed delta, and undo still works', async () => {
    // The extras chunk registers the menu's ArrowDown at critical priority;
    // the recall walk registers its own at high priority. After the chunk
    // has landed, any new critical registration is a second load.
    const storage = memoryStorage()
    const view = render(<Composer {...props({ storage, history: ['one'] })} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    const editor = editorIn(box())
    const registered = vi.spyOn(editor, 'registerCommand')
    const extrasRuns = () =>
      registered.mock.calls.filter(
        ([command, , priority]) => command === KEY_ARROW_DOWN_COMMAND && priority === COMMAND_PRIORITY_CRITICAL,
      ).length
    try {
      typeText(box(), 'typed before the delta')
      // A streamed reply re-renders with a new status and a new history
      // array; neither may rebuild the extras chunk.
      view.rerender(<Composer {...props({ storage, history: ['one'], status: 'running' })} />)
      view.rerender(<Composer {...props({ storage, history: ['newest', 'one'], status: 'idle' })} />)
      await act(async () => undefined)
      expect(extrasRuns()).toBe(0)
      // A re-registered history would make the typed edit the baseline and
      // undo it to nothing.
      await act(async () => {
        editor.dispatchCommand(UNDO_COMMAND, undefined)
      })
      expect(readDraft(editor).parts).toEqual([])
    } finally {
      registered.mockRestore()
    }
  })

  it('announces the open menu politely once and not on a refined query', async () => {
    render(<Composer {...props({ sources: [noteSource] })} />)
    await openMenu('/')
    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent('Commands menu open')
    typeText(box(), 'n')
    await act(async () => undefined)
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByRole('status')).toHaveTextContent('Commands menu open')
  })
})
