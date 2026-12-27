import { createRemoteJWKSet, jwksCache, jwtVerify } from "jose"
import type { JWKSCacheInput } from "jose"
import type { VerifiedAuthUser } from "./types"

type JwtEnv = {
  NEON_AUTH_JWKS_URL: string
  NEON_AUTH_BASE_URL: string
  OAUTH_KV?: Pick<KVNamespace, "get" | "put">
}

type KeySet = {
  issuer: string
  getKey: ReturnType<typeof createRemoteJWKSet>
  /** `jose` updates this object in place whenever it fetches the keys. */
  cache: { uat?: number }
  /** `cache.uat` of the copy KV already has. */
  storedAt: number | undefined
}

/**
 * The JWKS endpoint reads its keys from the database, so every fetch wakes
 * the Neon compute. Keep them for a day: in the isolate, and in KV for new
 * isolates. A token signed with an unknown key still makes `jose` fetch the
 * current keys at once, so a rotation needs no wait. A key that was removed
 * stays trusted until the copy expires.
 */
const JWKS_MAX_AGE_S = 24 * 60 * 60
let keySet: KeySet | null = null

async function getKeySet(env: JwtEnv, issuer: string): Promise<KeySet> {
  if (keySet?.issuer === issuer) return keySet
  const stored = await env.OAUTH_KV?.get<{ uat: number }>(
    `markx:jwks:${issuer}`,
    "json"
  ).catch(() => null)
  const cache = stored ?? {}
  keySet = {
    issuer,
    getKey: createRemoteJWKSet(new URL(env.NEON_AUTH_JWKS_URL), {
      cacheMaxAge: JWKS_MAX_AGE_S * 1000,
      [jwksCache]: cache as JWKSCacheInput,
    }),
    cache,
    storedAt: stored?.uat,
  }
  return keySet
}

/** Only after a token verified, so forged tokens cannot cause KV writes. */
async function storeFetchedKeys(env: JwtEnv, keys: KeySet): Promise<void> {
  if (keys.cache.uat === undefined || keys.cache.uat === keys.storedAt) return
  const previous = keys.storedAt
  keys.storedAt = keys.cache.uat
  await env.OAUTH_KV?.put(
    `markx:jwks:${keys.issuer}`,
    JSON.stringify(keys.cache),
    { expirationTtl: JWKS_MAX_AGE_S }
  ).catch(() => {
    // Let a later request try again.
    keys.storedAt = previous
  })
}

/**
 * Verify a Neon Auth JWT (EdDSA / Ed25519) against the JWKS endpoint.
 *
 * Returns the user `sub` (Neon Auth user ID) and email, or `null` if the
 * token is missing, expired, or fails signature/issuer/audience
 * verification. The caller must treat `null` as unauthenticated.
 */
export async function verifyNeonJwt(
  token: string | null | undefined,
  env: JwtEnv
): Promise<VerifiedAuthUser | null> {
  if (!token) return null

  const issuer = new URL(env.NEON_AUTH_BASE_URL).origin
  const keys = await getKeySet(env, issuer)

  try {
    const { payload } = await jwtVerify(token, keys.getKey, {
      issuer,
      audience: issuer,
      algorithms: ["EdDSA"],
    })
    await storeFetchedKeys(env, keys)

    const id = payload.sub
    if (typeof id !== "string" || !id) return null
    const email = typeof payload.email === "string" ? payload.email : ""

    return {
      id,
      email,
      emailVerified: payload.emailVerified === true,
    }
  } catch {
    return null
  }
}

/**
 * Extract the Bearer token from an Authorization header.
 */
export function extractBearer(
  header: string | null | undefined
): string | null {
  if (!header) return null
  const match = /^Bearer\s+(.+)$/i.exec(header.trim())
  return match ? match[1] : null
}
