import { z } from 'zod'

import { HttpError, type ApiClient } from '../api/http'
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

// recentModelSchema is one recently used main model, newest first in the
// answer. The gateway sends the config's list as Crush keeps it; the menu
// drops the entries the choices no longer offer.
const recentModelSchema = z.object({ provider: z.string(), id: z.string() }).passthrough()
export type RecentModel = z.infer<typeof recentModelSchema>

// providerListSchema is the model menu's one read: the choices and the
// recent list. A gateway that predates the recent list reads as none.
const providerListSchema = z
  .object({ choices: z.array(modelChoiceSchema), recent: z.array(recentModelSchema).optional().default([]) })
  .passthrough()
export type ProviderList = z.infer<typeof providerListSchema>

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

// remoteControlStateSchema is what the terminal's Discord bridge toggle
// left: off, starting (the terminal shows the thread link once it is up),
// or other_session (the terminal shows another session, and the bridge
// follows the terminal's).
const remoteControlStateSchema = z.enum(['off', 'starting', 'other_session'])
export type RemoteControlState = z.infer<typeof remoteControlStateSchema>

// PromptPayload is one send: the text the agent reads, the files the person
// attached, and the workspace paths their @ mentions name.
export interface PromptPayload {
  text: string
  files: File[]
  mentions: string[]
}

// composerRequestMs bounds a composer request that answers at once: it
// starts work and returns. askRequestMs is longer because the side
// question waits for a model answer. A prompt has no client deadline: it
// uploads up to 31 MiB and the tab keeps the session's guard until the
// route answers.
export const composerRequestMs = 60_000
export const askRequestMs = 300_000

// runTimeoutText is what a timed-out run says. A command or an MCP prompt
// may have started even though its answer never arrived, so the person is
// asked to look before sending again. The other routes keep the client's
// own sentence, since their timeout means nothing ran.
export const runTimeoutText = 'Crush did not answer in time. Check the conversation before trying again.'

const quick = { timeoutMs: composerRequestMs }
const quickRun = { timeoutMs: composerRequestMs, timeoutMessage: runTimeoutText }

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
  providers(signal?: AbortSignal): Promise<ProviderList>
  selectModel(provider: string, model: string): Promise<ModelInfo>
  setReasoning(change: { effort: string } | { think: boolean }): Promise<ModelInfo>
  setPermissionMode(mode: PermissionMode): Promise<void>
  setInputMode(mode: 'plan' | 'code'): Promise<void>
  handoffPlan(sessionId: string, action: 'code' | 'code_yolo'): Promise<void>
  summarize(sessionId: string): Promise<void>
  exportSession(sessionId: string): Promise<string>
  automation(sessionId: string, name: 'goal' | 'loop', args: string): Promise<string>
  remoteControl(sessionId: string): Promise<RemoteControlState>
  addNote(sessionId: string, text: string): Promise<void>
  ask(sessionId: string, question: string): Promise<string>
  runShell(sessionId: string, command: string): Promise<string>
  cancelShell(runId: string): Promise<void>
}

// session builds a session route; the id is escaped like every other path
// segment the tab writes.
function session(sessionId: string, rest: string): string {
  return `/api/sessions/${encodeURIComponent(sessionId)}/${rest}`
}

// cancelSession asks the gateway to stop the session's turn. It stands
// apart from the composer's API so the dock's Stop reaches the one route
// without a second composer API object.
export function cancelSession(client: ApiClient, sessionId: string): Promise<void> {
  return client.send('POST', session(sessionId, 'cancel'), undefined, quick)
}

