import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { memoryStorage } from '../app/storage'
import { stubResizeObserver } from '../test/layout'
import { SessionPanelContext, type SessionPanelServices } from './control'
import { jobsSection } from './JobsSection'
import type { PanelSectionDef } from './sections'
import SessionPanelHost from './SessionPanelHost'
import SessionPanelToggle from './SessionPanelToggle'
import { fakePanelApi, panelServices } from './testing'
import { panelKey } from './visibility'

let observer: ReturnType<typeof stubResizeObserver>
beforeEach(() => {
  observer = stubResizeObserver()
})
afterEach(() => observer.restore())

const filled: PanelSectionDef = { id: 'demo', title: 'Demo', Body: () => <p>Demo body</p>, isEmpty: () => false }
const empty: PanelSectionDef = { id: 'none', title: 'None', Body: () => <p>None body</p>, isEmpty: () => true }
const runs: PanelSectionDef = {
  id: 'runs',
  title: 'Runs',
  Body: () => <p>Run row</p>,
  isEmpty: (state) => state.agentRuns.length === 0,
}
const oneRun = {
  id: 'r',
  kind: 'subagent',
  name: 'Map',
  session_id: 'm$$c',
  parent_session_id: 's1',
  status: 'running',
  started_at: '',
  finished_at: '',
}

function mount(panel: SessionPanelServices, sections: readonly PanelSectionDef[] = [filled]) {
  return render(
    <SessionPanelContext.Provider value={panel}>
      <SessionPanelToggle />
      <p>Transcript</p>
      <SessionPanelHost sections={sections} />
    </SessionPanelContext.Provider>,
  )
}

