import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import type { ConfigInfo } from './api'
import { configSection } from './ConfigSection'
import { fakeSettingsApi, settingsServices } from './testing'

const Config = configSection.Body

// needsInit 'unknown' leaves project_needs_init out, the way the gateway does
// when its read could not answer (Ruling R14).
function mount({ needsInit = true, stale = false }: { needsInit?: boolean | 'unknown'; stale?: boolean } = {}) {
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
  services.launcher.open('config')
  if (stale) {
    services.store.set({ configStale: true })
  }
  render(<Config services={services} />)
  return { api, services }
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
