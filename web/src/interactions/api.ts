import { z } from 'zod'

import { HttpError, type ApiClient } from '../api/http'
import { signInStateSchema, type SecurePrompt, type SignInState } from '../api/wire'

export type GrantAction = 'allow' | 'allow_session' | 'deny'

// QuestionAnswer is one answer of a batch, in the shape the question
// service reads: the chosen choice ids, typed text, or a yes or no. A
// skipped question carries its id alone.
export interface QuestionAnswer {
  question_id: string
  selected_ids?: string[]
  fill_in_text?: string
  yes?: boolean
}

const signInTargetSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    configured: z.boolean(),
    methods: z.array(z.string()),
    oauth_kind: z.string().optional().default(''),
  })
  .passthrough()
export type SignInTarget = z.infer<typeof signInTargetSchema>

const keySignInSchema = z
  .object({
    signed_in: z.boolean(),
    model_applied: z.boolean().optional().default(false),
    reason: z.string().optional().default(''),
  })
  .passthrough()
export type KeySignInResult = z.infer<typeof keySignInSchema>

// interactionRequestMs bounds an answer to a waiting request; the sign-in
// routes wait on a provider the gateway itself gives 30 s, so theirs is
// longer (75 s, Ruling M2).
export const interactionRequestMs = 30_000
export const signInRequestMs = 75_000

const within = { timeoutMs: interactionRequestMs }
const provider = { timeoutMs: signInRequestMs }

// isNotPending reports a request someone else answered first: the terminal,
// another tab, or the run ending. The grant and question routes answer it
// 404, the secure prompt routes 409; the code is the same.
export function isNotPending(cause: unknown): boolean {
  return cause instanceof HttpError && cause.code === 'not_pending'
}

export interface InteractionApi {
  grant(id: string, action: GrantAction): Promise<void>
  answerQuestions(batchId: string, answers: QuestionAnswer[]): Promise<void>
  cancelQuestions(batchId: string): Promise<void>
  answerSecure(source: SecurePrompt['source'], id: string, secret: string | null): Promise<void>
  cancelSecure(source: SecurePrompt['source'], id: string): Promise<void>
  signInProviders(signal?: AbortSignal): Promise<SignInTarget[]>
  signInKey(provider: string, apiKey: string): Promise<KeySignInResult>
  signInStart(provider: string): Promise<SignInState>
  signInStatus(): Promise<SignInState | null>
  signInCancel(flowId: string): Promise<void>
  signInCode(flowId: string, code: string): Promise<void>
}

// createInteractionApi wraps every route a card or a dialog drives. A
// secret only ever travels in a request body: the gateway refuses one in a
// query string. The client adds nothing of its own to an error, and the
// gateway answers a refusal with a fixed sentence, so neither the secret
// nor the request that carried it reaches a message or the console.
export function createInteractionApi(client: ApiClient): InteractionApi {
  return {
    grant: async (id, action) => {
      await client.send('POST', '/api/permissions/grant', { id, action }, within)
    },
    answerQuestions: async (batchId, answers) => {
      await client.send('POST', '/api/questions/answer', { batch_id: batchId, answers }, within)
    },
    cancelQuestions: async (batchId) => {
      await client.send('POST', '/api/questions/cancel', { batch_id: batchId }, within)
    },
    answerSecure: async (source, id, secret) => {
      await client.send('POST', `/api/${source}/answer`, secret === null ? { id } : { id, secret }, within)
    },
    cancelSecure: async (source, id) => {
      await client.send('POST', `/api/${source}/cancel`, { id }, within)
    },
    signInProviders: async (signal) =>
      z
        .object({ providers: z.array(signInTargetSchema) })
        .parse(await client.get('/api/auth/providers', { signal, timeoutMs: signInRequestMs })).providers,
    signInKey: async (id, apiKey) =>
      keySignInSchema.parse(
        await client.send('POST', '/api/auth/provider/key', { provider: id, api_key: apiKey }, provider),
      ),
    signInStart: async (id) =>
      signInStateSchema.parse(await client.send('POST', '/api/auth/provider/oauth/start', { provider: id }, provider)),
    signInStatus: async () => {
      try {
        return signInStateSchema.parse(await client.get('/api/auth/provider/oauth/status', within))
      } catch (cause) {
        // No sign-in has started, or none is running any more: the picker
        // shows its first step instead of an error.
        if (cause instanceof HttpError && cause.code === 'no_flow') {
          return null
        }
        throw cause
      }
    },
    signInCancel: async (flowId) => {
      await client.send('POST', '/api/auth/provider/oauth/cancel', { flow_id: flowId }, within)
    },
    signInCode: async (flowId, code) => {
      await client.send('POST', '/api/auth/provider/oauth/code', { flow_id: flowId, code }, provider)
    },
  }
}
