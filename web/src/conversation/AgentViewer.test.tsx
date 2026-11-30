import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { memoryStorage } from '../app/storage'
import { ToastContext, createToasts, type Toasts } from '../app/toasts'
import { renderTranscript } from '../chat/Transcript'
import type { ParsedFrame } from '../api/wire'
import { createAppStore, type WireMessage } from '../store/app'
import { ToolEnvironmentProvider } from '../tools/environment'
import AgentViewer from './AgentViewer'
import type { AgentViewerRequest } from './agentViewer'

const child = 'm2$$tc-1'

function msg(id: string, text: string): WireMessage {
  return {
    id,
    role: 'assistant',
    session_id: child,
    parts: [{ type: 'text', data: { text } }],
    created_at: 1,
    updated_at: 1,
  }
}

function snapshot(messages: WireMessage[], busy = false): ParsedFrame {
  return {
    seq: 1,
    type: 'session_snapshot',
    sessionId: child,
    payload: {
      session_id: child,
      session: { id: child, parent_session_id: 's1', title: 'Sub', message_count: messages.length, updated_at: 1 },
      messages,
      has_more: false,
      busy,
      queued: [],
      files: [],
    },
  }
}

function messageFrame(message: WireMessage): ParsedFrame {
  return {
    seq: 2,
    type: 'message',
    sessionId: child,
    payload: { type: 'created', payload: message },
  }
}

function store() {
  return createAppStore(memoryStorage())
}

function Harness({
  app,
  request,
  toasts = createToasts(),
  onReaderExpand,
}: {
  app: ReturnType<typeof createAppStore>
  request: AgentViewerRequest
  toasts?: Toasts
  onReaderExpand?: () => void
}) {
  const [current, setCurrent] = useState<AgentViewerRequest | null>(null)
  return (
    <ToastContext.Provider value={toasts}>
      <ToolEnvironmentProvider store={app} renderTranscript={renderTranscript} onReaderExpand={onReaderExpand}>
        <button type="button" onClick={() => setCurrent(request)}>
          Open
        </button>
        <AgentViewer request={current} onClose={() => setCurrent(null)} />
      </ToolEnvironmentProvider>
    </ToastContext.Provider>
  )
}

function baseRequest(overrides: Partial<AgentViewerRequest> = {}): AgentViewerRequest {
  return { sessionId: child, name: 'Map the parser', status: 'Running', ...overrides }
}

async function open(overrides: Partial<AgentViewerRequest> = {}, toasts?: Toasts) {
  const app = store()
  render(<Harness app={app} request={baseRequest(overrides)} toasts={toasts} />)
  const opener = screen.getByRole('button', { name: 'Open' })
  await userEvent.click(opener)
  const dialog = await screen.findByRole('dialog', { name: overrides.name ?? 'Map the parser' })
  return { app, dialog, opener }
}

