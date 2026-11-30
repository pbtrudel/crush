// isAbort reports whether a failure is a request the caller aborted. An
// aborted request is not news: nothing failed that the person needs to
// hear about.
export function isAbort(cause: unknown): boolean {
  return cause instanceof DOMException && cause.name === 'AbortError'
}
