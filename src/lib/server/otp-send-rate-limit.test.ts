import { describe, expect, it } from "vitest"

import {
  checkOtpSendRateLimit,
  clientIpFromHeaders,
} from "./otp-send-rate-limit"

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

/** Counts like Cloudflare's binding, without the passing of time. */
function limiter(limit: number) {
  const counts = new Map<string, number>()
  return {
    counts,
    limit: ({ key }: { key: string }) => {
      const count = counts.get(key) ?? 0
      if (count < limit) counts.set(key, count + 1)
      return Promise.resolve({ success: count < limit })
    },
  }
}

describe("checkOtpSendRateLimit", () => {
  const setup = () => {
    const env = {
      OTP_EMAIL_LIMITER: limiter(2),
      OTP_NETWORK_LIMITER: limiter(5),
    }
    const ask = async (ip: string, email: string) =>
      (
        await checkOtpSendRateLimit(
          new Headers({ "cf-connecting-ip": ip }),
          JSON.stringify({ email, type: "sign-in" }),
          env
        )
      )?.status ?? 200
    return { env, ask }
  }

  it("lets people behind one IP address sign in together", async () => {
    const { ask } = setup()
    for (const name of ["a", "b", "c", "d", "e"]) {
      expect(await ask("203.0.113.1", `${name}@example.com`)).toBe(200)
    }
    expect(await ask("203.0.113.1", "f@example.com")).toBe(429)
    expect(await ask("203.0.113.2", "f@example.com")).toBe(200)
  })

  it("limits one address from any network, however it is written", async () => {
    const { ask } = setup()
    expect(await ask("203.0.113.1", "a@example.com")).toBe(200)
    expect(await ask("203.0.113.2", " A@Example.com ")).toBe(200)
    expect(await ask("203.0.113.3", "a@example.com")).toBe(429)
  })

  it("counts an IPv6 /64 as one network", async () => {
    const { ask, env } = setup()
    await ask("2001:db8:0:7::1", "a@example.com")
    await ask("2001:0db8:0000:0007:aaaa:bbbb:cccc:dddd", "b@example.com")
    await ask("2001:db8::1", "c@example.com")
    expect([...env.OTP_NETWORK_LIMITER.counts]).toEqual([
      ["2001:db8:0:7", 2],
      ["2001:db8:0:0", 1],
    ])
  })

  it("still sends a code when the limiter is missing or fails", async () => {
    const failing = { limit: () => Promise.reject(new Error("unavailable")) }
    for (const env of [{}, { OTP_NETWORK_LIMITER: failing }]) {
      expect(
        await checkOtpSendRateLimit(new Headers(), "not json", env)
      ).toBeNull()
    }
  })
})
