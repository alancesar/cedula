import { useSyncExternalStore } from 'react'

/**
 * Why the page asks for a login: nobody signed in, the session ended while the page
 * was in use, or the person signed out.
 */
export type LoginNeed = 'start' | 'ended' | 'signed-out'

// Outside React because any request can find it out. Signing in loads the page again,
// so only that ends it.
let need: LoginNeed | null = null
let wasSignedIn = false
const listeners = new Set<() => void>()

function change(next: LoginNeed | null) {
  need = next
  for (const listener of listeners) listener()
}

/** The API answered something that only who signed in gets. */
export function noteAnswer() {
  wasSignedIn = true
}

/** The API refused for want of a login. */
export function askForLogin() {
  // The first reason stays: the other requests on their way are refused too.
  if (need === null) change(wasSignedIn ? 'ended' : 'start')
}

export function signedOut() {
  change('signed-out')
}

/** For the tests, which do not load the page again. */
export function resetLogin() {
  wasSignedIn = false
  change(null)
}

export function useLoginNeed(): LoginNeed | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => need,
  )
}

/** Where signing in starts. It leaves the page, and comes back to `next`. */
export function loginAddress(next: string): string {
  return `/api/auth/login?${new URLSearchParams({ next })}`
}
