import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import { teamStateSchema } from '../api/wire'
import { stubResizeObserver } from '../test/layout'
import { SessionPanelContext, type SessionPanelServices } from './control'
import SessionPanel from './SessionPanel'
import SessionPanelHost from './SessionPanelHost'
import { teamSection } from './TeamSection'
import { panelServices } from './testing'
import { maxTeamMessageBytes } from './team'

const board = teamStateSchema.parse({
  team_id: 't',
  members: [{ id: 'm1', name: 'alice', role: 'teammate', description: 'Ports the parser', parent_session_id: 's1', status: 'running' }],
  tasks: [
    { id: 'k1', revision: 1, subject: 'Port the parser', description: 'Move Parse.', status: 'in_progress', owner_name: 'alice', session_id: 's1' },
    { id: 'k2', revision: 1, subject: 'Write tests', status: 'pending', blocked_by: ['k1'], session_id: 's1' },
    { id: 'k3', revision: 1, subject: 'Map the parser', status: 'completed', session_id: 's1' },
  ],
})

function mount(panel: SessionPanelServices = panelServices()) {
  act(() => panel.store.set({ team: board }))
  render(<SessionPanel panel={panel} dismiss={() => undefined} presentation="docked" sections={[teamSection]} />)
  return panel
}

afterEach(() => vi.useRealTimers())

