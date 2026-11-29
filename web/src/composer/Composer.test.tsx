import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isTextNode,
  COMMAND_PRIORITY_CRITICAL,
  KEY_ARROW_DOWN_COMMAND,
  PASTE_COMMAND,
  UNDO_COMMAND,
} from 'lexical'
import { StrictMode } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { memoryStorage } from '../app/storage'
import { createToasts, ToastContext } from '../app/toasts'
import { emptyDraft, normalizeDraft, textDraft } from './draft'
import { extrasMarker } from './editor/extras'
import { readDraft, writeDraft } from './editor/editor'
import { loadDraft, saveDraft } from './drafts'
import Composer, { type ComposerProps } from './Composer'
import styles from './Composer.module.css'
import type { MenuItem } from './triggers/types'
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

// objectUrls stubs the blob URL functions jsdom lacks, so a test can watch
// one URL per thumbnail be created and revoked. Each stub is removed
// afterwards, putting the environment back the way it was.
function objectUrls() {
  const created: string[] = []
  let next = 0
  const create = vi.fn(() => {
    next += 1
    const url = `blob:crush-${next}`
    created.push(url)
    return url
  })
  const revoke = vi.fn()
  const previous = {
    create: Object.getOwnPropertyDescriptor(URL, 'createObjectURL'),
    revoke: Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL'),
  }
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke })
  return {
    created,
    create,
    revoke,
    restore() {
      if (previous.create === undefined) {
        Reflect.deleteProperty(URL, 'createObjectURL')
      } else {
        Object.defineProperty(URL, 'createObjectURL', previous.create)
      }
      if (previous.revoke === undefined) {
        Reflect.deleteProperty(URL, 'revokeObjectURL')
      } else {
        Object.defineProperty(URL, 'revokeObjectURL', previous.revoke)
      }
    },
  }
}

// fakeClipboard builds a ClipboardEvent the plain-text binding can read:
// Lexical matches the event by its constructor's name, and jsdom has no
// ClipboardEvent to construct.
function fakeClipboard(data: Record<string, string>, files: File[] = []) {
  const original = (globalThis as { ClipboardEvent?: unknown }).ClipboardEvent
  const FakeClipboardEvent = class ClipboardEvent {
    readonly clipboardData: { files: File[]; getData(type: string): string }

    constructor() {
      this.clipboardData = { files, getData: (type: string) => data[type] ?? '' }
    }

    preventDefault() {}
  }
  ;(globalThis as { ClipboardEvent?: unknown }).ClipboardEvent = FakeClipboardEvent
  return {
    event: new FakeClipboardEvent() as unknown as ClipboardEvent,
    restore() {
      if (original === undefined) {
        delete (globalThis as { ClipboardEvent?: unknown }).ClipboardEvent
      } else {
        ;(globalThis as { ClipboardEvent?: unknown }).ClipboardEvent = original
      }
    },
  }
}

