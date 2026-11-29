import { useCallback, useEffect, useRef, useState } from 'react'

// PendingRequest is one control's in-flight request guard. pending drives the
// controls' aria-disabled and aria-busy; holds answers from the live ref for
// a press that beats the render that marks them. start claims the guard and
// answers false when a request already holds it; finish clears it. mounted
// lets a late answer decide whether it may still touch the component, so a
// control that went away mid-request writes nothing.
export interface PendingRequest {
  pending: boolean
  holds(): boolean
  start(): boolean
  finish(): void
  mounted(): boolean
}

// usePending is StrictMode-safe: it keeps no timer in a ref, and the mounted
// effect re-arms on the second mount.
export function usePending(): PendingRequest {
  const [pending, setPending] = useState(false)
  const held = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const holds = useCallback(() => held.current, [])
  const start = useCallback(() => {
    if (held.current) {
      return false
    }
    held.current = true
    setPending(true)
    return true
  }, [])
  const finish = useCallback(() => {
    held.current = false
    if (mounted.current) {
      setPending(false)
    }
  }, [])
  const isMounted = useCallback(() => mounted.current, [])
  return { pending, holds, start, finish, mounted: isMounted }
}
