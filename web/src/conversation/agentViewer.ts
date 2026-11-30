import { createContext, useContext } from 'react'

// AgentViewerRequest names the child conversation a panel row opens: the
// session to watch, the name and status its row showed, and the model when
// the row knows it.
export interface AgentViewerRequest {
  sessionId: string
  name: string
  status: string
  model?: string
  // revealCall brings the subagent's call into the chat and answers false
  // when the call is not on screen. Only a subagent's "$$" id has one.
  revealCall?(): boolean
}

// OpenAgentViewer opens the read-only viewer on one child conversation.
export type OpenAgentViewer = (request: AgentViewerRequest) => void

export const AgentViewerContext = createContext<OpenAgentViewer | null>(null)

export function useAgentViewer(): OpenAgentViewer | null {
  return useContext(AgentViewerContext)
}
