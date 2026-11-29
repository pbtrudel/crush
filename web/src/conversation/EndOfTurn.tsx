import type { WebError } from '../api/wire'
import type { FinishPart } from '../chat/parts'
import styles from './Conversation.module.css'

// retryableCodes are the web_error codes a second try can fix: the prompt
// never ran, or the agent was still starting.
export const retryableCodes = ['prompt_failed', 'agent_starting']

export function retryReason(finish: FinishPart | null, live: boolean): 'canceled' | 'error' | null {
  if (live || finish === null) {
    return null
  }
  return finish.reason === 'canceled' || finish.reason === 'error' ? finish.reason : null
}

export interface EndOfTurnProps {
  error: WebError | null
  retryReason: 'canceled' | 'error' | null
  onRetry: (() => void) | null
  onDismiss(): void
}

// EndOfTurn is the row under the last turn: the session's error, which a
// retry may fix, or a retry for a turn that ended early. Only the error's
// sentence is the alert, so its buttons are not read with it. Both Retry
// buttons say what they resend, since the visible word alone would not say
// which prompt.
export default function EndOfTurn({ error, retryReason: reason, onRetry, onDismiss }: EndOfTurnProps) {
  if (error !== null) {
    return (
      <div className={styles.endRow}>
        <p role="alert" className={styles.endError} data-code={error.code}>
          {error.error}
        </p>
        {onRetry !== null && retryableCodes.includes(error.code) ? (
          <button type="button" className={styles.older} onClick={onRetry} aria-label="Retry the last prompt">
            Retry
          </button>
        ) : null}
        <button type="button" className={styles.older} onClick={onDismiss}>
          Dismiss
        </button>
      </div>
    )
  }
  if (reason === null || onRetry === null) {
    return null
  }
  return (
    <div className={styles.endRow}>
      <span>{reason === 'canceled' ? 'The reply was canceled.' : 'The reply failed.'}</span>
      <button type="button" className={styles.older} onClick={onRetry} aria-label="Retry the last prompt">
        Retry
      </button>
    </div>
  )
}
