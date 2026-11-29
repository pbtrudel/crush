// completion.ts remembers the sign-ins that outlive the dialog. A flow the
// person left while the gateway was saving it still ends with a toast, but
// the dialog is gone by then, so its `signin` frame is the only witness.
// The sets are per page, like the launcher: one tab has one dialog.

// signedInText is what the tab says when a sign-in finishes, whoever
// watched it end: the dialog, the watcher or the start an opener
// abandoned.
export function signedInText(name: string): string {
  return `Signed in to ${name}.`
}

const watched = new Set<string>()
const announced = new Set<string>()

// watchSignIn asks the watcher to announce a flow the dialog left running.
export function watchSignIn(flowId: string): void {
  watched.add(flowId)
}

// unwatchSignIn drops a flow that ended without a sign-in to announce.
export function unwatchSignIn(flowId: string): void {
  watched.delete(flowId)
}

export function isWatchedSignIn(flowId: string): boolean {
  return watched.has(flowId)
}

// announceSignIn answers true the first time a flow's done is seen, so a
// repeated frame, or the dialog and the watcher both observing it, speaks
// once per flow id.
export function announceSignIn(flowId: string): boolean {
  if (announced.has(flowId)) {
    return false
  }
  announced.add(flowId)
  return true
}

// resetSignInCompletion clears the page's memory of flows. Tests use it so
// one case cannot silence another's toast.
export function resetSignInCompletion(): void {
  watched.clear()
  announced.clear()
}
