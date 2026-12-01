import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AgentRun } from '../api/wire'
import { AgentViewerContext, createAgentViewer } from '../conversation/agentViewer'
import { ToastContext } from '../app/toasts'
import Conversation from '../conversation/Conversation'
import type { WireMessage } from '../store/app'
import { stubLayout, stubResizeObserver } from '../test/layout'
import { ToolEnvironmentProvider } from '../tools/environment'
import panelCss from './SessionPanel.module.css?raw'
import { SessionPanelContext } from './control'
import { panelServices } from './testing'

let restoreLayout: () => void
let observer: ReturnType<typeof stubResizeObserver>
beforeEach(() => {
  restoreLayout = stubLayout({ viewport: 600, row: 60 })
  observer = stubResizeObserver()
})
afterEach(() => {
  observer.restore()
  restoreLayout()
  vi.useRealTimers()
})

const started = new Date(Date.now() - 12_000).toISOString()

function run(sessionId: string, status: string, name: string, parent = 's1'): AgentRun {
  return {
    id: sessionId,
    kind: 'subagent',
    name,
    session_id: sessionId,
    parent_session_id: parent,
    status,
    started_at: started,
    finished_at: '',
  }
}

const messages: WireMessage[] = [
  {
    id: 'm1',
    role: 'user',
    session_id: 's1',
    parts: [{ type: 'text', data: { text: 'map it' } }],
    created_at: 1,
    updated_at: 1,
  },
  {
    id: 'm2',
    role: 'assistant',
    session_id: 's1',
    parts: [
      {
        type: 'tool_call',
        data: { id: 'tc-1', name: 'agent', input: '{"prompt":"Map the parser"}', finished: true },
      },
    ],
    created_at: 2,
    updated_at: 2,
  },
]

function mount(runs: AgentRun[]) {
  // The panel docks by default (Ruling R6).
  const panel = panelServices()
  act(() => panel.store.set({ agentRuns: runs }))
  render(
    <ToastContext.Provider value={panel.toasts}>
      <SessionPanelContext.Provider value={panel}>
        <AgentViewerContext.Provider value={createAgentViewer()}>
          <ToolEnvironmentProvider store={panel.store}>
            <Conversation
              sessionId="s1"
              title="Lead"
              messages={messages}
              hasMore={false}
              loadingOlder={false}
              onLoadOlder={vi.fn()}
            />
          </ToolEnvironmentProvider>
        </AgentViewerContext.Provider>
      </SessionPanelContext.Provider>
    </ToastContext.Provider>,
  )
  act(() => observer.resize(900))
  return panel
}

