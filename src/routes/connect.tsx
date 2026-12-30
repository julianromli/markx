import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useEffect, useState } from "react"
import { toast } from "sonner"
import { CopyIcon } from "@phosphor-icons/react/dist/csr/Copy"

import { AuthDialog } from "@/components/markx/auth-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { mcpEndpoints } from "@/lib/mcp-paths"
import { useAuthSession } from "@/lib/markx/hooks"
import { errorText } from "@/lib/server-error"
import {
  listMcpConnections,
  revokeMcpConnection,
} from "@/lib/server/mcp-access"
import type { McpConnection } from "@/lib/server/mcp-access"
import { publicHead } from "@/lib/site-meta"

/** Setup help and connection management for the markx MCP server. */
export const Route = createFileRoute("/connect")({
  component: ConnectPage,
  head: () =>
    publicHead({
      path: "/connect",
      title: "Connect AI apps · markx",
      description:
        "Let Claude, ChatGPT, Cursor, or any other MCP client organize your markx boards. Copy the server URL, add it to the app, and sign in.",
    }),
})

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success("Copied.")
  } catch {
    toast.error("Couldn't copy. Select the text and copy it yourself.")
  }
}

function ConnectPage() {
  const navigate = useNavigate()
  const { user, isPending } = useAuthSession()
  // Children render only after the client bootstrap, so `window` exists.
  const { serverUrl } = mcpEndpoints(window.location.href)

  return (
    <main className="container mx-auto max-w-2xl p-4 pt-10 pb-16">
      <div className="mb-6 flex items-center justify-between gap-3">
        <h1 className="text-lg font-medium">Connect AI apps</h1>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void navigate({ to: "/" })}
        >
          Back to my canvas
        </Button>
      </div>

      <p className="text-sm text-pretty text-ink-muted">
        Let Claude, ChatGPT, Cursor, or any other MCP client organize your
        workspace. Add this server URL to the app, then sign in with your markx
        account when it asks.
      </p>
      <div className="mt-4 flex gap-2">
        <Input readOnly value={serverUrl} aria-label="MCP server URL" />
        <Button variant="outline" onClick={() => void copy(serverUrl)}>
          <CopyIcon weight="regular" />
          Copy
        </Button>
      </div>

      <dl className="mt-6 space-y-4 text-sm">
        <Setup name="Claude">
          Settings, Connectors, Add custom connector, then paste the URL.
        </Setup>
        <Setup name="Claude Code">
          <Command>{`claude mcp add --transport http markx ${serverUrl}`}</Command>
        </Setup>
        <Setup name="Cursor">
          Add this to <code>~/.cursor/mcp.json</code>:
          <Command>{`{ "mcpServers": { "markx": { "url": "${serverUrl}" } } }`}</Command>
        </Setup>
        <Setup name="Other apps">
          Choose a remote or Streamable HTTP server with OAuth and paste the
          URL.
        </Setup>
      </dl>

      <h2 className="mt-10 mb-3 font-medium">Connected apps</h2>
      {isPending ? (
        <Spinner />
      ) : user ? (
        <Connections key={user.id} />
      ) : (
        <SignedOut />
      )}
    </main>
  )
}

function Setup({
  name,
  children,
}: {
  name: string
  children: React.ReactNode
}) {
  return (
    <div>
      <dt className="font-medium">{name}</dt>
      <dd className="mt-1 text-ink-muted">{children}</dd>
    </div>
  )
}

function Command({ children }: { children: string }) {
  return (
    <span className="mt-1 flex items-center gap-2 rounded-xl bg-black/[0.04] py-1 pr-1 pl-3">
      <code className="min-w-0 flex-1 overflow-x-auto text-xs whitespace-nowrap text-ink">
        {children}
      </code>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Copy"
        onClick={() => void copy(children)}
      >
        <CopyIcon weight="regular" />
      </Button>
    </span>
  )
}

function SignedOut() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <p className="text-sm text-ink-muted">
        Sign in to see the apps connected to your account.
      </p>
      <Button size="sm" className="mt-3" onClick={() => setOpen(true)}>
        Sign in
      </Button>
      <AuthDialog
        open={open}
        onOpenChange={setOpen}
        title="Sign in to markx"
        onLoggedIn={() => setOpen(false)}
      />
    </>
  )
}

function Connections() {
  const [connections, setConnections] = useState<
    McpConnection[] | null | undefined
  >(undefined)
  const [removing, setRemoving] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    listMcpConnections()
      .then((rows) => {
        if (!cancelled) setConnections(rows)
      })
      .catch(() => {
        if (!cancelled) setConnections(null)
      })
    return () => {
      cancelled = true
    }
  }, [])

  async function disconnect(connection: McpConnection) {
    setRemoving(connection.id)
    try {
      await revokeMcpConnection({ data: { id: connection.id } })
      setConnections((rows) => rows?.filter((row) => row.id !== connection.id))
      toast.success(
        `${connection.clientName} disconnected. It can take a minute to lose access.`
      )
    } catch (error) {
      toast.error(errorText(error, "Couldn't disconnect. Please try again."))
    } finally {
      setRemoving(null)
    }
  }

  if (connections === undefined) return <Spinner />
  if (connections === null) {
    return (
      <p className="text-sm text-ink-muted">
        Couldn&apos;t load your connected apps. Refresh the page to try again.
      </p>
    )
  }
  if (connections.length === 0) {
    return <p className="text-sm text-ink-muted">No apps connected yet.</p>
  }
  return (
    <ul className="space-y-2">
      {connections.map((connection) => (
        <li
          key={connection.id}
          className="flex items-center justify-between gap-3 rounded-xl border px-4 py-3"
        >
          <div className="min-w-0">
            <p className="truncate font-medium">{connection.clientName}</p>
            <p className="truncate text-xs text-ink-muted">
              {connection.clientDomain ? `${connection.clientDomain} · ` : ""}
              {connection.canWrite ? "Can make changes" : "Read only"} ·
              Connected{" "}
              {new Date(connection.connectedAt).toLocaleDateString("en", {
                dateStyle: "medium",
              })}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            loading={removing === connection.id}
            disabled={removing != null}
            onClick={() => void disconnect(connection)}
          >
            Disconnect
          </Button>
        </li>
      ))}
    </ul>
  )
}
