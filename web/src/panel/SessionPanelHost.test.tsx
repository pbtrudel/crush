import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { memoryStorage } from '../app/storage'
import { stubResizeObserver } from '../test/layout'
import { SessionPanelContext, type SessionPanelServices } from './control'
import type { PanelSectionDef } from './sections'
import SessionPanelHost from './SessionPanelHost'
import SessionPanelToggle from './SessionPanelToggle'
import { panelServices } from './testing'
import { panelKey } from './visibility'

let observer: ReturnType<typeof stubResizeObserver>
beforeEach(() => {
  observer = stubResizeObserver()
})
afterEach(() => observer.restore())

const filled: PanelSectionDef = { id: 'demo', title: 'Demo', Body: () => <p>Demo body</p>, isEmpty: () => false }
const empty: PanelSectionDef = { id: 'none', title: 'None', Body: () => <p>None body</p>, isEmpty: () => true }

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
})
