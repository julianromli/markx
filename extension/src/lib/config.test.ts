import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  CONSENT_KEY,
  getSession,
  grantDataConsent,
  hasDataConsent,
  setSession,
} from "./config"

describe("data consent", () => {
  let stored: Record<string, unknown>

  beforeEach(() => {
    stored = {}
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: async (key: string) => ({ [key]: stored[key] }),
          set: async (items: Record<string, unknown>) => {
            Object.assign(stored, items)
          },
        },
      },
    })
  })

  afterEach(() => vi.unstubAllGlobals())

  it("is not given until the user agrees", async () => {
    expect(await hasDataConsent()).toBe(false)
    await grantDataConsent()
    expect(await hasDataConsent()).toBe(true)
  })

  it("does not accept consent to another version of the notice", async () => {
    stored[CONSENT_KEY] = 0
    expect(await hasDataConsent()).toBe(false)
  })
})

it("keeps the session in memory, never on disk", async () => {
  const memory: Record<string, unknown> = {}
  const writeToDisk = vi.fn()
  vi.stubGlobal("chrome", {
    storage: {
      local: { set: writeToDisk },
      session: {
        get: async (key: string) => ({ [key]: memory[key] }),
        set: async (items: Record<string, unknown>) => {
          Object.assign(memory, items)
        },
      },
    },
  })
  const session = { token: "a.b.c", user: { id: "u", email: "u@example.com" } }
  await setSession(session)
  expect(await getSession()).toEqual(session)
  expect(writeToDisk).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})
