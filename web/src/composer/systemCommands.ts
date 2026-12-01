import type { ModelInfo } from '../api/wire'
import { errorText, type Toasts } from '../app/toasts'
import type { PermissionMode, RemoteControlState } from './api'
import { matches } from './sources/slash'
import type { MenuItem, SystemCommandId, TriggerSource } from './triggers/types'

// SystemContext is what decides which TUI commands the menu offers and how
// they are labelled, read when the menu asks.
export interface SystemContext {
  hasSession: boolean
  model: ModelInfo | null
  // layout says the frame can show the sessions and fold the sidebar.
  layout: boolean
}

interface SystemSpec {
  id: SystemCommandId
  // label is the TUI palette's title, so a search typed from muscle memory
  // finds the same row.
  label(context: SystemContext): string
  aliases: string[]
  detail: string
  shown(context: SystemContext): boolean
}

const always = () => true
const withSession = (context: SystemContext) => context.hasSession
const thinks = (model: ModelInfo | null) => model !== null && model.can_reason && model.effort_levels.length === 0
const efforts = (model: ModelInfo | null) => model !== null && model.can_reason && model.effort_levels.length > 0

// systemSpecs follows the TUI palette's order (defaultCommands). Commands
// only a terminal can do (external editor, background colour, mouse,
// notification style, quit) are not offered.
export const systemSpecs: readonly SystemSpec[] = [
  { id: 'new_session', label: () => 'New Session', aliases: ['clear'], detail: 'Start a new session', shown: always },
  {
    id: 'stop_web',
    label: () => 'Stop Web Mode',
    aliases: ['web stop', 'stop web'],
    detail: 'Disconnect every tab; the terminal keeps running',
    shown: always,
  },
  {
    id: 'switch_session',
    label: () => 'Sessions',
    aliases: ['switch session'],
    detail: 'Show the session list',
    shown: (context) => context.layout,
  },
  {
    id: 'view_agents',
    label: () => 'View Agents',
    aliases: ['agents', 'subagents', 'teammates'],
    detail: 'Show the session panel with its agents',
    shown: withSession,
  },
  {
    id: 'switch_model',
    label: () => 'Switch Model',
    aliases: ['model'],
    detail: 'Choose the main model',
    shown: (context) => context.model !== null,
  },
  {
    id: 'reload_config',
    label: () => 'Reload Configuration',
    aliases: ['reload', 'reload-config'],
    detail: 'Read the configuration files again',
    shown: always,
  },
  {
    id: 'reload_skills',
    label: () => 'Reload Skills',
    aliases: ['reload-skills'],
    detail: 'Look for new and changed skills on disk',
    shown: always,
  },
  {
    id: 'toggle_agent_teams',
    label: () => 'Toggle Agent Teams',
    aliases: ['teams', 'agent-teams', 'team', 'Enable Agent Teams', 'Disable Agent Teams'],
    detail: 'Turn Agent Teams on or off',
    shown: always,
  },
  {
    id: 'toggle_thinking',
    label: (context) => `${context.model?.think === true ? 'Disable' : 'Enable'} Thinking Mode`,
    aliases: ['thinking'],
    detail: 'Turn the model’s thinking on or off',
    shown: (context) => thinks(context.model),
  },
  {
    id: 'select_reasoning_effort',
    label: () => 'Select Reasoning Effort',
    aliases: ['reasoning', 'effort'],
    detail: 'Choose how hard the model reasons',
    shown: (context) => efforts(context.model),
  },
  {
    id: 'toggle_sidebar',
    label: () => 'Toggle Sidebar',
    aliases: ['sidebar'],
    detail: 'Fold or unfold the session sidebar',
    shown: (context) => context.layout,
  },
  { id: 'file_picker', label: () => 'Open File Picker', aliases: ['attach'], detail: 'Attach files', shown: always },
  {
    id: 'toggle_docker_mcp',
    label: () => 'Toggle Docker MCP Catalog',
    aliases: ['docker', 'Enable Docker MCP Catalog', 'Disable Docker MCP Catalog'],
    detail: 'Turn the Docker MCP catalog on or off',
    shown: always,
  },
  { id: 'toggle_mcps', label: () => 'Toggle MCPs', aliases: ['mcp'], detail: 'Manage the MCP servers', shown: always },
  { id: 'toggle_skills', label: () => 'Toggle Skills', aliases: ['skills'], detail: 'Turn skills on or off', shown: always },
  {
    id: 'toggle_pills',
    label: () => 'Toggle To-Dos/Queue',
    aliases: ['todos', 'queue', 'Toggle To-Dos', 'Toggle Queue'],
    detail: 'Show or hide the session panel',
    shown: withSession,
  },
  {
    id: 'remote_control',
    label: () => 'Toggle Remote Control (Discord)',
    aliases: ['rc', 'discord'],
    detail: 'Mirror this session in a Discord thread',
    shown: withSession,
  },
  { id: 'toggle_yolo', label: () => 'Toggle Yolo Mode', aliases: ['yolo'], detail: 'Allow every tool without asking', shown: always },
  {
    id: 'toggle_sysadmin',
    label: () => 'Toggle Sysadmin Mode',
    aliases: ['sysadmin'],
    detail: 'Allow every tool, privileged commands included',
    shown: always,
  },
  {
    id: 'toggle_help',
    label: () => 'Toggle Help',
    aliases: ['help', 'shortcuts'],
    detail: 'Show the keyboard shortcuts',
    shown: always,
  },
  { id: 'init', label: () => 'Initialize Project', aliases: [], detail: 'Write the project’s AGENTS.md', shown: always },
  { id: 'switch_theme', label: () => 'Themes', aliases: ['theme'], detail: 'Choose the theme', shown: always },
  { id: 'channels', label: () => 'Channels', aliases: ['channel'], detail: 'Show the channel MCP servers', shown: always },
]

