import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { streamedSourceInterval } from '../chat/useStreamedSource'
import type { WireMessage } from '../store/app'
import { scrollState, stubLayout } from '../test/layout'
import { ToolEnvironmentProvider } from '../tools/environment'
import Conversation, { type ConversationProps } from './Conversation'
import buttonCss from './BackToBottom.module.css?raw'
import conversationStyles from './Conversation.module.css'
import conversationCss from './Conversation.module.css?raw'
import { createFollowHold } from './followHold'

function entry(id: string, value: string, role = 'assistant'): WireMessage {
  return {
    id,
    role,
    session_id: 's1',
    parts: [{ type: 'text', data: { text: value } }],
    created_at: 1,
    updated_at: 1,
  }
}

const messages = [entry('m1', 'hello', 'user'), entry('m2', 'hi there')]

function props(overrides: Partial<ConversationProps> = {}): ConversationProps {
  return {
    sessionId: 's1',
    title: 't',
    messages,
    hasMore: false,
    loadingOlder: false,
    onLoadOlder: vi.fn(),
    ...overrides,
  }
}

// articles is the log's message list in the order it renders. The copy
// action belongs to the message's frame, not to the text it draws, so its
// caption is taken out before the text is read.
function articles(): string[] {
  return screen.getAllByRole('article').map((element) => {
    const copy = element.cloneNode(true) as HTMLElement
    for (const node of copy.querySelectorAll('button[aria-label="Copy message"], [data-working]')) {
      node.remove()
    }
    return copy.textContent ?? ''
  })
}

let restore: () => void = () => undefined

beforeEach(() => {
  restore = stubLayout({ viewport: 600, row: 60 })
})

afterEach(() => {
  restore()
  vi.useRealTimers()
})

