import { z, type ZodTypeAny } from 'zod'

// zod 4 compiles object parsers with the Function constructor unless told not
// to, and the gateway's CSP has no 'unsafe-eval': the probe alone reports
// a CSP violation in the console. jitless parses the same way, without it.
z.config({ jitless: true })

export const sessionStatusSchema = z.enum(['idle', 'running', 'queued', 'pending_interaction'])
export type SessionStatus = z.infer<typeof sessionStatusSchema>

const sessionSchema = z
  .object({
    id: z.string(),
    parent_session_id: z.string().optional().default(''),
    title: z.string(),
    message_count: z.number(),
    updated_at: z.number(),
    // The usage the footer reads. prompt_tokens and completion_tokens are
    // the last step's context, cost the session's running total.
    prompt_tokens: z.number().optional(),
    completion_tokens: z.number().optional(),
    cost: z.number().optional(),
  })
  .passthrough()

export const sessionRowSchema = sessionSchema.extend({ status: sessionStatusSchema })
export type SessionRow = z.infer<typeof sessionRowSchema>

// agentRunSchema types one live agent run, which is how the gateway reports
// the subagents and teammates that run outside the session list
// (internal/agentrun). A finished run stays listed for two minutes. Times
// are the registry's RFC 3339 strings, '' when absent.
export const agentRunSchema = z
  .object({
    id: z.string().optional().default(''),
    session_id: z.string().optional().default(''),
    parent_session_id: z.string().optional().default(''),
    kind: z.string().optional().default(''),
    name: z.string().optional().default(''),
    status: z.string().optional().default(''),
    started_at: z.string().optional().default(''),
    finished_at: z.string().optional().default(''),
  })
  .passthrough()
export type AgentRun = z.infer<typeof agentRunSchema>

// agentRunsSchema reads a run list row by row: one unreadable run must not
// cost the tab every run beside it, so a row that fails is dropped instead of
// failing the whole bootstrap or frame.
const agentRunsSchema = z.array(z.unknown()).transform((rows) => {
  const runs: AgentRun[] = []
  for (const row of rows) {
    const parsed = agentRunSchema.safeParse(row)
    if (parsed.success) {
      runs.push(parsed.data)
    }
  }
  return runs
})

export const modelInfoSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    provider: z.string(),
    context_window: z.number(),
    agent_ready: z.boolean(),
    // The reasoning controls the picker offers for the main model.
    can_reason: z.boolean().optional().default(false),
    effort_levels: z.array(z.string()).optional().default([]),
    reasoning_effort: z.string().optional().default(''),
    think: z.boolean().optional().default(false),
    // small is the small model beside the main one, as model.go sends it
    // with omitempty: a reference, never a full model (Task 13 carry).
    small: z.object({ id: z.string(), provider: z.string() }).passthrough().optional(),
  })
  .passthrough()
export type ModelInfo = z.infer<typeof modelInfoSchema>

export const serverInfoSchema = z.object({ state: z.string() }).passthrough()

// signInStateSchema is the payload of a signin frame. Only the flow is
// always there: the gateway omits every field it has nothing to say about,
// and a flow that ended says why in the fields beside it.
export const signInStateSchema = z
  .object({
    flow_id: z.string(),
    provider: z.string().optional(),
    provider_name: z.string().optional(),
    state: z.string().optional(),
    kind: z.string().optional(),
    user_code: z.string().optional(),
    verification_url: z.string().optional(),
    expires_at: z.number().optional(),
    code_entry: z.boolean().optional(),
    error: z.string().optional(),
    model_applied: z.boolean().optional(),
    imported: z.boolean().optional(),
  })
  .passthrough()
export type SignInState = z.infer<typeof signInStateSchema>

// rowsOf reads a list row by row: one unreadable entry must not cost the
// tab every entry beside it, so a row that fails is dropped instead of
// failing the whole bootstrap or frame. Neither the row nor the parse error
// is logged, because both can carry the session's content.
export function rowsOf<T extends ZodTypeAny>(schema: T) {
  return z.array(z.unknown()).transform((rows) => {
    const out: z.output<T>[] = []
    for (const row of rows) {
      const parsed = schema.safeParse(row)
      if (parsed.success) {
        out.push(parsed.data)
      } else {
        console.warn('web: dropping a row the client cannot read')
      }
    }
    return out
  })
}

