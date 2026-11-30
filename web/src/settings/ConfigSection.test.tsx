import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useSyncExternalStore } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import type { ConfigInfo } from './api'
import { configSection } from './ConfigSection'
import { SettingsContext } from './launcher'
import type { SettingsSectionDef } from './sections'
import type { SettingsServices } from './services'
import SettingsHost from './SettingsHost'
import SettingsTrigger from './SettingsTrigger'
import { fakeSettingsApi, settingsServices } from './testing'

const Config = configSection.Body

// needsInit 'unknown' leaves project_needs_init out, the way the gateway does
// when its read could not answer (Ruling R14). dialog mounts the section the
// way the shell does, behind the trigger.
function mount({
  needsInit = true,
  stale = false,
  dialog = false,
}: { needsInit?: boolean | 'unknown'; stale?: boolean; dialog?: boolean } = {}) {
  const api = fakeSettingsApi()
  vi.mocked(api.config).mockResolvedValue({
    agent_teams: false,
    ...(needsInit === 'unknown' ? {} : { project_needs_init: needsInit }),
  } as ConfigInfo)
  vi.mocked(api.skills).mockResolvedValue([
    { name: 'go-style', description: 'Go conventions', disabled: false },
    { name: 'old-skill', description: '', disabled: true },
  ])
  const services = settingsServices({ api })
  // The dialog case opens from the trigger, the way the person does: the
  // Modal hands the keyboard back to the opener it saw.
  if (!dialog) {
    services.launcher.open('config')
  }
  if (stale) {
    services.store.set({ configStale: true })
  }
  if (dialog) {
    render(<Harness services={services} />)
  } else {
    render(<Config services={services} />)
  }
  return { api, services }
}

// Harness renders the trigger and, while the launcher is open, the dialog,
// the way App does: closing Settings is what hands the keyboard back.
function Harness({ services }: { services: SettingsServices }) {
  const request = useSyncExternalStore(services.launcher.subscribe, services.launcher.get)
  const sections: SettingsSectionDef[] = [{ id: 'config', label: 'Config', Body: Config }]
  return (
    <SettingsContext.Provider value={services.launcher}>
      <SettingsTrigger />
      {request === null ? null : (
        <SettingsHost key={request.id} services={services} request={request} sections={sections} />
      )}
    </SettingsContext.Provider>
  )
}

afterEach(() => vi.useRealTimers())

