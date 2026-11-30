import { z } from 'zod'

import { HttpError, type ApiClient } from '../api/http'
import { modelInfoSchema, rowsOf, type ModelInfo } from '../api/wire'
import { createComposerApi, type ModelChoice, type SkillInfo } from '../composer/api'
import { createInteractionApi, type SignInTarget } from '../interactions/api'

// The gateway leaves project_needs_init out when its read could not answer
// (Ruling R14), so an absent key stays absent: "unknown", never "ready".
const configSchema = z
  .object({ agent_teams: z.boolean(), project_needs_init: z.boolean().optional() })
  .passthrough()
export type ConfigInfo = z.infer<typeof configSchema>

const diagnosticsSchema = z
  .object({ error: z.number(), warning: z.number(), information: z.number(), hint: z.number() })
  .passthrough()

const lspServerSchema = z
  .object({ name: z.string(), state: z.string(), error: z.string().optional().default(''), diagnostics: diagnosticsSchema })
  .passthrough()
export type LspServer = z.infer<typeof lspServerSchema>

const mcpServerSchema = z
  .object({
    name: z.string(),
    state: z.string(),
    tools: z.number().optional().default(0),
    prompts: z.number().optional().default(0),
    error: z.string().optional().default(''),
    disabled: z.boolean().optional().default(false),
    needs_auth: z.boolean().optional().default(false),
    channel: z.boolean().optional().default(false),
  })
  .passthrough()
export type McpServer = z.infer<typeof mcpServerSchema>

const mcpListSchema = z
  .object({
    servers: rowsOf(mcpServerSchema),
    docker: z.object({ available: z.boolean(), enabled: z.boolean() }).passthrough(),
  })
  .passthrough()
export type McpList = z.infer<typeof mcpListSchema>

export type McpAction = 'start' | 'refresh' | 'enable' | 'disable' | 'auth' | 'auth_cancel'

// mcpAnswerSchema is the sign-in answer (internal/web/api_systems.go): the
// flow's authorization URL, or nothing at all. A 204 has no body, the flow
// that published none in 3 s answers an empty url, and anything else in
// that field is not an answer this tab can read.
const mcpAnswerSchema = z.object({ url: z.string() }).partial()

// badMcpAnswer is what an unreadable sign-in answer says: a schema dump
// would tell a person nothing.
export const badMcpAnswer = 'Crush could not read the MCP sign-in answer. Try again.'

export interface SettingsApi {
  config(signal?: AbortSignal): Promise<ConfigInfo>
  reloadConfig(): Promise<void>
  setAgentTeams(enabled: boolean): Promise<void>
  // initProject answers the session the initialization runs in.
  initProject(): Promise<string>
  detach(): Promise<void>
  modelChoices(signal?: AbortSignal): Promise<ModelChoice[]>
  selectModel(type: 'main' | 'small', provider: string, model: string): Promise<ModelInfo>
  signInProviders(signal?: AbortSignal): Promise<SignInTarget[]>
  lspServers(signal?: AbortSignal): Promise<LspServer[]>
  startLsp(): Promise<void>
  stopLsp(): Promise<void>
  mcpServers(signal?: AbortSignal): Promise<McpList>
  // mcpAction answers the sign-in page for auth; every other action
  // answers nothing.
  mcpAction(name: string, action: McpAction): Promise<{ url?: string }>
  setDockerMcp(enabled: boolean): Promise<void>
  skills(signal?: AbortSignal): Promise<SkillInfo[]>
  reloadSkills(): Promise<void>
  setSkillDisabled(name: string, disabled: boolean): Promise<void>
}

// settingsRequestMs bounds every settings request; a config reload or a
// server start answers as soon as the gateway has scheduled it.
export const settingsRequestMs = 30_000

// lspStates names lsp.ServerState (internal/lsp/client.go): StateUnstarted
// to StateStopped.
const lspStates: Record<string, string> = {
  '0': 'Not started',
  '1': 'Starting',
  '2': 'Ready',
  '3': 'Error',
  '4': 'Stopped',
}

// lspStateText names an LSP state: the gateway sends lsp.ServerState as
// its number.
export function lspStateText(state: string): string {
  return lspStates[state] ?? 'Unknown'
}

export function createSettingsApi(client: ApiClient): SettingsApi {
  const composer = createComposerApi(client)
  const interactions = createInteractionApi(client)
  const quick = { timeoutMs: settingsRequestMs }
  const post = async (path: string, body?: unknown) => {
    await client.send('POST', path, body, quick)
  }
  return {
    config: async (signal) => configSchema.parse(await client.get('/api/config', { signal, ...quick })),
    reloadConfig: () => post('/api/config/reload'),
    setAgentTeams: (enabled) => post('/api/agent-teams', { enabled }),
    initProject: async () =>
      z.object({ session_id: z.string() }).parse(await client.send('POST', '/api/project/init', undefined, quick)).session_id,
    detach: () => post('/api/detach'),
    modelChoices: async (signal) => (await composer.providers(signal)).choices,
    selectModel: async (type, provider, model) =>
      modelInfoSchema.parse(await client.send('POST', '/api/models/select', { type, provider, model }, quick)),
    signInProviders: (signal) => interactions.signInProviders(signal),
    lspServers: async (signal) =>
      z.object({ servers: rowsOf(lspServerSchema) }).parse(await client.get('/api/lsp', { signal, ...quick })).servers,
    startLsp: () => post('/api/lsp/start', { path: '' }),
    stopLsp: () => post('/api/lsp/stop'),
    mcpServers: async (signal) => mcpListSchema.parse(await client.get('/api/mcp', { signal, ...quick })),
    mcpAction: async (name, action) => {
      const answer = await client.send<unknown>(
        'POST',
        `/api/mcp/${encodeURIComponent(name)}/${action}`,
        undefined,
        quick,
      )
      const parsed = mcpAnswerSchema.safeParse(answer ?? {})
      if (!parsed.success) {
        throw new HttpError(0, 'bad_mcp_answer', badMcpAnswer)
      }
      const url = parsed.data.url
      return url === undefined || url === '' ? {} : { url }
    },
    setDockerMcp: (enabled) => post(enabled ? '/api/docker-mcp/enable' : '/api/docker-mcp/disable'),
    skills: (signal) => composer.listSkills(signal),
    reloadSkills: () => post('/api/skills/reload'),
    setSkillDisabled: (name, disabled) => post(`/api/skills/${encodeURIComponent(name)}/${disabled ? 'disable' : 'enable'}`),
  }
}