// scrollsIntoView stubs the layout method jsdom lacks, so a test can name
// the element the menu scrolled to. It is removed afterwards.
function scrollsIntoView() {
  const scrolled: Element[] = []
  const previous = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value(this: Element) {
      scrolled.push(this)
    },
  })
  return {
    scrolled,
    restore() {
      if (previous === undefined) {
        Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
      } else {
        Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', previous)
      }
    },
  }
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

  it('carries in-flight text when the created session opens after the success', async () => {
    let finish: (sent: boolean) => void = () => undefined
    const onSubmit = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)))
    const storage = memoryStorage()
    const opened = (id: string) => id === 's9'
    const view = render(<Composer {...props({ storage, sessionId: null, onSubmit, wasOpenedByMe: opened })} />)
    typeText(box(), 'A')
    pressKey(box(), 'Enter')
    typeText(box(), ' B')
    await act(async () => finish(true))
    // The switch has not rendered yet: the ~new editor still holds it all.
    expect(readDraft(editorIn(box()))).toEqual(textDraft('A B'))
    view.rerender(<Composer {...props({ storage, sessionId: 's9', onSubmit, wasOpenedByMe: opened })} />)
    expect(readDraft(editorIn(box()))).toEqual(textDraft(' B'))
    expect(loadDraft(storage, null)).toEqual(emptyDraft)
    expect(loadDraft(storage, 's9')).toEqual(textDraft(' B'))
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

  // The browser keeps the ! as the draft's first character, so the mode is
  // shown rather than entered: the card's border, a badge, a Run button and
  // the shell's own hint. Enter on a lone ! sends nothing, because an empty
  // command is not a command.
  it('shows shell mode for a ! draft and runs it with Enter', async () => {
    const onSubmit = vi.fn(async () => true)
    render(<Composer {...props({ onSubmit })} />)
    typeText(box(), '!')
    expect(screen.getByText('Shell')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Run' })).toBeDisabled()
    expect(screen.getByText('Enter runs the command in the working directory')).toBeInTheDocument()
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(onSubmit).not.toHaveBeenCalled()
    typeText(box(), 'go test ./...')
    expect(screen.getByRole('button', { name: 'Run' })).toBeEnabled()
    pressKey(box(), 'Enter')
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit).toHaveBeenCalledWith({ draft: textDraft('!go test ./...'), files: [] })
  })

  // Deleting the ! leaves shell mode the way it entered, as the TUI's bang
  // mode does: the rest of the draft is a prompt again.
  it('leaves shell mode when the leading ! goes', () => {
    render(<Composer {...props()} />)
    typeText(box(), '!ls')
    expect(screen.getByRole('button', { name: 'Run' })).toBeEnabled()
    act(() => writeDraft(editorIn(box()), textDraft('ls')))
    expect(screen.queryByText('Shell')).toBeNull()
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
    expect(screen.getByText('Enter to send, Shift+Enter for a new line')).toBeInTheDocument()
  })

  // A shell command does not wait for a turn to settle (the TUI's bang mode
  // runs beside the agent) and it is never queued as a prompt: the button
  // says Run, not Queue.
  it('runs a ! command while the session works instead of queueing it', async () => {
    const onSubmit = vi.fn(async () => true)
    render(<Composer {...props({ status: 'running', onSubmit })} />)
    typeText(box(), '!ls')
    expect(screen.getByRole('button', { name: 'Run' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Queue' })).toBeNull()
    pressKey(box(), 'Enter')
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
  })

  it('shows no shell mode for a draft that does not start with !', () => {
    render(<Composer {...props()} />)
    typeText(box(), 'run !ls')
    expect(screen.queryByText('Shell')).toBeNull()
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
  })

  // M7: an Enter that belongs to an IME composition never runs the
  // command, the same guard the prompt send and the menu carry.
  it('does not run a ! command on an IME Enter', async () => {
    const onSubmit = vi.fn(async () => true)
    render(<Composer {...props({ onSubmit })} />)
    typeText(box(), '!ls')
    pressKey(box(), 'Enter', { isComposing: true })
    pressKey(box(), 'Enter', { keyCode: 229 })
    await act(async () => undefined)
    expect(onSubmit).not.toHaveBeenCalled()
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

  async function openMenu(text: string, name: 'Commands' | 'Files' = 'Commands') {
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), text)
    const list = await screen.findByRole('listbox', { name })
    await within(list).findAllByRole('option')
    return list
  }

  // A / is a command only at the start of the draft, and a ! draft starts
  // with the !: the command menu stays shut, the text stays the command.
  it('does not open the slash menu in a ! draft', async () => {
    render(<Composer {...props({ sources: [noteSource] })} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '!/')
    await act(async () => undefined)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(readDraft(editorIn(box()))).toEqual(textDraft('!/'))
  })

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

  // The listbox is in the tab order for Axe's scrollable-region-focusable
  // rule, and a Tab that lands on it hands the focus straight back to the
  // editor, where the menu keys live. The caret does not move.
  it('hands a tabbed-in focus back to the editor', async () => {
    render(<Composer {...props({ sources: [noteSource] })} />)
    const list = await openMenu('/')
    act(() => list.focus())
    expect(box()).toHaveFocus()
    expect(list).toBeInTheDocument()
    pressKey(box(), 'ArrowDown')
    await act(async () => undefined)
    expect(within(list).getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true')
  })

  // The keyboard path stays the editor's arrows, and the menu follows the
  // active row; the listbox is also a tab stop, so a scrollable list is not
  // unreachable by a keyboard (and Axe's scrollable-region-focusable rule
  // has nothing to flag).
  it('follows the active row and keeps the listbox focusable', async () => {
    const view = scrollsIntoView()
    try {
      render(<Composer {...props({ sources: [noteSource] })} />)
      const list = await openMenu('/')
      expect(list).toHaveAttribute('tabindex', '0')
      const options = within(list).getAllByRole('option')
      expect(view.scrolled.at(-1)).toBe(options[0])
      pressKey(box(), 'ArrowDown')
      await act(async () => undefined)
      expect(options[1]).toHaveAttribute('aria-selected', 'true')
      expect(view.scrolled.at(-1)).toBe(options[1])
    } finally {
      view.restore()
    }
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
    const files = await openMenu('see @pa', 'Files')
    expect(within(files).getByRole('option', { name: 'parser.go, internal' })).toBeVisible()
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

  it('walks past recalled prompts that end in @file or start with /token', async () => {
    render(
      <Composer
        {...props({ sources: [noteSource, parserSource], history: ['fix @pars', '/compact', 'older prompt'] })}
      />,
    )
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    pressKey(box(), 'ArrowUp')
    await act(async () => undefined)
    expect(readDraft(editorIn(box()))).toEqual(textDraft('fix @pars'))
    expect(screen.queryByRole('listbox')).toBeNull()
    pressKey(box(), 'ArrowUp')
    await act(async () => undefined)
    expect(readDraft(editorIn(box()))).toEqual(textDraft('/compact'))
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('still moves a menu the user opened with the arrows', async () => {
    render(<Composer {...props({ sources: [twoFiles], history: ['older prompt'] })} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), 'see @pa')
    const list = await screen.findByRole('listbox', { name: 'Files' })
    const options = await within(list).findAllByRole('option')
    expect(box()).toHaveAttribute('aria-activedescendant', options[0].id)
    pressKey(box(), 'ArrowDown')
    await act(async () => undefined)
    expect(box()).toHaveAttribute('aria-activedescendant', options[1].id)
    expect(readDraft(editorIn(box()))).toEqual(textDraft('see @pa'))
    pressKey(box(), 'ArrowUp')
    await act(async () => undefined)
    expect(box()).toHaveAttribute('aria-activedescendant', options[0].id)
    expect(readDraft(editorIn(box()))).toEqual(textDraft('see @pa'))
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

  it('names a rendered option from the settled menu', async () => {
    render(<Composer {...props({ sources: [noteSource] })} />)
    const list = await openMenu('/n')
    const id = box().getAttribute('aria-activedescendant')
    expect(id).toBeTruthy()
    const option = document.getElementById(id as string)
    expect(option).not.toBeNull()
    expect(option).toHaveAttribute('role', 'option')
    expect(list).toContainElement(option)
    expect(box()).toHaveAttribute('aria-controls', list.id)
  })

  it('keeps the menu shut after Escape while the caret or query moves inside the token', async () => {
    render(<Composer {...props({ sources: [noteSource, parserSource] })} />)
    await openMenu('/n')
    pressKey(box(), 'Escape')
    await act(async () => undefined)
    expect(screen.queryByRole('listbox')).toBeNull()
    pressKey(box(), 'ArrowLeft')
    await act(async () => undefined)
    expect(screen.queryByRole('listbox')).toBeNull()
    // jsdom does not move a caret for a plain arrow: put it inside the token
    // the way an arrow would, and the dismissed start still fences it off.
    act(() =>
      editorIn(box()).update(
        () => {
          const paragraph = $getRoot().getFirstChild()
          const node = $isElementNode(paragraph) ? paragraph.getFirstChild() : null
          if ($isTextNode(node)) {
            node.select(1, 1)
          }
        },
        { discrete: true },
      ),
    )
    expect(screen.queryByRole('listbox')).toBeNull()
    typeText(box(), 'o')
    await act(async () => undefined)
    expect(screen.queryByRole('listbox')).toBeNull()
    // A blank ends the token and clears the dismissal: the @ after it is a
    // new trigger, with its own start, and opens.
    typeText(box(), ' @pa')
    const files = await screen.findByRole('listbox', { name: 'Files' })
    expect(within(files).getByRole('option', { name: 'parser.go, internal' })).toBeVisible()
  })

  it('does not refetch a token an empty menu dismissed', async () => {
    const fetches: string[] = []
    const emptySource = {
      name: 'commands',
      title: 'Commands',
      trigger: '/' as const,
      fetch: async (query: string) => {
        fetches.push(query)
        return []
      },
    }
    render(<Composer {...props({ sources: [emptySource] })} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/zz')
    await waitFor(() => expect(fetches).toEqual(['zz']))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.queryByRole('listbox')).toBeNull()
    // A caret move inside the token is the same dismissed hit: it must not
    // start another request.
    act(() =>
      editorIn(box()).update(
        () => {
          const paragraph = $getRoot().getFirstChild()
          const node = $isElementNode(paragraph) ? paragraph.getFirstChild() : null
          if ($isTextNode(node)) {
            node.select(2, 2)
          }
        },
        { discrete: true },
      ),
    )
    await act(async () => undefined)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(fetches).toEqual(['zz'])
  })

  it('turns a synchronously throwing source into a failed group and still sends after the close', async () => {
    const onSubmit = vi.fn(async () => true)
    let settle: (items: MenuItem[]) => void = () => undefined
    const good = new Promise<MenuItem[]>((resolve) => {
      settle = resolve
    })
    const badSource = {
      name: 'bad',
      title: 'Bad',
      trigger: '/' as const,
      fetch: (): Promise<MenuItem[]> => {
        throw new Error('boom')
      },
    }
    const goodSource = {
      name: 'good',
      title: 'Good',
      trigger: '/' as const,
      fetch: () => good,
    }
    render(<Composer {...props({ sources: [badSource, goodSource], onSubmit })} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/')
    // The menu paints its loading row while the good source is pending; the
    // synchronous throw became a failed group instead of escaping.
    expect(await screen.findByRole('listbox', { name: 'Commands' })).toBeVisible()
    await act(async () => settle([]))
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(onSubmit).toHaveBeenCalledWith({ draft: textDraft('/'), files: [] })
  })

  it('aborts the previous request when the query refines and when the menu closes', async () => {
    const signals: AbortSignal[] = []
    const slow = {
      name: 'slow',
      title: 'Slow',
      trigger: '/' as const,
      fetch: (_query: string, signal: AbortSignal) => {
        signals.push(signal)
        return new Promise<MenuItem[]>(() => undefined)
      },
    }
    render(<Composer {...props({ sources: [slow] })} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/')
    await waitFor(() => expect(signals).toHaveLength(1))
    expect(signals[0].aborted).toBe(false)
    typeText(box(), 'a')
    await waitFor(() => expect(signals).toHaveLength(2))
    expect(signals[0].aborted).toBe(true)
    expect(signals[1].aborted).toBe(false)
    pressKey(box(), 'Escape')
    await act(async () => undefined)
    expect(signals[1].aborted).toBe(true)
  })

  it('aborts the open request when the composer unmounts', async () => {
    const signals: AbortSignal[] = []
    const slow = {
      name: 'slow',
      title: 'Slow',
      trigger: '/' as const,
      fetch: (_query: string, signal: AbortSignal) => {
        signals.push(signal)
        return new Promise<MenuItem[]>(() => undefined)
      },
    }
    const view = render(
      <StrictMode>
        <Composer {...props({ sources: [slow] })} />
      </StrictMode>,
    )
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/')
    await waitFor(() => expect(signals).toHaveLength(1))
    view.unmount()
    expect(signals[0].aborted).toBe(true)
  })

  it('never points aria-activedescendant at a pending option', async () => {
    let calls = 0
    const source = {
      name: 'files',
      title: 'Files',
      trigger: '@' as const,
      fetch: async (): Promise<MenuItem[]> => {
        calls += 1
        if (calls === 1) {
          return [
            { id: 'a', label: 'a.go', detail: '', pick: { kind: 'mention' as const, path: 'a.go' } },
            { id: 'b', label: 'b.go', detail: '', pick: { kind: 'mention' as const, path: 'b.go' } },
          ]
        }
        return new Promise<MenuItem[]>(() => undefined)
      },
    }
    render(<Composer {...props({ sources: [source] })} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '@pa')
    const list = await screen.findByRole('listbox', { name: 'Files' })
    await within(list).findAllByRole('option')
    expect(box()).toHaveAttribute('aria-activedescendant')
    typeText(box(), 'r')
    await act(async () => undefined)
    expect(within(list).getAllByRole('option')).toHaveLength(2)
    expect(box()).not.toHaveAttribute('aria-activedescendant')
    expect(within(list).queryAllByRole('option', { selected: true })).toHaveLength(0)
  })

  it('does not open a menu from the draft a session switch writes', async () => {
    const fetches: string[] = []
    const source = {
      name: 'files',
      title: 'Files',
      trigger: '@' as const,
      fetch: async (query: string) => {
        fetches.push(query)
        return [
          {
            id: 'internal/parser.go',
            label: 'parser.go',
            detail: 'internal',
            pick: { kind: 'mention' as const, path: 'internal/parser.go' },
          },
        ]
      },
    }
    const storage = memoryStorage()
    saveDraft(storage, 's2', textDraft('look at @pars'))
    const view = render(<Composer {...props({ storage, sessionId: 's1', sources: [source] })} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    view.rerender(<Composer {...props({ storage, sessionId: 's2', sources: [source] })} />)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(readDraft(editorIn(box()))).toEqual(textDraft('look at @pars'))
    expect(fetches).toEqual([])
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('retries a failed group on a new query, but not on a selection update', async () => {
    const fetches: string[] = []
    let calls = 0
    const source = {
      name: 'files',
      title: 'Files',
      trigger: '@' as const,
      fetch: async (query: string) => {
        calls += 1
        fetches.push(query)
        if (calls === 1) {
          throw new Error('down')
        }
        return [
          {
            id: 'internal/parser.go',
            label: 'parser.go',
            detail: 'internal',
            pick: { kind: 'mention' as const, path: 'internal/parser.go' },
          },
        ]
      },
    }
    render(<Composer {...props({ sources: [source] })} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '@pa')
    await waitFor(() => expect(fetches).toEqual(['pa']))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.queryByRole('listbox')).toBeNull()
    // A caret move is a selection update, not an edit: the failed query
    // stays quiet even though the caret-derived query got shorter.
    act(() =>
      editorIn(box()).update(
        () => {
          const paragraph = $getRoot().getFirstChild()
          const node = $isElementNode(paragraph) ? paragraph.getFirstChild() : null
          if ($isTextNode(node)) {
            node.select(2, 2)
          }
        },
        { discrete: true },
      ),
    )
    await act(async () => undefined)
    expect(fetches).toEqual(['pa'])
    expect(screen.queryByRole('listbox')).toBeNull()
    // One more character is an edit with a new query, so the group is
    // asked again.
    typeText(box(), 'r')
    const list = await screen.findByRole('listbox', { name: 'Files' })
    expect(within(list).getByRole('option', { name: 'parser.go, internal' })).toBeVisible()
    expect(fetches).toEqual(['pa', 'pr'])
  })

  it('reopens an empty menu only for a shorter query', async () => {
    const fetches: string[] = []
    const source = {
      name: 'commands',
      title: 'Commands',
      trigger: '/' as const,
      fetch: async (query: string) => {
        fetches.push(query)
        return query === 'z'
          ? [{ id: 'zoom', label: '/zoom', detail: '', pick: { kind: 'action' as const, action: 'note' as const } }]
          : []
      },
    }
    render(<Composer {...props({ sources: [source] })} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/zz')
    await waitFor(() => expect(fetches).toEqual(['zz']))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.queryByRole('listbox')).toBeNull()
    // Typing more starts with the empty query: still dismissed.
    typeText(box(), 'z')
    await act(async () => undefined)
    expect(readDraft(editorIn(box()))).toEqual(textDraft('/zzz'))
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(fetches).toEqual(['zz'])
    // jsdom has no Backspace default action: delete the last character the
    // way a backspace does, through the selection.
    const backspace = () =>
      act(() =>
        editorIn(box()).update(
          () => {
            const paragraph = $getRoot().getFirstChild()
            const node = $isElementNode(paragraph) ? paragraph.getFirstChild() : null
            if ($isTextNode(node)) {
              const size = node.getTextContentSize()
              node.select(size - 1, size)
              const selection = $getSelection()
              if ($isRangeSelection(selection)) {
                selection.removeText()
              }
            }
          },
          { discrete: true },
        ),
      )
    backspace()
    await act(async () => undefined)
    expect(readDraft(editorIn(box()))).toEqual(textDraft('/zz'))
    expect(fetches).toEqual(['zz'])
    // '/z' no longer starts with the query that came back empty.
    backspace()
    await act(async () => undefined)
    expect(readDraft(editorIn(box()))).toEqual(textDraft('/z'))
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    expect(within(list).getByRole('option', { name: '/zoom' })).toBeVisible()
    expect(fetches).toEqual(['zz', 'z'])
  })

  it.each(['❤️@pa', '1️⃣@pa'])('opens the Files menu after an emoji presentation mark (%s)', async (text) => {
    render(<Composer {...props({ sources: [parserSource] })} />)
    const files = await openMenu(text, 'Files')
    expect(within(files).getByRole('option', { name: 'parser.go, internal' })).toBeVisible()
  })

  it('searches again after a bare trigger came back empty', async () => {
    const fetches: string[] = []
    const source = {
      name: 'commands',
      title: 'Commands',
      trigger: '/' as const,
      fetch: async (query: string) => {
        fetches.push(query)
        return query === 'co'
          ? [
              {
                id: 'command:compile',
                label: '/compile',
                detail: '',
                pick: { kind: 'action' as const, action: 'note' as const },
              },
            ]
          : []
      },
    }
    render(<Composer {...props({ sources: [source] })} />)
    await waitFor(() => expect(box()).toHaveAttribute('data-extras', extrasMarker))
    typeText(box(), '/')
    await waitFor(() => expect(fetches).toEqual(['']))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.queryByRole('listbox')).toBeNull()
    // The empty answer latched nothing: the next character is a new search,
    // not an extension of the empty one.
    typeText(box(), 'co')
    const list = await screen.findByRole('listbox', { name: 'Commands' })
    expect(within(list).getByRole('option', { name: '/compile' })).toBeVisible()
    expect(fetches).toEqual(['', 'co'])
  })

  it('tells a pick whether its trigger was still there', async () => {
    let replaced: boolean | null = null
    render(
      <Composer
        {...props({
          sources: [noteSource],
          onPick: (_pick, editor) => {
            act(() => writeDraft(editorIn(box()), textDraft('gone')))
            replaced = editor.replace({ kind: 'command', id: 'note', label: '/note' })
          },
        })}
      />,
    )
    await openMenu('/no')
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(replaced).toBe(false)
    expect(readDraft(editorIn(box()))).toEqual(textDraft('gone'))
  })

  it('keeps the picked token shut after a run pick', async () => {
    const always = {
      name: 'actions',
      title: 'Crush',
      trigger: '/' as const,
      fetch: async () => [
        { id: 'note', label: '/note', detail: '', pick: { kind: 'action' as const, action: 'note' as const } },
      ],
    }
    const onPick = vi.fn()
    render(<Composer {...props({ sources: [always], onPick })} />)
    await openMenu('/no')
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('listbox')).toBeNull()
    // A caret move or more typing inside the token must not reopen the menu
    // on text that was already picked; an update would before the latch.
    typeText(box(), 'x')
    await act(async () => undefined)
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('ignores a run pick while a run of the session is pending', async () => {
    const onPick = vi.fn()
    render(
      <Composer {...props({ sources: [noteSource], onPick, runPending: true, isRunPending: () => true })} />,
    )
    await openMenu('/no')
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(onPick).not.toHaveBeenCalled()
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('refuses a send while a run of the session is pending', async () => {
    const onSubmit = vi.fn(async () => true)
    render(<Composer {...props({ onSubmit, runPending: true, isRunPending: () => true })} />)
    typeText(box(), 'wait for it')
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    expect(screen.getByRole('form', { name: 'Composer' })).toHaveAttribute('aria-busy', 'true')
  })

  it('reads the run guard on a pick, not the last render', async () => {
    let pending = false
    const onPick = vi.fn()
    render(<Composer {...props({ sources: [noteSource], onPick, isRunPending: () => pending })} />)
    await openMenu('/no')
    // No render follows: only the container's answer changed.
    pending = true
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(onPick).not.toHaveBeenCalled()
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('reads the run guard on every key, not the last render', async () => {
    let pending = false
    const onSubmit = vi.fn(async () => true)
    render(<Composer {...props({ onSubmit, isRunPending: () => pending })} />)
    typeText(box(), 'wait for it')
    // No render follows: only the container's answer changed.
    pending = true
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  // A bare /goal asks for the status, or resumes a paused goal; either way
  // it sends no prompt text, and the gateway route takes an empty argument.
  it('can send a lone goal chip, which asks for the status or resumes', async () => {
    const storage = memoryStorage({ 'crush.drafts': JSON.stringify({ s1: [{ kind: 'command', id: 'goal', label: '/goal' }] }) })
    render(<Composer {...props({ storage })} />)
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
  })

  it('attaches from the picker, shows the rail and removes a file', async () => {
    render(<Composer {...props()} />)
    const shot = new File(['png'], 'shot.png', { type: 'image/png' })
    await userEvent.upload(screen.getByLabelText('Attach files'), shot)
    const rail = screen.getByRole('list', { name: 'Attachments' })
    expect(rail).toHaveTextContent('shot.png')
    expect(rail).toHaveTextContent('3 B')
    await userEvent.click(screen.getByRole('button', { name: 'Remove shot.png' }))
    expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull()
  })

  it('gives files with the same name distinct Remove labels', async () => {
    render(<Composer {...props()} />)
    await userEvent.upload(screen.getByLabelText('Attach files'), [
      new File(['one'], 'image.png', { type: 'image/png', lastModified: 1 }),
      new File(['two'], 'image.png', { type: 'image/png', lastModified: 2 }),
    ])
    expect(screen.getByRole('button', { name: 'Remove image.png' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Remove image.png (2)' }))
    expect(screen.getAllByRole('button', { name: /^Remove image\.png/ })).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Remove image.png' })).toBeInTheDocument()
  })

  it('sends the attached files with the draft and clears them once sent', async () => {
    const onSubmit = vi.fn(async () => true)
    render(<Composer {...props({ onSubmit })} />)
    const notes = new File(['x'], 'notes.txt', { type: 'text/plain' })
    await userEvent.upload(screen.getByLabelText('Attach files'), notes)
    typeText(box(), 'read this')
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(onSubmit).toHaveBeenCalledWith({ draft: textDraft('read this'), files: [notes] })
    expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull()
  })

  it('keeps the attached files and the draft when the send fails', async () => {
    render(<Composer {...props({ onSubmit: vi.fn(async () => false) })} />)
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['x'], 'keep.txt'))
    typeText(box(), 'keep me')
    pressKey(box(), 'Enter')
    await act(async () => undefined)
    expect(screen.getByRole('list', { name: 'Attachments' })).toHaveTextContent('keep.txt')
    expect(readDraft(editorIn(box()))).toEqual(textDraft('keep me'))
  })

  it('keeps a file added while the send is in flight after the sent ones clear', async () => {
    let finish: (sent: boolean) => void = () => undefined
    const onSubmit = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)))
    render(<Composer {...props({ onSubmit })} />)
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['a'], 'sent.txt'))
    typeText(box(), 'ship it')
    pressKey(box(), 'Enter')
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['b'], 'later.txt'))
    await act(async () => finish(true))
    const rail = screen.getByRole('list', { name: 'Attachments' })
    expect(rail).toHaveTextContent('later.txt')
    expect(rail).not.toHaveTextContent('sent.txt')
  })

  it('does not carry files into the next session', async () => {
    const storage = memoryStorage()
    const view = render(<Composer {...props({ storage, sessionId: 's1' })} />)
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['a'], 'one.txt'))
    expect(screen.getByRole('list', { name: 'Attachments' })).toHaveTextContent('one.txt')
    view.rerender(<Composer {...props({ storage, sessionId: 's2' })} />)
    expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull()
  })

  it('carries a file added in flight into the session a first send opened', async () => {
    let finish: (sent: boolean) => void = () => undefined
    const onSubmit = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)))
    const storage = memoryStorage()
    const view = render(<Composer {...props({ storage, sessionId: null, onSubmit })} />)
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['a'], 'sent.txt'))
    typeText(box(), 'start here')
    pressKey(box(), 'Enter')
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['b'], 'later.txt'))
    await act(async () => finish(true))
    view.rerender(
      <Composer {...props({ storage, sessionId: 's9', wasOpenedByMe: (id) => id === 's9', onSubmit })} />,
    )
    const rail = screen.getByRole('list', { name: 'Attachments' })
    expect(rail).toHaveTextContent('later.txt')
    expect(rail).not.toHaveTextContent('sent.txt')
  })

  it('clears the rail when the session shown is not the one a first send opened', async () => {
    const storage = memoryStorage()
    const view = render(<Composer {...props({ storage, sessionId: null })} />)
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['a'], 'one.txt'))
    view.rerender(<Composer {...props({ storage, sessionId: 's2', wasOpenedByMe: (id) => id === 's9' })} />)
    expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull()
  })

  it('attaches a dropped file and a pasted one', () => {
    render(<Composer {...props()} />)
    const dropped = new File(['a'], 'dropped.go')
    fireEvent.drop(screen.getByRole('form', { name: 'Composer' }), {
      dataTransfer: { files: [dropped], types: ['Files'] },
    })
    const pasted = new File(['b'], 'pasted.png', { type: 'image/png' })
    act(() => {
      editorIn(box()).dispatchCommand(PASTE_COMMAND, {
        clipboardData: { files: [pasted], getData: () => '', types: ['Files'] },
        preventDefault: () => undefined,
      } as unknown as ClipboardEvent)
    })
    const rail = screen.getByRole('list', { name: 'Attachments' })
    expect(rail).toHaveTextContent('dropped.go')
    expect(rail).toHaveTextContent('pasted.png')
  })

  it('leaves a text paste to the plain-text handler', async () => {
    render(<Composer {...props()} />)
    const clipboard = fakeClipboard({ 'text/plain': 'plain words' })
    try {
      expect(editorIn(box()).dispatchCommand(PASTE_COMMAND, clipboard.event)).toBe(true)
    } finally {
      clipboard.restore()
    }
    await act(async () => undefined)
    expect(readDraft(editorIn(box()))).toEqual(textDraft('plain words'))
    expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull()
  })

  it('pastes the text when a clipboard carries text beside a file', async () => {
    render(<Composer {...props()} />)
    const clipboard = fakeClipboard({ 'text/plain': 'a\tb' }, [new File(['png'], 'shot.png', { type: 'image/png' })])
    try {
      expect(editorIn(box()).dispatchCommand(PASTE_COMMAND, clipboard.event)).toBe(true)
    } finally {
      clipboard.restore()
    }
    await act(async () => undefined)
    expect(readDraft(editorIn(box()))).toEqual(textDraft('a\tb'))
    expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull()
  })

  it('attaches a paste that carries only files', async () => {
    render(<Composer {...props()} />)
    const clipboard = fakeClipboard({}, [new File(['png'], 'only.png', { type: 'image/png' })])
    try {
      expect(editorIn(box()).dispatchCommand(PASTE_COMMAND, clipboard.event)).toBe(true)
    } finally {
      clipboard.restore()
    }
    await act(async () => undefined)
    expect(screen.getByRole('list', { name: 'Attachments' })).toHaveTextContent('only.png')
    expect(readDraft(editorIn(box()))).toEqual(emptyDraft)
  })

  it('attaches the files when the paste text is only their names', async () => {
    render(<Composer {...props()} />)
    const shot = new File(['png'], 'shot.png', { type: 'image/png' })
    const notes = new File(['txt'], 'notes.txt', { type: 'text/plain' })
    const clipboard = fakeClipboard({ 'text/plain': 'shot.png\nnotes.txt\n' }, [shot, notes])
    try {
      expect(editorIn(box()).dispatchCommand(PASTE_COMMAND, clipboard.event)).toBe(true)
    } finally {
      clipboard.restore()
    }
    await act(async () => undefined)
    const rail = screen.getByRole('list', { name: 'Attachments' })
    expect(rail).toHaveTextContent('shot.png')
    expect(rail).toHaveTextContent('notes.txt')
    expect(readDraft(editorIn(box()))).toEqual(emptyDraft)
  })

  it('pastes rich HTML as plain text and attaches nothing', async () => {
    render(<Composer {...props()} />)
    const clipboard = fakeClipboard({
      'text/html': '<b>bold</b><img src=x onerror=alert(1)>',
      'text/plain': 'plain',
    })
    try {
      expect(editorIn(box()).dispatchCommand(PASTE_COMMAND, clipboard.event)).toBe(true)
    } finally {
      clipboard.restore()
    }
    await act(async () => undefined)
    expect(readDraft(editorIn(box()))).toEqual(textDraft('plain'))
    expect(box().querySelector('b, img')).toBeNull()
    expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull()
  })

  it('says which file it refused', async () => {
    const toasts = createToasts()
    render(
      <ToastContext.Provider value={toasts}>
        <Composer {...props()} />
      </ToastContext.Provider>,
    )
    const huge = new File([new Uint8Array(6 * 1024 * 1024)], 'huge.bin')
    await userEvent.upload(screen.getByLabelText('Attach files'), huge)
    expect(toasts.get()[0]).toMatchObject({ tone: 'info', text: 'huge.bin is over the 5 MB file limit.' })
    expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull()
  })

  it('says which file would take the attachments over the total', async () => {
    const toasts = createToasts()
    render(
      <ToastContext.Provider value={toasts}>
        <Composer {...props()} />
      </ToastContext.Provider>,
    )
    const parts = Array.from({ length: 6 }, (_, i) => new File([new Uint8Array(5 * 1024 * 1024)], `part-${i}.bin`))
    await userEvent.upload(screen.getByLabelText('Attach files'), parts)
    await userEvent.upload(
      screen.getByLabelText('Attach files'),
      new File([new Uint8Array(Math.ceil(1.5 * 1024 * 1024))], 'extra.bin'),
    )
    expect(toasts.get()[0]).toMatchObject({ tone: 'info', text: 'extra.bin would take the attachments over 31 MB.' })
    expect(screen.getByRole('list', { name: 'Attachments' })).not.toHaveTextContent('extra.bin')
  })

  it('still attaches files while a run is pending, since only the send is guarded', async () => {
    render(<Composer {...props({ runPending: true })} />)
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['x'], 'during.txt'))
    expect(screen.getByRole('list', { name: 'Attachments' })).toHaveTextContent('during.txt')
  })

  it('counts dragenter and dragleave so a child crossing keeps the highlight', () => {
    render(<Composer {...props()} />)
    const form = screen.getByRole('form', { name: 'Composer' })
    const card = form.firstElementChild as HTMLElement
    const drag = { dataTransfer: { files: [], types: ['Files'] } }
    // Entering the form, then the card inside it, is two enters; leaving
    // the card for the editor is only one of the two leaves.
    fireEvent.dragEnter(form, drag)
    fireEvent.dragEnter(card, drag)
    expect(card).toHaveClass(styles.dropping)
    fireEvent.dragLeave(card, drag)
    expect(card).toHaveClass(styles.dropping)
    fireEvent.dragLeave(form, drag)
    expect(card).not.toHaveClass(styles.dropping)
    // A drop resets the count even when no leave followed.
    fireEvent.dragEnter(form, drag)
    fireEvent.drop(form, drag)
    expect(card).not.toHaveClass(styles.dropping)
    // So does a cancelled drag.
    fireEvent.dragEnter(form, drag)
    fireEvent.dragEnd(form, drag)
    expect(card).not.toHaveClass(styles.dropping)
    // A ! draft draws the shell edge, and a drag over it adds the drop
    // state: the sheet puts the drop rule last, so its colour wins.
    typeText(box(), '!ls')
    expect(card).toHaveClass(styles.shell)
    fireEvent.dragEnter(form, drag)
    expect(card).toHaveClass(styles.dropping)
    expect(card).toHaveClass(styles.shell)
  })

  it('refuses a dropped folder and attaches the files beside it', () => {
    const toasts = createToasts()
    render(
      <ToastContext.Provider value={toasts}>
        <Composer {...props()} />
      </ToastContext.Provider>,
    )
    const folder = new File([], 'docs')
    const dropped = new File(['a'], 'keep.go')
    const item = (file: File, directory: boolean) => ({
      kind: 'file',
      getAsFile: () => file,
      webkitGetAsEntry: () => ({ isDirectory: directory, name: file.name }),
    })
    fireEvent.drop(screen.getByRole('form', { name: 'Composer' }), {
      dataTransfer: { items: [item(folder, true), item(dropped, false)], files: [folder, dropped], types: ['Files'] },
    })
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: 'docs is a folder.' }])
    const rail = screen.getByRole('list', { name: 'Attachments' })
    expect(rail).toHaveTextContent('keep.go')
    expect(rail).not.toHaveTextContent('docs')
  })

  it('keeps a near-miss file drop from navigating away', () => {
    const view = render(
      <StrictMode>
        <Composer {...props()} />
      </StrictMode>,
    )
    const drag = (type: string, types: string[]) => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'dataTransfer', { value: { files: [], types } })
      return event
    }
    const over = drag('dragover', ['Files'])
    fireEvent(document.body, over)
    expect(over.defaultPrevented).toBe(true)
    const drop = drag('drop', ['Files'])
    fireEvent(document.body, drop)
    expect(drop.defaultPrevented).toBe(true)
    const text = drag('dragover', ['text/plain'])
    fireEvent(document.body, text)
    expect(text.defaultPrevented).toBe(false)
    // StrictMode's second mount must still own exactly one listener: the
    // first cleanup removed the first one and unmount removes the last.
    view.unmount()
    const after = drag('dragover', ['Files'])
    fireEvent(document.body, after)
    expect(after.defaultPrevented).toBe(false)
  })

  it('creates one blob URL per image and revokes it when the file leaves', async () => {
    const urls = objectUrls()
    const view = render(<Composer {...props()} />)
    try {
      await userEvent.upload(
        screen.getByLabelText('Attach files'),
        new File(['a'], 'first.png', { type: 'image/png' }),
      )
      await userEvent.upload(
        screen.getByLabelText('Attach files'),
        new File(['b'], 'second.png', { type: 'image/png' }),
      )
      expect(urls.create).toHaveBeenCalledTimes(2)
      expect(screen.getAllByRole('img').map((image) => image.getAttribute('src'))).toEqual(urls.created)
      await userEvent.click(screen.getByRole('button', { name: 'Remove first.png' }))
      expect(urls.revoke).toHaveBeenCalledWith(urls.created[0])
      expect(urls.revoke).not.toHaveBeenCalledWith(urls.created[1])
      // The last thumbnail still on screen revokes its URL when the composer
      // goes away.
      view.unmount()
      expect(urls.revoke).toHaveBeenCalledWith(urls.created[1])
    } finally {
      view.unmount()
      urls.restore()
    }
  })

  it('revokes the blob URL when a send clears the rail and when the session switches', async () => {
    const urls = objectUrls()
    const storage = memoryStorage()
    const onSubmit = vi.fn(async () => true)
    const view = render(<Composer {...props({ storage, onSubmit })} />)
    try {
      await userEvent.upload(screen.getByLabelText('Attach files'), new File(['a'], 'sent.png', { type: 'image/png' }))
      typeText(box(), 'send it')
      pressKey(box(), 'Enter')
      await act(async () => undefined)
      expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull()
      expect(urls.revoke).toHaveBeenCalledWith(urls.created[0])
      await userEvent.upload(screen.getByLabelText('Attach files'), new File(['b'], 'other.png', { type: 'image/png' }))
      view.rerender(<Composer {...props({ storage, sessionId: 's2', onSubmit })} />)
      expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull()
      expect(urls.revoke).toHaveBeenCalledWith(urls.created[1])
    } finally {
      view.unmount()
      urls.restore()
    }
  })

  it('revokes only the blob URL a StrictMode remount no longer shows', async () => {
    const urls = objectUrls()
    const view = render(
      <StrictMode>
        <Composer {...props()} />
      </StrictMode>,
    )
    try {
      await userEvent.upload(screen.getByLabelText('Attach files'), new File(['a'], 'shot.png', { type: 'image/png' }))
      const shown = screen.getByRole('img', { name: /shot\.png/ }).getAttribute('src')
      // StrictMode's second effect run owns a fresh URL: the first one is
      // revoked, and the one the remounted render shows is not.
      expect(urls.create).toHaveBeenCalledTimes(2)
      expect(urls.revoke).toHaveBeenCalledTimes(1)
      expect(urls.revoke).toHaveBeenCalledWith(urls.created[0])
      expect(shown).toBe(urls.created[1])
    } finally {
      view.unmount()
      urls.restore()
    }
  })

  it('conceals itself without unmounting the editor', () => {
    const storage = memoryStorage()
    const view = render(<Composer {...props({ storage })} />)
    const editor = screen.getByRole('textbox', { name: 'Message' })
    typeText(editor, 'half a thought')
    expect(editor.closest('[data-composer]')).toHaveAttribute('data-concealed', 'false')
    view.rerender(<Composer {...props({ storage, concealed: true })} />)
    const root = editor.closest('[data-composer]')
    expect(root).toHaveAttribute('data-concealed', 'true')
    // Out of the tab order and the accessibility tree, without an unmount.
    expect(getComputedStyle(root as Element).display).toBe('none')
    expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull()
    expect(screen.getByRole('textbox', { name: 'Message', hidden: true })).toBe(editor)
    expect(editor).toHaveTextContent('half a thought')
    view.rerender(<Composer {...props({ storage })} />)
    expect(root).toHaveAttribute('data-concealed', 'false')
    expect(screen.getByRole('textbox', { name: 'Message' })).toBe(editor)
    expect(editor).toHaveTextContent('half a thought')
  })

  it('keeps the attachments and the undo history while concealed', async () => {
    const storage = memoryStorage()
    const view = render(<Composer {...props({ storage })} />)
    const editor = screen.getByRole('textbox', { name: 'Message' })
    await waitFor(() => expect(editor).toHaveAttribute('data-extras', extrasMarker))
    typeText(editor, 'oops')
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['x'], 'keep.txt'))
    view.rerender(<Composer {...props({ storage, concealed: true })} />)
    expect(within(editor.closest('[data-composer]') as HTMLElement).getByText('keep.txt')).toBeInTheDocument()
    view.rerender(<Composer {...props({ storage })} />)
    await act(async () => {
      editorIn(editor).dispatchCommand(UNDO_COMMAND, undefined)
    })
    expect(readDraft(editorIn(editor)).parts).toEqual([])
  })

  it('takes no Enter while concealed', async () => {
    const storage = memoryStorage()
    const onSubmit = vi.fn(async () => true)
    const view = render(<Composer {...props({ storage, onSubmit })} />)
    const editor = screen.getByRole('textbox', { name: 'Message' })
    typeText(editor, 'keep me')
    view.rerender(<Composer {...props({ storage, onSubmit, concealed: true })} />)
    pressKey(editor, 'Enter')
    await act(async () => undefined)
    expect(onSubmit).not.toHaveBeenCalled()
    // Shown again, the same editor still sends what it held.
    view.rerender(<Composer {...props({ storage, onSubmit })} />)
    pressKey(editor, 'Enter')
    await act(async () => undefined)
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })
})