// systemSource is the System group of the / menu: the TUI palette's
// commands that make sense in a browser, under the TUI's names. A search
// reaches the id, the label and the TUI's aliases, never the description.
export function systemSource(context: () => SystemContext): TriggerSource {
  return {
    name: 'system',
    title: 'System',
    trigger: '/',
    fetch: async (query) => {
      const current = context()
      return systemSpecs
        .filter((spec) => spec.shown(current))
        .map((spec) => ({ spec, label: spec.label(current) }))
        .filter(({ spec, label }) => matches(query, spec.id, label, ...spec.aliases))
        .map(
          ({ spec, label }): MenuItem => ({
            id: `system:${spec.id}`,
            label,
            detail: spec.detail,
            pick: { kind: 'system', command: spec.id },
          }),
        )
    },
  }
}

// remoteControlText says what a remote control toggle left. A start is
// asynchronous: the terminal shows the thread link, or why it failed.
const remoteControlText: Record<RemoteControlState, string> = {
  starting: 'Remote control is starting. The terminal shows the Discord thread link once it connects.',
  off: 'Remote control disconnected.',
  other_session: 'The terminal shows another session. Open this one there to start remote control.',
}

export type SettingsSection = 'general' | 'systems' | 'config' | 'shortcuts'

// SystemDeps is everything a System command reaches: the routes, the
// tab's dialogs and pickers, and the state a toggle flips.
export interface SystemDeps {
  toasts: Toasts
  sessionId: string | null
  model: ModelInfo | null
  permissionMode: string
  createSession(): Promise<string>
  selectSession(id: string): void
  detach(): Promise<void>
  reloadConfig(): Promise<void>
  reloadSkills(): Promise<void>
  agentTeams(): Promise<boolean>
  setAgentTeams(enabled: boolean): Promise<void>
  dockerMcp(): Promise<{ available: boolean; enabled: boolean }>
  setDockerMcp(enabled: boolean): Promise<void>
  setThink(think: boolean): Promise<void>
  setPermissionMode(mode: PermissionMode): Promise<void>
  initProject(): Promise<string>
  // remoteControl toggles the terminal's Discord bridge for the session.
  remoteControl(sessionId: string): Promise<RemoteControlState>
  openSettings(section: SettingsSection): void
  openModelPicker(): void
  openReasoningPicker(): void
  openFilePicker(): void
  // showPanel shows the session panel; togglePanel flips it.
  showPanel(): void
  togglePanel(): void
  showSessions(): void
  toggleSidebar(): void
}

// runSystem does what a picked System command asks for. A refused request
// is an error toast in the gateway's words; the menu is already closed.
export async function runSystem(id: SystemCommandId, deps: SystemDeps): Promise<void> {
  const { toasts } = deps
  try {
    switch (id) {
      case 'new_session':
        deps.selectSession(await deps.createSession())
        return
      case 'stop_web':
        await deps.detach()
        toasts.push('info', 'Web mode stopped.')
        return
      case 'switch_session':
        deps.showSessions()
        return
      case 'view_agents':
        deps.showPanel()
        return
      case 'switch_model':
        deps.openModelPicker()
        return
      case 'reload_config':
        await deps.reloadConfig()
        toasts.push('info', 'Configuration reloaded.')
        return
      case 'reload_skills':
        await deps.reloadSkills()
        toasts.push('info', 'Skills reloaded.')
        return
      case 'toggle_agent_teams': {
        const enabled = !(await deps.agentTeams())
        await deps.setAgentTeams(enabled)
        toasts.push('info', enabled ? 'Agent Teams on.' : 'Agent Teams off.')
        return
      }
      case 'toggle_thinking': {
        const think = deps.model?.think !== true
        await deps.setThink(think)
        toasts.push('info', think ? 'Thinking mode on.' : 'Thinking mode off.')
        return
      }
      case 'select_reasoning_effort':
        deps.openReasoningPicker()
        return
      case 'toggle_sidebar':
        deps.toggleSidebar()
        return
      case 'file_picker':
        deps.openFilePicker()
        return
      case 'toggle_docker_mcp': {
        const docker = await deps.dockerMcp()
        if (!docker.available) {
          toasts.push('info', "Docker MCP is not available. Make sure Docker is installed and 'docker mcp version' works.")
          return
        }
        await deps.setDockerMcp(!docker.enabled)
        toasts.push('info', docker.enabled ? 'Docker MCP catalog off.' : 'Docker MCP catalog on.')
        return
      }
      case 'toggle_mcps':
        deps.openSettings('systems')
        return
      case 'toggle_skills':
        deps.openSettings('config')
        return
      case 'toggle_pills':
        deps.togglePanel()
        return
      case 'toggle_yolo':
        await deps.setPermissionMode(deps.permissionMode === 'yolo' ? 'normal' : 'yolo')
        return
      case 'toggle_sysadmin':
        await deps.setPermissionMode(deps.permissionMode === 'sysadmin' ? 'normal' : 'sysadmin')
        return
      case 'toggle_help':
        deps.openSettings('shortcuts')
        return
      case 'init':
        deps.selectSession(await deps.initProject())
        toasts.push('info', 'Initializing the project.')
        return
      case 'switch_theme':
        deps.openSettings('general')
        return
      case 'remote_control': {
        if (deps.sessionId === null) {
          return
        }
        const state = await deps.remoteControl(deps.sessionId)
        toasts.push('info', remoteControlText[state])
        return
      }
      case 'channels':
        // The TUI's dialog only lists them; Systems lists the same servers,
        // each channel one tagged as such.
        deps.openSettings('systems')
        return
    }
  } catch (cause) {
    toasts.push('error', errorText(cause))
  }
}
