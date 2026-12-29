import type {
  CaptureResult,
  PostHog,
} from "posthog-js/dist/module.slim.no-external"

import { getAuthSessionSnapshot } from "@/lib/auth/session"

/**
 * Product events and browser errors, sent to PostHog.
 *
 * Off unless VITE_PUBLIC_POSTHOG_PROJECT_TOKEN is set at build time, so other
 * people's copies of markx send nothing. Boards are private: never put a title,
 * note, link, file name, email, or id in an event. The privacy page lists what
 * is sent, so keep it in step with this file.
 */
type AnalyticsEvents = {
  signed_in: undefined
  item_added: { kind: "folder" | "link" | "note" | "image" | "video" }
  folder_shared: undefined
  mcp_connected: { can_write: boolean }
  sync_failed: { stage: SyncStage; error: string }
}

type SyncStage = "load" | "save" | "upload"

const TOKEN = import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN
const HOST = import.meta.env.VITE_PUBLIC_POSTHOG_HOST

const MAX_MESSAGE_LENGTH = 300

/** PostHog adds these to every event. Each can hold an address or a title. */
const PRIVATE_PROPERTY = /url|referr|title|utm_|clid|^\$exception_steps$/i

/** `/s/<token>` opens a board, so only the kind of page may be sent. */
export function pageKind(pathname: string): string {
  const [, first = "", second] = pathname.split("/")
  if (["s", "b", "folder"].includes(first) && second) return `/${first}/:id`
  return `/${first}`
}

export function redactMessage(message: string): string {
  return message
    .replace(/\b(?:https?|blob|data|wss?):\S+/gi, "[url]")
    .replace(/\/(s|b|folder|media)\/[^\s"'`)]+/g, "/$1/[id]")
    .replace(/[^\s@"'<]+@[^\s@"'>]+\.[^\s@"'>]+/g, "[email]")
    .slice(0, MAX_MESSAGE_LENGTH)
}

type ExceptionEntry = {
  value?: string
  stacktrace?: { frames?: Array<{ filename?: string }> }
}

/** Scripts are public; the page an inline script ran on may not be. */
function redactFilename(filename: string): string {
  try {
    const url = new URL(filename)
    return /\.[cm]?[jt]sx?$/.test(url.pathname)
      ? url.origin + url.pathname
      : url.origin + pageKind(url.pathname)
  } catch {
    return filename
  }
}

export function redactEvent(event: CaptureResult | null): CaptureResult | null {
  if (!event) return null
  const properties = Object.fromEntries(
    Object.entries(event.properties).filter(
      ([key]) => !PRIVATE_PROPERTY.test(key)
    )
  )
  if (typeof properties.$pathname === "string") {
    properties.$pathname = pageKind(properties.$pathname)
  }
  if (Array.isArray(properties.$exception_list)) {
    properties.$exception_list = properties.$exception_list.map(
      (entry: ExceptionEntry) => ({
        ...entry,
        ...(entry.value ? { value: redactMessage(entry.value) } : {}),
        ...(entry.stacktrace?.frames
          ? {
              stacktrace: {
                ...entry.stacktrace,
                frames: entry.stacktrace.frames.map((frame) => ({
                  ...frame,
                  ...(frame.filename
                    ? { filename: redactFilename(frame.filename) }
                    : {}),
                })),
              },
            }
          : {}),
      })
    )
  }
  // `$set` and `$set_once` repeat the address of the first page.
  return { ...event, properties, $set: undefined, $set_once: undefined }
}

let client: Promise<PostHog | null> | null = null
let isLeaving = false

async function load(token: string, host: string): Promise<PostHog | null> {
  try {
    const { posthog, ErrorTrackingExtensions } =
      await import("./posthog-client")
    posthog.init(token, {
      api_host: host,
      defaults: "2026-08-30",
      // No cookies or browser storage. Needs "Cookieless tracking" in the
      // PostHog project; without it PostHog drops every event.
      cookieless_mode: "always",
      person_profiles: "never",
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      capture_heatmaps: false,
      capture_dead_clicks: false,
      capture_performance: false,
      disable_session_recording: true,
      disable_surveys: true,
      advanced_disable_flags: true,
      disable_external_dependency_loading: true,
      save_referrer: false,
      save_campaign_params: false,
      capture_exceptions: {
        capture_unhandled_errors: true,
        capture_unhandled_rejections: true,
        capture_console_errors: false,
      },
      extensionClasses: ErrorTrackingExtensions,
      before_send: redactEvent,
    })
    return posthog
  } catch {
    // Blocked or offline. markx works the same without it.
    return null
  }
}

/**
 * Do Not Track and Global Privacy Control. PostHog's own `respect_dnt` does
 * nothing in cookieless mode, and the privacy page promises to follow both.
 */
function hasOptedOut(): boolean {
  const { doNotTrack, globalPrivacyControl } = navigator as Navigator & {
    doNotTrack?: string | null
    globalPrivacyControl?: boolean
  }
  return (
    doNotTrack === "1" || doNotTrack === "yes" || globalPrivacyControl === true
  )
}

function getClient(): Promise<PostHog | null> | null {
  if (import.meta.env.SSR || !TOKEN || !HOST || hasOptedOut()) return null
  client ??= load(TOKEN, HOST)
  return client
}

export function startAnalytics(): void {
  if (!getClient()) return
  window.addEventListener("pagehide", () => (isLeaving = true))
  window.addEventListener("pageshow", () => (isLeaving = false))
}

export function trackEvent<TName extends keyof AnalyticsEvents>(
  name: TName,
  ...[properties]: AnalyticsEvents[TName] extends undefined
    ? []
    : [AnalyticsEvents[TName]]
): void {
  void getClient()?.then((posthog) =>
    posthog?.capture(
      name,
      {
        ...properties,
        is_signed_in: getAuthSessionSnapshot().outcome === "authenticated",
      },
      // The page may be about to close, as after connecting an AI app.
      { send_instantly: true, transport: "sendBeacon" }
    )
  )
}

/** For errors the app handles; unhandled ones are reported on their own. */
export function reportError(error: unknown, area: string): void {
  void getClient()?.then((posthog) =>
    posthog?.captureException(error, { area })
  )
}

const reportedStages = new Set<SyncStage>()

/**
 * Being offline or closing the tab is not a failure. Sync retries on its own,
 * so report each stage once per page load.
 */
export function reportSyncFailure(stage: SyncStage, error?: unknown): void {
  if (!getClient() || isLeaving || !navigator.onLine) return
  if (reportedStages.has(stage)) return
  reportedStages.add(stage)
  trackEvent("sync_failed", {
    stage,
    error: error instanceof Error ? error.name : "rejected",
  })
  if (error) reportError(error, `sync_${stage}`)
}
