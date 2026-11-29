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

// forwardInteractionNotices turns the interaction notices into toasts: a
// provider that refused its credential gets an error toast whose action
// opens the sign-in dialog on it, as the terminal opens its own dialog.
// The provider's flow starts in the action's own click when the dialog has
// already read the list and the provider signs in with OAuth first
// (Ruling M21), so the "Sign in" is one click rather than two. A flow that
// already waits for the provider is resumed, never replaced (Ruling M22).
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
  }
  check()
  return store.subscribe(check)
}
