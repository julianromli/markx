import {
  AuthorizationError,
  CimdFetchError,
  authorizationErrorRedirect,
} from "@cloudflare/workers-oauth-provider"
import { getRequest } from "@tanstack/react-start/server"

import {
  MCP_AUTHORIZE_PATH,
  MCP_SCOPE_READ,
  MCP_SCOPE_WRITE,
  mcpEndpoints,
} from "@/lib/mcp-paths"
import { getMcpOAuth } from "@/lib/server/mcp/oauth.server"
import type { McpGrantProps } from "@/lib/server/mcp/oauth.server"

export type McpAuthorization =
  | {
      ok: true
      clientName: string
      /** Verified domain; absent for self-registered clients. */
      clientDomain?: string
      redirectHost: string
      redirectIsLocal: boolean
      requestsWrite: boolean
    }
  | McpConsentFailure

export type McpConsentFailure = {
  ok: false
  message: string
  /** Sends the error back to the client, when that is safe. */
  redirectTo?: string
}

export type McpConsentResult =
  { ok: true; redirectTo: string } | McpConsentFailure

export type McpConnection = {
  id: string
  clientName: string
  clientDomain?: string
  canWrite: boolean
  connectedAt: string
}

type GrantMetadata = { clientName?: string; clientDomain?: string }

/** Re-validates client, redirect URI, PKCE, and resource on every call. */
async function parseAuthorization(search: string) {
  const { url } = getRequest()
  const oauth = await getMcpOAuth(url)
  const request = await oauth.parseAuthRequest(
    new Request(`${mcpEndpoints(url).appOrigin}${MCP_AUTHORIZE_PATH}${search}`)
  )
  return { oauth, request }
}

function consentFailure(error: unknown): McpConsentFailure {
  if (error instanceof AuthorizationError) {
    // The library sets `redirectTo` only after it validated the client and
    // its exact redirect URI.
    // Its description is about PKCE and such, for the app's developer.
    console.warn("[markx mcp] refused to connect", error.description)
    return {
      ok: false,
      message:
        "This app asked to connect in a way markx doesn't accept. Start again from the app.",
      redirectTo: error.redirectTo,
    }
  }
  if (error instanceof CimdFetchError) {
    return {
      ok: false,
      message:
        "markx couldn't verify this app. Try again later, or contact the app's maker.",
    }
  }
  throw error
}

/** Everything the consent page must show about the client. */
export async function describeAuthorization(
  search: string
): Promise<McpAuthorization> {
  try {
    const { oauth, request } = await parseAuthorization(search)
    const details = await oauth.describeConsent(request)
    const readOnly =
      details.scope.includes(MCP_SCOPE_READ) &&
      !details.scope.includes(MCP_SCOPE_WRITE)
    return {
      ok: true,
      clientName: details.clientName,
      clientDomain: details.clientDomain,
      redirectHost: details.redirectHost,
      redirectIsLocal: details.redirectIsLoopback,
      requestsWrite: !readOnly,
    }
  } catch (error) {
    return consentFailure(error)
  }
}

export async function approveAuthorization(
  user: { id: string; email: string },
  input: { search: string; allowWrite: boolean }
): Promise<McpConsentResult> {
  try {
    const { oauth, request } = await parseAuthorization(input.search)
    const { clientName, clientDomain } = await oauth.describeConsent(request)
    const metadata: GrantMetadata = { clientName, clientDomain }
    const props: McpGrantProps = { userId: user.id, email: user.email }
    const { redirectTo } = await oauth.completeAuthorization({
      request,
      userId: user.id,
      // The user's choice on the page, not what the client asked for.
      scope: input.allowWrite
        ? [MCP_SCOPE_READ, MCP_SCOPE_WRITE]
        : [MCP_SCOPE_READ],
      metadata,
      props,
    })
    return { ok: true, redirectTo }
  } catch (error) {
    return consentFailure(error)
  }
}

export async function denyAuthorization(
  search: string
): Promise<McpConsentResult> {
  try {
    const { request } = await parseAuthorization(search)
    return {
      ok: true,
      redirectTo: authorizationErrorRedirect(request, "access_denied"),
    }
  } catch (error) {
    return consentFailure(error)
  }
}

export async function listConnectionsForUser(
  userId: string
): Promise<McpConnection[]> {
  const oauth = await getMcpOAuth(getRequest().url)
  const connections: McpConnection[] = []
  let cursor: string | undefined
  do {
    const page = await oauth.listUserGrants(userId, { cursor })
    for (const grant of page.items) {
      const metadata = grant.metadata as GrantMetadata | null
      connections.push({
        id: grant.id,
        clientName: metadata?.clientName ?? grant.clientId,
        clientDomain: metadata?.clientDomain,
        canWrite: grant.scope.includes(MCP_SCOPE_WRITE),
        connectedAt: new Date(grant.createdAt * 1000).toISOString(),
      })
    }
    cursor = page.cursor
  } while (cursor)
  return connections.sort((a, b) => b.connectedAt.localeCompare(a.connectedAt))
}

export async function revokeConnectionForUser(
  userId: string,
  grantId: string
): Promise<void> {
  const oauth = await getMcpOAuth(getRequest().url)
  await oauth.revokeGrant(grantId, userId)
}
