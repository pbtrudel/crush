// FollowHold carries one signal from the reader's own expansions (a tool
// row opened, a block revealed, a reasoning summary clicked) to the log:
// stop following the end, because what grows next is something the
// reader asked to see. The conversation container creates one per
// session and hands hold to the tool environment and the hold to the log.
export interface FollowHold {
  hold(): void
  subscribe(listener: () => void): () => void
}

export function createFollowHold(): FollowHold {
  const listeners = new Set<() => void>()
  return {
    hold: () => {
      for (const listener of listeners) {
        listener()
      }
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
