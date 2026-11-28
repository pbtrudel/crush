import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { $getSelection, $isRangeSelection } from 'lexical'
import { describe, expect, it, vi } from 'vitest'

import { memoryStorage } from '../app/storage'
import { emptyDraft, textDraft } from './draft'
import { readDraft } from './editor/editor'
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
})
