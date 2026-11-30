import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ApiClient } from '../api/http'
import { bootstrapSchema, type ParsedFrame, type PermissionRequest } from '../api/wire'
import { memoryStorage } from '../app/storage'
import { ToastContext, createToasts } from '../app/toasts'
import { typeText } from '../composer/testing'
import ConversationContainer from '../conversation/ConversationContainer'
import { createAppStore } from '../store/app'
import { stubLayout } from '../test/layout'
import InteractionDock, { approvalArrivalText, questionArrivalText } from './InteractionDock'
import type { Resolver } from './resolve'

// jsdom lays nothing out, and the conversation's virtualizer reads sizes.
let restore: () => void = () => undefined
// The cards ignore a key for 600 ms after they appear (Ruling M4). The
// clock is mocked, so no test sleeps through the window.
let clock = 0

beforeEach(() => {
  restore = stubLayout({ viewport: 600, row: 60 })
  clock = 0
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
})

afterEach(() => {
  restore()
  vi.restoreAllMocks()
})

function tick(ms: number): void {
  clock += ms
}

const bootstrap = bootstrapSchema.parse({
  version: '0.1',
  working_dir: '/repo',
  current_session_id: 's1',
  sessions: [
    { id: 's1', parent_session_id: '', title: 'Port the parser', message_count: 0, updated_at: 10, status: 'idle' },
    { id: 's2', parent_session_id: '', title: 'Write the tests', message_count: 0, updated_at: 5, status: 'idle' },
  ],
  model: { id: 'm1', name: 'Model', provider: 'fake', context_window: 1, agent_ready: true },
  agent_ready: true,
  config_stale: false,
  permission_mode: 'normal',
  input_mode: 'code',
  lsp: {},
  mcp: {},
  agent_runs: [],
})

function permission(id: string, sessionId: string, root = sessionId): PermissionRequest {
  return {
    id,
    session_id: sessionId,
    tool_call_id: `tc-${id}`,
    tool_name: 'bash',
    description: 'Run the tests',
    action: 'execute',
    path: '/repo',
    danger: '',
    root_session_id: root,
    params: { command: 'go test ./...' },
  }
}

function permissionFrame(id: string, sessionId: string, root = sessionId): ParsedFrame {
  return {
    seq: 1,
    type: 'permission_request',
    payload: { type: 'created', payload: permission(id, sessionId, root) },
  }
}

function questionFrame(id: string, sessionId: string): ParsedFrame {
  return {
    seq: 2,
    type: 'question_batch_request',
    payload: {
      type: 'created',
      payload: {
        id,
        session_id: sessionId,
        tool_call_id: `tc-${id}`,
        questions: [
          {
            id: 'flavor',
            type: 'single_choice',
            label: '',
            question: 'Which theme?',
            description: '',
            choices: [
              { id: 'cyan', label: 'Cyan', description: '' },
              { id: 'magenta', label: 'Magenta', description: '' },
            ],
          },
        ],
        confirm_title: '',
        confirm_description: '',
        root_session_id: sessionId,
      },
    },
  }
}

function statusFrame(sessionId: string, status: string): ParsedFrame {
  return { seq: 3, type: 'session_status', payload: { session_id: sessionId, status } }
}

interface Setup {
  permissions?: PermissionRequest[]
  strict?: boolean
}

function setup({ permissions: waiting = [], strict = false }: Setup = {}) {
  const storage = memoryStorage()
  const send = vi.fn(async () => ({ resolved: true }))
  const client = {
    get: vi.fn(async () => ({ messages: [], has_more: false })),
    send,
    sendForm: vi.fn(async () => ({ accepted: true })),
  } as unknown as ApiClient
  const store = createAppStore(memoryStorage())
  store.applyBootstrap(bootstrap)
  act(() => store.selectSession('s1'))
  for (const request of waiting) {
    store.applyFrame(permissionFrame(request.id, request.session_id, request.root_session_id))
  }
  const toasts = createToasts()
  const push = vi.spyOn(toasts, 'push')
  const tree = (
    <ToastContext.Provider value={toasts}>
      <button type="button">Elsewhere</button>
      <ConversationContainer client={client} store={store} storage={storage} />
    </ToastContext.Provider>
  )
  render(strict ? <StrictMode>{tree}</StrictMode> : tree)
  return { store, toasts, push, send, storage }
}

