import { describe, expect, it, vi } from 'vitest'

import { ApiClient } from '../api/http'
import { memoryStorage } from '../app/storage'
import { badMcpAnswer, createSettingsApi, lspStateText } from './api'

function client(answer: (path: string, init?: RequestInit) => Response) {
  const fetchImpl = vi.fn(async (path: string, init?: RequestInit) => answer(path, init))
  const api = new ApiClient({ storage: memoryStorage({ 'crush.token': 't' }), fetchImpl: fetchImpl as unknown as typeof fetch })
  return { api: createSettingsApi(api), fetchImpl }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const body = (call: unknown[]) => JSON.parse(String((call[1] as RequestInit | undefined)?.body))

describe('createSettingsApi', () => {
  it('reads the config, the servers and the skills', async () => {
    const { api } = client((path) => {
      switch (path) {
        case '/api/config':
          return json({ agent_teams: true, project_needs_init: false })
        case '/api/lsp':
          return json({ servers: [{ name: 'gopls', state: '2', diagnostics: { error: 1, warning: 0, information: 0, hint: 0 } }] })
        case '/api/mcp':
          return json({ servers: [{ name: 'fs', state: 'connected', tools: 3, prompts: 0, disabled: false, needs_auth: false, channel: false }], docker: { available: true, enabled: false } })
        default:
          return json({ skills: [{ name: 'go', disabled: false }] })
      }
    })
    expect(await api.config()).toEqual({ agent_teams: true, project_needs_init: false })
    expect((await api.lspServers())[0]).toMatchObject({ name: 'gopls', state: '2', error: '' })
    expect(await api.mcpServers()).toMatchObject({ docker: { available: true, enabled: false } })
    expect((await api.skills())[0]).toMatchObject({ name: 'go', disabled: false })
  })

  // Ruling R14: the gateway leaves project_needs_init out when its read
  // could not answer, and an absent key is unknown -- never false.
  it('leaves project_needs_init out when the gateway could not read it', async () => {
    const { api } = client(() => json({ agent_teams: false }))
    const config = await api.config()
    expect(config).toEqual({ agent_teams: false })
    expect('project_needs_init' in config, 'absent, not false').toBe(false)
  })

  it('sends each action to its route', async () => {
    const { api, fetchImpl } = client((path) =>
      path === '/api/project/init' ? json({ session_id: 's9' }, 202) : path.endsWith('/auth') ? json({ url: 'https://idp/x' }) : new Response(null, { status: 204 }),
    )
    await api.reloadConfig()
    await api.setAgentTeams(true)
    expect(await api.initProject()).toBe('s9')
    await api.startLsp()
    await api.stopLsp()
    expect(await api.mcpAction('fs a', 'auth')).toEqual({ url: 'https://idp/x' })
    expect(await api.mcpAction('fs', 'disable')).toEqual({})
    await api.setDockerMcp(false)
    await api.setSkillDisabled('go', true)
    await api.reloadSkills()
    await api.detach()
    const paths = fetchImpl.mock.calls.map((call) => call[0])
    expect(paths).toEqual([
      '/api/config/reload',
      '/api/agent-teams',
      '/api/project/init',
      '/api/lsp/start',
      '/api/lsp/stop',
      '/api/mcp/fs%20a/auth',
      '/api/mcp/fs/disable',
      '/api/docker-mcp/disable',
      '/api/skills/go/disable',
      '/api/skills/reload',
      '/api/detach',
    ])
    expect(body(fetchImpl.mock.calls[1])).toEqual({ enabled: true })
    expect(body(fetchImpl.mock.calls[3])).toEqual({ path: '' })
  })

  it('parses the sign-in answer, and reads an empty one as no page', async () => {
    // A 204, a body with no url, and the gateway's own empty url (the flow
    // that published none in 3 s) all answer the same nothing.
    for (const answer of [() => new Response(null, { status: 204 }), () => json({}), () => json({ url: '' })]) {
      const { api } = client(answer)
      expect(await api.mcpAction('fs', 'auth')).toEqual({})
    }
    const { api } = client(() => json({ url: 'https://idp/x' }))
    expect(await api.mcpAction('fs', 'auth')).toEqual({ url: 'https://idp/x' })
  })

  it('words a malformed sign-in answer with one fixed sentence', async () => {
    for (const url of [null, 42]) {
      const { api } = client(() => json({ url }))
      await expect(api.mcpAction('fs', 'auth')).rejects.toMatchObject({
        name: 'HttpError',
        // Status 0 is the client's own errors, the same as the deadline's
        // (api/http.ts): no answer arrived that the tab could read
        // (Task 11 carry).
        status: 0,
        code: 'bad_mcp_answer',
        message: badMcpAnswer,
      })
    }
  })

  it('selects a main or a small model', async () => {
    const info = { id: 'm', name: 'M', provider: 'p', context_window: 1, agent_ready: true }
    const { api, fetchImpl } = client(() => json(info))
    await api.selectModel('small', 'p', 'm')
    expect(body(fetchImpl.mock.calls[0])).toEqual({ type: 'small', provider: 'p', model: 'm' })
  })

  it('names the LSP states the gateway sends as numbers', () => {
    // lsp.ServerState defines 0 to 5, but StateDisabled (5) is never set,
    // so '5' and anything above it are states the tab does not know
    // (Ruling R11).
    expect(['0', '1', '2', '3', '4', '5', '9'].map(lspStateText)).toEqual([
      'Not started',
      'Starting',
      'Ready',
      'Error',
      'Stopped',
      'Unknown',
      'Unknown',
    ])
  })
})
