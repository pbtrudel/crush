// testing.ts is the side panel's test fixture: a gateway-free workspace
// client and an app store with a bootstrap. Only tests import it.
import { vi } from 'vitest'

import type { Bootstrap } from '../api/wire'
import { memoryStorage } from '../app/storage'
import { createAppStore } from '../store/app'
import type { FileBody, RightApi } from './api'
import { createFileTree } from './files/tree'
import type { RightServices } from './services'

export const testBootstrap = {
  version: 'test',
  working_dir: '/repo',
  current_session_id: 's1',
  sessions: [
    {
      id: 's1',
      parent_session_id: '',
      title: 'Parser refactor',
      message_count: 0,
      updated_at: 1,
      status: 'idle',
    },
  ],
  model: {
    id: 'm',
    name: 'M',
    provider: 'p',
    context_window: 1,
      agent_ready: true,
    can_reason: false,
    effort_levels: [],
    reasoning_effort: '',
    think: false,
  },
  agent_ready: true,
  config_stale: false,
  permission_mode: 'normal',
  input_mode: 'code',
  plan_ready_session_id: '',
  lsp: {},
  mcp: {},
  agent_runs: [],
  permissions: [],
  questions: [],
  secure_prompts: [],
} as Bootstrap

// fakeRightApi answers every route with an empty result unless a test
// overrides it.
export function fakeRightApi(overrides: Partial<RightApi> = {}): RightApi {
  return {
    listDirectory: vi.fn(async (path: string) => ({ path, entries: [], truncated: false })),
    searchFiles: vi.fn(async (query: string) => ({ query, matches: [], truncated: false })),
    readFile: vi.fn(async (): Promise<FileBody> => ({ kind: 'text', text: '', size: 0 })),
    sessionFiles: vi.fn(async () => []),
    fileDiff: vi.fn(async (_sessionId: string, path: string) => ({
      path,
      from: 0,
      to: 0,
      old: '',
      new: '',
      unified: '',
      language: 'text',
      truncated: false,
      unified_cut: false,
    })),
    ...overrides,
  }
}

export function rightServices(api: RightApi = fakeRightApi()): RightServices {
  const store = createAppStore(memoryStorage())
  store.applyBootstrap(testBootstrap)
  return { api, store, files: createFileTree(api) }
}
