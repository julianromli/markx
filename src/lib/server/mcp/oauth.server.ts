import { OAuthProvider, getOAuthApi } from "@cloudflare/workers-oauth-provider"
import type {
  OAuthHelpers,
  OAuthProviderOptions,
  OAuthResourceContext,
} from "@cloudflare/workers-oauth-provider"
import { createMcpHandler } from "@modelcontextprotocol/server"

import {
  MCP_AUTHORIZE_PATH,
  MCP_REGISTER_PATH,
  MCP_SCOPE_READ,
  MCP_SCOPE_WRITE,
  MCP_TOKEN_PATH,
  mcpEndpoints,
} from "@/lib/mcp-paths"
import type { McpEndpoints } from "@/lib/mcp-paths"
import { createFixedWindowRateLimiter } from "@/lib/server/guest-guards"
import { createMarkxMcpServer } from "@/lib/server/mcp/tools.server"

const DAY_SECONDS = 24 * 60 * 60
/** Room for a 10 MB image as base64. */
const MAX_REQUEST_BYTES = 15 * 1024 * 1024

/** Identity stored (encrypted) with each grant by the consent page. */
export type McpGrantProps = { userId: string; email: string }

/** Best effort per isolate, like the app's other limiters. */
const callLimiter = createFixedWindowRateLimiter({
  limit: 120,
  windowMs: 60_000,
})

async function serveMcp(
  request: Request,
  _env: Cloudflare.Env,
  ctx: ExecutionContext
): Promise<Response> {
  const { props, auth } = ctx as OAuthResourceContext<McpGrantProps>
  const limit = callLimiter.check(props.userId)
  if (!limit.allowed) {
    return new Response("Too many requests", {
      status: 429,
      headers: {
        "Retry-After": String(
          Math.max(1, Math.ceil(limit.retryAfterMs / 1000))
        ),
      },
    })
  }
  const handler = createMcpHandler(
    () =>
      createMarkxMcpServer({
        user: { id: props.userId, email: props.email },
        canWrite: auth.scope.includes(MCP_SCOPE_WRITE),
        origin: mcpEndpoints(request.url).appOrigin,
        waitUntil: (promise) => ctx.waitUntil(promise),
      }),
    { maxRequestBodySize: MAX_REQUEST_BYTES }
  )
  return handler.fetch(request)
}

/**
 * markx is its own OAuth authorization server for MCP clients. Neon Auth
 * still owns sign-in: the consent page (`routes/oauth.authorize.tsx`)
 * requires a markx session and then issues a separate, revocable grant, so
 * a client never holds the user's session.
 */
function providerOptions({
  appOrigin,
  mcpOrigin,
  serverUrl,
}: McpEndpoints): OAuthProviderOptions<Cloudflare.Env> {
  return {
    apiRoute: serverUrl,
    apiHandler: { fetch: serveMcp },
    // `server.ts` routes everything else before it gets here.
    defaultHandler: {
      fetch: () => new Response("Not Found", { status: 404 }),
    },
    authorizeEndpoint: `${appOrigin}${MCP_AUTHORIZE_PATH}`,
    tokenEndpoint: `${mcpOrigin}${MCP_TOKEN_PATH}`,
    // Client ID Metadata Documents are preferred by current clients;
    // registration covers the ones that do not support them yet.
    clientIdMetadataDocumentEnabled: true,
    clientRegistrationEndpoint: `${mcpOrigin}${MCP_REGISTER_PATH}`,
    scopesSupported: [MCP_SCOPE_READ, MCP_SCOPE_WRITE],
    resourceMetadata: {
      resource: serverUrl,
      resource_name: "markx",
    },
    // A connection in use stays signed in; an idle one expires.
    refreshTokenTTL: 30 * DAY_SECONDS,
    refreshTokenIdleTTL: 30 * DAY_SECONDS,
  }
}

/** Tokens are bound to one server URL, so the provider is too. */
let cached: {
  serverUrl: string
  provider: OAuthProvider<Cloudflare.Env>
} | null = null

/** Answers every request matched by `isMcpRequest`. */
export async function handleMcpRequest(
  request: Request,
  env: Env,
  ctx: ExecutionContext
): Promise<Response> {
  const endpoints = mcpEndpoints(request.url)
  // Someone opened the server URL in a browser: show the setup page.
  if (
    request.method === "GET" &&
    request.headers.get("accept")?.includes("text/html") &&
    !new URL(request.url).pathname.startsWith("/.well-known/")
  ) {
    return Response.redirect(`${endpoints.appOrigin}/connect`, 302)
  }
  if (cached?.serverUrl !== endpoints.serverUrl) {
    cached = {
      serverUrl: endpoints.serverUrl,
      provider: new OAuthProvider(providerOptions(endpoints)),
    }
  }
  return cached.provider.fetch(request, env, ctx)
}

/** Consent and grant helpers for server functions on the app host. */
export async function getMcpOAuth(requestUrl: string): Promise<OAuthHelpers> {
  const { env } = await import("cloudflare:workers")
  return getOAuthApi(providerOptions(mcpEndpoints(requestUrl)), env)
}
