// Tracks whether GitHub has rejected the stored token. Many requests can fail
// with a 401 at once (sync fibers, API routes), but the app should react only
// once: stop syncing and send the user back to sign-in. The flag is cleared
// when the user signs in again.

type SessionExpiredListener = () => void

let hasExpired = false
let listener: SessionExpiredListener | null = null

export function isSessionExpired(): boolean {
  return hasExpired
}

export function onSessionExpired(callback: SessionExpiredListener): void {
  listener = callback
}

export function reportSessionExpired(): void {
  if (hasExpired) {
    return
  }

  hasExpired = true
  listener?.()
}

export function resetSessionExpired(): void {
  hasExpired = false
}