describe('SessionPanelHost', () => {
  it('docks the panel by default when the body has room', async () => {
    mount(panelServices())
    expect(screen.queryByRole('complementary', { name: 'Session panel' })).toBeNull()
    act(() => observer.resize(900))
    const aside = await screen.findByRole('complementary', { name: 'Session panel' })
    expect(aside).toHaveAttribute('data-session-panel', 'docked')
    expect(await screen.findByText('Demo body')).toBeInTheDocument()
    act(() => observer.resize(600))
    expect(
      screen.queryByRole('complementary', { name: 'Session panel' }),
      'a docked panel with no room hides',
    ).toBeNull()
  })

  it('renders nothing docked when every section is empty, and keeps the toggle', async () => {
    mount(panelServices(), [empty])
    act(() => observer.resize(900))
    await act(async () => undefined)
    expect(screen.queryByRole('complementary', { name: 'Session panel' })).toBeNull()
    expect(document.getElementById('crush-session-panel')).toHaveAttribute('hidden')
    expect(screen.queryByText('None body')).toBeNull()
    expect(screen.getByRole('button', { name: 'Session panel' })).toBeInTheDocument()
  })

  // Ruling R12: a list this Crush cannot read is nothing to show, so the
  // docked panel stays hidden and the transcript keeps its full width (the
  // gutter rule keys on a drawn panel).
  it('keeps the docked panel hidden when the jobs are not listed here', async () => {
    const api = fakePanelApi()
    vi.mocked(api.listJobs).mockResolvedValue({ available: false, jobs: [] })
    mount(panelServices({ api }), [jobsSection])
    act(() => observer.resize(900))
    await act(async () => undefined)
    expect(screen.queryByRole('complementary', { name: 'Session panel' })).toBeNull()
    expect(document.getElementById('crush-session-panel')).toHaveAttribute('hidden')
    expect(screen.queryByRole('region', { name: 'Background jobs' })).toBeNull()
  })

  it('stays hidden when the saved preference says so', async () => {
    mount(panelServices({ storage: memoryStorage({ [panelKey]: 'hidden' }) }))
    act(() => observer.resize(900))
    await act(async () => undefined)
    expect(screen.queryByRole('complementary', { name: 'Session panel' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Session panel' })).toHaveAttribute('aria-expanded', 'false')
  })

  it('says nothing runs in an overlay whose sections are all empty', async () => {
    mount(panelServices(), [empty])
    act(() => observer.resize(600))
    await userEvent.click(screen.getByRole('button', { name: 'Session panel' }))
    const aside = await screen.findByRole('complementary', { name: 'Session panel' })
    expect(aside).toHaveAttribute('data-session-panel', 'overlay')
    expect(await screen.findByText('Nothing is running in this session.')).toBeInTheDocument()
  })

  it('lays the panel over the transcript, and Escape hands the focus to the toggle', async () => {
    mount(panelServices())
    act(() => observer.resize(600))
    await userEvent.click(screen.getByRole('button', { name: 'Session panel' }))
    const aside = await screen.findByRole('complementary', { name: 'Session panel' })
    expect(aside).toHaveAttribute('data-session-panel', 'overlay')
    aside.focus()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('complementary', { name: 'Session panel' })).toBeNull()
    await act(async () => undefined)
    expect(screen.getByRole('button', { name: 'Session panel' })).toHaveFocus()
  })

  it('keeps the overlay for an Escape it does not own', async () => {
    const panel = panelServices()
    mount(panel)
    act(() => observer.resize(600))
    act(() => panel.visibility.toggle('s1'))
    await screen.findByRole('complementary', { name: 'Session panel' })
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', repeat: true, bubbles: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true }))
    })
    // A control that took the key first (a menu, a field, the composer
    // closing a card) owns it.
    const take = (event: KeyboardEvent) => event.preventDefault()
    window.addEventListener('keydown', take, { capture: true })
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    window.removeEventListener('keydown', take, { capture: true })
    expect(screen.getByRole('complementary', { name: 'Session panel' })).toBeInTheDocument()
  })

  it('closes the overlay on a press outside, not inside', async () => {
    const panel = panelServices()
    mount(panel)
    act(() => observer.resize(600))
    act(() => panel.visibility.toggle('s1'))
    const aside = await screen.findByRole('complementary', { name: 'Session panel' })
    await userEvent.pointer({ keys: '[MouseLeft]', target: aside })
    expect(screen.getByRole('complementary', { name: 'Session panel' })).toBeInTheDocument()
    await userEvent.pointer({ keys: '[MouseLeft]', target: screen.getByText('Transcript') })
    expect(screen.queryByRole('complementary', { name: 'Session panel' })).toBeNull()
  })

  // The agent viewer is a dialog over the transcript: a press in it is not
  // a press on the page behind, so the overlay it was opened from stays.
  it('keeps the overlay standing when the press lands in a dialog', async () => {
    const panel = panelServices()
    render(
      <SessionPanelContext.Provider value={panel}>
        <SessionPanelToggle />
        <p>Transcript</p>
        <SessionPanelHost sections={[filled]} />
        <div role="dialog" aria-modal="true" aria-label="Agent viewer">
          <button type="button">Inside</button>
        </div>
      </SessionPanelContext.Provider>,
    )
    act(() => observer.resize(600))
    act(() => panel.visibility.toggle('s1'))
    await screen.findByRole('complementary', { name: 'Session panel' })
    await userEvent.pointer({ keys: '[MouseLeft]', target: screen.getByRole('button', { name: 'Inside' }) })
    expect(screen.getByRole('complementary', { name: 'Session panel' })).toBeInTheDocument()
  })

  it('hands the focus to the toggle when a docked panel it holds goes', async () => {
    const panel = panelServices()
    mount(panel)
    act(() => observer.resize(900))
    const aside = await screen.findByRole('complementary', { name: 'Session panel' })
    aside.focus()
    act(() => panel.visibility.toggle('s1'))
    await act(async () => undefined)
    expect(screen.getByRole('button', { name: 'Session panel' })).toHaveFocus()
  })

  // Ruling R17: on a wide body an empty panel answers the press with the
  // overlay line and never writes the saved preference.
  it('answers an all-empty wide body with the overlay line, and saves nothing', async () => {
    const storage = memoryStorage()
    const panel = panelServices({ storage })
    mount(panel, [empty])
    act(() => observer.resize(900))
    await act(async () => undefined)
    const toggle = screen.getByRole('button', { name: 'Session panel' })
    expect(panel.visibility.get().fits).toBe(true)
    expect(toggle, 'a docked panel with nothing to show is not on screen').toHaveAttribute(
      'aria-expanded',
      'false',
    )
    await userEvent.click(toggle)
    const aside = await screen.findByRole('complementary', { name: 'Session panel' })
    expect(aside).toHaveAttribute('data-session-panel', 'overlay')
    expect(await screen.findByText('Nothing is running in this session.')).toBeInTheDocument()
    expect(toggle, 'the answer is on screen').toHaveAttribute('aria-expanded', 'true')
    expect(storage.getItem(panelKey), 'the preference is untouched').toBeNull()
    expect(panel.visibility.get().docked).toBe(true)
    await userEvent.click(toggle)
    expect(screen.queryByRole('complementary', { name: 'Session panel' })).toBeNull()
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(storage.getItem(panelKey), 'still untouched').toBeNull()
  })

  // The overlay belongs to the session it was opened for: a switch closes
  // it, so coming back does not find it standing.
  it('closes the overlay when the session switches away and back', async () => {
    const panel = panelServices()
    const other = { ...panel, sessionId: 's2' }
    const tree = (services: SessionPanelServices) => (
      <SessionPanelContext.Provider value={services}>
        <SessionPanelToggle />
        <SessionPanelHost sections={[filled]} />
      </SessionPanelContext.Provider>
    )
    const view = render(tree(panel))
    act(() => observer.resize(600))
    await userEvent.click(screen.getByRole('button', { name: 'Session panel' }))
    await screen.findByRole('complementary', { name: 'Session panel' })
    expect(panel.visibility.get().overlay).toBe('s1')
    view.rerender(tree(other))
    expect(panel.visibility.get().overlay, 's1 does not keep an overlay while s2 shows').toBeNull()
    view.rerender(tree(panel))
    await act(async () => undefined)
    expect(screen.queryByRole('complementary', { name: 'Session panel' })).toBeNull()
  })

  // A docked aside that goes hidden takes the focus with it, and no
  // unmount reports that: the toggle takes it (Rulings M6, M27).
  it('hands the focus to the toggle when the docked aside hides with it inside', async () => {
    const panel = panelServices()
    mount(panel, [runs])
    act(() => observer.resize(900))
    act(() => panel.store.set({ agentRuns: [oneRun] }))
    const aside = await screen.findByRole('complementary', { name: 'Session panel' })
    await screen.findByText('Run row')
    aside.focus()
    // The last run ends: the section empties and the aside goes hidden.
    act(() => panel.store.set({ agentRuns: [] }))
    await act(async () => undefined)
    expect(document.getElementById('crush-session-panel')).toHaveAttribute('hidden')
    expect(screen.getByRole('button', { name: 'Session panel' })).toHaveFocus()
  })

  // The focus record must not outlive a focus that moved away: it is what a
  // hide reads, and the composer's editor must keep the keyboard when the
  // panel empties later.
  it('leaves the focus where it moved when the panel empties later', async () => {
    const panel = panelServices()
    render(
      <SessionPanelContext.Provider value={panel}>
        <SessionPanelToggle />
        <input aria-label="Message" />
        <SessionPanelHost sections={[runs]} />
      </SessionPanelContext.Provider>,
    )
    act(() => observer.resize(900))
    act(() => panel.store.set({ agentRuns: [oneRun] }))
    const aside = await screen.findByRole('complementary', { name: 'Session panel' })
    await screen.findByText('Run row')
    aside.focus()
    // The person clicks away to nowhere, then into the editor.
    act(() => (document.activeElement as HTMLElement | null)?.blur())
    const editor = screen.getByRole('textbox', { name: 'Message' })
    act(() => editor.focus())
    // The last run ends: the section empties and the aside goes hidden.
    act(() => panel.store.set({ agentRuns: [] }))
    await act(async () => undefined)
    expect(document.getElementById('crush-session-panel')).toHaveAttribute('hidden')
    expect(editor, 'the editor keeps the keyboard').toHaveFocus()
  })

  // Ruling R17b: a stored-hidden panel is restored by the press, and the
  // press is still answered with the one line.
  it('restores a saved-hidden panel and answers it with the line', async () => {
    const storage = memoryStorage({ [panelKey]: 'hidden' })
    const panel = panelServices({ storage })
    mount(panel, [empty])
    act(() => observer.resize(900))
    await act(async () => undefined)
    const toggle = screen.getByRole('button', { name: 'Session panel' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(toggle)
    expect(storage.getItem(panelKey), 'restoring the default is the one write').toBe('docked')
    const aside = await screen.findByRole('complementary', { name: 'Session panel' })
    expect(aside).toHaveAttribute('data-session-panel', 'overlay')
    expect(await screen.findByText('Nothing is running in this session.')).toBeInTheDocument()
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
  })

  // Ruling R17b: content arriving under a wide, docked body hands the empty
  // panel's overlay over to the dock.
  it('hands an empty panel over to the dock once a section has something', async () => {
    const panel = panelServices()
    mount(panel, [runs])
    act(() => observer.resize(900))
    await act(async () => undefined)
    await userEvent.click(screen.getByRole('button', { name: 'Session panel' }))
    const aside = await screen.findByRole('complementary', { name: 'Session panel' })
    expect(aside).toHaveAttribute('data-session-panel', 'overlay')
    expect(await screen.findByText('Nothing is running in this session.')).toBeInTheDocument()
    act(() => panel.store.set({ agentRuns: [oneRun] }))
    await screen.findByText('Run row')
    expect(screen.getByRole('complementary', { name: 'Session panel' })).toHaveAttribute(
      'data-session-panel',
      'docked',
    )
    expect(panel.visibility.get().overlay).toBeNull()
    expect(panel.visibility.get().docked).toBe(true)
  })
})