describe('the agent viewer', () => {
  it('names the agent, its status and its model, and takes the focus', async () => {
    const { dialog } = await open({ model: 'claude-sonnet' })
    expect(within(dialog).getByRole('heading', { name: 'Map the parser' })).toBeInTheDocument()
    expect(dialog).toHaveTextContent('Running')
    expect(dialog).toHaveTextContent('claude-sonnet')
    expect(within(dialog).getByRole('button', { name: 'Close' })).toHaveFocus()
  })

  it('follows the agent’s status as the run registry reports it', async () => {
    const { app, dialog } = await open()
    act(() =>
      app.applyFrame({
        seq: 3,
        type: 'agent_runs',
        payload: [
          {
            id: child,
            kind: 'subagent',
            name: 'Map the parser',
            session_id: child,
            parent_session_id: 's1',
            status: 'done',
            started_at: '2026-11-22T12:00:00Z',
          },
        ],
      }),
    )
    await waitFor(() => expect(within(dialog).getByText('Done')).toBeInTheDocument())
  })

  it('watches the child on open and drops the watch on close', async () => {
    const app = store()
    const watch = vi.spyOn(app, 'watchChild')
    const unwatch = vi.spyOn(app, 'unwatchChild')
    render(<Harness app={app} request={baseRequest()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Open' }))
    await screen.findByRole('dialog', { name: 'Map the parser' })
    expect(watch).toHaveBeenCalledWith(child)
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(unwatch).toHaveBeenCalledWith(child))
  })

  it('draws the transcript and follows a message that arrives', async () => {
    const { app } = await open()
    act(() => app.applyFrame(snapshot([msg('c1', 'Scanning lexer.go for the entry points.')])))
    expect(await screen.findByText('Scanning lexer.go for the entry points.')).toBeInTheDocument()
    act(() => app.applyFrame(messageFrame(msg('c2', 'Found the entry point in Parse.'))))
    expect(await screen.findByText('Found the entry point in Parse.')).toBeInTheDocument()
  })

  it('says it is loading, then says an empty conversation is empty', async () => {
    const { app } = await open()
    expect(screen.getByText("Loading the agent's conversation…")).toBeInTheDocument()
    act(() => app.applyFrame(snapshot([])))
    expect(await screen.findByText('This agent has not written anything yet.')).toBeInTheDocument()
  })

  it('says a session the gateway does not know is not available', async () => {
    const { app, dialog } = await open()
    act(() =>
      app.applyFrame({
        seq: 4,
        type: 'web_error',
        payload: { session_id: child, code: 'unknown_session', error: 'no such session' },
      }),
    )
    expect(await within(dialog).findByText("This agent's conversation is not available.")).toBeInTheDocument()
    expect(dialog).toBeInTheDocument()
  })

  it('closes on Escape and gives the focus back to its opener', async () => {
    const { opener } = await open()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('closes from its close button and gives the focus back to its opener', async () => {
    const { opener } = await open()
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('keeps the transcript a tool row also watches', async () => {
    const app = store()
    // The tool row's watch comes first, the way an open agent call takes it.
    app.watchChild(child)
    act(() => app.applyFrame(snapshot([msg('c1', 'Scanning lexer.go.')])))
    render(<Harness app={app} request={baseRequest()} />)
    const opener = screen.getByRole('button', { name: 'Open' })
    await userEvent.click(opener)
    const dialog = await screen.findByRole('dialog', { name: 'Map the parser' })
    expect(within(dialog).getByText('Scanning lexer.go.')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    // The viewer's close leaves the row's watch and data in place.
    expect(app.get().watchedChildren).toEqual([child])
    expect(app.get().sessionData[child]?.messages.map((entry) => entry.id)).toEqual(['c1'])
    // When the row goes too, the last watch drops the data.
    app.unwatchChild(child)
    expect(app.get().watchedChildren).toEqual([])
    expect(app.get().sessionData[child]).toBeUndefined()
  })

  it('shows the call in the chat and closes when it can', async () => {
    const revealCall = vi.fn(() => true)
    await open({ revealCall })
    await userEvent.click(screen.getByRole('button', { name: 'Show the call in the chat' }))
    expect(revealCall).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('toasts and stays open when the call is not on screen', async () => {
    const toasts = createToasts()
    await open({ revealCall: () => false }, toasts)
    await userEvent.click(screen.getByRole('button', { name: 'Show the call in the chat' }))
    expect(toasts.get().map((toast) => toast.text)).toEqual([
      'That call is not on screen. It may be on an earlier page, or gone.',
    ])
    expect(screen.getByRole('dialog', { name: 'Map the parser' })).toBeInTheDocument()
  })

  // A session the tab saw deleted leaves no snapshot behind: the viewer
  // says so rather than waiting for one.
  it('says a deleted session is gone instead of loading forever', async () => {
    const { app } = await open()
    act(() => app.applyFrame(snapshot([msg('c1', 'Scanning lexer.go.')])))
    expect(await screen.findByText('Scanning lexer.go.')).toBeInTheDocument()
    act(() =>
      app.applyFrame({
        seq: 5,
        type: 'session',
        payload: {
          type: 'deleted',
          payload: { id: child, parent_session_id: 's1', title: 'Sub', message_count: 1, updated_at: 1, status: 'idle' },
        },
      }),
    )
    expect(await screen.findByText("This agent's conversation is not available.")).toBeInTheDocument()
  })

  // Expanding something in the viewer is a reader act on the child's
  // transcript; the main log keeps following its own end.
  it('does not stop the main log following when a block expands', async () => {
    const outerExpand = vi.fn()
    const app = store()
    const finish = {
      id: 'c1',
      role: 'assistant' as const,
      session_id: child,
      parts: [
        { type: 'text', data: { text: 'Opening grammar.go.' } },
        { type: 'finish', data: { reason: 'error', message: '', details: 'grammar.go: no rule table', time: 9 } },
      ],
      created_at: 1,
      updated_at: 1,
    }
    render(<Harness app={app} request={baseRequest()} onReaderExpand={outerExpand} />)
    await userEvent.click(screen.getByRole('button', { name: 'Open' }))
    const dialog = await screen.findByRole('dialog', { name: 'Map the parser' })
    act(() => app.applyFrame(snapshot([finish])))
    const summary = await within(dialog).findByText('Details')
    await userEvent.click(summary)
    expect(outerExpand).not.toHaveBeenCalled()
  })

  it('offers no call jump for a teammate without one', async () => {
    await open({ sessionId: 'team-m6-alice', name: 'alice', status: 'Running' })
    expect(screen.queryByRole('button', { name: 'Show the call in the chat' })).toBeNull()
  })
})
