import { Profiler, StrictMode } from 'react'

import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import { memoryStorage } from '../app/storage'
import { ToastContext, createToasts } from '../app/toasts'
import type { ParsedFrame } from '../api/wire'
import { createAppStore } from '../store/app'
import LiveShell from './LiveShell'

function chunkFrame(runId: string, text: string, sessionId = 's1', seq = 1): ParsedFrame {
  return { seq, type: 'shell_output', sessionId, payload: { run_id: runId, session_id: sessionId, chunk: text } }
}

function endFrame(runId: string, sessionId = 's1'): ParsedFrame {
  return {
    seq: 9,
    type: 'shell_output',
    sessionId,
    payload: { run_id: runId, session_id: sessionId, done: true, exit_code: 130 },
  }
}

describe('LiveShell', () => {
  it('streams the run of the session on screen and stops it', async () => {
    const store = createAppStore(memoryStorage())
    const cancelShell = vi.fn(async () => undefined)
    render(<LiveShell sessionId="s1" store={store} api={{ cancelShell }} />)
    expect(screen.queryByRole('region', { name: 'Shell command' })).toBeNull()
    act(() => {
      store.startShellRun('r1', 's1', 'go test ./...')
      store.applyFrame(chunkFrame('r1', 'ok  parser\n'))
    })
    const card = screen.getByRole('region', { name: 'Shell command' })
    expect(card).toHaveTextContent('go test ./...')
    // The matcher's own whitespace squeeze would hide the output's spacing,
    // and the terminal keeps it as it came.
    expect(card.textContent).toContain('ok  parser')
    await userEvent.click(screen.getByRole('button', { name: 'Stop the command' }))
    expect(cancelShell).toHaveBeenCalledWith('r1')
  })

  it("never shows another session's run", () => {
    const store = createAppStore(memoryStorage())
    store.startShellRun('r2', 's2', 'ls')
    render(<LiveShell sessionId="s1" store={store} api={{ cancelShell: vi.fn() }} />)
    expect(screen.queryByRole('region', { name: 'Shell command' })).toBeNull()
  })

  it('shows no card without a session', () => {
    const store = createAppStore(memoryStorage())
    store.startShellRun('r1', 's1', 'ls')
    render(<LiveShell sessionId={null} store={store} api={{ cancelShell: vi.fn() }} />)
    expect(screen.queryByRole('region', { name: 'Shell command' })).toBeNull()
  })

  // The card is not a live region: a chunk must not be announced, and the
  // log's own regions stay the only ones on the page.
  it('announces nothing', () => {
    const store = createAppStore(memoryStorage())
    store.startShellRun('r1', 's1', 'ls')
    const view = render(<LiveShell sessionId="s1" store={store} api={{ cancelShell: vi.fn() }} />)
    expect(view.container.querySelector('[aria-live]')).toBeNull()
    act(() => store.applyFrame(chunkFrame('r1', 'out\n')))
    expect(view.container.querySelector('[aria-live]')).toBeNull()
  })

  // Stop is one DELETE: the run it stops is still live until the end frame,
  // so a second press must not send a second request.
  it('stops a command once, however often Stop is pressed', async () => {
    const store = createAppStore(memoryStorage())
    let release: () => void = () => undefined
    const cancelShell = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        }),
    )
    render(<LiveShell sessionId="s1" store={store} api={{ cancelShell }} />)
    act(() => store.startShellRun('r1', 's1', 'go test ./...'))
    const stop = screen.getByRole('button', { name: 'Stop the command' })
    await userEvent.click(stop)
    await userEvent.click(stop)
    expect(cancelShell).toHaveBeenCalledTimes(1)
    await act(async () => release())
  })

  it('toasts a refused stop and lets the person try again', async () => {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const cancelShell = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(undefined)
    render(
      <ToastContext.Provider value={toasts}>
        <LiveShell sessionId="s1" store={store} api={{ cancelShell }} />
      </ToastContext.Provider>,
    )
    act(() => store.startShellRun('r1', 's1', 'go test ./...'))
    const stop = screen.getByRole('button', { name: 'Stop the command' })
    await userEvent.click(stop)
    await waitFor(() =>
      expect(toasts.get()).toMatchObject([{ tone: 'error', text: 'Crush could not be reached. Try again.' }]),
    )
    // The run is still going, so the button still stops it.
    expect(screen.getByRole('button', { name: 'Stop the command' })).not.toHaveAttribute(
      'aria-disabled',
    )
    await userEvent.click(stop)
    expect(cancelShell).toHaveBeenCalledTimes(2)
  })

  // A stop under way is one request: the button says so, keeps its place in
  // the tab order the card's focus needs, and refuses a second press.
  it('reads Stopping and is aria-disabled once the stop is under way', async () => {
    const store = createAppStore(memoryStorage())
    let release: () => void = () => undefined
    const cancelShell = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        }),
    )
    render(<LiveShell sessionId="s1" store={store} api={{ cancelShell }} />)
    act(() => store.startShellRun('r1', 's1', 'go test ./...'))
    await userEvent.click(screen.getByRole('button', { name: 'Stop the command' }))
    const stopping = screen.getByRole('button', { name: 'Stopping…' })
    expect(stopping).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(stopping)
    expect(cancelShell).toHaveBeenCalledTimes(1)
    // The end frame is what takes the card, and the button with it.
    act(() => store.applyFrame(endFrame('r1')))
    expect(screen.queryByRole('region', { name: 'Shell command' })).toBeNull()
    await act(async () => release())
  })

  // The gateway answers 404 for a run it no longer holds: the command is
  // over, its end frame either came or is on its way, so there is nothing to
  // report.
  it('drops a stop for a run that is already gone', async () => {
    const store = createAppStore(memoryStorage())
    const toasts = createToasts()
    const cancelShell = vi.fn(async () => {
      throw new HttpError(404, 'unknown_run', 'no such run')
    })
    render(
      <ToastContext.Provider value={toasts}>
        <LiveShell sessionId="s1" store={store} api={{ cancelShell }} />
      </ToastContext.Provider>,
    )
    act(() => store.startShellRun('r1', 's1', 'go test ./...'))
    await userEvent.click(screen.getByRole('button', { name: 'Stop the command' }))
    await act(async () => undefined)
    expect(cancelShell).toHaveBeenCalledTimes(1)
    expect(toasts.get()).toEqual([])
    expect(screen.getByRole('button', { name: 'Stopping…' })).toHaveAttribute('aria-disabled', 'true')
  })

  // The frames carry no command for a run another tab started, and the card
  // says so instead of claiming to run it here.
  it('says a run another tab started was started elsewhere', () => {
    const store = createAppStore(memoryStorage())
    render(<LiveShell sessionId="s1" store={store} api={{ cancelShell: vi.fn() }} />)
    act(() => store.applyFrame(chunkFrame('r9', 'out\n')))
    const card = screen.getByRole('region', { name: 'Shell command' })
    expect(card).toHaveTextContent('Started elsewhere')
    expect(card).not.toHaveTextContent('Running in the working directory')
  })

  // A long run is read from its newest lines: the card follows the stream
  // and counts what its window leaves out.
  it('follows the newest lines of a long run', () => {
    const store = createAppStore(memoryStorage())
    render(<LiveShell sessionId="s1" store={store} api={{ cancelShell: vi.fn() }} />)
    act(() => store.startShellRun('r1', 's1', 'seq 300'))
    act(() =>
      store.applyFrame(
        chunkFrame(
          'r1',
          `${Array.from({ length: 300 }, (_, index) => `line-${index + 1}`).join('\n')}\n`,
        ),
      ),
    )
    const card = screen.getByRole('region', { name: 'Shell command' })
    expect(screen.getByText('line-300')).toBeInTheDocument()
    expect(card).toHaveTextContent('… 100 earlier lines')
    expect(screen.queryByText('line-1')).toBeNull()
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull()
  })

  // The card goes from under the focus when the run ends; a removed node
  // drops the focus to the body in Chrome without firing a blur, so the
  // container hears about it and hands the focus to the editor (Ruling M6).
  it('hands the focus back when it goes while it held it', () => {
    const store = createAppStore(memoryStorage())
    const onClosed = vi.fn()
    render(<LiveShell sessionId="s1" store={store} api={{ cancelShell: vi.fn() }} onClosed={onClosed} />)
    act(() => store.startShellRun('r1', 's1', 'ls'))
    screen.getByRole('button', { name: 'Stop the command' }).focus()
    act(() => store.applyFrame(endFrame('r1')))
    expect(screen.queryByRole('region', { name: 'Shell command' })).toBeNull()
    expect(onClosed).toHaveBeenCalledTimes(1)
  })

  it('leaves the focus alone when it goes without it', () => {
    const store = createAppStore(memoryStorage())
    const onClosed = vi.fn()
    render(<LiveShell sessionId="s1" store={store} api={{ cancelShell: vi.fn() }} onClosed={onClosed} />)
    act(() => store.startShellRun('r1', 's1', 'ls'))
    act(() => store.applyFrame(endFrame('r1')))
    expect(onClosed).not.toHaveBeenCalled()
  })

  // StrictMode runs every effect twice, its cleanups included: the hand-back
  // must not fire for the throw-away mount.
  it('hands the focus back once under StrictMode', () => {
    const store = createAppStore(memoryStorage())
    const onClosed = vi.fn()
    render(
      <StrictMode>
        <LiveShell sessionId="s1" store={store} api={{ cancelShell: vi.fn() }} onClosed={onClosed} />
      </StrictMode>,
    )
    act(() => store.startShellRun('r1', 's1', 'ls'))
    expect(onClosed).not.toHaveBeenCalled()
    screen.getByRole('button', { name: 'Stop the command' }).focus()
    act(() => store.applyFrame(endFrame('r1')))
    expect(onClosed).toHaveBeenCalledTimes(1)
  })

  // The selector answers this session's run alone, so a chunk streamed in
  // another session leaves this card, and the conversation around it, alone.
  it('re-renders only for the chunks of its own session', () => {
    const store = createAppStore(memoryStorage())
    act(() => {
      store.startShellRun('r1', 's1', 'go test')
      store.startShellRun('r2', 's2', 'ls')
    })
    const commits: string[] = []
    render(
      <Profiler id="shell" onRender={() => commits.push('commit')}>
        <LiveShell sessionId="s1" store={store} api={{ cancelShell: vi.fn() }} />
      </Profiler>,
    )
    commits.length = 0
    act(() => store.applyFrame(chunkFrame('r2', 'other\n', 's2')))
    expect(commits).toEqual([])
    expect(screen.getByRole('region', { name: 'Shell command' })).not.toHaveTextContent('other')
    act(() => store.applyFrame(chunkFrame('r1', 'mine\n')))
    expect(commits).toEqual(['commit'])
    expect(screen.getByRole('region', { name: 'Shell command' })).toHaveTextContent('mine')
  })
})
