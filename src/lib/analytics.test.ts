import type { CaptureResult } from "posthog-js/dist/module.slim.no-external"
import { afterEach, describe, expect, it, vi } from "vitest"

import { pageKind, redactEvent, redactMessage } from "./analytics"

const event = (properties: CaptureResult["properties"]): CaptureResult => ({
  uuid: "1",
  event: "test",
  properties,
  $set_once: { $initial_current_url: "https://markx.app/s/secret" },
})

describe("analytics privacy", () => {
  it("keeps only the kind of page", () => {
    expect(pageKind("/s/secret")).toBe("/s/:id")
    expect(pageKind("/folder/abc/")).toBe("/folder/:id")
    expect(pageKind("/connect")).toBe("/connect")
    expect(pageKind("/")).toBe("/")
  })

  it("removes addresses and emails from messages", () => {
    expect(redactMessage("Failed https://a.com/x?y=1 for me@a.com")).toBe(
      "Failed [url] for [email]"
    )
    expect(redactMessage('No match for "/s/secret"')).toBe(
      'No match for "/s/[id]"'
    )
  })

  it("never sends a share token, title, or referrer", () => {
    const sent = redactEvent(
      event({
        kind: "link",
        $pathname: "/s/secret",
        $current_url: "https://markx.app/s/secret",
        $session_entry_url: "https://markx.app/s/secret",
        $referrer: "https://secret.example",
        title: "secret",
        $exception_list: [
          {
            type: "Error",
            value: "GET https://markx.app/s/secret failed",
            stacktrace: {
              frames: [
                { filename: "https://markx.app/s/secret?a=secret", lineno: 1 },
                { filename: "https://markx.app/assets/app-1.js", lineno: 2 },
              ],
            },
          },
        ],
      })
    )
    expect(JSON.stringify(sent)).not.toContain("secret")
    expect(sent?.properties).toMatchObject({
      kind: "link",
      $pathname: "/s/:id",
    })
    expect(JSON.stringify(sent)).toContain("https://markx.app/assets/app-1.js")
  })
})

describe("analytics opt-out", () => {
  const posthog = { init: vi.fn(), capture: vi.fn() }

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.doUnmock("./posthog-client")
    vi.resetModules()
    vi.clearAllMocks()
  })

  async function track(signals: object, token = "phc_test") {
    vi.resetModules()
    vi.stubEnv("SSR", false)
    vi.stubEnv("VITE_PUBLIC_POSTHOG_PROJECT_TOKEN", token)
    vi.stubEnv("VITE_PUBLIC_POSTHOG_HOST", "https://posthog.test")
    vi.stubGlobal("navigator", { onLine: true, ...signals })
    vi.doMock("./posthog-client", () => ({
      posthog,
      ErrorTrackingExtensions: {},
    }))
    const { trackEvent } = await import("./analytics")
    trackEvent("signed_in")
    await new Promise((resolve) => setTimeout(resolve, 50))
  }

  it("sends events when a token is set", async () => {
    await track({})
    expect(posthog.init).toHaveBeenCalledOnce()
    expect(posthog.capture).toHaveBeenCalledOnce()
  })

  it.each([{ doNotTrack: "1" }, { globalPrivacyControl: true }])(
    "does not even start PostHog with %o",
    async (signals) => {
      await track(signals)
      expect(posthog.init).not.toHaveBeenCalled()
      expect(posthog.capture).not.toHaveBeenCalled()
    }
  )

  it("sends nothing without a token", async () => {
    await track({}, "")
    expect(posthog.init).not.toHaveBeenCalled()
  })
})
