import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRef, StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import type { LspServer, McpServer } from './api'
import { settingsSections } from './sections'
import {
  diagnosticsText,
  mcpActions,
  openSignInPage,
  readFloorMs,
  systemsError,
  systemsSection,
} from './SystemsSection'
import { fakeSettingsApi, settingsServices } from './testing'

const Systems = systemsSection.Body

function mcp(name: string, overrides: Partial<McpServer> = {}): McpServer {
  return {
    name,
    state: 'connected',
    tools: 3,
    prompts: 1,
    error: '',
    disabled: false,
    needs_auth: false,
    channel: false,
    ...overrides,
  }
}

const gopls: LspServer = {
  name: 'gopls',
  state: '2',
  error: '',
  diagnostics: { error: 1, warning: 2, information: 0, hint: 0 },
}
const tsserver: LspServer = {
  name: 'tsserver',
  state: '3',
  error: 'exec: not found',
  diagnostics: { error: 0, warning: 0, information: 0, hint: 0 },
}

const servers = (): McpServer[] => [
  mcp('fs'),
  mcp('github', { state: 'needs auth', needs_auth: true }),
  mcp('old', { state: 'disabled', disabled: true }),
  mcp('broken', { state: 'error', error: 'exit 1' }),
]

// mount renders the section where it lives: inside the settings dialog,
// which is what a control that goes hands the keyboard back to.
function mount() {
  const api = fakeSettingsApi()
  vi.mocked(api.lspServers).mockResolvedValue([gopls, tsserver])
  vi.mocked(api.mcpServers).mockResolvedValue({
    servers: servers(),
    docker: { available: true, enabled: false },
  })
  const services = settingsServices({ api })
  const dialog = createRef<HTMLDivElement>()
  render(
    <div ref={dialog} role="dialog" aria-modal="true" aria-label="Settings" tabIndex={-1}>
      <Systems services={services} />
    </div>,
  )
  return { api, services, dialog }
}

afterEach(() => vi.restoreAllMocks())

describe('the Systems helpers', () => {
  it('is a section of the settings rail, after the models', () => {
    const ids = settingsSections.map((section) => section.id)
    expect(systemsSection.id).toBe('systems')
    expect(systemsSection.label).toBe('Systems')
    expect(ids).toContain('systems')
    expect(ids.indexOf('systems')).toBeGreaterThan(ids.indexOf('models'))
  })

  it('words diagnostics and picks the actions a server offers', () => {
    expect(diagnosticsText({ error: 1, warning: 2, information: 0, hint: 0 })).toBe('1 error, 2 warnings')
    expect(diagnosticsText({ error: 0, warning: 0, information: 0, hint: 0 })).toBe('No diagnostics')
    expect(diagnosticsText({ error: 0, warning: 0, information: 1, hint: 3 })).toBe('1 note, 3 hints')
    expect(mcpActions(mcp('a'))).toEqual(['refresh', 'disable'])
    expect(mcpActions(mcp('a', { state: 'needs auth', needs_auth: true }))).toEqual(['auth', 'disable'])
    expect(mcpActions(mcp('a', { state: 'disabled', disabled: true }))).toEqual(['enable'])
    expect(mcpActions(mcp('a', { state: 'error' }))).toEqual(['start', 'disable'])
    expect(mcpActions(mcp('a', { state: 'starting' }))).toEqual(['start', 'disable'])
  })

  // Ruling R24: the section's own sentence first, the gateway's after it.
  it('words a refusal itself, with the gateway sentence as its detail', () => {
    expect(systemsError('The server refused.', new HttpError(409, 'busy', 'the server is busy'))).toBe(
      'The server refused. The server is busy.',
    )
    expect(systemsError('The server refused.', new HttpError(503, 'down', 'Try again in a moment.'))).toBe(
      'The server refused. Try again in a moment.',
    )
    expect(systemsError('The server refused.', new Error('offline'))).toBe(
      'The server refused. Crush could not be reached. Try again.',
    )
    expect(systemsError('The server refused.', new HttpError(0, 'timeout', ''))).toBe('The server refused.')
  })

  it('opens only a web address', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    expect(openSignInPage('javascript:alert(1)')).toBe(false)
    expect(openSignInPage('data:text/html,hi')).toBe(false)
    expect(openSignInPage('not a url')).toBe(false)
    expect(openSignInPage('https://idp.example/auth')).toBe(true)
    expect(open).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith('https://idp.example/auth', '_blank', 'noopener,noreferrer')
  })
})

