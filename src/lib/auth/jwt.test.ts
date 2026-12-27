// @vitest-environment node

import { SignJWT, exportJWK, generateKeyPair } from "jose"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const issuer = "https://auth.example"
const store = new Map<string, string>()
const env = {
  NEON_AUTH_BASE_URL: `${issuer}/neondb/auth`,
  NEON_AUTH_JWKS_URL: `${issuer}/jwks.json`,
  OAUTH_KV: {
    get: async (key: string) => JSON.parse(store.get(key) ?? "null"),
    put: async (key: string, value: string) => void store.set(key, value),
  } as unknown as KVNamespace,
}

async function createKey(kid: string) {
  const { publicKey, privateKey } = await generateKeyPair("EdDSA")
  const token = await new SignJWT({ email: "a@example.com" })
    .setProtectedHeader({ alg: "EdDSA", kid })
    .setSubject("user")
    .setIssuer(issuer)
    .setAudience(issuer)
    .setExpirationTime("15m")
    .sign(privateKey)
  return { token, jwk: { ...(await exportJWK(publicKey)), kid, alg: "EdDSA" } }
}

/** A fresh module stands for a new Worker isolate. */
async function verifyInNewIsolate(token: string) {
  vi.resetModules()
  const { verifyNeonJwt } = await import("@/lib/auth/jwt")
  return verifyNeonJwt(token, env)
}

const fetchJwks = vi.fn()

beforeEach(() => {
  store.clear()
  fetchJwks.mockReset()
  vi.stubGlobal("fetch", fetchJwks)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it("fetches the keys once and shares them with new isolates", async () => {
  const { token, jwk } = await createKey("one")
  fetchJwks.mockImplementation(async () => Response.json({ keys: [jwk] }))
  expect(await verifyInNewIsolate(token)).toMatchObject({ id: "user" })
  expect(await verifyInNewIsolate(token)).toMatchObject({ id: "user" })
  expect(fetchJwks).toHaveBeenCalledTimes(1)
})

it("picks up a rotated key and never stores keys for a forged token", async () => {
  const old = await createKey("old")
  const next = await createKey("next")
  fetchJwks.mockImplementation(async () => Response.json({ keys: [old.jwk] }))
  await verifyInNewIsolate(old.token)
  const stored = [...store.values()]

  vi.useFakeTimers({ now: Date.now() + 60_000, toFake: ["Date"] })
  expect(await verifyInNewIsolate(next.token)).toBeNull()
  expect([...store.values()]).toEqual(stored)

  fetchJwks.mockImplementation(async () => Response.json({ keys: [next.jwk] }))
  expect(await verifyInNewIsolate(next.token)).toMatchObject({ id: "user" })
  expect([...store.values()]).not.toEqual(stored)
})
