import type { PermissionRequest, QuestionBatch } from '../api/wire'
import { errorText, type Toasts } from '../app/toasts'
import type { AppState, AppStore } from '../store/app'
import type { Store } from '../store/store'
import { isNotPending, type GrantAction, type InteractionApi, type QuestionAnswer } from './api'

export const answeredElsewhereText = 'That request was already answered.'

export interface Resolver {
  permission(request: PermissionRequest, action: GrantAction): Promise<void>
  answer(batch: QuestionBatch, answers: QuestionAnswer[]): Promise<void>
  dismiss(batch: QuestionBatch): Promise<void>
}

// createResolver is the one answer path the cards share. A request answered
// elsewhere is closed with a note; any other failure is toasted and thrown,
// so the card lets the person try again. Each waiting request is sent once,
// however many calls land: the second call gets the first answer's promise,
// so both callers see the same outcome, and the guard is released once the
// answer settles, in a finally.
export function createResolver(api: InteractionApi, store: Store<AppState> & AppStore, toasts: Toasts): Resolver {
  // answering keys on the waiting request, not the method: an answer and a
  // dismiss of the same batch are the same decision.
  const answering = new Map<string, Promise<void>>()
  const settle = (key: string, request: () => Promise<void>, drop: () => void): Promise<void> => {
    const existing = answering.get(key)
    if (existing !== undefined) {
      return existing
    }
    const running = (async () => {
      try {
        await request()
        drop()
      } catch (cause) {
        if (isNotPending(cause)) {
          drop()
          toasts.push('info', answeredElsewhereText)
          return
        }
        // A timeout or an abort is not an answer from elsewhere: errorText
        // says which failure happened, and the card stays for another try.
        toasts.push('error', errorText(cause))
        throw cause
      }
    })()
    answering.set(key, running)
    // The guard is released once the answer settles, however it settled.
    const release = () => {
      answering.delete(key)
    }
    running.then(release, release)
    return running
  }
  return {
    permission: (request, action) =>
      settle(
        `permission:${request.id}`,
        () => api.grant(request.id, action),
        () => store.resolvePermission(request.id),
      ),
    answer: (batch, answers) =>
      settle(
        `question:${batch.id}`,
        () => api.answerQuestions(batch.id, answers),
        () => store.resolveQuestion(batch.id),
      ),
    dismiss: (batch) =>
      settle(
        `question:${batch.id}`,
        () => api.cancelQuestions(batch.id),
        () => store.resolveQuestion(batch.id),
      ),
  }
}
