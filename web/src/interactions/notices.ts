import type { Toasts } from '../app/toasts'
import type { AppState, AppStore } from '../store/app'
import type { Store } from '../store/store'
import type { InteractionApi } from './api'
import { startFlow, waitingFlow } from './signin/OAuthFlow'
import type { SignInLauncher } from './signin/launcher'
import { firstOfferedMethod, knownTarget } from './signin/providers'

export function reauthText(provider: string): string {
  return `${provider} asked you to sign in again.`
}

export const awsDoneText = 'AWS credentials refreshed.'

// awsFailedText reports a refresh that failed. The command's own output
// can be long, so the toast keeps its start.
export function awsFailedText(error: string): string {
  const clipped = error.length > 300 ? `${error.slice(0, 300)}…` : error
  return `The AWS sign-in failed: ${clipped}`
}

// forwardInteractionNotices turns the interaction notices into toasts: a
// provider that refused its credential gets an error toast whose action
// opens the sign-in dialog on it, as the terminal opens its own dialog.
// The provider's flow starts in the action's own click when the dialog has
// already read the list and the provider signs in with OAuth first
// (Ruling M21), so the "Sign in" is one click rather than two. A flow that
// already waits for the provider is resumed, never replaced (Ruling M22).
// The end of an AWS SSO refresh is a toast too: done, or its failure text.
export function forwardInteractionNotices(
  store: Store<AppState> & AppStore,
  toasts: Toasts,
  signIn: Pick<SignInLauncher, 'open'>,
  api: Pick<InteractionApi, 'signInStart'>,
): () => void {
  const check = () => {
    for (const { provider } of store.takeNotices('reauth')) {
      toasts.push('error', reauthText(knownTarget(provider)?.name || provider), {
        label: 'Sign in',
        run: () => {
          const target = knownTarget(provider)
          if (target !== null && waitingFlow(store.get().signIn, target) !== null) {
            signIn.open(provider)
            return
          }
          if (target !== null && firstOfferedMethod(target) === 'oauth') {
            signIn.open(provider, startFlow(api, store, target))
            return
          }
          signIn.open(provider)
        },
      })
    }
    for (const { error } of store.takeNotices('aws_sso_result')) {
      if (error === '') {
        toasts.push('info', awsDoneText)
      } else {
        toasts.push('error', awsFailedText(error))
      }
    }
    // A shell command that could not start writes no row, so its sentence is
    // the session's only trace: the toast is it (Ruling M13).
    for (const { error } of store.takeNotices('shell_failed')) {
      toasts.push('error', error)
    }
  }
  check()
  return store.subscribe(check)
}