describe('the Subagents section', () => {
  it('renders nothing when the session has none', async () => {
    mount([run('m2$$tc-1', 'running', 'Map the parser', 's2')])
    await act(async () => undefined)
    expect(screen.queryByRole('region', { name: 'Subagents' })).toBeNull()
    expect(
      screen.queryByRole('complementary', { name: 'Session panel' }),
      'a docked panel with nothing in it is hidden',
    ).toBeNull()
  })

  it('lists each run with its state and elapsed time, and counts them', async () => {
    mount([run('m2$$tc-1', 'running', 'Map the parser'), run('other', 'done', 'Old research')])
    const region = await screen.findByRole('region', { name: 'Subagents' })
    expect(region).toHaveTextContent('1 running · 1 done')
    expect(region).toHaveTextContent('Map the parser')
    expect(region).toHaveTextContent('Running')
    expect(region).toHaveTextContent(/\d+s/)
    expect(region).toHaveTextContent('Done')
  })

  // The working spinner is the TUI's: a running agent's row cycles its
  // characters, and a settled one holds still.
  it('spins on a running row and holds still once the run is done', async () => {
    mount([run('m2$$tc-1', 'running', 'Map the parser'), run('other', 'done', 'Old research')])
    const region = await screen.findByRole('region', { name: 'Subagents' })
    const row = (name: string) => within(region).getByRole('button', { name: new RegExp(`^${name}`) })
    expect(row('Map the parser').querySelector('[data-working]'), 'a live run spins').not.toBeNull()
    expect(row('Old research').querySelector('[data-working]'), 'a done run does not').toBeNull()
  })

  it('shows a subagent’s own failure on its row', async () => {
    const panel = mount([run('m2$$tc-1', 'failed', 'Map the parser')])
    act(() =>
      panel.store.set({
        childErrors: { 'm2$$tc-1': { session_id: 'm2$$tc-1', code: 'prompt_failed', error: 'the model refused' } },
      }),
    )
    const region = await screen.findByRole('region', { name: 'Subagents' })
    expect(region).toHaveTextContent('Failed: the model refused')
  })

  it('opens a subagent’s conversation from its row', async () => {
    const panel = mount([run('m2$$tc-1', 'running', 'Map the parser')])
    const watch = vi.spyOn(panel.store, 'watchChild')
    await userEvent.click(await screen.findByRole('button', { name: /^Map the parser/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Map the parser' })
    expect(watch).toHaveBeenCalledWith('m2$$tc-1')
    expect(dialog).toHaveTextContent("Loading the agent's conversation…")
    expect(within(dialog).getByRole('button', { name: 'Show the call in the chat' })).toBeInTheDocument()
  })

  it('opens every row, not only depth zero', async () => {
    mount([run('m2$$tc-1', 'running', 'Map the parser'), run('m2$$tc-2', 'running', 'Nested', 'm2$$tc-1')])
    expect(await screen.findByRole('button', { name: /^Nested/ })).toBeInTheDocument()
  })

  it('opens the call a subagent came from from the viewer', async () => {
    mount([run('m2$$tc-1', 'running', 'Map the parser')])
    await userEvent.click(await screen.findByRole('button', { name: /^Map the parser/ }))
    await screen.findByRole('dialog', { name: 'Map the parser' })
    await userEvent.click(screen.getByRole('button', { name: 'Show the call in the chat' }))
    const header = await screen.findByRole('button', { name: /Agent/, expanded: true })
    await vi.waitFor(() => expect(header).toHaveFocus())
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('offers no call jump for a run with no call in its id', async () => {
    mount([run('other', 'running', 'Elsewhere')])
    await userEvent.click(await screen.findByRole('button', { name: /^Elsewhere/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Elsewhere' })
    expect(within(dialog).queryByRole('button', { name: 'Show the call in the chat' })).toBeNull()
  })

  it('closes the viewer when the parent session changes', async () => {
    const panel = panelServices()
    act(() => panel.store.set({ agentRuns: [run('m2$$tc-1', 'running', 'Map the parser')] }))
    const viewer = createAgentViewer()
    const tree = (sessionId: string) => (
      <SessionPanelContext.Provider value={panel}>
        <AgentViewerContext.Provider value={viewer}>
          <ToolEnvironmentProvider store={panel.store}>
            <Conversation
              sessionId={sessionId}
              title={sessionId === 's1' ? 'Lead' : 'Other'}
              messages={messages}
              hasMore={false}
              loadingOlder={false}
              onLoadOlder={vi.fn()}
            />
          </ToolEnvironmentProvider>
        </AgentViewerContext.Provider>
      </SessionPanelContext.Provider>
    )
    const view = render(tree('s1'))
    act(() => observer.resize(900))
    await userEvent.click(await screen.findByRole('button', { name: /^Map the parser/ }))
    await screen.findByRole('dialog', { name: 'Map the parser' })
    view.rerender(tree('s2'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('folds a long list after five rows', async () => {
    mount(Array.from({ length: 8 }, (_, index) => run(`r${index}`, 'done', `Run ${index}`)))
    const region = await screen.findByRole('region', { name: 'Subagents' })
    expect(region.querySelectorAll('li')).toHaveLength(5)
    await userEvent.click(screen.getByRole('button', { name: 'Show 3 more' }))
    expect(region.querySelectorAll('li')).toHaveLength(8)
  })

  // A run that leaves the registry takes its row with it; the section stays
  // for the others, so the heading takes the keyboard (Rulings R6b, M27).
  it('keeps the focus in the section when the focused run leaves', async () => {
    const panel = mount([run('m2$$tc-1', 'running', 'Map the parser'), run('other', 'running', 'Elsewhere')])
    await screen.findByRole('region', { name: 'Subagents' })
    screen.getByRole('button', { name: /^Map the parser/ }).focus()
    act(() => panel.store.set({ agentRuns: [run('other', 'running', 'Elsewhere')] }))
    await act(async () => undefined)
    expect(screen.queryByRole('button', { name: /^Map the parser/ })).toBeNull()
    expect(screen.getByRole('heading', { level: 2, name: 'Subagents' })).toHaveFocus()
  })

  // The fold row goes when the list no longer folds: a focused Show less
  // hands the keyboard to the heading the same way.
  it('keeps the focus in the section when Show less goes with the rows', async () => {
    const panel = mount(Array.from({ length: 8 }, (_, index) => run(`r${index}`, 'done', `Run ${index}`)))
    await screen.findByRole('region', { name: 'Subagents' })
    await userEvent.click(screen.getByRole('button', { name: 'Show 3 more' }))
    screen.getByRole('button', { name: 'Show less' }).focus()
    act(() =>
      panel.store.set({ agentRuns: Array.from({ length: 5 }, (_, index) => run(`r${index}`, 'done', `Run ${index}`)) }),
    )
    await act(async () => undefined)
    expect(screen.queryByRole('button', { name: 'Show less' })).toBeNull()
    expect(screen.getByRole('heading', { level: 2, name: 'Subagents' })).toHaveFocus()
  })

  // A call the row names that never comes into view must not leave the
  // keyboard on the body: the log takes it and the person is told why.
  it('hands the keyboard back, and says so, when the call never shows', async () => {
    const panel = mount([run('m2$$tc-9', 'running', 'Map the parser')])
    await userEvent.click(await screen.findByRole('button', { name: /^Map the parser/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Map the parser' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Show the call in the chat' }))
    await vi.waitFor(() => expect(screen.getByTestId('conversation-log')).toHaveFocus())
    expect(panel.toasts.get().map((toast) => toast.text)).toContain(
      'That call is not on screen. It may be on an earlier page, or gone.',
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

// The depth selectors carry real attribute weight, so the sheet's order can
// never undo the indent: the row's own padding rule weighs less.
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

describe('the child indent', () => {
  it('is weighted above the row’s padding, so no rule order can undo it', () => {
    const one = declarationsOf(panelCss, ".panel [data-session-panel-row][data-depth='1']")
    const two = declarationsOf(panelCss, ".panel [data-session-panel-row][data-depth='2']")
    expect(one, 'one step under the parent').toContain('padding-left: 22px')
    expect(two, 'two steps under it').toContain('padding-left: 38px')
    expect(one, 'outside :where, so the weight holds').not.toContain(':where')
    expect(two).not.toContain(':where')
  })
})
