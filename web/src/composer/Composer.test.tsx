import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { $getRoot, $getSelection, $isRangeSelection, UNDO_COMMAND } from 'lexical'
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
})
