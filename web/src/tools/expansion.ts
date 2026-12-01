export type ExpansionChoice = 'default' | 'expanded' | 'collapsed'

// ExpansionPreferences answers a tool's choice by the name the chat knows.
// A tool with no entry keeps the chat's own default.
export type ExpansionPreferences = Readonly<Record<string, ExpansionChoice>>

export const expansionKey = 'crush.tool-cards'

export const expansionChoices: readonly ExpansionChoice[] = ['default', 'expanded', 'collapsed']

// expansionTools are the cards the setting offers, by the names the chat
// knows them. apply_patch is a tool the agent runs without a view of its
// own, so it is offered beside the registry's.
export const expansionTools: readonly string[] = [
  'bash',
  'job_output',
  'job_kill',
  'view',
  'read',
  'edit',
  'multiedit',
  'write',
  'apply_patch',
  'grep',
  'glob',
  'ls',
  'sourcegraph',
  'fetch',
  'web_fetch',
  'web_search',
  'download',
  'todos',
  'agent',
  'agentic_fetch',
  'agent_dispatch',
  'agent_send',
  'agent_status',
  'agent_stop',
  'mcp_servers',
  'list_mcp_resources',
  'read_mcp_resource',
  'lsp_diagnostics',
  'lsp_references',
  'lsp_definition',
  'lsp_symbols',
  'lsp_call_hierarchy',
  'lsp_rename',
  'lsp_replace_symbol',
  'lsp_restart',
  'question',
  'worktree',
  'tool_search',
  'crush_info',
  'crush_logs',
  'spawn_teammate',
  'send_message',
  'list_agents',
  'wait_agent',
  'interrupt_agent',
  'team_task_create',
  'team_task_get',
  'team_task_list',
  'team_task_update',
]

export const noExpansion: ExpansionPreferences = {}

// clampExpansion reads any value as preferences. A choice the chat does not
// know is dropped, so a value from an older build or a hand edit answers no
// preference rather than an impossible one.
export function clampExpansion(value: unknown): ExpansionPreferences {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return noExpansion
  }
  const out: Record<string, ExpansionChoice> = {}
  for (const [name, choice] of Object.entries(value)) {
    if (choice === 'expanded' || choice === 'collapsed') {
      out[name] = choice
    }
  }
  return out
}

// readExpansion answers the stored preference. The browser storage is read
// inside the try, for the same reasons the theme preference reads its own
// there: a browser that blocks site data throws from the getter.
export function readExpansion(storage?: Storage): ExpansionPreferences {
  let raw: string | null
  try {
    raw = (storage ?? localStorage).getItem(expansionKey)
  } catch {
    return noExpansion
  }
  if (raw === null) {
    return noExpansion
  }
  try {
    return clampExpansion(JSON.parse(raw))
  } catch {
    return noExpansion
  }
}

// ExpansionStore is the browser's one choice of which cards start open:
// Settings writes it and the chat's rows read it.
export interface ExpansionStore {
  get(): ExpansionPreferences
  subscribe(listener: () => void): () => void
  // choose records the person's choice for a tool. The default is not
  // stored: it is the absence of a choice, so a later change to the chat's
  // own default reaches every tool left on it.
  choose(name: string, choice: ExpansionChoice): void
}

// One store per storage: the settings section writes the preference through
// the storage it already has, and the chat reads it through the same one, so
// neither has to be handed to the other across the shell.
const stores = new WeakMap<Storage, ExpansionStore>()

export function expansionStore(storage: Storage): ExpansionStore {
  const existing = stores.get(storage)
  if (existing !== undefined) {
    return existing
  }
  let current = readExpansion(storage)
  const listeners = new Set<() => void>()
  const expanded: ExpansionStore = {
    get: () => current,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    choose: (name, choice) => {
      const next: Record<string, ExpansionChoice> = { ...current }
      if (choice === 'default') {
        delete next[name]
      } else {
        next[name] = choice
      }
      current = next
      try {
        storage.setItem(expansionKey, JSON.stringify(next))
      } catch {
        // A blocked storage keeps the choice for the page only.
      }
      for (const listener of listeners) {
        listener()
      }
    },
  }
  stores.set(storage, expanded)
  return expanded
}