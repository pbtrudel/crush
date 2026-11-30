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

// AgentViewerControl is the one viewer the tab holds: the request it shows,
// and the open and close the panel and the host drive. It lives above the
// shell, so the shell can go inert under the viewer and live again in the
// same commit that closes it, which is what lets the focus go back to the
// row that opened it.
export interface AgentViewerControl {
  get(): AgentViewerRequest | null
  subscribe(listener: () => void): () => void
  open(request: AgentViewerRequest): void
  close(): void
}

export function createAgentViewer(): AgentViewerControl {
  let request: AgentViewerRequest | null = null
  const listeners = new Set<() => void>()
  const emit = () => {
    for (const listener of listeners) {
      listener()
    }
  }
  return {
    get: () => request,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    open: (next) => {
      if (next === request) {
        return
      }
      request = next
      emit()
    },
    close: () => {
      if (request === null) {
        return
      }
      request = null
      emit()
    },
  }
}

export const AgentViewerContext = createContext<AgentViewerControl | null>(null)

export function useAgentViewer(): AgentViewerControl | null {
  return useContext(AgentViewerContext)
}