describe('Config settings', () => {
  it('reloads the configuration and says when a file changed on disk', async () => {
    const { api, services } = mount()
    await screen.findByRole('group', { name: 'Configuration' })
    expect(screen.queryByText('A config file changed on disk. Reload to apply it.')).toBeNull()
    act(() => services.store.set({ configStale: true }))
    expect(screen.getByText('A config file changed on disk. Reload to apply it.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Reload configuration' }))
    expect(api.reloadConfig).toHaveBeenCalledTimes(1)
    expect(services.toasts.get().map((toast) => toast.text)).toEqual(['Configuration reloaded.'])
  })

  // A reload that answered 204 read the files the notice named: the tab
  // clears the notice itself, rather than waiting for a config_changed frame
  // the connection can drop (client/server mode).
  it('drops the stale notice when its own reload answers', async () => {
    const { services } = mount({ stale: true })
    await screen.findByRole('group', { name: 'Configuration' })
    expect(screen.getByText('A config file changed on disk. Reload to apply it.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Reload configuration' }))
    expect(services.store.get().configStale).toBe(false)
    expect(screen.queryByText('A config file changed on disk. Reload to apply it.')).toBeNull()
  })

  // Ruling R24: the section's own sentence first, the gateway's after it.
  it('words a refused reload itself', async () => {
    const { api, services } = mount()
    vi.mocked(api.reloadConfig).mockRejectedValue(
      new HttpError(409, 'agent_busy', 'The agent is busy with a run; reload once it finishes'),
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Reload configuration' }))
    expect(services.toasts.get().map((toast) => toast.text)).toEqual([
      'The configuration could not be reloaded. The agent is busy with a run; reload once it finishes.',
    ])
  })

  it('turns Agent Teams on and reads the config again', async () => {
    const { api, services } = mount()
    const toggle = await screen.findByRole('checkbox', { name: 'Agent Teams' })
    expect(toggle).not.toBeChecked()
    vi.mocked(api.config).mockResolvedValue({ agent_teams: true, project_needs_init: true })
    await userEvent.click(toggle)
    expect(api.setAgentTeams).toHaveBeenCalledWith(true)
    await vi.waitFor(() => expect(screen.getByRole('checkbox', { name: 'Agent Teams' })).toBeChecked())
    expect(services.toasts.get().map((toast) => toast.text)).toEqual(['Agent Teams on.'])
  })

  // A press starts one run: the button is aria-disabled and ignores the
  // presses that land while the request is out (Task 15 fix round 1).
  it('asks for one initialization however many presses it takes', async () => {
    const { api, services } = mount()
    let finish: (sessionId: string) => void = () => undefined
    vi.mocked(api.initProject).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const button = await screen.findByRole('button', { name: 'Initialize project' })
    await userEvent.click(button)
    expect(button).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(button)
    expect(api.initProject, 'the second press waits for the first').toHaveBeenCalledTimes(1)
    await act(async () => finish('s-init'))
    expect(services.store.get().selectedSessionId).toBe('s-init')
  })

  // WCAG 2.5.3: the visible label is the name, and the row's description is
  // the control's description (Task 15 fix round 1).
  it('names the Agent Teams switch by its visible label and describes it', async () => {
    mount()
    const toggle = await screen.findByRole('checkbox', { name: 'Agent Teams' })
    expect(toggle).toHaveAccessibleDescription(
      'Let the agent lead a team of teammates. Saved in the global config.',
    )
    const label = toggle.closest('label')
    expect(label).not.toBeNull()
    expect(label).toHaveTextContent('Agent Teams')
    expect(label, 'the state text is outside the label').not.toHaveTextContent('Off')
  })

  it('initializes the project in a new session and shows it', async () => {
    const { api, services } = mount()
    expect(await screen.findByText('This project has not been initialized yet.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Initialize project' }))
    expect(api.initProject).toHaveBeenCalledTimes(1)
    expect(services.store.get().selectedSessionId).toBe('s-init')
    expect(services.launcher.get(), 'Settings closes onto the new session').toBeNull()
    expect(services.toasts.get().map((toast) => toast.text)).toEqual([
      'Initializing the project in a new session.',
    ])
  })

  // Ruling R14: the gateway leaves project_needs_init out when its read could
  // not answer, and an absent key claims nothing.
  it('offers Initialize when it cannot tell whether the project is initialized', async () => {
    const { api } = mount({ needsInit: 'unknown' })
    expect(
      await screen.findByText('Crush could not tell whether this project is initialized.'),
    ).toBeInTheDocument()
    expect(screen.queryByText('This project has not been initialized yet.')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Initialize project' }))
    expect(api.initProject).toHaveBeenCalledTimes(1)
  })

  it('says an initialized project is initialized and still offers Initialize', async () => {
    const { api } = mount({ needsInit: false })
    expect(await screen.findByText(/This project is initialized/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Initialize project' }))
    expect(api.initProject).toHaveBeenCalledTimes(1)
  })

  it('lists the skills and toggles one for this repository', async () => {
    const { api } = mount()
    const row = await screen.findByRole('group', { name: 'go-style' })
    expect(row).toHaveTextContent('Go conventions')
    await userEvent.click(within(row).getByRole('button', { name: 'Disable go-style' }))
    expect(api.setSkillDisabled).toHaveBeenCalledWith('go-style', true)
    const old = screen.getByRole('group', { name: 'old-skill' })
    expect(old).toHaveTextContent('Disabled for this repository')
    await userEvent.click(screen.getByRole('button', { name: 'Enable old-skill' }))
    expect(api.setSkillDisabled).toHaveBeenCalledWith('old-skill', false)
    await userEvent.click(screen.getByRole('button', { name: 'Reload skills' }))
    expect(api.reloadSkills).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(api.skills).toHaveBeenCalledTimes(4))
  })

  it('words a refused skill change', async () => {
    const { api, services } = mount()
    vi.mocked(api.setSkillDisabled).mockRejectedValue(
      new HttpError(500, 'skill_write', 'the skill file could not be written'),
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Disable go-style' }))
    expect(services.toasts.get().map((toast) => toast.text)).toEqual([
      'The skill could not be changed. The skill file could not be written.',
    ])
  })

  // Ruling R3: Stop web mode is destructive, so it takes two presses, and it
  // says what happens next (202).
  it('stops web mode on the second press and says what happens next', async () => {
    const { api, services } = mount()
    await userEvent.click(await screen.findByRole('button', { name: 'Stop web mode' }))
    expect(api.detach, 'the first press only arms').not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Confirm stopping web mode' }))
    expect(api.detach).toHaveBeenCalledTimes(1)
    expect(services.toasts.get().map((toast) => toast.text)).toEqual([
      'Web mode is stopping. Run /web in the terminal to start it again.',
    ])
  })

  // Ruling R27: once the detach is accepted the dialog has nothing left to
  // show, so it closes and the shell carries on.
  it('closes Settings once web mode is stopped', async () => {
    const { services } = mount({ dialog: true })
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
    expect(services.launcher.get(), 'the trigger opens it').not.toBeNull()
    await userEvent.click(await screen.findByRole('button', { name: 'Stop web mode' }))
    await userEvent.click(screen.getByRole('button', { name: 'Confirm stopping web mode' }))
    await vi.waitFor(() => expect(services.launcher.get()).toBeNull())
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Settings' })).toHaveFocus())
  })

  it('names a failed read and a refused detach', async () => {
    const { api, services } = mount()
    vi.mocked(api.detach).mockRejectedValue(new Error('gone'))
    await userEvent.click(await screen.findByRole('button', { name: 'Stop web mode' }))
    await userEvent.click(screen.getByRole('button', { name: 'Confirm stopping web mode' }))
    expect(services.toasts.get().map((toast) => toast.text)).toEqual([
      'Web mode could not be stopped. Crush could not be reached. Try again.',
    ])
    vi.mocked(api.config).mockRejectedValue(new Error('down'))
    act(() => services.store.set({ configRevision: 3 }))
    expect(
      await screen.findByText('The configuration could not be refreshed.', undefined, { timeout: 3000 }),
    ).toBeInTheDocument()
  })
})
