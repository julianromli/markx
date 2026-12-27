import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"

const HYPERDRIVE_ENV =
  "CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE"
const DEV_VARS_PATH = resolve(import.meta.dirname, "..", ".dev.vars")

function parseDevVars(contents: string): Record<string, string> {
  const vars: Record<string, string> = {}

  for (const line of contents.split("\n")) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#")) continue

    const eq = trimmed.indexOf("=")
    if (eq === -1) continue

    const key = trimmed.slice(0, eq).trim()
    let value = trimmed.slice(eq + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }

    if (key) vars[key] = value
  }

  return vars
}

// Nothing listens here. Wrangler needs a well-formed URL to start, and guest
// mode keeps the board in the browser, so it never opens a connection.
const GUEST_DATABASE_URL = "postgresql://guest:guest@127.0.0.1:1/markx"

const devVars = existsSync(DEV_VARS_PATH)
  ? parseDevVars(readFileSync(DEV_VARS_PATH, "utf8"))
  : {}
const databaseUrl =
  process.env[HYPERDRIVE_ENV] ||
  devVars[HYPERDRIVE_ENV] ||
  devVars.DATABASE_URL ||
  GUEST_DATABASE_URL

if (databaseUrl === GUEST_DATABASE_URL) {
  // Read in src/server.ts: signing in without a database would look like it
  // worked and then save nothing.
  process.env.VITE_GUEST_MODE = "true"
  console.warn(
    "No DATABASE_URL in .dev.vars: starting in guest mode. Boards work and stay in your browser; sign-in, sync, sharing, and MCP do not. See CONTRIBUTING.md."
  )
}

if (databaseUrl.includes("ep-lingering-dust-azywq1po")) {
  console.warn(
    "DATABASE_URL points at the production Neon endpoint. A long local session keeps production compute active and burns CU-hours. Use a Neon development branch."
  )
}

process.env[HYPERDRIVE_ENV] = databaseUrl

// Ship Studio (and similar launchers) assign the port via PORT; keep 3000
// for manual runs. Extra CLI args are forwarded so launchers can pass flags.
const port = process.env.PORT ?? "3000"

const vite = Bun.spawn(
  ["vite", "dev", "--port", port, "--strictPort", ...process.argv.slice(2)],
  {
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
    env: process.env,
  }
)

process.exit(await vite.exited)
