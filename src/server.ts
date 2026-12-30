/// <reference types="@cloudflare/vite-plugin" />
import handler from "@tanstack/react-start/server-entry"
import { cleanupExpiredAssetsIfDue } from "@/lib/server/assets.server"
import { cleanupSolvedScreenshotsIfDue } from "@/lib/server/feedback.server"
import { flushBoardViews } from "@/lib/server/board-views.server"
import { addSharedBoardViews } from "@/lib/server/shared-board.server"
import {
  buildAuthProxyHeaders,
  buildAuthTargetUrl,
  isAnonymousSessionCheck,
  isAuthProxyPath,
  isEmailOtpSendPath,
  rewriteAuthCookie,
} from "@/lib/server/auth-proxy"
import { checkOtpSendRateLimit } from "@/lib/server/otp-send-rate-limit"
import { serveOgPreview } from "@/lib/server/og-preview"
import { handleExtensionApi } from "@/lib/server/extension-api"
import { MCP_AUTHORIZE_PATH, isMcpRequest } from "@/lib/mcp-paths"
import { SERVER_ERROR_MESSAGE } from "@/lib/server-error"
import { loggableError } from "@/lib/server/log-error"
import { serveShareCover } from "@/lib/server/share-cover.server"
import { handleMediaRequest } from "@/lib/server/media-route"
import { serveSharedBoardAsset } from "@/lib/server/shared-board-asset"

const MAX_CODE_REQUEST_BYTES = 10_000

/**
 * Same-origin reverse proxy for Neon Auth (Better Auth).
 *
 * The browser calls `/api/auth/*` on the Worker origin. We forward each
 * request to the managed Neon Auth service, then rewrite Set-Cookie headers
 * so the session cookies become first-party (no Domain attribute). This
 * avoids Safari ITP blocking third-party cookies on the cross-origin auth
 * host while keeping JWT verification against the Neon JWKS endpoint.
 */
async function proxyAuth(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url)
  if (!isAuthProxyPath(url.pathname)) return null

  // Neon Auth reads its config from the database on every request, so a guest
  // visit would wake the compute only to learn that there is no session.
  if (isAnonymousSessionCheck(request)) {
    return Response.json(null, { headers: { "Cache-Control": "no-store" } })
  }

  let body: BodyInit | null | undefined =
    request.method === "GET" || request.method === "HEAD"
      ? undefined
      : request.body

  // Throttle OTP email sends before they hit Neon Auth / SMTP.
  if (request.method === "POST" && isEmailOtpSendPath(url.pathname)) {
    if (import.meta.env.VITE_GUEST_MODE === "true") {
      return Response.json(
        {
          code: "GUEST_MODE",
          message:
            "Sign-in needs a database. CONTRIBUTING.md explains how to add one.",
        },
        { status: 503 }
      )
    }
    // An address and a type; do not read anything big into memory.
    const size = Number(request.headers.get("content-length"))
    if (!(size > 0 && size <= MAX_CODE_REQUEST_BYTES)) {
      return new Response("Bad Request", { status: 400 })
    }
    body = await request.text()
    const limited = await checkOtpSendRateLimit(request.headers, body)
    if (limited) return limited
  }

  const target = buildAuthTargetUrl(request.url, env.NEON_AUTH_BASE_URL)

  // Build a minimal header set for the upstream request. We deliberately do
  // NOT copy all request headers — the browser/dev-server sends headers
  // (Host, X-Forwarded-*, Referer, …) that Better Auth's hostname validation
  // rejects. The Workers runtime auto-sets `Host` from the target URL.
  const headers = buildAuthProxyHeaders(request.headers)

  const upstream = await fetch(target, {
    method: request.method,
    headers,
    body,
    redirect: "manual",
  })

  const response = new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: upstream.headers,
  })

  // Strip Domain so cookies are first-party, and normalize an existing
  // SameSite attribute to Lax.
  const setCookies = response.headers.getSetCookie()
  if (setCookies.length > 0) {
    response.headers.delete("set-cookie")
    for (const cookie of setCookies) {
      response.headers.append("set-cookie", rewriteAuthCookie(cookie))
    }
  }

  return response
}

/** The consent page grants account access; never let another site frame it. */
function forbidFraming(response: Response): Response {
  const guarded = new Response(response.body, response)
  guarded.headers.set("Content-Security-Policy", "frame-ancestors 'none'")
  guarded.headers.set("X-Frame-Options", "DENY")
  guarded.headers.set("Referrer-Policy", "no-referrer")
  return guarded
}

async function handleRequest(
  request: Request,
  env: Env,
  ctx: ExecutionContext
): Promise<Response> {
  // First, so the MCP host never serves the app or its session endpoints.
  if (isMcpRequest(request.url)) {
    // Loaded on demand: the MCP and OAuth code would otherwise add about
    // 1 MB to every cold start.
    const { handleMcpRequest } = await import("@/lib/server/mcp/oauth.server")
    return handleMcpRequest(request, env, ctx)
  }

  const authResponse = await proxyAuth(request, env)
  if (authResponse) return authResponse

  const extensionResponse = await handleExtensionApi(request, env, ctx)
  if (extensionResponse) return extensionResponse

  const ogPreview = await serveOgPreview(request, env)
  if (ogPreview) return ogPreview

  const sharedAsset = await serveSharedBoardAsset(request, env)
  if (sharedAsset) return sharedAsset

  const shareCover = await serveShareCover(request, env, ctx)
  if (shareCover) return shareCover

  const media = await handleMediaRequest(request, env)
  if (media) return media

  // TanStack Start's handler only needs the Request. Cloudflare bindings
  // (env) are accessed inside server functions via `cloudflare:workers`,
  // and `ctx` is used here only for `waitUntil` on the scheduled path.
  const response = await handler.fetch(request)
  const path = new URL(request.url).pathname.replace(/\/+$/, "")
  return path === MCP_AUTHORIZE_PATH ? forbidFraming(response) : response
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext
  ): Promise<Response> {
    try {
      return await handleRequest(request, env, ctx)
    } catch (error) {
      console.error("[markx server] request failed", loggableError(error))
      return new Response(SERVER_ERROR_MESSAGE, {
        status: 500,
        headers: { "Cache-Control": "no-store" },
      })
    }
  },

  async scheduled(
    _event: ScheduledEvent,
    _env: Env,
    ctx: ExecutionContext
  ): Promise<void> {
    ctx.waitUntil(cleanupExpiredAssetsIfDue(new Date()))
    ctx.waitUntil(cleanupSolvedScreenshotsIfDue(new Date()))
    ctx.waitUntil(flushBoardViews(addSharedBoardViews))
  },
}
