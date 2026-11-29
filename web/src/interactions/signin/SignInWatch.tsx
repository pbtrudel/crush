import { useEffect } from 'react'

import { useToasts } from '../../app/toasts'
import type { AppState, AppStore } from '../../store/app'
import { useStore, type Store } from '../../store/store'
import { announceSignIn, isWatchedSignIn, unwatchSignIn } from './completion'
import { signedInText } from './SignInDialog'

// SignInWatch announces a sign-in the dialog left saving when it closed:
// the flow finishes after the dialog is gone, and the frame is the only
// witness. It speaks once per flow id and draws nothing.
export default function SignInWatch({ store }: { store: Store<AppState> & AppStore }) {
  const toasts = useToasts()
  const flow = useStore(store, (state) => state.signIn)
  useEffect(() => {
    if (flow === null || !isWatchedSignIn(flow.flow_id)) {
      return
    }
    if (flow.state === 'done') {
      unwatchSignIn(flow.flow_id)
      if (announceSignIn(flow.flow_id)) {
        toasts.push('info', signedInText(flow.provider_name || flow.provider || 'the provider'))
      }
      return
    }
    if (flow.state === 'error' || flow.state === 'cancelled') {
      unwatchSignIn(flow.flow_id)
    }
  }, [flow, toasts])
  return null
}
