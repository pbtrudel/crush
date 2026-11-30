import { createContext, useContext } from 'react'

// ConversationReveal brings one tool call into view: it scrolls the log to
// the call's message, opens the call and puts the focus on its header. It
// answers false when that message is not among the rows drawn (an older
// page, or another session's).
export interface ConversationReveal {
  reveal(messageId: string, callId: string): boolean
}

export const ConversationRevealContext = createContext<ConversationReveal | null>(null)

export function useConversationReveal(): ConversationReveal | null {
  return useContext(ConversationRevealContext)
}