describe('Systems settings', () => {
  it('lists the language servers and starts and stops them', async () => {
    const { api, services } = mount()
    const goplsRow = await screen.findByRole('group', { name: 'gopls' })
    expect(goplsRow).toHaveTextContent('Ready · 1 error, 2 warnings')
    const tsserverRow = screen.getByRole('group', { name: 'tsserver' })
    expect(tsserverRow).toHaveTextContent('Error · No diagnostics')
    expect(within(tsserverRow).getByText('exec: not found')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Start the language servers' }))
    await userEvent.click(screen.getByRole('button', { name: 'Stop every language server' }))
    expect(api.startLsp).toHaveBeenCalledTimes(1)
    expect(api.stopLsp).toHaveBeenCalledTimes(1)
    expect(services.toasts.get().map((toast) => toast.text)).toEqual([
      'Starting the language servers.',
      'Stopped the language servers.',
    ])
  })

  it('reads the lists again on a systems frame', async () => {
    const { api, services } = mount()
    await screen.findByRole('group', { name: 'gopls' })
    expect(api.lspServers).toHaveBeenCalledTimes(1)
    expect(api.mcpServers).toHaveBeenCalledTimes(1)
    act(() => services.store.set({ systemsRevision: 1 }))
    // The floor holds the next read to a second after the last one began.
    await vi.waitFor(() => expect(api.lspServers).toHaveBeenCalledTimes(2), { timeout: 3000 })
    expect(api.mcpServers).toHaveBeenCalledTimes(2)
  })

  it('reads once in flight and once more after a burst of frames', async () => {
    const { api, services } = mount()
    await screen.findByRole('group', { name: 'gopls' })
    let finish: (list: LspServer[]) => void = () => undefined
    vi.mocked(api.lspServers).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    vi.useFakeTimers()
    try {
      act(() => services.store.set({ systemsRevision: 1 }))
      act(() => services.store.set({ systemsRevision: 2 }))
      act(() => services.store.set({ systemsRevision: 3 }))
      expect(api.lspServers, 'the floor holds the burst back').toHaveBeenCalledTimes(1)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(readFloorMs)
      })
      expect(api.lspServers, 'one read for the whole burst').toHaveBeenCalledTimes(2)
      act(() => services.store.set({ systemsRevision: 4 }))
      act(() => services.store.set({ systemsRevision: 5 }))
      expect(api.lspServers, 'one read in flight').toHaveBeenCalledTimes(2)
      await act(async () => finish([]))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(readFloorMs)
      })
      expect(api.lspServers, 'and one trailing read').toHaveBeenCalledTimes(3)
      await act(async () => finish([]))
      expect(api.lspServers).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  // Ruling R11 M4's throttle: the trailing read waits out the floor, so a
  // server that reports every few milliseconds costs about one read a
  // second, not one per frame.
  it('keeps a sustained burst to about one read a second', async () => {
    const { api, services } = mount()
    await screen.findByRole('group', { name: 'gopls' })
    expect(api.lspServers).toHaveBeenCalledTimes(1)
    vi.useFakeTimers()
    try {
      for (let frame = 1; frame <= 400; frame += 1) {
        act(() => services.store.set({ systemsRevision: frame }))
        await act(async () => {
          await vi.advanceTimersByTimeAsync(5)
        })
      }
      const reads = vi.mocked(api.lspServers).mock.calls.length
      expect(reads, 'one read per second of frames, not one per frame').toBe(3)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000)
      })
      expect(vi.mocked(api.lspServers).mock.calls.length).toBeLessThanOrEqual(5)
    } finally {
      vi.useRealTimers()
    }
  })

  // Ruling R26: only a frame's read waits out the floor. A read the person's
  // own action asks for starts as soon as nothing is in flight, even when a
  // floored read is still waiting to begin.
  it('starts an action\'s read at once, without the floor', async () => {
    const { api, services } = mount()
    await screen.findByRole('group', { name: 'gopls' })
    expect(api.lspServers).toHaveBeenCalledTimes(1)
    vi.useFakeTimers()
    try {
      act(() => services.store.set({ systemsRevision: 1 }))
      expect(api.lspServers, 'the frame read waits for the floor').toHaveBeenCalledTimes(1)
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Refresh fs' }))
      })
      expect(api.lspServers, 'the action read does not wait').toHaveBeenCalledTimes(2)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(readFloorMs * 2)
      })
      expect(api.lspServers, 'the frame read the action replaced is gone').toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows the list on a StrictMode mount without the floor', async () => {
    vi.useFakeTimers()
    try {
      const api = fakeSettingsApi()
      vi.mocked(api.lspServers).mockResolvedValue([gopls])
      vi.mocked(api.mcpServers).mockResolvedValue({
        servers: servers(),
        docker: { available: true, enabled: false },
      })
      const services = settingsServices({ api })
      const dialog = createRef<HTMLDivElement>()
      render(
        <StrictMode>
          <div ref={dialog} role="dialog" aria-modal="true" aria-label="Settings" tabIndex={-1}>
            <Systems services={services} />
          </div>
        </StrictMode>,
      )
      await act(async () => undefined)
      expect(screen.getByRole('group', { name: 'gopls' }), 'the remount reads at once').toBeInTheDocument()
      expect(api.lspServers, 'the remount reads at once').toHaveBeenCalledTimes(2)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(readFloorMs * 2)
      })
      expect(api.lspServers, 'and nothing is read again').toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('offers each MCP server its own actions', async () => {
    const { api } = mount()
    const fs = await screen.findByRole('group', { name: 'fs' })
    expect(fs).toHaveTextContent('connected · 3 tools · 1 prompt')
    await userEvent.click(within(fs).getByRole('button', { name: 'Disable fs' }))
    expect(api.mcpAction).toHaveBeenCalledWith('fs', 'disable')
    const old = screen.getByRole('group', { name: 'old' })
    // The gateway's disabled flag covers the config and the repository: the
    // row says one word for it.
    expect(old).toHaveTextContent('Disabled · 3 tools · 1 prompt')
    expect(old).not.toHaveTextContent('disabled for this repository')
    await userEvent.click(within(old).getByRole('button', { name: 'Enable old' }))
    expect(api.mcpAction).toHaveBeenCalledWith('old', 'enable')
    const broken = screen.getByRole('group', { name: 'broken' })
    expect(broken).toHaveTextContent('exit 1')
    await userEvent.click(within(broken).getByRole('button', { name: 'Start broken' }))
    expect(api.mcpAction).toHaveBeenCalledWith('broken', 'start')
  })

  it('opens an MCP sign-in page in a new window', async () => {
    const { api, services } = mount()
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    vi.mocked(api.mcpAction).mockResolvedValue({ url: 'https://github.com/login/oauth' })
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in to github' }))
    expect(api.mcpAction).toHaveBeenCalledWith('github', 'auth')
    expect(open).toHaveBeenCalledWith('https://github.com/login/oauth', '_blank', 'noopener,noreferrer')
    // Ruling R25: a blocked window cannot be told from an opened one, so the
    // press always says what it asked for - and never repeats the address.
    expect(services.toasts.get().map((toast) => toast.text)).toEqual([
      'Opening the sign-in page. If no window opened, sign in from the terminal.',
    ])
  })

  it('opens nothing when the sign-in needs no page', async () => {
    const { api } = mount()
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    vi.mocked(api.mcpAction).mockResolvedValue({})
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in to github' }))
    expect(open).not.toHaveBeenCalled()
  })

  it('toggles Docker MCP', async () => {
    const { api } = mount()
    await userEvent.click(await screen.findByRole('button', { name: 'Enable Docker MCP' }))
    expect(api.setDockerMcp).toHaveBeenCalledWith(true)
  })

  it('names a refused action and a failed read', async () => {
    const { api, services } = mount()
    vi.mocked(api.mcpAction).mockRejectedValue(
      new HttpError(
        503,
        'mcp_state_unavailable',
        'Crush could not read the MCP server state. Try again in a moment.',
      ),
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Refresh fs' }))
    expect(services.toasts.get().map((toast) => toast.text)).toContain(
      'The MCP server could not be changed. Crush could not read the MCP server state. Try again in a moment.',
    )
    vi.mocked(api.lspServers).mockRejectedValue(new Error('down'))
    act(() => services.store.set({ systemsRevision: 2 }))
    expect(
      await screen.findByText('The server list could not be refreshed.', undefined, { timeout: 3000 }),
    ).toBeInTheDocument()
  })

  // Ruling R21: a control that goes takes the keyboard with it, and the
  // hand-back stays in the row - the row's own first control, which the new
  // state rewrote in place.
  it('keeps the keyboard in the row when its actions change', async () => {
    const { api, dialog } = mount()
    const github = await screen.findByRole('group', { name: 'github' })
    vi.mocked(api.mcpServers).mockResolvedValue({
      servers: servers().map((server) =>
        server.name === 'github' ? mcp('github', { state: 'disabled', disabled: true }) : server,
      ),
      docker: { available: true, enabled: false },
    })
    await userEvent.click(within(github).getByRole('button', { name: 'Disable github' }))
    const enable = await screen.findByRole('button', { name: 'Enable github' }, { timeout: 3000 })
    await vi.waitFor(() => expect(enable).toHaveFocus(), { timeout: 3000 })
    expect(dialog.current).not.toHaveFocus()
  })

  it('hands the keyboard to the next row when the row goes', async () => {
    const { api } = mount()
    const fs = await screen.findByRole('group', { name: 'fs' })
    vi.mocked(api.mcpServers).mockResolvedValue({
      servers: servers().filter((server) => server.name !== 'fs'),
      docker: { available: true, enabled: false },
    })
    await userEvent.click(within(fs).getByRole('button', { name: 'Disable fs' }))
    await vi.waitFor(() => expect(screen.queryByRole('group', { name: 'fs' })).toBeNull(), {
      timeout: 3000,
    })
    expect(screen.getByRole('button', { name: 'Sign in to github' })).toHaveFocus()
  })

  it('hands the keyboard to the group heading when no row is left', async () => {
    const { api } = mount()
    const broken = await screen.findByRole('group', { name: 'broken' })
    // No Docker control follows, so the group's heading is the last stop.
    vi.mocked(api.mcpServers).mockResolvedValue({
      servers: servers().filter((server) => server.name !== 'broken'),
      docker: { available: false, enabled: false },
    })
    await userEvent.click(within(broken).getByRole('button', { name: 'Start broken' }))
    await vi.waitFor(() => expect(screen.queryByRole('group', { name: 'broken' })).toBeNull(), {
      timeout: 3000,
    })
    expect(screen.getByRole('heading', { name: 'MCP servers' })).toHaveFocus()
  })
})
