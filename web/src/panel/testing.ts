import { vi } from 'vitest'

import { memoryStorage } from '../app/storage'
import { createToasts, type Toasts } from '../app/toasts'
import { createAppStore } from '../store/app'
import type { PanelApi } from './api'
import type { SessionPanelServices } from './control'
import { createPanelVisibility } from './visibility'

// fakePanelApi answers no jobs and accepts every action; a test replaces
// the method it drives.
export function fakePanelApi(): PanelApi {
  return {
    listJobs: vi.fn(async () => ({ available: true, jobs: [] })),
    jobOutput: vi.fn(async () => ({ output: '', truncated: false, done: false })),
    killJob: vi.fn(async () => 'stopped' as const),
    messageTeammate: vi.fn(async () => undefined),
    interruptTeammate: vi.fn(async () => undefined),
  }
}

// panelServices builds the services a section reads, over a fresh store
// and storage.
export function panelServices(
  options: { sessionId?: string; api?: PanelApi; toasts?: Toasts; storage?: Storage } = {},
): SessionPanelServices {
  const storage = options.storage ?? memoryStorage()
  return {
    sessionId: options.sessionId ?? 's1',
    store: createAppStore(storage),
    api: options.api ?? fakePanelApi(),
    visibility: createPanelVisibility(storage),
    toasts: options.toasts ?? createToasts(),
  }
}
