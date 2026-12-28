/** Set once a visitor ticks "Don't show again" in the welcome dialog. */
export const WELCOME_HIDDEN_KEY = "markx:welcome-hidden"

/**
 * Closing without the checkbox only lasts until the next page load. The
 * workspace remounts when a folder opens, and must not greet people again.
 */
let closedThisVisit = false

export function shouldShowWelcome(): boolean {
  if (closedThisVisit) return false
  try {
    return localStorage.getItem(WELCOME_HIDDEN_KEY) == null
  } catch {
    // Storage is blocked, so the choice cannot be remembered. Do not nag.
    return false
  }
}

export function closeWelcome(dontShowAgain: boolean): void {
  closedThisVisit = true
  if (!dontShowAgain) return
  try {
    localStorage.setItem(WELCOME_HIDDEN_KEY, "1")
  } catch {
    // Quota or private mode. It stays closed for this visit.
  }
}