describe('the Shared tasks section', () => {
  it('renders nothing when the session leads no team', () => {
    const panel = panelServices({ sessionId: 's2' })
    act(() => panel.store.set({ team: board }))
    const { container } = render(<SessionPanel panel={panel} dismiss={() => undefined} presentation="docked" sections={[teamSection]} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('draws the board in order with its progress and blocked tasks', () => {
    mount()
    const region = screen.getByRole('region', { name: 'Shared tasks' })
    expect(region).toHaveTextContent('1 done · 1 active · 1 pending')
    const rows = screen.getAllByRole('button', { name: /Port the parser|Write tests|Map the parser/ })
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('Port the parser'),
      expect.stringContaining('Write tests'),
      expect.stringContaining('Map the parser'),
    ])
    expect(rows[1]).toHaveAccessibleName(/Write tests, Blocked/)
  })

  it('discloses a task’s description, owner and blockers', async () => {
    mount()
    const row = screen.getByRole('button', { name: /^Port the parser/ })
    expect(row).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(row)
    expect(row).toHaveAttribute('aria-expanded', 'true')
    const details = document.getElementById(row.getAttribute('aria-controls') ?? '')
    expect(details).toHaveTextContent('Move Parse.')
    expect(details).toHaveTextContent('Owner: alice')
    await userEvent.click(screen.getByRole('button', { name: /^Write tests/ }))
    expect(screen.getByText('Blocked by Port the parser')).toBeInTheDocument()
  })

  it('names a blocker it cannot find by its id', async () => {
    const panel = mountWith(
      teamStateSchema.parse({
        team_id: 't',
        members: [{ id: 'm1', name: 'alice', role: 'teammate', parent_session_id: 's1', status: 'running' }],
        tasks: [{ id: 'k9', revision: 1, subject: 'Ship it', status: 'pending', blocked_by: ['gone'], session_id: 's1' }],
      }),
    )
    await userEvent.click(screen.getByRole('button', { name: /^Ship it/ }))
    expect(screen.getByText('Blocked by gone')).toBeInTheDocument()
    expect(panel.api.messageTeammate).not.toHaveBeenCalled()
  })

  it('sends a teammate a message and hands the focus back', async () => {
    const panel = mount()
    await userEvent.click(screen.getByRole('button', { name: 'Message alice' }))
    const field = screen.getByRole('textbox', { name: 'Message to alice' })
    expect(field).toHaveFocus()
    await userEvent.type(field, 'rebase first')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(panel.api.messageTeammate).toHaveBeenCalledWith('s1', 'alice', 'rebase first', expect.any(AbortSignal))
    expect(panel.toasts.get().map((toast) => toast.text)).toEqual(['Sent to alice.'])
    expect(screen.queryByRole('textbox', { name: 'Message to alice' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Message alice' })).toHaveFocus()
  })

  it('refuses a message over the cap and keeps a refused one', async () => {
    const panel = mount()
    vi.mocked(panel.api.messageTeammate).mockRejectedValueOnce(new HttpError(409, 'team_refused', 'alice is not running'))
    await userEvent.click(screen.getByRole('button', { name: 'Message alice' }))
    const field = screen.getByRole('textbox', { name: 'Message to alice' })
    // Typing 64 KiB key by key is slow; a paste lands it in one input.
    await userEvent.paste('x'.repeat(maxTeamMessageBytes + 1))
    expect(screen.getByText('The message is over 64 KiB.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send' })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.clear(field)
    await userEvent.type(field, 'hi')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(panel.toasts.get().map((toast) => toast.text)).toEqual(['alice is not running'])
    expect(screen.getByRole('textbox', { name: 'Message to alice' })).toHaveValue('hi')
  })

  it('interrupts a teammate on the second press only', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const panel = mount()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.click(screen.getByRole('button', { name: 'Interrupt alice' }))
    expect(panel.api.interruptTeammate).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Confirm interrupting alice' })).toHaveFocus()
    act(() => vi.advanceTimersByTime(3100))
    expect(screen.getByRole('button', { name: 'Interrupt alice' }), 'the arm runs out').toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Interrupt alice' }))
    await user.click(screen.getByRole('button', { name: 'Confirm interrupting alice' }))
    expect(panel.api.interruptTeammate).toHaveBeenCalledWith('s1', 'alice', expect.any(AbortSignal))
    expect(panel.toasts.get().map((toast) => toast.text)).toContain('Interrupted alice.')
  })
})

describe('the message field', () => {
  let observer: ReturnType<typeof stubResizeObserver>
  beforeEach(() => {
    observer = stubResizeObserver()
  })
  afterEach(() => observer.restore())

  it('takes Escape for itself and leaves the overlay open', async () => {
    const panel = panelServices()
    act(() => panel.store.set({ team: board }))
    render(
      <SessionPanelContext.Provider value={panel}>
        <SessionPanelHost />
      </SessionPanelContext.Provider>,
    )
    act(() => observer.resize(600))
    act(() => panel.visibility.toggle('s1'))
    await userEvent.click(await screen.findByRole('button', { name: 'Message alice' }))
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('textbox', { name: 'Message to alice' })).toBeNull()
    expect(screen.getByRole('complementary', { name: 'Session panel' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Message alice' })).toHaveFocus()
  })
})

function boardOf(
  members: { name: string; status?: string }[],
  tasks = 1,
  sessionId = 's1',
): ReturnType<typeof teamStateSchema.parse> {
  return teamStateSchema.parse({
    team_id: 't',
    members: members.map((member) => ({
      id: member.name,
      name: member.name,
      role: 'teammate',
      parent_session_id: sessionId,
      status: member.status ?? 'running',
    })),
    tasks: Array.from({ length: tasks }, (_, index) => ({
      id: `t${index}`,
      revision: 1,
      subject: `Task ${index}`,
      status: 'in_progress',
      session_id: sessionId,
    })),
  })
}

function boardWith(tasks: number, members: string[] = ['alice'], sessionId = 's1') {
  return boardOf(
    members.map((name) => ({ name })),
    tasks,
    sessionId,
  )
}

function mountWith(team: ReturnType<typeof teamStateSchema.parse>) {
  const panel = panelServices()
  act(() => panel.store.set({ team }))
  render(<SessionPanel panel={panel} dismiss={() => undefined} presentation="docked" sections={[teamSection]} />)
  return panel
}

describe('the rows that go', () => {
  // A board that stops folding takes its fold row with it (Task 8/9 carry,
  // Rulings R6b, M27).
  it('hands the keyboard to the heading when the fold row goes', async () => {
    const panel = mountWith(boardWith(8))
    await userEvent.click(await screen.findByRole('button', { name: 'Show 3 more' }))
    screen.getByRole('button', { name: 'Show less' }).focus()
    act(() => panel.store.set({ team: boardWith(5) }))
    await act(async () => undefined)
    expect(screen.queryByRole('button', { name: 'Show less' })).toBeNull()
    expect(screen.getByRole('heading', { level: 2, name: 'Shared tasks' })).toHaveFocus()
  })

  it('hands the keyboard to the heading when a task leaves the board', async () => {
    const panel = mountWith(boardWith(3))
    screen.getByRole('button', { name: /^Task 1, In progress/ }).focus()
    const fewer = boardWith(2)
    act(() => panel.store.set({ team: { ...fewer, tasks: [fewer.tasks[0]!] } }))
    await act(async () => undefined)
    expect(screen.queryByRole('button', { name: /^Task 1,/ })).toBeNull()
    expect(screen.getByRole('heading', { level: 2, name: 'Shared tasks' })).toHaveFocus()
  })

  it('hands the keyboard to the heading when a teammate leaves the board', async () => {
    const panel = mountWith(boardWith(1, ['alice', 'bob']))
    screen.getByRole('button', { name: 'Message bob' }).focus()
    act(() => panel.store.set({ team: boardWith(1, ['alice']) }))
    await act(async () => undefined)
    expect(screen.queryByRole('button', { name: 'Message bob' })).toBeNull()
    expect(screen.getByRole('heading', { level: 2, name: 'Shared tasks' })).toHaveFocus()
  })
})

describe('the message field’s keys', () => {
  it('keeps an IME Escape from closing the form', async () => {
    mount()
    await userEvent.click(screen.getByRole('button', { name: 'Message alice' }))
    const field = screen.getByRole('textbox', { name: 'Message to alice' })
    fireEvent.keyDown(field, { key: 'Escape', isComposing: true })
    expect(screen.getByRole('textbox', { name: 'Message to alice' })).toBeInTheDocument()
  })

  it('never sends on Enter: the field takes a newline', async () => {
    const panel = mount()
    await userEvent.click(screen.getByRole('button', { name: 'Message alice' }))
    const field = screen.getByRole('textbox', { name: 'Message to alice' })
    await userEvent.type(field, 'one{Enter}two')
    expect(field).toHaveValue('one\ntwo')
    expect(panel.api.messageTeammate).not.toHaveBeenCalled()
  })
})

describe('the teammate actions', () => {
  it('says nothing about a message the caller aborted', async () => {
    const panel = mount()
    vi.mocked(panel.api.messageTeammate).mockRejectedValueOnce(
      new DOMException('The operation was aborted.', 'AbortError'),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Message alice' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Message to alice' }), 'hi')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(panel.toasts.get()).toEqual([])
    expect(screen.getByRole('textbox', { name: 'Message to alice' })).toHaveValue('hi')
  })

  it('says nothing about an interrupt the caller aborted', async () => {
    const panel = mount()
    vi.mocked(panel.api.interruptTeammate).mockRejectedValueOnce(
      new DOMException('The operation was aborted.', 'AbortError'),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Interrupt alice' }))
    await userEvent.click(screen.getByRole('button', { name: 'Confirm interrupting alice' }))
    expect(panel.api.interruptTeammate).toHaveBeenCalledWith('s1', 'alice', expect.any(AbortSignal))
    expect(panel.toasts.get()).toEqual([])
  })

  it('words a refusal in the gateway’s own sentence', async () => {
    const panel = mount()
    vi.mocked(panel.api.interruptTeammate).mockRejectedValueOnce(
      new HttpError(409, 'teams_disabled', 'Agent Teams is not enabled'),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Interrupt alice' }))
    await userEvent.click(screen.getByRole('button', { name: 'Confirm interrupting alice' }))
    expect(panel.toasts.get().map((toast) => toast.text)).toEqual(['Agent Teams is not enabled'])
  })
})

describe('the panel’s roster', () => {
  it('carries the Shared tasks section', async () => {
    const panel = panelServices()
    act(() => panel.store.set({ team: board }))
    render(<SessionPanel panel={panel} dismiss={() => undefined} presentation="docked" />)
    expect(await screen.findByRole('heading', { level: 2, name: 'Shared tasks' })).toBeInTheDocument()
  })
})

// A send that is in flight owns the form: a Cancel or an Escape while it
// runs would close the form and later take the focus back from wherever the
// person went (Task 8 fix round 1).
describe('a send in flight', () => {
  function hangingSend(panel: SessionPanelServices) {
    vi.mocked(panel.api.messageTeammate).mockImplementationOnce(() => new Promise<void>(() => undefined))
  }

  it('keeps the form open, and its text, while the send is in flight', async () => {
    const panel = mount()
    hangingSend(panel)
    await userEvent.click(screen.getByRole('button', { name: 'Message alice' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Message to alice' }), 'hi')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    const cancel = screen.getByRole('button', { name: 'Cancel' })
    expect(cancel).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(cancel)
    expect(screen.getByRole('textbox', { name: 'Message to alice' }), 'the form is still open').toHaveValue('hi')
    expect(panel.api.messageTeammate).toHaveBeenCalledTimes(1)
  })

  it('takes an Escape while the send is in flight, and the overlay stays', async () => {
    const panel = panelServices()
    act(() => panel.store.set({ team: board }))
    const observer = stubResizeObserver()
    render(
      <SessionPanelContext.Provider value={panel}>
        <SessionPanelHost />
      </SessionPanelContext.Provider>,
    )
    act(() => observer.resize(600))
    act(() => panel.visibility.toggle('s1'))
    hangingSend(panel)
    await userEvent.click(await screen.findByRole('button', { name: 'Message alice' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Message to alice' }), 'hi')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    await userEvent.keyboard('{Escape}')
    expect(screen.getByRole('textbox', { name: 'Message to alice' })).toHaveValue('hi')
    expect(screen.getByRole('complementary', { name: 'Session panel' })).toBeInTheDocument()
    observer.restore()
  })

  it('aborts the message when its form goes', async () => {
    const panel = mount()
    let sent: AbortSignal | undefined
    vi.mocked(panel.api.messageTeammate).mockImplementationOnce((_session, _member, _text, signal) => {
      sent = signal
      return new Promise<void>(() => undefined)
    })
    await userEvent.click(screen.getByRole('button', { name: 'Message alice' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Message to alice' }), 'hi')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(sent?.aborted).toBe(false)
    act(() => panel.store.set({ team: boardWith(1, []) }))
    await act(async () => undefined)
    expect(sent?.aborted).toBe(true)
  })

  it('reports a send that resolves after the form went, and leaves the focus alone', async () => {
    const panel = mount()
    let finish: () => void = () => undefined
    vi.mocked(panel.api.messageTeammate).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Message alice' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Message to alice' }), 'hi')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    act(() => panel.store.set({ team: boardWith(1, []) }))
    await act(async () => undefined)
    const heading = screen.getByRole('heading', { level: 2, name: 'Shared tasks' })
    expect(heading).toHaveFocus()
    act(() => finish())
    await act(async () => undefined)
    expect(panel.toasts.get().map((toast) => toast.text)).toContain('Sent to alice.')
    expect(heading, 'the closed form left the keyboard where it was').toHaveFocus()
  })
})

// One arm for the whole section, keyed by row, as DSH's job stop does
// (Ruling R19).
describe('one arm at a time', () => {
  it('disarms the other teammate when the arm moves', async () => {
    const panel = mountWith(boardOf([{ name: 'alice' }, { name: 'bob' }]))
    await userEvent.click(await screen.findByRole('button', { name: 'Interrupt alice' }))
    expect(screen.getByRole('button', { name: 'Confirm interrupting alice' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Interrupt bob' }))
    expect(screen.getByRole('button', { name: 'Confirm interrupting bob' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Interrupt alice' }), 'the other arm went').toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Confirm interrupting bob' }))
    expect(panel.api.interruptTeammate).toHaveBeenCalledTimes(1)
    expect(panel.api.interruptTeammate).toHaveBeenCalledWith('s1', 'bob', expect.any(AbortSignal))
  })

  it('drops the arm when the teammate stops running', async () => {
    const panel = mountWith(boardOf([{ name: 'alice' }]))
    await userEvent.click(await screen.findByRole('button', { name: 'Interrupt alice' }))
    expect(screen.getByRole('button', { name: 'Confirm interrupting alice' })).toBeInTheDocument()
    act(() => panel.store.set({ team: boardOf([{ name: 'alice', status: 'inactive' }]) }))
    await act(async () => undefined)
    expect(screen.queryByRole('button', { name: 'Confirm interrupting alice' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Interrupt alice' }), 'nothing to stop').toBeNull()
    act(() => panel.store.set({ team: boardOf([{ name: 'alice' }]) }))
    await act(async () => undefined)
    expect(screen.getByRole('button', { name: 'Interrupt alice' }), 'the arm did not come back').toBeInTheDocument()
  })

  it('aborts the stop when its row goes', async () => {
    const panel = mountWith(boardOf([{ name: 'alice' }, { name: 'bob' }]))
    let asked: AbortSignal | undefined
    vi.mocked(panel.api.interruptTeammate).mockImplementationOnce((_session, _member, signal) => {
      asked = signal
      return new Promise<void>(() => undefined)
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Interrupt alice' }))
    await userEvent.click(screen.getByRole('button', { name: 'Confirm interrupting alice' }))
    expect(asked?.aborted).toBe(false)
    act(() => panel.store.set({ team: boardOf([{ name: 'bob' }]) }))
    await act(async () => undefined)
    expect(asked?.aborted).toBe(true)
  })

  it('does not repeat a stop that is in flight', async () => {
    const panel = mount()
    vi.mocked(panel.api.interruptTeammate).mockImplementationOnce(() => new Promise<void>(() => undefined))
    await userEvent.click(screen.getByRole('button', { name: 'Interrupt alice' }))
    await userEvent.click(screen.getByRole('button', { name: 'Confirm interrupting alice' }))
    const stop = screen.getByRole('button', { name: 'Interrupt alice' })
    expect(stop).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(stop)
    expect(panel.api.interruptTeammate).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Confirm interrupting alice' })).toBeNull()
  })

  it('keeps the keyboard in the row when the armed stop goes', async () => {
    const panel = mountWith(boardOf([{ name: 'alice' }]))
    await userEvent.click(await screen.findByRole('button', { name: 'Interrupt alice' }))
    expect(screen.getByRole('button', { name: 'Confirm interrupting alice' })).toHaveFocus()
    act(() => panel.store.set({ team: boardOf([{ name: 'alice', status: 'inactive' }]) }))
    await act(async () => undefined)
    expect(screen.getByRole('button', { name: 'Message alice' })).toHaveFocus()
  })

  it('shows a failed interrupt for a moment, then the button again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const panel = mount()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    vi.mocked(panel.api.interruptTeammate).mockRejectedValueOnce(
      new HttpError(409, 'team_refused', 'alice is not running'),
    )
    await user.click(screen.getByRole('button', { name: 'Interrupt alice' }))
    await user.click(screen.getByRole('button', { name: 'Confirm interrupting alice' }))
    expect(panel.toasts.get().map((toast) => toast.text)).toEqual(['alice is not running'])
    expect(screen.getByRole('button', { name: 'Interrupt alice failed' })).toHaveTextContent('Failed')
    act(() => vi.advanceTimersByTime(4100))
    expect(screen.getByRole('button', { name: 'Interrupt alice' })).toHaveTextContent('Interrupt')
  })
})
