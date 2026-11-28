import { z } from 'zod'

import type { ApiClient } from '../api/http'
import { modelInfoSchema, type ModelInfo } from '../api/wire'
import { sessionActions } from '../sidebar/actions'

const argumentSchema = z
  .object({ id: z.string(), title: z.string(), description: z.string().optional().default(''), required: z.boolean() })
  .passthrough()
export type CommandArgument = z.infer<typeof argumentSchema>

const commandSchema = z
  .object({ id: z.string(), title: z.string(), description: z.string(), kind: z.string(), args: z.array(argumentSchema) })
  .passthrough()
export type CommandInfo = z.infer<typeof commandSchema>

const mcpPromptSchema = z
  .object({
    id: z.string(),
    client_id: z.string(),
    prompt_id: z.string(),
    title: z.string(),
    description: z.string(),
    args: z.array(argumentSchema),
  })
  .passthrough()
export type McpPromptInfo = z.infer<typeof mcpPromptSchema>

const skillSchema = z
  .object({ name: z.string(), description: z.string().optional().default(''), disabled: z.boolean() })
  .passthrough()
export type SkillInfo = z.infer<typeof skillSchema>

const skillAttachmentSchema = z.object({ name: z.string(), mime_type: z.string(), content: z.string() }).passthrough()
export type SkillAttachment = z.infer<typeof skillAttachmentSchema>

const modelChoiceSchema = z
  .object({
    provider: z.string(),
    provider_name: z.string(),
    id: z.string(),
    name: z.string(),
    context_window: z.number(),
    can_reason: z.boolean(),
    effort_levels: z.array(z.string()).optional().default([]),
    default_effort: z.string().optional().default(''),
  })
  .passthrough()
export type ModelChoice = z.infer<typeof modelChoiceSchema>

// skippedMentionSchema is one mention the gateway did not attach: the path
// as the browser sent it, and the reason it was left out. The reason stays
// a string, so a reason a later gateway adds is still shown instead of
// failing the whole answer.
const skippedMentionSchema = z.object({ path: z.string(), reason: z.string() }).passthrough()
export type SkippedMention = z.infer<typeof skippedMentionSchema>

// promptResponseSchema is the 202 body a prompt answers. Skipped is omitted
// when every mention attached.
const promptResponseSchema = z
  .object({ accepted: z.boolean(), skipped: z.array(skippedMentionSchema).optional().default([]) })
  .passthrough()
export type PromptResponse = z.infer<typeof promptResponseSchema>

export type PermissionMode = 'normal' | 'yolo' | 'sysadmin'

// PromptPayload is one send: the text the agent reads, the files the person
// attached, and the workspace paths their @ mentions name.
export interface PromptPayload {
  text: string
  files: File[]
  mentions: string[]
}

export interface ComposerApi {
  createSession(): Promise<string>
  sendPrompt(sessionId: string, payload: PromptPayload): Promise<PromptResponse>
  cancel(sessionId: string): Promise<void>
  clearQueue(sessionId: string): Promise<void>
  listCommands(signal?: AbortSignal): Promise<CommandInfo[]>
  runCommand(sessionId: string, id: string, args: Record<string, string>): Promise<void>
  listMcpPrompts(signal?: AbortSignal): Promise<McpPromptInfo[]>
  runMcpPrompt(sessionId: string, prompt: McpPromptInfo, args: Record<string, string>): Promise<void>
  listSkills(signal?: AbortSignal): Promise<SkillInfo[]>
  attachSkill(name: string): Promise<SkillAttachment>
  completeFiles(query: string, signal?: AbortSignal): Promise<string[]>
  providers(signal?: AbortSignal): Promise<ModelChoice[]>
  selectModel(provider: string, model: string): Promise<ModelInfo>
  setReasoning(change: { effort: string } | { think: boolean }): Promise<ModelInfo>
  setPermissionMode(mode: PermissionMode): Promise<void>
  setInputMode(mode: 'plan' | 'code'): Promise<void>
  handoffPlan(sessionId: string, action: 'code' | 'code_yolo'): Promise<void>
  summarize(sessionId: string): Promise<void>
  exportSession(sessionId: string): Promise<string>
  automation(sessionId: string, name: 'goal' | 'loop', args: string): Promise<string>
  addNote(sessionId: string, text: string): Promise<void>
  ask(sessionId: string, question: string): Promise<string>
}

