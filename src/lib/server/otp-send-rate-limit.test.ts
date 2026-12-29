import { PgDialect } from "drizzle-orm/pg-core"
import { beforeEach, describe, expect, it, vi } from "vitest"

import {
  checkOtpSendRateLimit,
  clientIpFromHeaders,
} from "./otp-send-rate-limit"

const db = vi.hoisted(() => ({ execute: vi.fn() }))
vi.mock("@/lib/db/client", () => ({
  withDb: (run: (connection: unknown) => unknown) => run({ db }),
}))

describe("clientIpFromHeaders", () => {
  it("prefers cf-connecting-ip, then x-forwarded-for, then x-real-ip", () => {
    expect(
      clientIpFromHeaders(
        new Headers({
          "cf-connecting-ip": "1.2.3.4",
          "x-forwarded-for": "9.9.9.9",
          "x-real-ip": "8.8.8.8",
        })
      )
    ).toBe("1.2.3.4")

    expect(
      clientIpFromHeaders(
        new Headers({
          "x-forwarded-for": "9.9.9.9, 1.1.1.1",
          "x-real-ip": "8.8.8.8",
        })
      )
    ).toBe("9.9.9.9")

    expect(clientIpFromHeaders(new Headers({ "x-real-ip": "8.8.8.8" }))).toBe(
      "8.8.8.8"
    )
    expect(clientIpFromHeaders(new Headers())).toBe("unknown-client")
  })
})

describe("checkOtpSendRateLimit", () => {
  /** The keys a request is counted under. */
  async function keysFor(ip: string, body: string): Promise<string[]> {
    await checkOtpSendRateLimit(new Headers({ "cf-connecting-ip": ip }), body)
    const query = new PgDialect().sqlToQuery(db.execute.mock.lastCall?.[0])
    return query.params[0] as string[]
  }
  const askFor = (email: string) => JSON.stringify({ email, type: "sign-in" })

  beforeEach(() => {
    db.execute.mockReset().mockResolvedValue({ rows: [] })
  })

  it("counts an address the same from any network, however it is written", async () => {
    const first = await keysFor("203.0.113.1", askFor("a@example.com"))
    const second = await keysFor("203.0.113.2", askFor(" A@Example.com "))
    expect(first).toHaveLength(4)
    expect(second.slice(2)).toEqual(first.slice(2))
    expect(second.slice(0, 2)).not.toEqual(first.slice(0, 2))
    expect(JSON.stringify(first)).not.toMatch(/example|203/)
  })

  it("counts an IPv6 /64 as one network", async () => {
    const one = await keysFor("2001:db8:0:7::1", "")
    expect(await keysFor("2001:0db8:0000:0007:a:b:c:d", "")).toEqual(one)
    expect(await keysFor("2001:db8::7:0:0:0:1", "")).toEqual(one)
    expect(await keysFor("2001:db8::8:0:0:0:1", "")).not.toEqual(one)
    expect(await keysFor("2001:db8::1", "")).not.toEqual(one)
  })

  it("says how long to wait", async () => {
    db.execute.mockImplementation(async (query) => {
      const keys = new PgDialect().sqlToQuery(query).params[0] as string[]
      return { rows: keys.map((key) => ({ key, count: 9, wait: 1800 })) }
    })
    const response = await checkOtpSendRateLimit(
      new Headers(),
      askFor("a@example.com")
    )
    expect(response?.status).toBe(429)
    expect(response?.headers.get("Retry-After")).toBe("1800")
    expect(await response?.json()).toMatchObject({
      message: "Please wait 30 minutes before requesting another code.",
    })
  })

  it("still sends a code when the count fails", async () => {
    db.execute.mockRejectedValue(new Error("unavailable"))
    expect(await checkOtpSendRateLimit(new Headers(), "not json")).toBeNull()
  })
})
