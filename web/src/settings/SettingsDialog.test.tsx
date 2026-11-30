import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useSyncExternalStore } from 'react'
import { describe, expect, it } from 'vitest'

import { SettingsContext } from './launcher'
import type { SettingsSectionDef } from './sections'
import type { SettingsServices } from './services'
import SettingsHost from './SettingsHost'
import SettingsTrigger from './SettingsTrigger'
import { settingsServices } from './testing'

const sections: SettingsSectionDef[] = [
  { id: 'general', label: 'General', Body: () => <p>General body</p> },
  { id: 'systems', label: 'Systems', Body: () => <p>Systems body</p> },
]

// Harness renders the trigger and, while the launcher is open, the host,
// the way App does.
function Harness({ services, roster = sections }: { services: SettingsServices; roster?: SettingsSectionDef[] }) {
  const request = useSyncExternalStore(services.launcher.subscribe, services.launcher.get)
  return (
    <SettingsContext.Provider value={services.launcher}>
      <SettingsTrigger />
      {request === null ? null : <SettingsHost key={request.id} services={services} request={request} sections={roster} />}
    </SettingsContext.Provider>
  )
}

describe('the settings dialog', () => {
  it('opens from the trigger on General, with the active cell focused', async () => {
    const services = settingsServices()
    render(<Harness services={services} />)
    const trigger = screen.getByRole('button', { name: 'Settings' })
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog')
    await userEvent.click(trigger)
    const dialog = screen.getByRole('dialog', { name: 'Settings' })
    expect(await screen.findByText('General body')).toBeInTheDocument()
    const general = screen.getByRole('button', { name: 'General' })
    expect(general).toHaveAttribute('aria-current', 'page')
    // The chunk that draws the rail focuses its active cell in an effect
    // once it exists: that lands a render after the text.
    await waitFor(() => expect(general).toHaveFocus())
    expect(dialog).toHaveAttribute('aria-modal', 'true')
  })

  it('switches sections from the rail and from the launcher', async () => {
    const services = settingsServices()
    render(<Harness services={services} />)
    act(() => services.launcher.open('systems'))
    expect(await screen.findByText('Systems body')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'General' }))
    expect(screen.getByText('General body')).toBeInTheDocument()
    expect(services.launcher.get()?.section).toBe('general')
    expect(screen.getByRole('region', { name: 'General' })).toBeInTheDocument()
  })

  it('closes on Escape and on Close, handing the focus back to the trigger', async () => {
    const services = settingsServices()
    render(<Harness services={services} />)
    const trigger = screen.getByRole('button', { name: 'Settings' })
    await userEvent.click(trigger)
    await screen.findByText('General body')
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    await act(async () => undefined)
    expect(trigger).toHaveFocus()

    await userEvent.click(trigger)
    await userEvent.click(await screen.findByRole('button', { name: 'Close settings' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await act(async () => undefined)
    expect(trigger).toHaveFocus()
  })

  // The session panel and the right panel close on an Escape they read on
  // the window (panel/SessionPanelHost.tsx, layout/AppFrame.tsx): the
  // dialog's own Escape must never reach them.
  it('takes its own Escape, so the overlays behind it stay open', async () => {
    const seen: string[] = []
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        seen.push('window')
      }
    }
    window.addEventListener('keydown', onKey)
    try {
      const services = settingsServices()
      render(<Harness services={services} />)
      await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
      await screen.findByText('General body')
      await userEvent.keyboard('{Escape}')
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(seen, 'the overlays behind it heard nothing').toEqual([])
    } finally {
      window.removeEventListener('keydown', onKey)
    }
  })

  it('says so when no section is registered', async () => {
    const services = settingsServices()
    render(<Harness services={services} roster={[]} />)
    act(() => services.launcher.open())
    expect(await screen.findByText('Nothing to set yet.')).toBeInTheDocument()
  })
})
