import { toast } from "sonner"

import {
  isEditableEventTarget,
  isOverlayActive,
} from "@/components/markx/use-workspace-global-events"

const RELOADED_AT_KEY = "markx:outdated-reload"
/** If a reload did not help, the next one would not either. */
const RELOAD_PAUSE_MS = 5 * 60_000

let uploads = 0
let checking = false

/** Do not reload the page by itself until `work`, such as an upload, ends. */
export async function keepPageDuring<T>(work: () => Promise<T>): Promise<T> {
  uploads += 1
  try {
    return await work()
  } finally {
    uploads -= 1
  }
}

/** Something would be lost: unsent input, or an upload without a queue. */
function isBusy(): boolean {
  return (
    uploads > 0 ||
    isEditableEventTarget(document.activeElement) ||
    isOverlayActive(null)
  )
}

/**
 * A file of the running version. Browsers name the one that failed, except for
 * Safari. Otherwise any does, as every release renames the first script.
 */
function ownFile(error: unknown): string | undefined {
  const message = error instanceof Error ? error.message : ""
  const named = /(?:https?:\/\/[^\s/]+)?\/assets\/[\w.-]+/.exec(message)?.[0]
  return named ?? firstScript()
}

function firstScript(): string | undefined {
  return document.querySelector<HTMLLinkElement>(
    'link[rel="modulepreload"][href*="/assets/"]'
  )?.href
}

function reloadedRecently(): boolean {
  try {
    const at = Number(sessionStorage.getItem(RELOADED_AT_KEY))
    return Date.now() - at < RELOAD_PAUSE_MS
  } catch {
    // Without a way to remember it, the page could reload forever.
    return true
  }
}

function reload(): void {
  try {
    sessionStorage.setItem(RELOADED_AT_KEY, String(Date.now()))
  } catch {
    // The user asked for it, so once is fine.
  }
  window.location.reload()
}

async function reloadIfOutdated(error: unknown): Promise<void> {
  const file = ownFile(error)
  if (checking || !file || reloadedRecently()) return
  checking = true
  try {
    // Only a missing file means a new release. A bad connection also lands
    // here, and reloading would then take the page away.
    const response = await fetch(file, { method: "HEAD", cache: "no-store" })
    if (response.status !== 404) return
    if (!isBusy()) {
      reload()
      return
    }
    toast("A new version of markx is ready", {
      id: "outdated",
      duration: Infinity,
      action: { label: "Reload", onClick: reload },
    })
  } catch {
    // Offline.
  } finally {
    checking = false
  }
}

/**
 * Reload tabs from before the last release when they need a file that is gone.
 * The board itself is saved on this device with every edit, and open notes when
 * the page goes away.
 */
export function installOutdatedReload(): () => void {
  const onPreloadError = (event: VitePreloadErrorEvent) =>
    void reloadIfOutdated(event.payload)
  window.addEventListener("vite:preloadError", onPreloadError)
  return () => window.removeEventListener("vite:preloadError", onPreloadError)
}
