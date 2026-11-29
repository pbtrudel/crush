import { HttpError } from '../../api/http'
import type { SignInState } from '../../api/wire'
import { errorText, type Toasts } from '../../app/toasts'
import type { AppStore } from '../../store/app'
import type { InteractionApi } from '../api'
import { announceSignIn, signedInText, watchSignIn } from './completion'
import type { FlowStart } from './OAuthFlow'

// start.ts finishes a flow request its opener will never show. Ruling M21:
// a start whose view never mounted still writes the gateway's flow to the
// store, cancels a flow still waiting, follows one the gateway is saving,
// and says an already-finished sign-in once.

// abandoned marks the requests a close, a switch or a failed provider list
// took away from any view. settled marks the answers already handled, so
// two observers of one request cannot cancel or announce twice.
const abandoned = new WeakSet<FlowStart>()
const settled = new WeakSet<FlowStart>()

// isStartAbandoned reports a request no view will adopt, so its answer
// settles instead of moving a form that is gone.
export function isStartAbandoned(start: FlowStart): boolean {
  return abandoned.has(start)
}

// isNotRunning reports the gateway's answer to a cancel for a flow that is
// not running: a 404 means there is nothing left to stop, not a failure.
export function isNotRunning(cause: unknown): boolean {
  return cause instanceof HttpError && cause.status === 404
}

// settleAbandonedStart applies a start's answer for a flow no view will
// follow: the store still learns the flow, one that waits is cancelled,
// one the gateway is saving is followed to its done, and one already done
// says so. It runs once per request, whichever path observed the answer.
export function settleAbandonedStart(
  api: Pick<InteractionApi, 'signInCancel'>,
  store: Pick<AppStore, 'applySignIn'>,
  toasts: Toasts,
  start: FlowStart,
  answer: SignInState,
): void {
  if (settled.has(start)) {
    return
  }
  settled.add(start)
  store.applySignIn(answer, start.generation)
  if (answer.state === 'waiting') {
    void api.signInCancel(answer.flow_id).catch((cause: unknown) => {
      if (!isNotRunning(cause)) {
        toasts.push('error', errorText(cause))
      }
    })
    return
  }
  if (answer.state === 'saving') {
    watchSignIn(answer.flow_id)
    return
  }
  if (answer.state === 'done' && announceSignIn(answer.flow_id)) {
    toasts.push('info', signedInText(answer.provider_name || answer.provider || 'the provider'))
  }
}

// abandonStart marks a request its opener will not show and settles it
// when the answer lands. The close intent calls it, never a cleanup: a
// StrictMode remount is not an abandonment (Ruling M9). An answer that
// already landed is settled in the same microtask, so a failed provider
// list cannot leave one waiting behind.
export function abandonStart(
  api: Pick<InteractionApi, 'signInCancel'>,
  store: Pick<AppStore, 'applySignIn'>,
  toasts: Toasts,
  start: FlowStart | null | undefined,
): void {
  if (start === null || start === undefined || abandoned.has(start)) {
    return
  }
  abandoned.add(start)
  start.answer.then(
    (answer) => settleAbandonedStart(api, store, toasts, start, answer),
    // The refusal had a form to show; it is gone with the view that would
    // have shown it.
    () => undefined,
  )
}
