export const DEFAULT_BASE_URL = "https://markx.app"
const BASE_URL_KEY = "markx.baseUrl"
const LAST_FOLDER_KEY = "markx.lastFolderId"
const SESSION_KEY = "markx.session"
export const CONSENT_KEY = "markx.dataConsent"

/**
 * Bump when the extension handles new data, together with the popup's
 * consent text and /privacy, so existing users are asked again.
 */
const CONSENT_VERSION = 1

export type ExtensionSession = {
  token: string
  user: { id: string; email: string }
}

export async function getBaseUrl(): Promise<string> {
  const stored = await chrome.storage.local.get(BASE_URL_KEY)
  const value = stored[BASE_URL_KEY]
  return typeof value === "string" && value.length > 0
    ? value.replace(/\/$/, "")
    : DEFAULT_BASE_URL
}

/** False when it is not a web address, and nothing was saved. */
export async function setBaseUrl(url: string): Promise<boolean> {
  const trimmed = url.trim().replace(/\/$/, "")
  if (!/^https?:\/\//i.test(trimmed)) return false
  await chrome.storage.local.set({ [BASE_URL_KEY]: trimmed })
  return true
}

/** Nothing may read the tab, the session, or the network before this is true. */
export async function hasDataConsent(): Promise<boolean> {
  const stored = await chrome.storage.local.get(CONSENT_KEY)
  return stored[CONSENT_KEY] === CONSENT_VERSION
}

export async function grantDataConsent(): Promise<void> {
  await chrome.storage.local.set({ [CONSENT_KEY]: CONSENT_VERSION })
}

export async function getLastFolderId(): Promise<string | null> {
  const stored = await chrome.storage.local.get(LAST_FOLDER_KEY)
  const value = stored[LAST_FOLDER_KEY]
  return typeof value === "string" && value.length > 0 ? value : null
}

export async function setLastFolderId(id: string): Promise<void> {
  await chrome.storage.local.set({ [LAST_FOLDER_KEY]: id })
}

/**
 * The session holds a sign-in token, so it lives in memory only: Chrome never
 * writes `storage.session` to disk and clears it when the browser closes.
 */
export async function getSession(): Promise<ExtensionSession | null> {
  const stored = await chrome.storage.session.get(SESSION_KEY)
  const value = stored[SESSION_KEY] as ExtensionSession | undefined
  if (!value?.token || !value.user?.id) return null
  return value
}

export async function setSession(session: ExtensionSession): Promise<void> {
  await chrome.storage.session.set({ [SESSION_KEY]: session })
}

export async function clearSession(): Promise<void> {
  await chrome.storage.session.remove(SESSION_KEY)
}

export function originPattern(baseUrl: string): string {
  const url = new URL(baseUrl)
  return `${url.origin}/*`
}

/** Versions before 0.3.1 kept the session on disk. */
export async function removeLegacySession(): Promise<void> {
  await chrome.storage.local.remove(SESSION_KEY)
}
