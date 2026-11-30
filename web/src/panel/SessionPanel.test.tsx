import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import SessionPanel from './SessionPanel'
import type { PanelSectionDef } from './sections'
import { panelServices } from './testing'

const filled: PanelSectionDef = {
  id: 'demo',
  title: 'Demo',
  Body: ({ headingId }) => <p data-heading={headingId}>Demo body</p>,
  Progress: () => <span>2 running</span>,
  isEmpty: () => false,
}

const empty: PanelSectionDef = { id: 'none', title: 'None', Body: () => <p>None body</p>, isEmpty: () => true }

// runs shows while the session has a run, as the Subagents section does.
const runs: PanelSectionDef = {
  id: 'runs',
  title: 'Runs',
  Body: () => <button type="button">Run row</button>,
  isEmpty: (state) => state.agentRuns.length === 0,
}

const run = {
  id: 'r',
  kind: 'subagent',
  name: 'Map',
  session_id: 'm$$c',
  parent_session_id: 's1',
  status: 'running',
  started_at: '',
  finished_at: '',
}

describe('SessionPanel', () => {
  it('renders nothing docked when every section is empty', () => {
    const onContent = vi.fn()
    const { container } = render(
      <SessionPanel
        panel={panelServices()}
        dismiss={() => undefined}
        presentation="docked"
        onContent={onContent}
        sections={[empty]}
      />,
    )
    expect(container).toBeEmptyDOMElement()
    expect(onContent).toHaveBeenLastCalledWith(false)
  })

  it('says nothing runs when every section is empty and the panel lays over', () => {
    render(
      <SessionPanel panel={panelServices()} dismiss={() => undefined} presentation="overlay" sections={[empty]} />,
    )
    expect(screen.getByText('Nothing is running in this session.')).toBeInTheDocument()
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('draws only the sections with something to show, each under a heading that labels it', () => {
    const onContent = vi.fn()
    render(
      <SessionPanel
        panel={panelServices()}
        dismiss={() => undefined}
        presentation="docked"
        onContent={onContent}
        sections={[empty, filled]}
      />,
    )
    expect(screen.queryByRole('region', { name: 'None' })).toBeNull()
    const region = screen.getByRole('region', { name: 'Demo' })
    expect(region).toHaveTextContent('Demo body')
    expect(region).toHaveTextContent('2 running')
    const heading = screen.getByRole('heading', { level: 2, name: 'Demo' })
    expect(heading).toHaveAttribute('tabindex', '-1')
    expect(screen.getByText('Demo body')).toHaveAttribute('data-heading', heading.id)
    expect(onContent).toHaveBeenLastCalledWith(true)
  })

  it('reads the jobs only when a section asks for them', async () => {
    const quiet = panelServices()
    render(<SessionPanel panel={quiet} dismiss={() => undefined} presentation="docked" sections={[filled]} />)
    await act(async () => undefined)
    expect(quiet.api.listJobs).not.toHaveBeenCalled()
    const asking = panelServices()
    render(
      <SessionPanel
        panel={asking}
        dismiss={() => undefined}
        presentation="docked"
        sections={[{ ...empty, readsJobs: true }]}
      />,
    )
    await act(async () => undefined)
    expect(asking.api.listJobs).toHaveBeenCalledWith('s1', expect.any(AbortSignal))
  })

  it('shows a section once the store gives it something, and hands the focus to the toggle when it empties', async () => {
    const panel = panelServices()
    render(
      <>
        <button type="button" data-session-panel-toggle="">
          Session panel
        </button>
        <SessionPanel panel={panel} dismiss={() => undefined} presentation="docked" sections={[runs]} />
      </>,
    )
    expect(screen.queryByRole('region', { name: 'Runs' })).toBeNull()
    act(() => panel.store.set({ agentRuns: [run] }))
    screen.getByRole('button', { name: 'Run row' }).focus()
    act(() => panel.store.set({ agentRuns: [] }))
    await act(async () => undefined)
    expect(screen.queryByRole('region', { name: 'Runs' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Session panel' })).toHaveFocus()
  })
})
