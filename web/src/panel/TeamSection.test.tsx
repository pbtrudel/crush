import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import { teamStateSchema } from '../api/wire'
import { AgentViewerContext, createAgentViewer } from '../conversation/agentViewer'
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

// teamWithSessions is the board with each member's own session, the state
// the View button needs.
const teamWithSessions = teamStateSchema.parse({
  team_id: 't',
  members: [
    {
      id: 'm1',
      name: 'alice',
      role: 'teammate',
      description: 'Ports the parser',
      parent_session_id: 's1',
      session_id: 'team-alice',
      status: 'running',
      model: 'claude-sonnet',
    },
    {
      id: 'm2',
      name: 'bob',
      role: 'teammate',
      parent_session_id: 's1',
      session_id: 'team-bob',
      status: 'inactive',
    },
  ],
  tasks: [],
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

  // The spinner is ten characters wide; in the 16px glyph cell it spilled
  // over the name and out of the panel.
  it('spins a working teammate on its detail line, not in the glyph cell', () => {
    mount()
    const spinner = document.querySelector('[data-team-panel] [data-working]')
    expect(spinner).not.toBeNull()
    expect(spinner?.closest('li')).toHaveTextContent('Ports the parser')
    expect(spinner?.parentElement?.previousElementSibling).toHaveTextContent('alice')
  })

  // A member without a session has no conversation to open.
  it('offers no View for a teammate with no session', () => {
    mount()
    expect(screen.getByRole('button', { name: 'Message alice' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'View alice' })).toBeNull()
  })

  it('opens a teammate’s conversation from View', async () => {
    const viewer = createAgentViewer()
    const open = vi.spyOn(viewer, 'open')
    const panel = panelServices()
    act(() => panel.store.set({ team: teamWithSessions }))
    render(
      <AgentViewerContext.Provider value={viewer}>
        <SessionPanel panel={panel} dismiss={() => undefined} presentation="docked" sections={[teamSection]} />
      </AgentViewerContext.Provider>,
    )
    const view = screen.getByRole('button', { name: 'View alice' })
    expect(view).toHaveTextContent('View')
    await userEvent.click(view)
    expect(open).toHaveBeenCalledWith({
      sessionId: 'team-alice',
      name: 'alice',
      status: 'Running',
      model: 'claude-sonnet',
    })
    await userEvent.click(screen.getByRole('button', { name: 'View bob' }))
    expect(open).toHaveBeenLastCalledWith({ sessionId: 'team-bob', name: 'bob', status: 'Inactive', model: '' })
  })

  it('sends a teammate a message and hands the focus back', async () => {
    const panel = mount()
    await userEvent.click(screen.getByRole('button', { name: 'Message alice' }))
    const field = screen.getByRole('textbox', { name: 'Message to alice' })
    expect(field).toHaveFocus()
    await userEvent.type(field, 'rebase first')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(panel.api.messageTeammate).toHaveBeenCalledWith('s1', 'alice', 'rebase first')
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
    expect(panel.api.interruptTeammate).toHaveBeenCalledWith('s1', 'alice')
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

// mountBeside draws the panel next to a field that stands in for the
// composer: the keyboard is somewhere else when an action settles.
function mountBeside(team: ReturnType<typeof teamStateSchema.parse>) {
  const panel = panelServices()
  act(() => panel.store.set({ team }))
  render(
    <>
      <input aria-label="The composer" />
      <SessionPanel panel={panel} dismiss={() => undefined} presentation="docked" sections={[teamSection]} />
    </>,
  )
  return panel
}

function elsewhere(): HTMLElement {
  const field = screen.getByRole('textbox', { name: 'The composer' })
  act(() => field.focus())
  return field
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

  // Ruling R21: a settle moves the keyboard only when the form still had it.
  it('leaves the keyboard alone when the send settles somewhere else', async () => {
    const panel = mountBeside(board)
    let finish: () => void = () => undefined
    vi.mocked(panel.api.messageTeammate).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Message alice' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Message to alice' }), 'hi')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    const composer = elsewhere()
    act(() => finish())
    await act(async () => undefined)
    expect(screen.queryByRole('textbox', { name: 'Message to alice' }), 'the form closes').toBeNull()
    expect(panel.toasts.get().map((toast) => toast.text)).toEqual(['Sent to alice.'])
    expect(composer, 'the keyboard stays where the person put it').toHaveFocus()
  })

  it('hands the keyboard back when the form still had it', async () => {
    const panel = mountBeside(board)
    let finish: () => void = () => undefined
    vi.mocked(panel.api.messageTeammate).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Message alice' }))
    const field = screen.getByRole('textbox', { name: 'Message to alice' })
    await userEvent.type(field, 'hi')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    act(() => field.focus())
    act(() => finish())
    await act(async () => undefined)
    expect(screen.getByRole('button', { name: 'Message alice' })).toHaveFocus()
  })

  // Ruling R20: the UI never aborts a send, so a section that goes lets it
  // finish -- the toast outlives the panel, and nothing else follows it.
  it('lets a send finish after the section is gone', async () => {
    const panel = panelServices()
    act(() => panel.store.set({ team: board }))
    let finish: () => void = () => undefined
    vi.mocked(panel.api.messageTeammate).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    const { unmount } = render(
      <SessionPanel panel={panel} dismiss={() => undefined} presentation="docked" sections={[teamSection]} />,
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Message alice' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Message to alice' }), 'hi')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    unmount()
    expect(document.activeElement).toBe(document.body)
    act(() => finish())
    await act(async () => undefined)
    expect(panel.api.messageTeammate).toHaveBeenCalledWith('s1', 'alice', 'hi')
    expect(panel.toasts.get().map((toast) => toast.text), 'the send still says so').toEqual(['Sent to alice.'])
    expect(document.activeElement, 'nothing takes the keyboard').toBe(document.body)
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
    expect(panel.api.interruptTeammate).toHaveBeenCalledWith('s1', 'bob')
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

  // Ruling R22: one arm per section, but a stop whose request is in flight
  // stays pending while another row is armed.
  it('keeps a stop pending while the arm moves to another teammate', async () => {
    const panel = mountWith(boardOf([{ name: 'alice' }, { name: 'bob' }]))
    vi.mocked(panel.api.interruptTeammate).mockImplementationOnce(() => new Promise<void>(() => undefined))
    await userEvent.click(await screen.findByRole('button', { name: 'Interrupt alice' }))
    await userEvent.click(screen.getByRole('button', { name: 'Confirm interrupting alice' }))
    await userEvent.click(screen.getByRole('button', { name: 'Interrupt bob' }))
    expect(screen.getByRole('button', { name: 'Confirm interrupting bob' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Interrupt alice' }), 'alice is still in flight').toHaveAttribute(
      'aria-disabled',
      'true',
    )
    expect(panel.api.interruptTeammate).toHaveBeenCalledTimes(1)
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

  it('leaves the keyboard alone when the stop goes while it was elsewhere', async () => {
    const panel = mountBeside(boardOf([{ name: 'alice' }]))
    await userEvent.click(await screen.findByRole('button', { name: 'Interrupt alice' }))
    const composer = elsewhere()
    act(() => panel.store.set({ team: boardOf([{ name: 'alice', status: 'inactive' }]) }))
    await act(async () => undefined)
    expect(screen.queryByRole('button', { name: /^Interrupt alice/ })).toBeNull()
    expect(composer, 'the keyboard stays where the person put it').toHaveFocus()
  })

  // The form hides the message button: a stop that goes while it holds the
  // keyboard lands on the section's heading instead (Ruling R6b).
  it('hands the keyboard to the heading when the message button is hidden', async () => {
    const panel = mountWith(boardOf([{ name: 'alice' }]))
    await userEvent.click(await screen.findByRole('button', { name: 'Message alice' }))
    screen.getByRole('button', { name: 'Interrupt alice' }).focus()
    act(() => panel.store.set({ team: boardOf([{ name: 'alice', status: 'inactive' }]) }))
    await act(async () => undefined)
    expect(screen.getByRole('heading', { level: 2, name: 'Shared tasks' })).toHaveFocus()
  })

  it('keeps the keyboard in the row when the armed stop goes', async () => {
    const panel = mountWith(boardOf([{ name: 'alice' }]))
    await userEvent.click(await screen.findByRole('button', { name: 'Interrupt alice' }))
    expect(screen.getByRole('button', { name: 'Confirm interrupting alice' })).toHaveFocus()
    act(() => panel.store.set({ team: boardOf([{ name: 'alice', status: 'inactive' }]) }))
    await act(async () => undefined)
    expect(screen.getByRole('button', { name: 'Message alice' })).toHaveFocus()
  })

  // The team frames arrive every second and rebuild the stoppable set; the
  // arm's timer must not start over each time (Ruling R21).
  it('keeps the arm while the team frames keep coming', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const panel = mount()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.click(screen.getByRole('button', { name: 'Interrupt alice' }))
    act(() => vi.advanceTimersByTime(2000))
    act(() => panel.store.set({ team: boardOf([{ name: 'alice' }]) }))
    expect(screen.getByRole('button', { name: 'Confirm interrupting alice' }), 'still armed at 2 s').toBeInTheDocument()
    act(() => vi.advanceTimersByTime(1100))
    expect(screen.getByRole('button', { name: 'Interrupt alice' }), 'the arm ran out at 3 s').toBeInTheDocument()
  })

  // Rulings R20, R21: a stop is pending until its own request answers, then
  // the 4 s fallback covers a frame that never marks the member stopped.
  it('keeps a stop pending until its request answers, then offers it again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const panel = mount()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    let answer: () => void = () => undefined
    vi.mocked(panel.api.interruptTeammate).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          answer = resolve
        }),
    )
    await user.click(screen.getByRole('button', { name: 'Interrupt alice' }))
    await user.click(screen.getByRole('button', { name: 'Confirm interrupting alice' }))
    act(() => vi.advanceTimersByTime(10_000))
    expect(screen.getByRole('button', { name: 'Interrupt alice' }), 'in flight, not expired').toHaveAttribute(
      'aria-disabled',
      'true',
    )
    act(() => answer())
    await act(async () => undefined)
    expect(panel.toasts.get().map((toast) => toast.text)).toEqual(['Interrupted alice.'])
    act(() => vi.advanceTimersByTime(3900))
    expect(screen.getByRole('button', { name: 'Interrupt alice' }), 'the fallback still runs').toHaveAttribute(
      'aria-disabled',
      'true',
    )
    act(() => vi.advanceTimersByTime(200))
    expect(screen.getByRole('button', { name: 'Interrupt alice' }), 'and the stop is offered again').not.toHaveAttribute(
      'aria-disabled',
    )
  })

  // A second stop is never asked for while the first is in flight, and the
  // one after it is its own request.
  it('answers each stop with its own request', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const panel = mount()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    let answer: () => void = () => undefined
    vi.mocked(panel.api.interruptTeammate).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          answer = resolve
        }),
    )
    await user.click(screen.getByRole('button', { name: 'Interrupt alice' }))
    await user.click(screen.getByRole('button', { name: 'Confirm interrupting alice' }))
    fireEvent.click(screen.getByRole('button', { name: 'Interrupt alice' }))
    expect(panel.api.interruptTeammate, 'no second request in flight').toHaveBeenCalledTimes(1)
    act(() => answer())
    await act(async () => undefined)
    act(() => vi.advanceTimersByTime(4100))
    await user.click(screen.getByRole('button', { name: 'Interrupt alice' }))
    await user.click(screen.getByRole('button', { name: 'Confirm interrupting alice' }))
    expect(panel.api.interruptTeammate, 'the next stop is its own request').toHaveBeenCalledTimes(2)
  })

  // A stop that answers after its row went and came back belongs to no arm
  // any more: its late answer must not settle the one in flight (Ruling R21).
  it('ignores a stop that answers after its row came back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const panel = mount()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    let first: () => void = () => undefined
    vi.mocked(panel.api.interruptTeammate)
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            first = () => resolve()
          }),
      )
      .mockImplementationOnce(() => new Promise<void>(() => undefined))
    await user.click(screen.getByRole('button', { name: 'Interrupt alice' }))
    await user.click(screen.getByRole('button', { name: 'Confirm interrupting alice' }))
    act(() => panel.store.set({ team: boardOf([{ name: 'alice', status: 'inactive' }]) }))
    await act(async () => undefined)
    act(() => panel.store.set({ team: boardOf([{ name: 'alice' }]) }))
    await act(async () => undefined)
    await user.click(screen.getByRole('button', { name: 'Interrupt alice' }))
    await user.click(screen.getByRole('button', { name: 'Confirm interrupting alice' }))
    expect(panel.api.interruptTeammate).toHaveBeenCalledTimes(2)
    act(() => first())
    await act(async () => undefined)
    act(() => vi.advanceTimersByTime(4100))
    expect(
      screen.getByRole('button', { name: 'Interrupt alice' }),
      'the second stop is still in flight',
    ).toHaveAttribute('aria-disabled', 'true')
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