// teamMemberSchema is one Agent Team member (internal/agentteam.Member).
// A teammate's parent_session_id is the Lead session it works for.
export const teamMemberSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    role: z.string().optional().default(''),
    description: z.string().optional().default(''),
    role_name: z.string().optional().default(''),
    model: z.string().optional().default(''),
    session_id: z.string().optional().default(''),
    parent_session_id: z.string().optional().default(''),
    status: z.string().optional().default(''),
    failed: z.boolean().optional().default(false),
  })
  .passthrough()
export type TeamMember = z.infer<typeof teamMemberSchema>

// teamTaskSchema is one shared task (internal/web.TeamTask). session_id is
// the Lead session whose team owns it.
export const teamTaskSchema = z
  .object({
    id: z.string(),
    revision: z.number(),
    subject: z.string(),
    description: z.string().optional().default(''),
    status: z.string(),
    owner_id: z.string().optional().default(''),
    owner_name: z.string().optional().default(''),
    blocked_by: z.array(z.string()).optional().default([]),
    ready: z.boolean().optional().default(false),
    session_id: z.string().optional().default(''),
  })
  .passthrough()
export type TeamTask = z.infer<typeof teamTaskSchema>

// teamStateSchema is the team_state payload and the bootstrap's team. A row
// the tab cannot read is dropped, never the whole board.
export const teamStateSchema = z
  .object({
    team_id: z.string().optional().default(''),
    members: rowsOf(teamMemberSchema).optional().default([]),
    tasks: rowsOf(teamTaskSchema).optional().default([]),
  })
  .passthrough()
export type TeamState = z.infer<typeof teamStateSchema>

// permissionRequestSchema is one tool asking to run. session_id names the
// session that asked, a subagent's own when one did; root_session_id is the
// top-level session the card shows on (Task 1 of M4). params is the tool's
// own shape, read per tool by the card.
export const permissionRequestSchema = z
  .object({
    id: z.string(),
    session_id: z.string(),
    tool_call_id: z.string().optional().default(''),
    tool_name: z.string(),
    description: z.string().optional().default(''),
    action: z.string().optional().default(''),
    params: z.unknown().optional(),
    path: z.string().optional().default(''),
    danger: z.string().optional().default(''),
    root_session_id: z.string().optional().default(''),
  })
  .passthrough()
export type PermissionRequest = z.infer<typeof permissionRequestSchema>

export const permissionNotificationSchema = z
  .object({
    session_id: z.string(),
    tool_call_id: z.string(),
    granted: z.boolean().optional().default(false),
    denied: z.boolean().optional().default(false),
    cancelled: z.boolean().optional().default(false),
  })
  .passthrough()
export type PermissionNotification = z.infer<typeof permissionNotificationSchema>

export const questionTypeSchema = z.enum(['yes_no', 'single_choice', 'multi_choice', 'free_text'])
export type QuestionType = z.infer<typeof questionTypeSchema>

const questionChoiceSchema = z
  .object({ id: z.string(), label: z.string(), description: z.string().optional().default('') })
  .passthrough()

// questionItemSchema is one question of a batch. A type a later Crush adds
// reads as free text, the one answer every question can take.
export const questionItemSchema = z
  .object({
    id: z.string(),
    type: questionTypeSchema.catch('free_text'),
    label: z.string().optional().default(''),
    question: z.string(),
    description: z.string().optional().default(''),
    choices: z.array(questionChoiceSchema).optional().default([]),
  })
  .passthrough()
export type QuestionItem = z.infer<typeof questionItemSchema>

export const questionBatchSchema = z
  .object({
    id: z.string(),
    session_id: z.string(),
    tool_call_id: z.string().optional().default(''),
    questions: z.array(questionItemSchema),
    confirm_title: z.string().optional().default(''),
    confirm_description: z.string().optional().default(''),
    root_session_id: z.string().optional().default(''),
  })
  .passthrough()
export type QuestionBatch = z.infer<typeof questionBatchSchema>

export const questionNotificationSchema = z
  .object({ batch_id: z.string(), session_id: z.string() })
  .passthrough()

