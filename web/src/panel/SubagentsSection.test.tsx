import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AgentRun } from '../api/wire'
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
    <SessionPanelContext.Provider value={panel}>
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
    </SessionPanelContext.Provider>,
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

  it('opens the call a subagent came from and puts the focus on it', async () => {
    mount([run('m2$$tc-1', 'running', 'Map the parser')])
    await userEvent.click(await screen.findByRole('button', { name: 'Show Map the parser in the conversation' }))
    const header = await screen.findByRole('button', { name: /Agent/, expanded: true })
    await vi.waitFor(() => expect(header).toHaveFocus())
  })

  it('offers no jump for a run with no call on screen', async () => {
    mount([run('other', 'running', 'Elsewhere')])
    await screen.findByText('Elsewhere')
    expect(screen.queryByRole('button', { name: 'Show Elsewhere in the conversation' })).toBeNull()
  })

  it('folds a long list after five rows', async () => {
    mount(Array.from({ length: 8 }, (_, index) => run(`r${index}`, 'done', `Run ${index}`)))
    const region = await screen.findByRole('region', { name: 'Subagents' })
    expect(region.querySelectorAll('li')).toHaveLength(5)
    await userEvent.click(screen.getByRole('button', { name: 'Show 3 more' }))
    expect(region.querySelectorAll('li')).toHaveLength(8)
  })
})

// The sheet's own order is what makes the indent hold: the depth selector
// and the row selector weigh the same, so the later rule is the one that
// wins over the row's padding.
describe('the child indent', () => {
  it('is declared after the row padding, so it holds', () => {
    const sheet = panelCss.replace(/\/\*[\s\S]*?\*\//g, '')
    const row = sheet.indexOf('.panel :where([data-session-panel-row]) {')
    const child = sheet.indexOf(".panel :where([data-session-panel-row][data-depth='1']) {")
    expect(row, 'the row rule is pinned').toBeGreaterThan(-1)
    expect(child, 'the child rule follows the row rule').toBeGreaterThan(row)
    expect(sheet).toContain('padding-left: 22px')
    expect(sheet).toContain('padding-left: 38px')
  })
})
