import { describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import type { ModelInfo } from '../api/wire'
import { createToasts } from '../app/toasts'
import { runSystem, systemSource, type SystemContext, type SystemDeps } from './systemCommands'
import type { SystemCommandId } from './triggers/types'

const signal = new AbortController().signal

function model(change: Partial<ModelInfo> = {}): ModelInfo {
  return {
    id: 'm',
    name: 'M',
    provider: 'p',
    context_window: 1,
    agent_ready: true,
    can_reason: false,
    effort_levels: [],
    reasoning_effort: '',
    think: false,
    ...change,
  }
}

const base: SystemContext = { hasSession: true, model: model(), layout: true }

async function labels(context: Partial<SystemContext> = {}, query = ''): Promise<string[]> {
  return (await systemSource(() => ({ ...base, ...context })).fetch(query, signal)).map((item) => item.label)
}

describe('systemSource', () => {
  it('lists the TUI palette commands under their TUI names, in its order', async () => {
    expect(await labels()).toEqual([
      'New Session',
      'Stop Web Mode',
      'Sessions',
      'View Agents',
      'Switch Model',
      'Reload Configuration',
      'Reload Skills',
      'Toggle Agent Teams',
      'Toggle Sidebar',
      'Open File Picker',
      'Toggle Docker MCP Catalog',
      'Toggle MCPs',
      'Toggle Skills',
      'Toggle To-Dos/Queue',
      'Toggle Remote Control (Discord)',
      'Toggle Yolo Mode',
      'Toggle Sysadmin Mode',
      'Toggle Help',
      'Initialize Project',
      'Themes',
      'Channels',
    ])
  })

  it('picks each entry as its System command', async () => {
    const items = await systemSource(() => base).fetch('', signal)
    for (const item of items) {
      expect(item.pick.kind).toBe('system')
      expect(item.id).toBe(`system:${item.pick.kind === 'system' ? item.pick.command : ''}`)
    }
  })

  it('leaves out the session commands without a session, and the layout ones without a frame', async () => {
    const shown = await labels({ hasSession: false, layout: false })
    expect(shown).not.toContain('View Agents')
    expect(shown).not.toContain('Toggle To-Dos/Queue')
    expect(shown).not.toContain('Toggle Remote Control (Discord)')
    expect(shown).not.toContain('Sessions')
    expect(shown).not.toContain('Toggle Sidebar')
    expect(shown).toContain('New Session')
  })

  it('offers the reasoning control the model has, labelled by its state', async () => {
    expect(await labels({ model: model({ can_reason: true }) }, 'thinking')).toEqual(['Enable Thinking Mode'])
    expect(await labels({ model: model({ can_reason: true, think: true }) }, 'thinking')).toEqual([
      'Disable Thinking Mode',
    ])
    expect(await labels({ model: model({ can_reason: true, effort_levels: ['low', 'high'] }) }, 'reason')).toEqual([
      'Select Reasoning Effort',
    ])
    expect(await labels({ model: null }, 'model')).toEqual([])
  })

  it('finds a command by the TUI aliases and typed commands, not its description', async () => {
    expect(await labels({}, 'reload')).toEqual(['Reload Configuration', 'Reload Skills'])
    expect(await labels({}, 'clear')).toEqual(['New Session'])
    expect(await labels({}, 'agent-teams')).toEqual(['Toggle Agent Teams'])
    expect(await labels({}, 'subagents')).toEqual(['View Agents'])
    expect(await labels({}, 'rc')).toEqual(['Toggle Remote Control (Discord)'])
    expect(await labels({}, 'discord')).toEqual(['Toggle Remote Control (Discord)'])
    expect(await labels({}, 'privileged')).toEqual([])
  })
})

function deps(change: Partial<SystemDeps> = {}) {
  const toasts = createToasts()
  const push = vi.spyOn(toasts, 'push')
  const all: SystemDeps = {
    toasts,
    sessionId: 's1',
    model: model(),
    permissionMode: 'normal',
    createSession: vi.fn(async () => 'new'),
    selectSession: vi.fn(),
    detach: vi.fn(async () => undefined),
    reloadConfig: vi.fn(async () => undefined),
    reloadSkills: vi.fn(async () => undefined),
    agentTeams: vi.fn(async () => false),
    setAgentTeams: vi.fn(async () => undefined),
    dockerMcp: vi.fn(async () => ({ available: true, enabled: false })),
    setDockerMcp: vi.fn(async () => undefined),
    setThink: vi.fn(async () => undefined),
    setPermissionMode: vi.fn(async () => undefined),
    initProject: vi.fn(async () => 'init'),
    remoteControl: vi.fn(async () => 'starting' as const),
    openSettings: vi.fn(),
    openModelPicker: vi.fn(),
    openReasoningPicker: vi.fn(),
    openFilePicker: vi.fn(),
    showPanel: vi.fn(),
    togglePanel: vi.fn(),
    showSessions: vi.fn(),
    toggleSidebar: vi.fn(),
    ...change,
  }
  return { ...all, push }
}

describe('runSystem', () => {
  it('opens what a dialog command names', async () => {
    const cases: [SystemCommandId, (d: ReturnType<typeof deps>) => unknown][] = [
      ['switch_session', (d) => d.showSessions],
      ['view_agents', (d) => d.showPanel],
      ['switch_model', (d) => d.openModelPicker],
      ['select_reasoning_effort', (d) => d.openReasoningPicker],
      ['toggle_sidebar', (d) => d.toggleSidebar],
      ['file_picker', (d) => d.openFilePicker],
      ['toggle_pills', (d) => d.togglePanel],
    ]
    for (const [id, target] of cases) {
      const d = deps()
      await runSystem(id, d)
      expect(target(d), id).toHaveBeenCalledOnce()
    }
  })

  it('opens the Settings section that holds a setting', async () => {
    const sections: [SystemCommandId, string][] = [
      ['toggle_mcps', 'systems'],
      ['toggle_skills', 'config'],
      ['toggle_help', 'shortcuts'],
      ['switch_theme', 'general'],
      ['channels', 'systems'],
    ]
    for (const [id, section] of sections) {
      const d = deps()
      await runSystem(id, d)
      expect(d.openSettings, id).toHaveBeenCalledWith(section)
    }
  })

  it('creates and opens a new session', async () => {
    const d = deps()
    await runSystem('new_session', d)
    expect(d.selectSession).toHaveBeenCalledWith('new')
  })

  it('initializes the project and opens the session it runs in', async () => {
    const d = deps()
    await runSystem('init', d)
    expect(d.selectSession).toHaveBeenCalledWith('init')
  })

  it('reloads and stops web mode with a confirmation', async () => {
    for (const [id, call, text] of [
      ['reload_config', 'reloadConfig', 'Configuration reloaded.'],
      ['reload_skills', 'reloadSkills', 'Skills reloaded.'],
      ['stop_web', 'detach', 'Web mode stopped.'],
    ] as const) {
      const d = deps()
      await runSystem(id, d)
      expect(d[call]).toHaveBeenCalledOnce()
      expect(d.push).toHaveBeenCalledWith('info', text)
    }
  })

  it('toggles remote control in the terminal for this session and says what it left', async () => {
    for (const [state, text] of [
      ['starting', 'Remote control is starting. The terminal shows the Discord thread link once it connects.'],
      ['off', 'Remote control disconnected.'],
      ['other_session', 'The terminal shows another session. Open this one there to start remote control.'],
    ] as const) {
      const d = deps({ remoteControl: vi.fn(async () => state) })
      await runSystem('remote_control', d)
      expect(d.remoteControl).toHaveBeenCalledWith('s1')
      expect(d.push, state).toHaveBeenCalledWith('info', text)
    }
    const none = deps({ sessionId: null })
    await runSystem('remote_control', none)
    expect(none.remoteControl).not.toHaveBeenCalled()
  })

  it('flips Agent Teams from the configured state', async () => {
    const d = deps({ agentTeams: vi.fn(async () => true) })
    await runSystem('toggle_agent_teams', d)
    expect(d.setAgentTeams).toHaveBeenCalledWith(false)
    expect(d.push).toHaveBeenCalledWith('info', 'Agent Teams off.')
  })

  it('flips the Docker MCP catalog, or says why it cannot', async () => {
    const on = deps()
    await runSystem('toggle_docker_mcp', on)
    expect(on.setDockerMcp).toHaveBeenCalledWith(true)
    const missing = deps({ dockerMcp: vi.fn(async () => ({ available: false, enabled: false })) })
    await runSystem('toggle_docker_mcp', missing)
    expect(missing.setDockerMcp).not.toHaveBeenCalled()
    expect(missing.push).toHaveBeenCalledWith('info', expect.stringContaining('not available'))
  })

  it('flips thinking from the model state', async () => {
    const d = deps({ model: model({ can_reason: true, think: true }) })
    await runSystem('toggle_thinking', d)
    expect(d.setThink).toHaveBeenCalledWith(false)
  })

  it('toggles yolo and sysadmin against the current mode', async () => {
    const normal = deps()
    await runSystem('toggle_yolo', normal)
    expect(normal.setPermissionMode).toHaveBeenCalledWith('yolo')
    const yolo = deps({ permissionMode: 'yolo' })
    await runSystem('toggle_yolo', yolo)
    expect(yolo.setPermissionMode).toHaveBeenCalledWith('normal')
    const sysadmin = deps({ permissionMode: 'sysadmin' })
    await runSystem('toggle_sysadmin', sysadmin)
    expect(sysadmin.setPermissionMode).toHaveBeenCalledWith('normal')
  })

  it('reports a refused request as an error toast', async () => {
    const d = deps({ reloadConfig: vi.fn(async () => Promise.reject(new HttpError(409, 'busy', 'agent is busy'))) })
    await runSystem('reload_config', d)
    expect(d.push).toHaveBeenCalledWith('error', expect.stringContaining('agent is busy'))
  })
})
