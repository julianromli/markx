import { SITE_URL } from "@/lib/site-meta"

/**
 * Where the MCP server lives. In production it has its own host, and the
 * whole host is the server; the consent page stays on the app host, where
 * the user's markx session is. Everywhere else (local dev, workers.dev) both
 * share one origin and the server is at `/mcp`.
 */
export const MCP_URL = "https://mcp.markx.app"

const MCP_PATH = "/mcp"
/** Consent page (a normal app route, see `routes/oauth.authorize.tsx`). */
export const MCP_AUTHORIZE_PATH = "/oauth/authorize"
export const MCP_TOKEN_PATH = "/oauth/token"
export const MCP_REGISTER_PATH = "/oauth/register"

export const MCP_SCOPE_READ = "markx:read"
export const MCP_SCOPE_WRITE = "markx:write"

const APP_HOST = new URL(SITE_URL).hostname
const MCP_HOST = new URL(MCP_URL).hostname

export type McpEndpoints = {
  /** Origin of the web app: consent page and links in tool results. */
  appOrigin: string
  /** Origin that serves the token and registration endpoints. */
  mcpOrigin: string
  /** The URL users give their MCP client, and the OAuth resource id. */
  serverUrl: string
}

export function mcpEndpoints(requestUrl: string): McpEndpoints {
  const { origin, hostname } = new URL(requestUrl)
  if ([APP_HOST, `www.${APP_HOST}`, MCP_HOST].includes(hostname)) {
    return { appOrigin: SITE_URL, mcpOrigin: MCP_URL, serverUrl: MCP_URL }
  }
  return {
    appOrigin: origin,
    mcpOrigin: origin,
    serverUrl: `${origin}${MCP_PATH}`,
  }
}

/**
 * Requests the OAuth provider answers itself: the MCP endpoint, the token
 * and registration endpoints, and the discovery documents. The consent page
 * is not one of them.
 */
export function isMcpRequest(requestUrl: string): boolean {
  const { origin, pathname } = new URL(requestUrl)
  const { mcpOrigin, appOrigin } = mcpEndpoints(requestUrl)
  if (mcpOrigin !== appOrigin) return origin === mcpOrigin
  return (
    pathname === MCP_PATH ||
    pathname.startsWith(`${MCP_PATH}/`) ||
    pathname === MCP_TOKEN_PATH ||
    pathname === MCP_REGISTER_PATH ||
    pathname.startsWith("/.well-known/oauth-authorization-server") ||
    pathname.startsWith("/.well-known/oauth-protected-resource")
  )
}
