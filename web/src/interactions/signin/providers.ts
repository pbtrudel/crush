import type { SignInTarget } from '../api'

// providers.ts remembers the provider list the sign-in dialog last read.
// The re-authentication toast starts a provider's flow from its own click
// (Ruling M21), and it needs the list to know the provider's first offered
// method and the name the gateway shows, without fetching from an effect
// (Ruling M9). The cache is per page, like the launcher: every dialog that
// opens reads the list afresh and writes it again.

// offeredMethods are the methods the sign-in dialog can run: a key, and
// the provider's own OAuth flow.
export const offeredMethods: readonly string[] = ['oauth', 'api_key']

// firstOfferedMethod is the method the dialog opens a provider on: the
// first one it can run, in the gateway's own order.
export function firstOfferedMethod(target: SignInTarget): string | undefined {
  return target.methods.find((method) => offeredMethods.includes(method))
}

// offeredTargets is the part of a list the dialog can sign in to: a
// provider that offers at least one method it can run.
export function offeredTargets(list: SignInTarget[]): SignInTarget[] {
  return list.filter((target) => target.methods.some((method) => offeredMethods.includes(method)))
}

let known: SignInTarget[] | null = null

// rememberProviders keeps the list a dialog just read.
export function rememberProviders(targets: SignInTarget[]): void {
  known = targets
}

// knownTarget answers the target of a provider the dialog has listed, or
// null while no list has been read.
export function knownTarget(id: string): SignInTarget | null {
  return known?.find((target) => target.id === id) ?? null
}

// resetKnownProviders clears the page's memory. Tests use it so one case
// cannot seed another's list.
export function resetKnownProviders(): void {
  known = null
}