describe('Conversation', () => {
  it('renders the session title and its messages in order', () => {
    render(<Conversation {...props({ title: 'Port the parser' })} />)
    expect(screen.getByRole('heading', { name: 'Port the parser' })).toBeInTheDocument()
    expect(articles()).toEqual(['hello', 'hi there'])
  })

  it('asks for a session when none is open', () => {
    render(<Conversation {...props({ sessionId: null })} />)
    expect(screen.getByText('Select a session')).toBeInTheDocument()
  })

  it('names a session that has no title yet', () => {
    render(<Conversation {...props({ title: '' })} />)
    expect(screen.getByRole('heading', { name: 'Untitled session' })).toBeInTheDocument()
  })

  it('offers the older page only when there is one', async () => {
    const onLoadOlder = vi.fn()
    const { rerender } = render(<Conversation {...props({ hasMore: true, onLoadOlder })} />)
    await userEvent.click(screen.getByRole('button', { name: 'Load older messages' }))
    expect(onLoadOlder).toHaveBeenCalledOnce()
    rerender(<Conversation {...props({ hasMore: false })} />)
    expect(screen.queryByRole('button', { name: 'Load older messages' })).toBeNull()
    expect(screen.getByText('Start of the session')).toBeInTheDocument()
  })

  it('disables the button while a page is in flight and shows a failure', () => {
    render(<Conversation {...props({ hasMore: true, loadingOlder: true, error: 'no such session' })} />)
    expect(screen.getByRole('button', { name: 'Loading…' })).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent('no such session')
  })

  it('names the log for assistive technology', () => {
    render(<Conversation {...props()} />)
    expect(screen.getByRole('log', { name: 'Conversation log' })).toBeInTheDocument()
  })

  it('renders only the rows in view', () => {
    const many = Array.from({ length: 300 }, (_, index) => entry(`m${index}`, `message ${index}`))
    render(<Conversation {...props({ messages: many })} />)
    const rendered = screen.getAllByRole('article').length
    expect(rendered).toBeGreaterThan(0)
    expect(rendered).toBeLessThan(40)
  })

  // The chat spins the way the TUI does while a turn is still being written,
  // and holds still once it settles.
  it('spins in the chat while a turn is live, and not once it is idle', () => {
    const { rerender } = render(<Conversation {...props({ status: 'running' })} />)
    expect(
      screen.getByTestId('conversation-log').querySelector('[data-working]'),
      'a live turn spins',
    ).not.toBeNull()
    rerender(<Conversation {...props({ status: 'idle' })} />)
    expect(
      screen.getByTestId('conversation-log').querySelector('[data-working]'),
      'a settled turn holds still',
    ).toBeNull()
  })

  it('follows a reply that grows in place while the log is at its end', () => {
    const { rerender } = render(<Conversation {...props()} />)
    const log = screen.getByTestId('conversation-log')
    scrollState(log, { scrollTop: 4400, scrollHeight: 5000, clientHeight: 600 })
    fireEvent.scroll(log)
    ;(log as { scrollHeight: number }).scrollHeight = 5600
    // Same id, more text: M1 followed only a new id.
    rerender(
      <Conversation {...props({ messages: [messages[0], entry('m2', 'hi there, and more')] })} />,
    )
    expect(log.scrollTop).toBe(5600)
    expect(screen.queryByRole('button', { name: 'Back to bottom' })).toBeNull()
  })

  it('stays where the reader scrolled while a reply grows, and jumps back on request', async () => {
    const { rerender } = render(<Conversation {...props()} />)
    const log = screen.getByTestId('conversation-log')
    scrollState(log, { scrollTop: 1000, scrollHeight: 5000, clientHeight: 600 })
    fireEvent.scroll(log)
    ;(log as { scrollHeight: number }).scrollHeight = 5600
    rerender(
      <Conversation {...props({ messages: [messages[0], entry('m2', 'hi there, and more')] })} />,
    )
    expect(log.scrollTop).toBe(1000)
    await userEvent.click(screen.getByRole('button', { name: 'Back to bottom' }))
    expect(log.scrollTop).toBe(5600)
  })

  // A streamed delta lands in the message view, not in the log: the log's
  // own commit only sees the old height. The virtualizer's own measurement
  // follows the React tick in jsdom, so the child's next DOM mutation is
  // made directly after the streamed-source pass: only the observer's
  // microtask can move the scroll top for it.
  it('follows a child-only streamed tick while pinned', async () => {
    vi.useFakeTimers()
    const { rerender } = render(<Conversation {...props({ status: 'running' })} />)
    const log = screen.getByTestId('conversation-log')
    scrollState(log, { scrollTop: 4400, scrollHeight: 5000, clientHeight: 600 })
    fireEvent.scroll(log)
    rerender(
      <Conversation
        {...props({ status: 'running', messages: [messages[0], entry('m2', 'hi there, and more')] })}
      />,
    )
    ;(log as { scrollHeight: number }).scrollHeight = 5600
    await act(async () => {
      await vi.advanceTimersByTimeAsync(streamedSourceInterval)
      await Promise.resolve()
    })
    // Reset to the old end: the next mutation is the child-only tick.
    log.scrollTop = 5000
    const text = screen.getByText('hi there, and more')
    await act(async () => {
      text.textContent = 'hi there, and even more'
      await Promise.resolve()
    })
    expect(log.scrollTop).toBe(5600)
  })

  it('stays put for a child-only streamed tick when the reader scrolled up', async () => {
    vi.useFakeTimers()
    const { rerender } = render(<Conversation {...props({ status: 'running' })} />)
    const log = screen.getByTestId('conversation-log')
    scrollState(log, { scrollTop: 1000, scrollHeight: 5000, clientHeight: 600 })
    fireEvent.scroll(log)
    rerender(
      <Conversation
        {...props({ status: 'running', messages: [messages[0], entry('m2', 'hi there, and more')] })}
      />,
    )
    ;(log as { scrollHeight: number }).scrollHeight = 5600
    await act(async () => {
      await vi.advanceTimersByTimeAsync(streamedSourceInterval)
      await Promise.resolve()
    })
    const text = screen.getByText('hi there, and more')
    await act(async () => {
      text.textContent = 'hi there, and even more'
      await Promise.resolve()
    })
    expect(log.scrollTop).toBe(1000)
    expect(screen.getByRole('button', { name: 'Back to bottom' })).toBeInTheDocument()
  })

  it('keeps the old first message in place when an older page is prepended', () => {
    vi.useFakeTimers()
    const { rerender } = render(<Conversation {...props({ hasMore: true })} />)
    const log = screen.getByTestId('conversation-log')
    scrollState(log, { scrollTop: 1000, scrollHeight: 5000, clientHeight: 600 })
    fireEvent.scroll(log)
    // The virtualizer measures no new row while a scroll is in flight, and
    // holds that state for its reset delay. A page arrives after the
    // reader's scroll has settled, not inside it.
    act(() => {
      vi.advanceTimersByTime(200)
    })
    rerender(
      <Conversation
        {...props({ messages: [entry('m0', 'first words', 'user'), ...messages], hasMore: false })}
      />,
    )
    // Every row measures 60: the old first message moved down one row.
    expect(log.scrollTop).toBe(1060)
  })

  it('anchors a prepend past a message that draws nothing', () => {
    vi.useFakeTimers()
    const resultOnly: WireMessage = {
      id: 'r1',
      role: 'tool',
      session_id: 's1',
      parts: [{ type: 'tool_result', data: { tool_call_id: 'tc-1', name: 'bash', content: 'ok' } }],
      created_at: 1,
      updated_at: 1,
    }
    const { rerender } = render(<Conversation {...props({ messages: [messages[0]], hasMore: true })} />)
    const log = screen.getByTestId('conversation-log')
    scrollState(log, { scrollTop: 1000, scrollHeight: 5000, clientHeight: 600 })
    fireEvent.scroll(log)
    act(() => {
      vi.advanceTimersByTime(200)
    })
    // The page holds a message that draws nothing; the rows the log keeps
    // still start with the old first message.
    rerender(
      <Conversation
        {...props({ messages: [entry('m0', 'first words', 'user'), resultOnly, messages[0]], hasMore: false })}
      />,
    )
    expect(log.scrollTop).toBe(1060)
  })

  it('marks a tool call done from a result in a later message', () => {
    render(
      <Conversation
        {...props({
          messages: [
            {
              ...messages[1],
              parts: [{ type: 'tool_call', data: { id: 'tc-1', name: 'bash', input: '{}', finished: true } }],
            },
            { ...messages[0], id: 'm3', parts: [{ type: 'tool_result', data: { tool_call_id: 'tc-1', content: 'ok' } }] },
          ],
        })}
      />,
    )
    expect(screen.getByText('Done')).toBeInTheDocument()
    expect(screen.getAllByRole('article')).toHaveLength(1)
  })

  it('runs only the turn after the last user message of a live session', () => {
    render(
      <Conversation
        {...props({
          status: 'running',
          messages: [
            { ...messages[0], parts: [{ type: 'tool_call', data: { id: 'tc-1', name: 'bash', input: '{}', finished: true } }] },
            { ...messages[1], parts: [{ type: 'tool_call', data: { id: 'tc-2', name: 'view', input: '{}', finished: true } }] },
          ],
        })}
      />,
    )
    // The earlier turn has moved past its call; only the last one can run.
    expect(screen.getByText('Interrupted')).toBeInTheDocument()
    expect(screen.getByText('Running')).toBeInTheDocument()
  })

  it('keeps keyboard focus inside an open tool row while a reply streams', async () => {
    const longError = Array.from({ length: 50 }, (_, index) => `error ${index + 1}`).join('\n')
    const calling: WireMessage = {
      ...messages[1],
      id: 'm1',
      parts: [{ type: 'tool_call', data: { id: 'tc-1', name: 'bash', input: '{"command":"ls"}', finished: true } }],
    }
    const failed: WireMessage = {
      ...messages[0],
      id: 'm2',
      role: 'tool',
      parts: [
        { type: 'tool_result', data: { tool_call_id: 'tc-1', name: 'bash', content: longError, is_error: true } },
      ],
    }
    const { rerender } = render(
      <ToolEnvironmentProvider>
        <Conversation {...props({ messages: [calling, failed, entry('m3', 'first words')] })} />
      </ToolEnvironmentProvider>,
    )
    await userEvent.click(screen.getByRole('button', { name: /Bash/ }))
    const showAll = screen.getByRole('button', { name: 'Show all 50 lines' })
    showAll.focus()
    expect(showAll).toHaveFocus()
    rerender(
      <ToolEnvironmentProvider>
        <Conversation
          {...props({ messages: [calling, failed, entry('m3', 'first words, and more')] })}
        />
      </ToolEnvironmentProvider>,
    )
    expect(screen.getByRole('button', { name: 'Show all 50 lines' })).toBe(showAll)
    expect(showAll).toHaveFocus()
  })

  it('keeps the focused row mounted through a window blur while following', async () => {
    const longError = Array.from({ length: 50 }, (_, index) => `error ${index + 1}`).join('\n')
    const calling: WireMessage = {
      ...messages[1],
      id: 'm1',
      parts: [{ type: 'tool_call', data: { id: 'tc-1', name: 'bash', input: '{"command":"ls"}', finished: true } }],
    }
    const failed: WireMessage = {
      ...messages[0],
      id: 'm2',
      role: 'tool',
      parts: [
        { type: 'tool_result', data: { tool_call_id: 'tc-1', name: 'bash', content: longError, is_error: true } },
      ],
    }
    const later = Array.from({ length: 40 }, (_, index) => entry(`later-${index}`, `reply ${index}`))
    const { rerender } = render(
      <ToolEnvironmentProvider>
        <Conversation {...props({ messages: [calling, failed] })} />
      </ToolEnvironmentProvider>,
    )
    await userEvent.click(screen.getByRole('button', { name: /Bash/ }))
    const showAll = screen.getByRole('button', { name: 'Show all 50 lines' })
    showAll.focus()
    expect(showAll).toHaveFocus()
    // A window blur leaves the focus inside the row; it must not unpin it.
    fireEvent.blur(window)

    rerender(
      <ToolEnvironmentProvider>
        <Conversation {...props({ messages: [calling, failed, ...later] })} />
      </ToolEnvironmentProvider>,
    )
    // The log follows to the end, far past the focused row's window.
    const log = screen.getByTestId('conversation-log')
    scrollState(log, { scrollTop: 1920, scrollHeight: 2520, clientHeight: 600 })
    fireEvent.scroll(log)
    expect(screen.getByRole('button', { name: 'Show all 50 lines' })).toBe(showAll)
    expect(showAll).toHaveFocus()
  })

  it('keeps the focused row mounted when an older page is prepended', async () => {
    const longError = Array.from({ length: 50 }, (_, index) => `error ${index + 1}`).join('\n')
    const calling: WireMessage = {
      ...messages[1],
      id: 'm1',
      parts: [{ type: 'tool_call', data: { id: 'tc-1', name: 'bash', input: '{"command":"ls"}', finished: true } }],
    }
    const failed: WireMessage = {
      ...messages[0],
      id: 'm2',
      role: 'tool',
      parts: [
        { type: 'tool_result', data: { tool_call_id: 'tc-1', name: 'bash', content: longError, is_error: true } },
      ],
    }
    const older = Array.from({ length: 20 }, (_, index) => entry(`older-${index}`, `older reply ${index}`))
    const { rerender } = render(
      <ToolEnvironmentProvider>
        <Conversation {...props({ messages: [calling, failed] })} />
      </ToolEnvironmentProvider>,
    )
    await userEvent.click(screen.getByRole('button', { name: /Bash/ }))
    const showAll = screen.getByRole('button', { name: 'Show all 50 lines' })
    showAll.focus()
    expect(showAll).toHaveFocus()

    // The prepend moves the row past the overscan window with no focus
    // event to renumber it; its key is what keeps it mounted.
    rerender(
      <ToolEnvironmentProvider>
        <Conversation {...props({ messages: [...older, calling, failed] })} />
      </ToolEnvironmentProvider>,
    )
    expect(screen.getByRole('button', { name: 'Show all 50 lines' })).toBe(showAll)
    expect(showAll).toHaveFocus()
  })

  it('moves the focus to the log when Back to bottom is pressed from the keyboard', async () => {
    render(<Conversation {...props()} />)
    const log = screen.getByTestId('conversation-log')
    scrollState(log, { scrollTop: 1000, scrollHeight: 5000, clientHeight: 600 })
    fireEvent.scroll(log)
    const back = screen.getByRole('button', { name: 'Back to bottom' })
    back.focus()
    await userEvent.keyboard('{Enter}')
    expect(screen.queryByRole('button', { name: 'Back to bottom' })).toBeNull()
    expect(log).toHaveFocus()
  })

  it('gives a message that draws nothing no row', () => {
    const resultOnly: WireMessage = {
      id: 'r1',
      role: 'tool',
      session_id: 's1',
      parts: [{ type: 'tool_result', data: { tool_call_id: 'tc-1', name: 'bash', content: 'ok' } }],
      created_at: 1,
      updated_at: 1,
    }
    const hiddenOnly: WireMessage = {
      id: 'h1',
      role: 'assistant',
      session_id: 's1',
      parts: [{ type: 'text', data: { text: 'the environment', hidden: true } }],
      created_at: 1,
      updated_at: 1,
    }
    const { container } = render(
      <Conversation {...props({ messages: [messages[0], resultOnly, hiddenOnly, messages[1]] })} />,
    )
    expect(articles()).toEqual(['hello', 'hi there'])
    // The edge row and the two messages that draw; nothing else is a row.
    expect(container.querySelectorAll('[data-index]')).toHaveLength(3)
  })

  it('streams under StrictMode without losing the newest text', () => {
    vi.useFakeTimers()
    const { rerender } = render(
      <StrictMode>
        <Conversation {...props({ status: 'running' })} />
      </StrictMode>,
    )
    rerender(
      <StrictMode>
        <Conversation
          {...props({ status: 'running', messages: [messages[0], entry('m2', 'hi there, and more')] })}
        />
      </StrictMode>,
    )
    // The streaming row holds the new text back for one pass, then shows it.
    expect(screen.queryByText('hi there, and more')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(streamedSourceInterval)
    })
    expect(screen.getByText('hi there, and more')).toBeInTheDocument()
  })

  // The header carries the context ring, the tokens in use and the cost.
  it('shows the session usage in its header', () => {
    render(
      <Conversation
        {...props({
          usage: { promptTokens: 43800, completionTokens: 0, cost: 0.5, contextWindow: 200000 },
        })}
      />,
    )
    const summary = screen.getByTestId('usage-summary')
    expect(summary).toHaveTextContent('43.8K tokens')
    expect(summary).toHaveTextContent('$0.50')
  })

  it('moves the footer to the last drawn assistant message of the turn', () => {
    const turn: WireMessage[] = [
      {
        id: 'u1',
        role: 'user',
        session_id: 's1',
        parts: [{ type: 'text', data: { text: 'go' } }],
        created_at: 100,
        updated_at: 100,
      },
      {
        id: 'a1',
        role: 'assistant',
        session_id: 's1',
        parts: [{ type: 'text', data: { text: 'working' } }],
        created_at: 101,
        updated_at: 101,
      },
      {
        id: 'a2',
        role: 'assistant',
        session_id: 's1',
        parts: [{ type: 'finish', data: { reason: 'end_turn', time: 125 } }],
        created_at: 125,
        updated_at: 125,
        model: 'claude-sonnet',
      },
    ]
    render(<Conversation {...props({ messages: turn })} />)
    // The message that ends the turn draws nothing, so it has no row.
    expect(screen.getAllByRole('article')).toHaveLength(2)
    const footer = screen.getByText('claude-sonnet · 25s')
    expect(footer.closest('article')).toHaveAttribute('data-role', 'assistant')
    expect(footer.closest('article')).toHaveTextContent('working')
  })

  it('drops the footer when no assistant message in the turn draws', () => {
    const turn: WireMessage[] = [
      {
        id: 'u1',
        role: 'user',
        session_id: 's1',
        parts: [{ type: 'text', data: { text: 'go' } }],
        created_at: 100,
        updated_at: 100,
      },
      {
        id: 'a2',
        role: 'assistant',
        session_id: 's1',
        parts: [{ type: 'finish', data: { reason: 'end_turn', time: 125 } }],
        created_at: 125,
        updated_at: 125,
        model: 'claude-sonnet',
      },
    ]
    render(<Conversation {...props({ messages: turn })} />)
    expect(screen.queryByText('claude-sonnet · 25s')).toBeNull()
    expect(screen.getAllByRole('article')).toHaveLength(1)
  })

  it('reads the footer under the message that ends a turn', () => {
    const turn: WireMessage[] = [
      { id: 'u1', role: 'user', session_id: 's1', parts: [], created_at: 100, updated_at: 100 },
      {
        id: 'a1',
        role: 'assistant',
        session_id: 's1',
        parts: [
          { type: 'text', data: { text: 'Done.' } },
          { type: 'finish', data: { reason: 'end_turn', time: 125 } },
        ],
        created_at: 101,
        updated_at: 125,
        model: 'claude-sonnet',
      },
    ]
    render(<Conversation {...props({ messages: turn })} />)
    expect(screen.getByText('claude-sonnet · 25s')).toBeInTheDocument()
    expect(screen.getByText('claude-sonnet · 25s').closest('article')).toHaveAttribute(
      'data-role',
      'assistant',
    )
  })

  it('stays put when the reader opens a tool row in the last message while pinned', async () => {
    const hold = createFollowHold()
    const withCall: WireMessage = {
      ...entry('m2', 'running it'),
      parts: [
        { type: 'text', data: { text: 'running it' } },
        { type: 'tool_call', data: { id: 'tc-1', name: 'bash', input: '{"command":"ls"}', finished: true } },
      ],
    }
    render(
      <ToolEnvironmentProvider onReaderExpand={hold.hold}>
        <Conversation {...props({ messages: [messages[0], withCall], followHold: hold })} />
      </ToolEnvironmentProvider>,
    )
    const log = screen.getByTestId('conversation-log')
    scrollState(log, { scrollTop: 4400, scrollHeight: 5000, clientHeight: 600 })
    fireEvent.scroll(log)
    // jsdom neither clamps a scroll top to the end nor drains the scroll
    // render's observer before a pointer sequence: settle both, then put
    // the view back at its end before the row opens.
    await act(async () => {})
    log.scrollTop = 4400
    ;(log as { scrollHeight: number }).scrollHeight = 5600
    await userEvent.click(screen.getByRole('button', { name: /Bash/ }))
    expect(log.scrollTop).toBe(4400)
    expect(screen.getByRole('button', { name: 'Back to bottom' })).toBeInTheDocument()
  })

  it('jumps to a turn from the rail and stops following', async () => {
    const many = [entry('u1', 'first ask', 'user'), entry('a1', 'one'), entry('u2', 'second ask', 'user'), entry('a2', 'two')]
    render(<Conversation {...props({ messages: many })} />)
    const log = screen.getByTestId('conversation-log')
    scrollState(log, { scrollTop: 4400, scrollHeight: 5000, clientHeight: 600 })
    fireEvent.scroll(log)
    await userEvent.click(screen.getByRole('button', { name: 'Turn 1: first ask' }))
    // Row 0 of the virtualizer is the history edge, so the first message's
    // row starts one estimated row down.
    expect(log.scrollTop).toBeLessThan(4400)
    expect(screen.getByRole('button', { name: 'Back to bottom' })).toBeInTheDocument()
  })

  it('pads every row beside the rail once two turns are loaded', () => {
    const many = [
      entry('u1', 'first ask', 'user'),
      entry('a1', 'one'),
      entry('u2', 'second ask', 'user'),
      entry('a2', 'two'),
    ]
    const rows = (): HTMLElement[] => [
      ...screen.getByTestId('conversation-log').querySelectorAll<HTMLElement>('[data-index]'),
    ]
    const { unmount } = render(<Conversation {...props({ messages: many })} />)
    expect(rows().length).toBeGreaterThan(0)
    expect(rows().every((row) => row.classList.contains(conversationStyles.rowPadded))).toBe(true)

    unmount()
    render(<Conversation {...props({ messages })} />)
    expect(rows().length).toBeGreaterThan(0)
    expect(rows().some((row) => row.classList.contains(conversationStyles.rowPadded))).toBe(false)
  })

  it('re-pins when an opened row still leaves the log at its end', async () => {
    vi.useFakeTimers()
    const hold = createFollowHold()
    const withCall: WireMessage = {
      ...entry('m2', 'running it'),
      parts: [
        { type: 'text', data: { text: 'running it' } },
        { type: 'tool_call', data: { id: 'tc-1', name: 'bash', input: '{"command":"ls"}', finished: true } },
      ],
    }
    render(
      <ToolEnvironmentProvider onReaderExpand={hold.hold}>
        <Conversation {...props({ messages: [messages[0], withCall], followHold: hold })} />
      </ToolEnvironmentProvider>,
    )
    const log = screen.getByTestId('conversation-log')
    // A short log: the opened row grows, but the view is still at its end.
    scrollState(log, { scrollTop: 0, scrollHeight: 500, clientHeight: 600 })
    fireEvent.scroll(log)
    fireEvent.click(screen.getByRole('button', { name: /Bash/ }))
    expect(screen.getByRole('button', { name: 'Back to bottom' })).toBeInTheDocument()
    // The click-time height is not evidence: the first post-click frame
    // only casts the first of the two agreeing votes.
    act(() => {
      vi.advanceTimersToNextFrame()
    })
    expect(screen.getByRole('button', { name: 'Back to bottom' })).toBeInTheDocument()
    act(() => {
      vi.advanceTimersToNextFrame()
    })
    expect(screen.queryByRole('button', { name: 'Back to bottom' })).toBeNull()

    // Pinned again: the next growth of the reply is followed to its end.
    ;(log as { scrollHeight: number }).scrollHeight = 900
    const text = screen.getByText('running it')
    await act(async () => {
      text.textContent = 'running it, and more'
      await Promise.resolve()
    })
    expect(log.scrollTop).toBe(900)
  })

  it('waits for an opened row to settle before re-pinning the log', () => {
    vi.useFakeTimers()
    const hold = createFollowHold()
    const withCall: WireMessage = {
      ...entry('m2', 'running it'),
      parts: [
        { type: 'text', data: { text: 'running it' } },
        { type: 'tool_call', data: { id: 'tc-1', name: 'bash', input: '{"command":"ls"}', finished: true } },
      ],
    }
    render(
      <ToolEnvironmentProvider onReaderExpand={hold.hold}>
        <Conversation {...props({ messages: [messages[0], withCall], followHold: hold })} />
      </ToolEnvironmentProvider>,
    )
    const log = screen.getByTestId('conversation-log')
    scrollState(log, { scrollTop: 4400, scrollHeight: 5000, clientHeight: 600 })
    fireEvent.scroll(log)
    fireEvent.click(screen.getByRole('button', { name: /Bash/ }))
    // The first frame still reads the click-time height: the body has not
    // laid out yet. That frame must not re-pin, or the log follows the
    // very growth the reader asked to see.
    act(() => {
      vi.advanceTimersToNextFrame()
    })
    expect(screen.getByRole('button', { name: 'Back to bottom' })).toBeInTheDocument()
    // The rest lands past the slack: still no re-pin.
    ;(log as { scrollHeight: number }).scrollHeight = 5040
    act(() => {
      vi.advanceTimersToNextFrame()
    })
    expect(screen.getByRole('button', { name: 'Back to bottom' })).toBeInTheDocument()
  })

  it('re-pins a staged growth that still fits the slack once it settles', () => {
    vi.useFakeTimers()
    const hold = createFollowHold()
    const withCall: WireMessage = {
      ...entry('m2', 'running it'),
      parts: [
        { type: 'text', data: { text: 'running it' } },
        { type: 'tool_call', data: { id: 'tc-1', name: 'bash', input: '{"command":"ls"}', finished: true } },
      ],
    }
    render(
      <ToolEnvironmentProvider onReaderExpand={hold.hold}>
        <Conversation {...props({ messages: [messages[0], withCall], followHold: hold })} />
      </ToolEnvironmentProvider>,
    )
    const log = screen.getByTestId('conversation-log')
    scrollState(log, { scrollTop: 4400, scrollHeight: 5000, clientHeight: 600 })
    fireEvent.scroll(log)
    fireEvent.click(screen.getByRole('button', { name: /Bash/ }))
    ;(log as { scrollHeight: number }).scrollHeight = 5010
    act(() => {
      vi.advanceTimersToNextFrame()
    })
    ;(log as { scrollHeight: number }).scrollHeight = 5020
    act(() => {
      vi.advanceTimersToNextFrame()
    })
    expect(screen.getByRole('button', { name: 'Back to bottom' })).toBeInTheDocument()
    // Two frames without growth settle the height; the 20px gap is inside
    // the slack, so the log re-pins.
    act(() => {
      vi.advanceTimersToNextFrame()
    })
    act(() => {
      vi.advanceTimersToNextFrame()
    })
    expect(screen.queryByRole('button', { name: 'Back to bottom' })).toBeNull()
  })

  it('keeps the picked turn current when the browser caps the jump at the end', async () => {
    const many = [
      entry('u1', 'first ask', 'user'),
      entry('a1', 'one'),
      entry('u2', 'second ask', 'user'),
      entry('a2', 'two'),
    ]
    render(<Conversation {...props({ messages: many })} />)
    const log = screen.getByTestId('conversation-log')
    // The log cannot scroll: the browser keeps its top at the end.
    let top = 0
    Object.defineProperty(log, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = Math.min(value, 0)
      },
    })
    Object.defineProperty(log, 'scrollHeight', { configurable: true, writable: true, value: 300 })
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 600 })
    fireEvent.scroll(log)
    await userEvent.click(screen.getByRole('button', { name: 'Turn 1: first ask' }))
    // The browser sends the jump's own scroll event after capping the top.
    fireEvent.scroll(log)
    expect(screen.getByRole('button', { name: 'Turn 1: first ask' })).toHaveAttribute(
      'aria-current',
      'true',
    )
  })

  it('keeps Back to bottom away when a rail jump stays at the end', async () => {
    const many = [
      entry('u1', 'first ask', 'user'),
      entry('a1', 'one'),
      entry('u2', 'second ask', 'user'),
      entry('a2', 'two'),
    ]
    render(<Conversation {...props({ messages: many })} />)
    const log = screen.getByTestId('conversation-log')
    // The whole log fits: every rail jump stays at the end, and jsdom fires
    // no scroll event for a top that did not move, so nothing else can
    // clear the away state.
    scrollState(log, { scrollTop: 0, scrollHeight: 300, clientHeight: 600 })
    fireEvent.scroll(log)
    await userEvent.click(screen.getByRole('button', { name: 'Turn 2: second ask' }))
    expect(screen.queryByRole('button', { name: 'Back to bottom' })).toBeNull()
  })

  it('offers Retry under a canceled last turn and announces the end', () => {
    const onRetry = vi.fn()
    const canceled: WireMessage = {
      ...entry('m2', 'half'),
      parts: [{ type: 'text', data: { text: 'half' } }, { type: 'finish', data: { reason: 'canceled', time: 2 } }],
    }
    const { rerender } = render(<Conversation {...props({ status: 'running', messages: [messages[0], canceled] })} />)
    // A turn still running offers no retry: the session is not idle.
    expect(screen.queryByRole('button', { name: 'Retry the last prompt' })).toBeNull()
    rerender(
      <Conversation
        {...props({ status: 'idle', messages: [messages[0], canceled], endOfTurn: { error: null, onRetry, onDismissError: vi.fn() } })}
      />,
    )
    expect(screen.getByRole('status', { name: 'Reply status' })).toHaveTextContent('Reply canceled.')
    expect(screen.getByRole('button', { name: 'Retry the last prompt' })).toBeInTheDocument()
    expect(screen.getByTestId('conversation-log')).toHaveAttribute('aria-live', 'off')
  })

  it('offers no Retry while a turn is queued', () => {
    const canceled: WireMessage = {
      ...entry('m2', 'half'),
      parts: [{ type: 'text', data: { text: 'half' } }, { type: 'finish', data: { reason: 'canceled', time: 2 } }],
    }
    render(
      <Conversation
        {...props({
          status: 'queued',
          messages: [messages[0], canceled],
          endOfTurn: { error: null, onRetry: vi.fn(), onDismissError: vi.fn() },
        })}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Retry the last prompt' })).toBeNull()
  })

  it('keeps a new error row in view while the log is pinned at its end', () => {
    const onDismissError = vi.fn()
    const { rerender } = render(<Conversation {...props()} />)
    const log = screen.getByTestId('conversation-log')
    scrollState(log, { scrollTop: 4400, scrollHeight: 5000, clientHeight: 600 })
    fireEvent.scroll(log)
    rerender(
      <Conversation
        {...props({
          endOfTurn: {
            error: { session_id: 's1', code: 'prompt_failed', error: 'The prompt could not run.' },
            onRetry: null,
            onDismissError,
          },
        })}
      />,
    )
    // The row lives in the log after the last turn...
    expect(within(log).getByRole('alert')).toHaveTextContent('The prompt could not run.')
    // ...and the pinned log follows it into view.
    expect(log.scrollTop).toBe(5000)
  })

  it('asks the container to dismiss the session error', async () => {
    const onDismissError = vi.fn()
    render(
      <Conversation
        {...props({
          endOfTurn: {
            error: { session_id: 's1', code: 'prompt_failed', error: 'The prompt could not run.' },
            onRetry: null,
            onDismissError,
          },
        })}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(onDismissError).toHaveBeenCalledOnce()
  })

  it('hides the error row Retry while a turn is running', () => {
    render(
      <Conversation
        {...props({
          status: 'running',
          endOfTurn: {
            error: { session_id: 's1', code: 'prompt_failed', error: 'The prompt could not run.' },
            onRetry: vi.fn(),
            onDismissError: vi.fn(),
          },
        })}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('The prompt could not run.')
    expect(screen.queryByRole('button', { name: 'Retry the last prompt' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument()
  })
})

// declarationsOf answers the body of the one rule with this selector, read
// from the sheet: jsdom lays nothing out and has no :has(), so a gutter pin
// reads the CSS text.
function declarationsOf(sheet: string, selector: string): string {
  const source = sheet.replace(/\/\*[\s\S]*?\*\//g, '')
  for (const block of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const candidate of block[1].split(',').map((entry) => entry.trim())) {
      if (candidate === selector) {
        return block[2].replace(/\s+/g, ' ').trim()
      }
    }
  }
  return ''
}

// The docked panel takes the body's end gutter (Ruling R6a). The rows keep
// clear of it, and so does the Back to bottom button, which would otherwise
// sit under a tall panel with no way to press it.
describe("the docked panel's gutter", () => {
  const docked = ".body:has([data-session-panel='docked']:not([hidden]))"

  it('moves the rows clear of a docked panel with content', () => {
    expect(declarationsOf(conversationCss, `${docked} .row`), 'the rows keep clear').toContain(
      'padding-right: 348px',
    )
  })

  it('moves Back to bottom clear of it, so a tall panel never covers the button', () => {
    expect(declarationsOf(conversationCss, `${docked} [data-back-to-bottom]`), 'the button keeps clear').toContain(
      'right: 348px',
    )
    expect(declarationsOf(buttonCss, '.toEnd'), 'and sits where it always did otherwise').toContain('right: 16px')
  })
})