// securePromptSchema is one GPG or SSH prompt. It never carries a secret:
// the answer goes out in a request body and comes back nowhere.
export const securePromptSchema = z
  .object({
    source: z.enum(['pinentry', 'ssh']),
    id: z.string(),
    kind: z.string(),
    title: z.string(),
    message: z.string(),
    details: z.array(z.string()).optional().default([]),
    retry: z.string().optional().default(''),
  })
  .passthrough()
export type SecurePrompt = z.infer<typeof securePromptSchema>

export const awsSsoSchema = z
  .object({ command: z.string(), url: z.string().optional().default('') })
  .passthrough()
export type AwsSso = z.infer<typeof awsSsoSchema>

// agentEventSchema reads the agent notifications the tab acts on:
// re_authenticate names a provider, aws_sso_auth carries the refresh
// command and later its URL, and aws_sso_auth_result its failure text.
export const agentEventSchema = z
  .object({
    type: z.string(),
    session_id: z.string().optional().default(''),
    provider_id: z.string().optional().default(''),
    aws_sso_command: z.string().optional().default(''),
    aws_sso_url: z.string().optional().default(''),
    error: z.string().optional().default(''),
  })
  .passthrough()
export type AgentEvent = z.infer<typeof agentEventSchema>

export const bootstrapSchema = z
  .object({
    version: z.string(),
    working_dir: z.string(),
    branch: z.string().optional(),
    current_session_id: z.string(),
    sessions: z.array(sessionRowSchema),
    model: modelInfoSchema,
    agent_ready: z.boolean(),
    // Ruling R15: the gateway reports its current staleness, so a tab that
    // missed the config_stale frame while disconnected is never lost.
    config_stale: z.boolean(),
    permission_mode: z.string(),
    input_mode: z.enum(['plan', 'code']),
    plan_ready_session_id: z.string().optional().default(''),
    lsp: z.record(z.string(), serverInfoSchema),
    mcp: z.record(z.string(), serverInfoSchema),
    agent_runs: agentRunsSchema,
    team: teamStateSchema.optional(),
    // The interactions waiting for the person when the tab connects.
    permissions: rowsOf(permissionRequestSchema).optional().default([]),
    questions: rowsOf(questionBatchSchema).optional().default([]),
    secure_prompts: rowsOf(securePromptSchema).optional().default([]),
    signin: signInStateSchema.optional(),
    aws_sso: awsSsoSchema.optional(),
  })
  .passthrough()
export type Bootstrap = z.infer<typeof bootstrapSchema>

export const messageSchema = z
  .object({
    id: z.string(),
    role: z.string(),
    session_id: z.string(),
    parts: z.array(z.object({ type: z.string(), data: z.unknown() })),
    created_at: z.number(),
    updated_at: z.number(),
    // The model that wrote an assistant message, for the turn footer, the
    // name the gateway shows it by when it has one, and whether the message
    // is a compaction summary, which draws no turn footer.
    model: z.string().optional(),
    model_name: z.string().optional(),
    is_summary_message: z.boolean().optional(),
    provider: z.string().optional(),
  })
  .passthrough()
export type WireMessage = z.infer<typeof messageSchema>

export const sessionSnapshotSchema = z
  .object({
    session_id: z.string(),
    session: sessionSchema.optional(),
    messages: z.array(messageSchema),
    has_more: z.boolean(),
    files: z.array(z.object({ path: z.string() }).passthrough()),
    busy: z.boolean(),
    queued: z.array(z.string()),
  })
  .passthrough()
export type SessionSnapshot = z.infer<typeof sessionSnapshotSchema>

// webErrorSchema is the payload of a web_error frame. The frame is global, so
// the session it concerns arrives here and is what the tab filters on before
// it shows the message.
export const webErrorSchema = z
  .object({ session_id: z.string(), code: z.string(), error: z.string() })
  .passthrough()
export type WebError = z.infer<typeof webErrorSchema>

// sessionStatusPayloadSchema is the payload of a session_status frame: the
// row's run state, which is the one place the tab reads it from.
export const sessionStatusPayloadSchema = z
  .object({ session_id: z.string(), status: sessionStatusSchema })
  .passthrough()
export type SessionStatusPayload = z.infer<typeof sessionStatusPayloadSchema>

// sessionQueueSchema is the payload of a session_queue frame: the prompts
// waiting behind the session's running turn, in run order. It is a
// per-session frame, so it reaches only tabs that follow the session.
export const sessionQueueSchema = z
  .object({ session_id: z.string(), queued: z.array(z.string()) })
  .passthrough()