// isUnknownRun reports the gateway's answer to a stop for a run it no longer
// holds: the command is over, and its end frame either came or is on its way,
// so a cancel that answers it has nothing left to do.
export function isUnknownRun(cause: unknown): boolean {
  return cause instanceof HttpError && cause.code === 'unknown_run'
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
      // resolves accepted, with no skipped mentions named. The prompt has
      // no deadline of its own (Ruling M2).
      const answer = await client.sendForm<unknown>(session(sessionId, 'prompt'), form)
      const parsed = promptResponseSchema.safeParse(answer)
      return parsed.success ? parsed.data : { accepted: true, skipped: [] }
    },
    cancel: (sessionId) => cancelSession(client, sessionId),
    clearQueue: async (sessionId) => {
      await client.send('DELETE', session(sessionId, 'queue'), undefined, quick)
    },
    listCommands: async (signal) =>
      z
        .object({ commands: z.array(commandSchema) })
        .parse(await client.get('/api/commands', { signal })).commands,
    runCommand: async (sessionId, id, args) => {
      await client.send('POST', '/api/commands/run', { session_id: sessionId, id, args }, quickRun)
    },
    listMcpPrompts: async (signal) =>
      z
        .object({ prompts: z.array(mcpPromptSchema) })
        .parse(await client.get('/api/mcp/prompts', { signal })).prompts,
    runMcpPrompt: async (sessionId, prompt, args) => {
      await client.send(
        'POST',
        '/api/mcp/prompts/run',
        {
          session_id: sessionId,
          client_id: prompt.client_id,
          prompt_id: prompt.prompt_id,
          args,
        },
        quickRun,
      )
    },
    listSkills: async (signal) =>
      z
        .object({ skills: z.array(skillSchema) })
        .parse(await client.get('/api/skills', { signal })).skills,
    attachSkill: async (name) =>
      z
        .object({ attachment: skillAttachmentSchema })
        .parse(await client.send('POST', `/api/skills/${encodeURIComponent(name)}/attach`, undefined, quick)).attachment,
    completeFiles: async (query, signal) =>
      z
        .object({ files: z.array(z.string()) })
        .parse(await client.get(`/api/complete/files?q=${encodeURIComponent(query)}`, { signal })).files,
    providers: async (signal) =>
      providerListSchema.parse(await client.get('/api/providers', { signal })),
    selectModel: async (provider, model) =>
      modelInfoSchema.parse(await client.send('POST', '/api/models/select', { type: 'main', provider, model }, quick)),
    setReasoning: async (change) =>
      modelInfoSchema.parse(await client.send('POST', '/api/models/reasoning', change, quick)),
    setPermissionMode: async (mode) => {
      await client.send('POST', '/api/permissions/mode', { mode }, quick)
    },
    setInputMode: async (mode) => {
      await client.send('POST', '/api/input-mode', { mode }, quick)
    },
    handoffPlan: async (sessionId, action) => {
      await client.send('POST', '/api/plan/handoff', { session_id: sessionId, action }, quick)
    },
    summarize: async (sessionId) => {
      await client.send('POST', session(sessionId, 'summarize'), undefined, quick)
    },
    exportSession: async (sessionId) =>
      z
        .object({ path: z.string() })
        .parse(await client.send('POST', session(sessionId, 'export'), undefined, quick)).path,
    automation: async (sessionId, name, args) =>
      z
        .object({ reply: z.string() })
        .parse(await client.send('POST', session(sessionId, 'automation'), { name, args }, quick)).reply,
    remoteControl: async (sessionId) =>
      z
        .object({ state: remoteControlStateSchema })
        .parse(await client.send('POST', session(sessionId, 'remote-control'), {}, quick)).state,
    addNote: async (sessionId, text) => {
      await client.send('POST', session(sessionId, 'notes'), { text }, quick)
    },
    ask: async (sessionId, question) =>
      z
        .object({ answer: z.string() })
        .parse(await client.send('POST', session(sessionId, 'ask'), { question }, { timeoutMs: askRequestMs })).answer,
    // The shell route starts the command and answers its run id at once: the
    // output reaches the tab as shell_output frames, not in this answer.
    runShell: async (sessionId, command) =>
      z
        .object({ run_id: z.string() })
        .parse(await client.send('POST', session(sessionId, 'shell'), { command }, quick)).run_id,
    cancelShell: async (runId) => {
      await client.send('DELETE', `/api/shell/${encodeURIComponent(runId)}`, undefined, quick)
    },
  }
}