function editor(): HTMLElement {
  return screen.getByRole('textbox', { name: 'Message', hidden: true })
}

function approvalRegion(): HTMLElement | null {
  return screen.queryByRole('region', { name: 'Allow Bash to execute?' })
}

// storedText is everything the tab wrote to storage, so a test can say a
// question's answer never reached a draft.
function storedText(storage: Storage): string {
  const parts: string[] = []
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    parts.push(storage.getItem(key ?? '') ?? '')
  }
  return parts.join('\n')
}

describe('InteractionDock', () => {
  it('keeps the draft while a card hides the composer, and gives the editor back', async () => {
    const { store, send } = setup()
    const box = editor()
    typeText(box, 'half a thought')
    box.focus()
    await userEvent.upload(screen.getByLabelText('Attach files'), new File(['package main'], 'parser.go'))
    act(() => store.applyFrame(permissionFrame('p1', 's1')))
    const card = approvalRegion()
    expect(card).not.toBeNull()
    expect(box.closest('[data-composer]')).toHaveAttribute('data-concealed', 'true')
    // Hidden from the accessibility tree, so no role query finds it.
    expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull()
    // The dock focuses the card root, never one of its controls.
    expect(card?.tagName).toBe('SECTION')
    expect(card).toHaveAttribute('tabindex', '-1')
    expect(document.activeElement).toBe(card)
    expect(box).toHaveTextContent('half a thought')
    expect(screen.getByText('parser.go')).toBeInTheDocument()

    tick(600)
    act(() => {
      card?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith('POST', '/api/permissions/grant', { id: 'p1', action: 'deny' }, expect.anything()),
    )
    await waitFor(() => expect(approvalRegion()).toBeNull())
    expect(screen.getByRole('textbox', { name: 'Message' })).toBe(box)
    expect(box.closest('[data-composer]')).toHaveAttribute('data-concealed', 'false')
    expect(box).toHaveTextContent('half a thought')
    expect(screen.getByText('parser.go')).toBeInTheDocument()
    await waitFor(() => expect(document.activeElement).toBe(box))
  })

  it('leaves the focus where the person is and says a card arrived', () => {
    const { store, toasts } = setup()
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' })
    elsewhere.focus()
    act(() => store.applyFrame(permissionFrame('p1', 's1')))
    expect(document.activeElement).toBe(elsewhere)
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: approvalArrivalText }])
    // The toast is the tab's one announcement: the dock adds no live region.
    expect(document.querySelector('[data-interactions] [aria-live]')).toBeNull()
  })

  it('says a question arrived while the focus is elsewhere', () => {
    const { store, toasts } = setup()
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' })
    elsewhere.focus()
    act(() => store.applyFrame(questionFrame('b1', 's1')))
    expect(document.activeElement).toBe(elsewhere)
    expect(toasts.get()).toMatchObject([{ tone: 'info', text: questionArrivalText }])
  })

  it("shows only the selected session's card", () => {
    const { store } = setup()
    act(() => store.applyFrame(permissionFrame('p2', 's2')))
    expect(approvalRegion()).toBeNull()
    act(() => store.selectSession('s2'))
    expect(approvalRegion()).toBeInTheDocument()
  })

  it("puts a subagent's request on its parent", () => {
    const { store } = setup()
    act(() => store.applyFrame(permissionFrame('p3', 'm1$$tc-sub', 's1')))
    expect(screen.getByText('A subagent is waiting for approval')).toBeInTheDocument()
  })

  it('keeps each batch\'s answers across a session switch, in memory only', () => {
    const { store, storage } = setup()
    act(() => store.applyFrame(questionFrame('b1', 's1')))
    act(() => screen.getByRole('radio', { name: 'Magenta' }).click())
    expect(screen.getByRole('radio', { name: 'Magenta' })).toBeChecked()
    act(() => store.applyFrame(questionFrame('b2', 's2')))
    act(() => store.selectSession('s2'))
    // The second batch starts fresh: its own answers are its own.
    expect(screen.getByRole('radio', { name: 'Magenta' })).not.toBeChecked()
    act(() => screen.getByRole('radio', { name: 'Cyan' }).click())
    act(() => store.selectSession('s1'))
    expect(screen.getByRole('radio', { name: 'Magenta' })).toBeChecked()
    act(() => store.selectSession('s2'))
    expect(screen.getByRole('radio', { name: 'Cyan' })).toBeChecked()
    // The pages and the answers live in the dock's memory, never a draft.
    expect(storedText(storage)).not.toContain('magenta')
    expect(storedText(storage)).not.toContain('cyan')
    expect(storedText(storage)).not.toContain('selected')
  })

  it('drops the answers of a batch that is gone', () => {
    const { store } = setup()
    act(() => store.applyFrame(questionFrame('b1', 's1')))
    act(() => screen.getByRole('radio', { name: 'Magenta' }).click())
    act(() => store.resolveQuestion('b1'))
    act(() => store.applyFrame(questionFrame('b1', 's1')))
    expect(screen.getByRole('radio', { name: 'Magenta' })).not.toBeChecked()
  })

  it('shows the permission first, then the question behind it', () => {
    const { store } = setup()
    act(() => {
      store.applyFrame(questionFrame('b1', 's1'))
      store.applyFrame(permissionFrame('p1', 's1'))
    })
    expect(approvalRegion()).toBeInTheDocument()
    act(() => store.resolvePermission('p1'))
    expect(screen.getByRole('region', { name: 'Which theme?' })).toBeInTheDocument()
  })

  it('focuses the question card root, not its first control', () => {
    const { store } = setup()
    const box = editor()
    box.focus()
    act(() => store.applyFrame(questionFrame('b1', 's1')))
    const card = screen.getByRole('region', { name: 'Which theme?' })
    expect(card.tagName).toBe('SECTION')
    expect(card).toHaveAttribute('tabindex', '-1')
    expect(document.activeElement).toBe(card)
    expect(screen.getByRole('radio', { name: 'Cyan' })).not.toHaveFocus()
  })

  it('gives a new request a card of its own', () => {
    const { store } = setup()
    act(() => {
      store.applyFrame(permissionFrame('p1', 's1'))
      store.applyFrame(permissionFrame('p2', 's1'))
    })
    const first = approvalRegion()
    expect(first).toHaveAttribute('data-approval', 'p1')
    expect(document.activeElement).toBe(first)
    act(() => store.resolvePermission('p1'))
    const second = approvalRegion()
    expect(second).toHaveAttribute('data-approval', 'p2')
    // The key is the request id: the next request mounts its own card
    // rather than reusing the one the answered request left behind.
    expect(second).not.toBe(first)
    expect(document.activeElement).toBe(second)
  })

  it('carries the Stop the concealed composer cannot, and stops the turn', async () => {
    const { store, send } = setup()
    act(() => {
      store.applyFrame(statusFrame('s1', 'running'))
      store.applyFrame(permissionFrame('p1', 's1'))
    })
    const composer = editor().closest('[data-composer]')
    expect(composer).not.toBeNull()
    expect(within(composer as HTMLElement).queryByRole('button', { name: 'Stop' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }))
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith('POST', '/api/sessions/s1/cancel', undefined, expect.anything()),
    )
  })

  it('has no Stop when the turn is idle', () => {
    const { store } = setup()
    act(() => store.applyFrame(permissionFrame('p1', 's1')))
    expect(approvalRegion()).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
  })

  it('hands the focus back to the editor when the Stop held it', async () => {
    const { store } = setup()
    act(() => {
      store.applyFrame(statusFrame('s1', 'running'))
      store.applyFrame(permissionFrame('p1', 's1'))
    })
    const stop = screen.getByRole('button', { name: 'Stop' })
    stop.focus()
    expect(document.activeElement).toBe(stop)
    act(() => store.resolvePermission('p1'))
    expect(approvalRegion()).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(editor()))
  })

  it('gives the next card the focus the Stop held, without a toast', () => {
    const { store, push } = setup()
    act(() => {
      store.applyFrame(statusFrame('s1', 'running'))
      store.applyFrame(permissionFrame('p1', 's1'))
      store.applyFrame(permissionFrame('p2', 's1'))
    })
    screen.getByRole('button', { name: 'Stop' }).focus()
    act(() => store.resolvePermission('p1'))
    const second = approvalRegion()
    expect(second).toHaveAttribute('data-approval', 'p2')
    expect(document.activeElement).toBe(second)
    expect(push).not.toHaveBeenCalled()
  })

  it('moves the focus of a leaving Stop to the card that stays', () => {
    const { store } = setup()
    act(() => {
      store.applyFrame(statusFrame('s1', 'running'))
      store.applyFrame(permissionFrame('p1', 's1'))
    })
    const card = approvalRegion()
    screen.getByRole('button', { name: 'Stop' }).focus()
    act(() => store.applyFrame(statusFrame('s1', 'idle')))
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
    expect(document.activeElement).toBe(card)
  })

  it('says a card arrived once when it mounts with one under StrictMode', () => {
    const store = createAppStore(memoryStorage())
    store.applyBootstrap(bootstrap)
    act(() => store.selectSession('s1'))
    act(() => store.applyFrame(permissionFrame('p1', 's1')))
    const toasts = createToasts()
    const push = vi.spyOn(toasts, 'push')
    const resolver: Resolver = {
      permission: async () => undefined,
      answer: async () => undefined,
      dismiss: async () => undefined,
    }
    render(
      <StrictMode>
        <ToastContext.Provider value={toasts}>
          <button type="button" autoFocus>
            Elsewhere
          </button>
          <InteractionDock sessionId="s1" store={store} resolver={resolver} onCardClosed={() => undefined} />
        </ToastContext.Provider>
      </StrictMode>,
    )
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' })
    expect(document.activeElement).toBe(elsewhere)
    expect(push).toHaveBeenCalledTimes(1)
    expect(push).toHaveBeenCalledWith('info', approvalArrivalText)
  })

  it('says nothing when the person opens a session that already has a card', () => {
    const { store, push } = setup()
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' })
    elsewhere.focus()
    act(() => store.applyFrame(permissionFrame('p2', 's2')))
    expect(push).not.toHaveBeenCalled()
    act(() => store.selectSession('s2'))
    expect(approvalRegion()).toHaveAttribute('data-approval', 'p2')
    // The card was already waiting: opening its session is navigation, not
    // an arrival, so nothing is announced and the focus stays where it was.
    expect(push).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(elsewhere)
  })

  it('says a card arrived once per request', () => {
    const { store, push } = setup()
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' })
    elsewhere.focus()
    act(() => store.applyFrame(questionFrame('b1', 's1')))
    expect(push).toHaveBeenNthCalledWith(1, 'info', questionArrivalText)
    act(() => store.applyFrame(permissionFrame('p1', 's1')))
    expect(push).toHaveBeenNthCalledWith(2, 'info', approvalArrivalText)
    act(() => store.resolvePermission('p1'))
    // The question is in front again, in the same session: it was announced
    // when it arrived, so it is not announced twice.
    expect(screen.getByRole('region', { name: 'Which theme?' })).toBeInTheDocument()
    expect(push).toHaveBeenCalledTimes(2)
  })
})