export type SessionQueue = z.infer<typeof sessionQueueSchema>

// eventEnvelope wraps the pubsub envelope every event-derived payload
// carries. A session the workspace no longer has answers an empty entity,
// which is why the snapshot's session field is optional.
const eventEnvelope = <T extends ZodTypeAny>(payload: T) =>
  z.object({ type: z.string(), payload }).passthrough()

// The two envelopes the store reduces keep their type: a message frame and a
// session frame are the ones whose payload a reducer reads field by field.
export const messageEventSchema = eventEnvelope(messageSchema)
export type MessageEvent = z.infer<typeof messageEventSchema>

export const sessionEventSchema = eventEnvelope(sessionSchema)
export type SessionEvent = z.infer<typeof sessionEventSchema>

// Payload fields the golden file does not carry yet still pass: the schemas
// pin the fields the tab reads, never the whole shape.
export const payloadSchemas: Record<string, ZodTypeAny> = {
  bootstrap: bootstrapSchema,
  session_snapshot: sessionSnapshotSchema,
  session_status: sessionStatusPayloadSchema,
  session_queue: sessionQueueSchema,
  session_follow: z.object({ session_id: z.string() }).passthrough(),
  input_mode_changed: z.object({ mode: z.enum(['plan', 'code']) }).passthrough(),
  plan_ready: z.object({ session_id: z.string() }).passthrough(),
  team_state: teamStateSchema,
  agent_runs: agentRunsSchema,
  model_changed: modelInfoSchema,
  gateway_closing: z.object({ reason: z.string() }).passthrough(),
  web_error: webErrorSchema,
  secure_prompt: z.object({ prompts: rowsOf(securePromptSchema) }).passthrough(),
  signin: signInStateSchema,
  // A shell run streams chunks and then one end frame of the same type, so
  // the schema accepts either shape. Only an end frame carries the fixed
  // failure sentence, and only when the run could not start.
  shell_output: z.union([
    z.object({ run_id: z.string(), session_id: z.string(), chunk: z.string() }).passthrough(),
    z
      .object({
        run_id: z.string(),
        session_id: z.string(),
        done: z.boolean(),
        exit_code: z.number(),
        error: z.string().optional(),
      })
      .passthrough(),
  ]),
  message: messageEventSchema,
  file: eventEnvelope(z.object({ session_id: z.string(), path: z.string() }).passthrough()),
  run_complete: eventEnvelope(z.object({ session_id: z.string(), message_id: z.string() }).passthrough()),
  session: sessionEventSchema,
  permission_request: eventEnvelope(permissionRequestSchema),
  permission_notification: eventEnvelope(permissionNotificationSchema),
  permission_mode_changed: eventEnvelope(z.object({ mode: z.string() }).passthrough()),
  question_batch_request: eventEnvelope(questionBatchSchema),
  question_batch_notification: eventEnvelope(questionNotificationSchema),
  agent_event: eventEnvelope(agentEventSchema),
  lsp_event: eventEnvelope(z.unknown()),
  mcp_event: eventEnvelope(z.unknown()),
  config_stale: eventEnvelope(z.unknown()),
  config_changed: eventEnvelope(z.unknown()),
  update_available: eventEnvelope(z.unknown()),
  skills_event: eventEnvelope(z.unknown()),
  host_theme: eventEnvelope(z.unknown()),
  client_session: eventEnvelope(z.unknown()),
}

export const frameSchema = z
  .object({
    seq: z.number(),
    type: z.string(),
    session_id: z.string().optional(),
    payload: z.unknown(),
  })
  .passthrough()

export interface ParsedFrame {
  seq: number
  type: string
  sessionId?: string
  payload: unknown
}

// parseFrame validates one frame at the boundary. An unknown type is a
// contract break, so it throws instead of rendering nothing.
export function parseFrame(raw: string): ParsedFrame {
  const frame = frameSchema.parse(JSON.parse(raw))
  const schema = payloadSchemas[frame.type]
  if (!schema) {
    throw new Error(`unknown frame type ${frame.type}`)
  }
  const payload = schema.parse(frame.payload)
  return { seq: frame.seq, type: frame.type, sessionId: frame.session_id, payload }
}
