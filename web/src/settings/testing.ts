import { vi } from 'vitest'

import { memoryStorage } from '../app/storage'
import { createToasts } from '../app/toasts'
import { createSignInLauncher } from '../interactions/signin/launcher'
import { createAppStore } from '../store/app'
import { createShortcutsLauncher } from '../shortcuts/launcher'
import { createFontStore } from '../theme/fonts'
import { createThemeStore } from '../theme/preference'
import type { SettingsApi } from './api'
import { createSettingsLauncher } from './launcher'
import type { SettingsServices } from './services'

// fakeSettingsApi answers empty lists and accepts every action; a test
// replaces the method it drives.
export function fakeSettingsApi(): SettingsApi {
  return {
    config: vi.fn(async () => ({ agent_teams: false, project_needs_init: false })),
    reloadConfig: vi.fn(async () => undefined),
    setAgentTeams: vi.fn(async () => undefined),
    initProject: vi.fn(async () => 's-init'),
    detach: vi.fn(async () => undefined),
    modelChoices: vi.fn(async () => []),
    selectModel: vi.fn(async () => ({
      id: 'm',
      name: 'M',
      provider: 'p',
      context_window: 1,
      agent_ready: true,
      can_reason: false,
      effort_levels: [],
      reasoning_effort: '',
      think: false,
    })),
    signInProviders: vi.fn(async () => []),
    lspServers: vi.fn(async () => []),
    startLsp: vi.fn(async () => undefined),
    stopLsp: vi.fn(async () => undefined),
    mcpServers: vi.fn(async () => ({ servers: [], docker: { available: false, enabled: false } })),
    mcpAction: vi.fn(async () => ({})),
    setDockerMcp: vi.fn(async () => undefined),
    skills: vi.fn(async () => []),
    reloadSkills: vi.fn(async () => undefined),
    setSkillDisabled: vi.fn(async () => undefined),
  }
}

export function settingsServices(options: { api?: SettingsApi; storage?: Storage } = {}): SettingsServices {
  const storage = options.storage ?? memoryStorage()
  return {
    api: options.api ?? fakeSettingsApi(),
    store: createAppStore(storage),
    launcher: createSettingsLauncher(),
    signIn: createSignInLauncher(),
    storage,
    toasts: createToasts(),
    theme: createThemeStore(storage),
    fonts: createFontStore(storage),
    shortcuts: createShortcutsLauncher(),
  }
}
