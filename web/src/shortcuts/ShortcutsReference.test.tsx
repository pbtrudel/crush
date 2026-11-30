import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useSyncExternalStore } from 'react'
import { describe, expect, it } from 'vitest'

import Modal from '../interactions/Modal'
import { shortcutsSection } from '../settings/ShortcutsSection'
import { settingsServices } from '../settings/testing'
import ShortcutsHost from './ShortcutsHost'

describe('the shortcuts reference', () => {
  it('lists the groups and filters by a search', async () => {
    const services = settingsServices()
    render(<ShortcutsHost launcher={services.shortcuts} />)
    const search = await screen.findByRole('searchbox', { name: 'Search shortcuts' })
    expect(screen.getByRole('region', { name: 'Composer' })).toHaveTextContent('New line')
    await userEvent.type(search, 'tab')
    expect(screen.queryByRole('region', { name: 'Composer' })).toBeNull()
    expect(screen.getByRole('region', { name: 'The / and @ menus' })).toHaveTextContent(
      'Pick the highlighted row',
    )
    // Enter in the search is a search: it must not close the dialog or send
    // anything behind it.
    await userEvent.keyboard('{Enter}')
    expect(
      screen.getByRole('dialog', { name: 'Keyboard shortcuts' }),
      'Enter in the search closes nothing',
    ).toBeInTheDocument()
    await userEvent.clear(search)
    await userEvent.type(search, 'zzz')
    expect(screen.getByText('No shortcut matches.')).toBeInTheDocument()
    await userEvent.clear(search)
    expect(screen.getByRole('region', { name: 'Anywhere' })).toBeInTheDocument()
  })

  // A heading inside Settings sits under the section's own title, so the
  // list draws it one level down there.
  it('draws its group headings one level down inside Settings', () => {
    const services = settingsServices()
    const Section = shortcutsSection.Body
    render(<Section services={services} />)
    expect(screen.getByRole('heading', { level: 4, name: 'Anywhere' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 3, name: 'Anywhere' })).toBeNull()
  })

  it('draws its group headings as h3 in the reference', async () => {
    const services = settingsServices()
    render(<ShortcutsHost launcher={services.shortcuts} />)
    await screen.findByRole('searchbox', { name: 'Search shortcuts' })
    expect(screen.getByRole('heading', { level: 3, name: 'Composer' })).toBeInTheDocument()
  })

  it('names the platform modifier in the rows it shows', async () => {
    const services = settingsServices()
    render(<ShortcutsHost launcher={services.shortcuts} />)
    await screen.findByRole('searchbox', { name: 'Search shortcuts' })
    const anywhere = screen.getByRole('region', { name: 'Anywhere' })
    expect(anywhere.textContent).toMatch(/Ctrl|⌘/)
  })

  it('opens over Settings and closes back into it', async () => {
    const services = settingsServices()
    const Section = shortcutsSection.Body
    function Harness() {
      const openId = useSyncExternalStore(services.shortcuts.subscribe, services.shortcuts.get)
      return (
        <>
          <div {...(openId === null ? {} : { inert: '' })}>
            <Modal labelledBy="settings">
              <h2 id="settings">Settings</h2>
              <Section services={services} />
            </Modal>
          </div>
          {openId === null ? null : <ShortcutsHost key={openId} launcher={services.shortcuts} />}
        </>
      )
    }
    render(<Harness />)
    expect(screen.getByRole('region', { name: 'Anywhere' })).toHaveTextContent(
      'Show the keyboard shortcuts',
    )
    const opener = screen.getByRole('button', { name: 'Search the shortcuts' })
    await userEvent.click(opener)
    await screen.findByRole('searchbox', { name: 'Search shortcuts' })
    await userEvent.keyboard('{Escape}')
    await act(async () => undefined)
    await waitFor(() => expect(opener).toHaveFocus())
  })
})
