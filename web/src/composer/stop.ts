import type { ApiClient } from '../api/http'
import { errorText, type Toasts } from '../app/toasts'
import { cancelSession } from './api'

// stopTurn cancels the session's turn and reports a failure as an error
// toast. The composer's Stop and the dock's Stop share it, so one click
// drives the one route the one way.
export function stopTurn(client: ApiClient, sessionId: string | null, toasts: Toasts): void {
  if (sessionId === null) {
    return
  }
  cancelSession(client, sessionId).catch((cause: unknown) => {
    toasts.push('error', errorText(cause))
  })
}
