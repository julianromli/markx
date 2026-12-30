import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"

import { authMiddleware, requireUser } from "@/lib/auth/middleware"
import { createFixedWindowRateLimiter } from "@/lib/server/guest-guards"
import { enforceRateLimit } from "@/lib/server/guest-rate-limit"
import {
  approveAuthorization,
  denyAuthorization,
  describeAuthorization,
  listConnectionsForUser,
  revokeConnectionForUser,
} from "@/lib/server/mcp/consent.server"
import type {
  McpAuthorization,
  McpConnection,
  McpConsentFailure,
  McpConsentResult,
} from "@/lib/server/mcp/consent.server"

export type {
  McpAuthorization,
  McpConnection,
  McpConsentFailure,
  McpConsentResult,
}

/**
 * Server functions behind the MCP consent page and connections list.
 *
 * Approving needs the caller's Neon JWT in the `Authorization` header
 * (`authMiddleware`), which only same-origin script can attach, so another
 * site cannot forge an approval. `server.ts` forbids framing the page.
 */

const consentLimiter = createFixedWindowRateLimiter({
  limit: 30,
  windowMs: 60_000,
})

/** The query string of the `/oauth/authorize` URL the client opened. */
const authorizationSchema = z.object({ search: z.string().max(8192) })

export const describeMcpAuthorization = createServerFn({ method: "POST" })
  .validator(authorizationSchema)
  .handler(async ({ data }): Promise<McpAuthorization> => {
    enforceRateLimit(consentLimiter, "mcpConsent")
    return describeAuthorization(data.search)
  })

export const approveMcpAuthorization = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(authorizationSchema.extend({ allowWrite: z.boolean() }))
  .handler(async ({ data, context }): Promise<McpConsentResult> => {
    const user = requireUser(context)
    enforceRateLimit(consentLimiter, "mcpConsent")
    return approveAuthorization(user, data)
  })

export const denyMcpAuthorization = createServerFn({ method: "POST" })
  .validator(authorizationSchema)
  .handler(async ({ data }): Promise<McpConsentResult> => {
    enforceRateLimit(consentLimiter, "mcpConsent")
    return denyAuthorization(data.search)
  })

export const listMcpConnections = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<McpConnection[]> => {
    const user = requireUser(context)
    return listConnectionsForUser(user.id)
  })

export const revokeMcpConnection = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().min(1).max(200) }))
  .handler(async ({ data, context }): Promise<void> => {
    const user = requireUser(context)
    await revokeConnectionForUser(user.id, data.id)
  })
