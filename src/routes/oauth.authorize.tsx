import { createFileRoute } from "@tanstack/react-router"
import { useEffect, useState } from "react"
import { WarningIcon } from "@phosphor-icons/react/dist/csr/Warning"

import { AuthDialog } from "@/components/markx/auth-dialog"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { trackEvent } from "@/lib/analytics"
import { useAuthSession } from "@/lib/markx/hooks"
import {
  approveMcpAuthorization,
  denyMcpAuthorization,
  describeMcpAuthorization,
} from "@/lib/server/mcp-access"
import type {
  McpAuthorization,
  McpConsentFailure,
  McpConsentResult,
} from "@/lib/server/mcp-access"
import { errorText } from "@/lib/server-error"
import { privateHead } from "@/lib/site-meta"

/** OAuth consent page for MCP clients (Claude, ChatGPT, Cursor, …). */
export const Route = createFileRoute("/oauth/authorize")({
  component: AuthorizePage,
  head: () => privateHead("Connect to markx"),
})

const UNEXPECTED: McpConsentFailure = {
  ok: false,
  message: "Something went wrong. Try to connect again from the app.",
}

/**
 * `server.ts` sends anti-framing headers for the exact path. This also covers
 * path variants the router accepts, such as a trailing slash. Children render
 * only after the client bootstrap, so `window` exists.
 */
function AuthorizePage() {
  return window.top === window.self ? (
    <Consent />
  ) : (
    <Shell>
      <p className="text-sm">Open this page in its own tab to continue.</p>
    </Shell>
  )
}

function Consent() {
  const { user, isPending } = useAuthSession()
  const [details, setDetails] = useState<McpAuthorization | null>(null)
  const [allowWrite, setAllowWrite] = useState(true)
  const [authOpen, setAuthOpen] = useState(false)
  const [busy, setBusy] = useState<"allow" | "cancel" | null>(null)

  useEffect(() => {
    let cancelled = false
    describeMcpAuthorization({ data: { search: window.location.search } })
      .catch(() => UNEXPECTED)
      .then((next) => {
        if (cancelled) return
        setDetails(next)
        if (next.ok) setAllowWrite(next.requestsWrite)
      })
    return () => {
      cancelled = true
    }
  }, [])

  async function finish(
    action: "allow" | "cancel",
    request: () => Promise<McpConsentResult>
  ) {
    setBusy(action)
    try {
      const result = await request()
      if (result.ok) {
        if (action === "allow") {
          trackEvent("mcp_connected", { can_write: allowWrite })
        }
        window.location.assign(result.redirectTo)
        return
      }
      setDetails(result)
    } catch (error) {
      setDetails({
        ok: false,
        message: errorText(error, UNEXPECTED.message),
      })
    }
    setBusy(null)
  }

  const search = () => window.location.search

  if (!details || isPending) {
    return (
      <main className="markx-dot-bg flex min-h-svh items-center justify-center">
        <Spinner />
      </main>
    )
  }

  if (!details.ok) {
    const { redirectTo } = details
    return (
      <Shell>
        <h1 className="text-lg font-medium text-balance">
          This connection did not work
        </h1>
        <p className="mt-1.5 text-sm text-pretty text-ink-muted">
          {details.message}
        </p>
        {redirectTo ? (
          <Button
            className="mt-6 w-full"
            onClick={() => window.location.assign(redirectTo)}
          >
            Back to the app
          </Button>
        ) : null}
      </Shell>
    )
  }

  return (
    <Shell>
      <h1 className="text-lg font-medium text-balance wrap-anywhere">
        Connect {details.clientName} to markx?
      </h1>
      <p className="mt-1.5 text-sm text-pretty text-ink-muted">
        {details.clientDomain ? (
          <>
            Published by <Strong>{details.clientDomain}</Strong>.
          </>
        ) : (
          "This app named itself. markx has not verified it."
        )}{" "}
        Access is sent to <Strong>{details.redirectHost}</Strong>.
      </p>

      {details.redirectIsLocal ? (
        <p className="mt-4 flex gap-2 rounded-xl bg-black/[0.04] px-3 py-2.5 text-sm text-pretty">
          <WarningIcon className="mt-0.5 size-4 shrink-0" weight="regular" />
          This connects an app on your computer. Continue only if you just
          started this from that app.
        </p>
      ) : null}

      {user ? (
        <>
          <div className="mt-5 space-y-3 border-y border-black/[0.06] py-4 text-sm">
            <p>
              It can read your folders, bookmarks, notes, images, and sharing
              settings.
            </p>
            <div className="flex items-start justify-between gap-4">
              <div>
                <Label htmlFor="allow-write">Allow changes</Label>
                <p id="allow-write-hint" className="mt-1 text-ink-muted">
                  Create, edit, delete, and share items.
                </p>
              </div>
              <Switch
                id="allow-write"
                aria-describedby="allow-write-hint"
                checked={allowWrite}
                onCheckedChange={setAllowWrite}
              />
            </div>
          </div>
          <p className="mt-4 text-sm wrap-anywhere text-ink-muted">
            Signed in as {user.email}. You can disconnect at any time from
            Connect AI apps in the account menu.
          </p>
        </>
      ) : null}

      <div className="mt-6 flex gap-2">
        <Button
          variant="outline"
          className="flex-1"
          loading={busy === "cancel"}
          disabled={busy != null}
          onClick={() =>
            void finish("cancel", () =>
              denyMcpAuthorization({ data: { search: search() } })
            )
          }
        >
          Cancel
        </Button>
        {user ? (
          <Button
            className="flex-1"
            loading={busy === "allow"}
            disabled={busy != null}
            onClick={() =>
              void finish("allow", () =>
                approveMcpAuthorization({
                  data: { search: search(), allowWrite },
                })
              )
            }
          >
            Connect
          </Button>
        ) : (
          <Button className="flex-1" onClick={() => setAuthOpen(true)}>
            Sign in
          </Button>
        )}
      </div>

      <AuthDialog
        open={authOpen}
        onOpenChange={setAuthOpen}
        title="Sign in to markx"
        description="Enter your email and we'll send you a one-time code."
        onLoggedIn={() => setAuthOpen(false)}
      />
    </Shell>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="markx-dot-bg flex min-h-svh items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white/90 px-6 py-6 shadow-sm outline outline-1 outline-black/5 backdrop-blur">
        {children}
      </div>
    </main>
  )
}

function Strong({ children }: { children: React.ReactNode }) {
  return <strong className="font-medium text-ink">{children}</strong>
}
