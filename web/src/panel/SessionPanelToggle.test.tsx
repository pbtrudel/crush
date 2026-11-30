import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { SessionPanelContext } from './control'
import SessionPanelToggle from './SessionPanelToggle'
import { panelServices } from './testing'

const run = (status: string, parent = 's1') => ({
  id: 'r',
  kind: 'subagent',
  name: 'Map',
  session_id: 'm$$c',
  parent_session_id: parent,
  status,
  started_at: '',
  finished_at: '',
})

describe('SessionPanelToggle', () => {
  it('shows nothing without a session', () => {
    const { container } = render(<SessionPanelToggle />)
    expect(container).toBeEmptyDOMElement()
  })

  it('says whether the panel shows and toggles it', async () => {
    const panel = panelServices()
    render(
      <SessionPanelContext.Provider value={panel}>
        <SessionPanelToggle />
      </SessionPanelContext.Provider>,
    )
    const button = screen.getByRole('button', { name: 'Session panel' })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(button.hasAttribute('aria-controls')).toBe(false)
    await userEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(button).toHaveAttribute('aria-controls', 'crush-session-panel')
    expect(panel.visibility.get().overlay, 'without room the panel lays over the transcript').toBe('s1')
  })

  it('names the running subagents while the panel is hidden', () => {
    const panel = panelServices()
    render(
      <SessionPanelContext.Provider value={panel}>
        <SessionPanelToggle />
      </SessionPanelContext.Provider>,
    )
    act(() =>
      panel.store.set({ agentRuns: [run('running'), run('running'), run('done'), run('running', 's2')] }),
    )
    expect(screen.getByRole('button', { name: 'Session panel, 2 subagents running' })).toBeInTheDocument()
    act(() => panel.visibility.toggle('s1'))
    expect(screen.getByRole('button', { name: 'Session panel' })).toBeInTheDocument()
  })

  // Ruling R17: aria-expanded answers what is on screen, and an empty docked
  // panel is not on screen even though the docked preference stands.
  it('counts a docked panel with nothing to show as not shown', () => {
    const panel = panelServices()
    panel.visibility.reportFit(true)
    panel.visibility.reportContent('s1', true)
    render(
      <SessionPanelContext.Provider value={panel}>
        <SessionPanelToggle />
      </SessionPanelContext.Provider>,
    )
    const button = screen.getByRole('button', { name: 'Session panel' })
    expect(button).toHaveAttribute('aria-expanded', 'true')
    act(() => panel.visibility.reportContent('s1', false))
    expect(button, 'nothing is drawn, so nothing is expanded').toHaveAttribute('aria-expanded', 'false')
    expect(button.hasAttribute('aria-controls')).toBe(false)
  })
})