// session builds a session route; the id is escaped like every other path
// segment the tab writes.
function session(sessionId: string, rest: string): string {
  return `/api/sessions/${encodeURIComponent(sessionId)}/${rest}`
}

// createComposerApi wraps every route the composer drives. Each answer is
// validated at this boundary, so a contract break throws here instead of
// rendering nothing.
export function createComposerApi(client: ApiClient): ComposerApi {
  const sessions = sessionActions(client)
  return {
    createSession: async () => (await sessions.create()).id,
    sendPrompt: async (sessionId, { text, files, mentions }) => {
      const form = new FormData()
      form.append('prompt', text)
      for (const file of files) {
        form.append('attachments', file, file.name)
      }
      for (const mention of mentions) {
        form.append('mentions', mention)
      }
      // A 2xx means the gateway accepted the prompt, so the answer is a
      // report and not a condition: one the schema cannot read still
      // resolves accepted, with no skipped mentions named.
      const answer = await client.sendForm<unknown>(session(sessionId, 'prompt'), form)
      const parsed = promptResponseSchema.safeParse(answer)
      return parsed.success ? parsed.data : { accepted: true, skipped: [] }
    },
    cancel: async (sessionId) => {
      await client.send('POST', session(sessionId, 'cancel'))
    },
    clearQueue: async (sessionId) => {
      await client.send('DELETE', session(sessionId, 'queue'))
    },
    listCommands: async (signal) =>
      z
        .object({ commands: z.array(commandSchema) })
        .parse(await client.get('/api/commands', { signal })).commands,
    runCommand: async (sessionId, id, args) => {
      await client.send('POST', '/api/commands/run', { session_id: sessionId, id, args })
    },
    listMcpPrompts: async (signal) =>
      z
        .object({ prompts: z.array(mcpPromptSchema) })
        .parse(await client.get('/api/mcp/prompts', { signal })).prompts,
    runMcpPrompt: async (sessionId, prompt, args) => {
      await client.send('POST', '/api/mcp/prompts/run', {
        session_id: sessionId,
        client_id: prompt.client_id,
        prompt_id: prompt.prompt_id,
        args,
      })
    },
    listSkills: async (signal) =>
      z
        .object({ skills: z.array(skillSchema) })
        .parse(await client.get('/api/skills', { signal })).skills,
    attachSkill: async (name) =>
      z
        .object({ attachment: skillAttachmentSchema })
        .parse(await client.send('POST', `/api/skills/${encodeURIComponent(name)}/attach`)).attachment,
    completeFiles: async (query, signal) =>
      z
        .object({ files: z.array(z.string()) })
        .parse(await client.get(`/api/complete/files?q=${encodeURIComponent(query)}`, { signal })).files,
    providers: async (signal) =>
      z.object({ choices: z.array(modelChoiceSchema) }).parse(await client.get('/api/providers', { signal })).choices,
    selectModel: async (provider, model) =>
      modelInfoSchema.parse(await client.send('POST', '/api/models/select', { type: 'main', provider, model })),
    setReasoning: async (change) => modelInfoSchema.parse(await client.send('POST', '/api/models/reasoning', change)),
    setPermissionMode: async (mode) => {
      await client.send('POST', '/api/permissions/mode', { mode })
    },
    setInputMode: async (mode) => {
      await client.send('POST', '/api/input-mode', { mode })
    },
    handoffPlan: async (sessionId, action) => {
      await client.send('POST', '/api/plan/handoff', { session_id: sessionId, action })
    },
    summarize: async (sessionId) => {
      await client.send('POST', session(sessionId, 'summarize'))
    },
    exportSession: async (sessionId) =>
      z.object({ path: z.string() }).parse(await client.send('POST', session(sessionId, 'export'))).path,
    automation: async (sessionId, name, args) =>
      z.object({ reply: z.string() }).parse(await client.send('POST', session(sessionId, 'automation'), { name, args }))
        .reply,
    addNote: async (sessionId, text) => {
      await client.send('POST', session(sessionId, 'notes'), { text })
    },
    ask: async (sessionId, question) =>
      z.object({ answer: z.string() }).parse(await client.send('POST', session(sessionId, 'ask'), { question })).answer,
  }
}
