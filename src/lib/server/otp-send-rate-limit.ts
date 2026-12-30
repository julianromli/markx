import { sql } from "drizzle-orm"

import { withDb } from "@/lib/db/client"
import { codeRequests } from "@/lib/db/schema"
import { loggableError } from "@/lib/server/log-error"

/**
 * Limits on requests for a sign-in code, per email address and per network.
 * Each code costs one of the emails the account may send per day.
 *
 * Counted in Postgres, because it has to be exact and the same everywhere.
 * Sending a code wakes the database anyway. Cloudflare's rate limiting binding
 * was tried first, and let 17 requests in a row pass a limit of 2.
 *
 * Neon Auth can also be called directly, so this stops repeated clicks and
 * simple abuse, not a determined attacker.
 */
const MINUTE_S = 60
const HOUR_S = 60 * MINUTE_S
/** A network can be an office or a whole mobile provider. */
const NETWORK_LIMITS = [
  { max: 10, seconds: MINUTE_S },
  { max: 60, seconds: HOUR_S },
]
const EMAIL_LIMITS = [
  { max: 2, seconds: MINUTE_S },
  { max: 10, seconds: HOUR_S },
]

export function clientIpFromHeaders(headers: Headers): string {
  const connectingIp = headers.get("cf-connecting-ip")?.trim()
  if (connectingIp) return connectingIp

  const forwardedFor = headers.get("x-forwarded-for")?.split(",", 1)[0]?.trim()
  if (forwardedFor) return forwardedFor

  const realIp = headers.get("x-real-ip")?.trim()
  return realIp || "unknown-client"
}

/** An IPv6 customer gets a whole /64, so count that as one network. */
function networkOf(ip: string): string {
  if (!ip.includes(":") || ip.includes(".")) return ip
  const [start, end] = ip.toLowerCase().split("::") as [string, string?]
  const groups = start ? start.split(":") : []
  // "::" stands for as many zeros as are missing.
  if (end !== undefined) {
    const tail = end ? end.split(":") : []
    while (groups.length < 8 - tail.length) groups.push("0")
    groups.push(...tail)
  }
  return groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ""))
    .join(":")
}

function emailOf(body: string): string | null {
  try {
    const { email } = JSON.parse(body) as { email?: unknown }
    return typeof email === "string" ? email.trim().toLowerCase() : null
  } catch {
    return null
  }
}

async function hash(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text)
  )
  return Buffer.from(bytes).toString("base64url")
}

type Counter = { key: string; max: number; seconds: number }

/** Count a request, and return the seconds to wait if it is one too many. */
async function countRequest(counters: Counter[]): Promise<number> {
  const keys = counters.map(({ key }) => key)
  const seconds = counters.map((counter) => counter.seconds)
  const { rows } = await withDb(({ db }) =>
    db.execute<{ key: string; count: number; wait: number }>(sql`
      with cleanup as (
        delete from ${codeRequests}
        where ${codeRequests.expiresAt} < now()
          and ${codeRequests.key} <> all(${sql.param(keys)}::text[])
      )
      insert into ${codeRequests} (key, count, expires_at)
      select key, 1, now() + make_interval(secs => seconds)
      from unnest(${sql.param(keys)}::text[], ${sql.param(seconds)}::int[])
        as counter (key, seconds)
      -- Two requests at once then lock the rows in the same order.
      order by key
      on conflict (key) do update set
        count = case when ${codeRequests.expiresAt} < now() then 1
          else ${codeRequests.count} + 1 end,
        expires_at = case when ${codeRequests.expiresAt} < now()
          then excluded.expires_at else ${codeRequests.expiresAt} end
      returning key, count,
        ceil(extract(epoch from expires_at - now()))::int as wait`)
  )
  const limits = new Map(counters.map(({ key, max }) => [key, max]))
  return Math.max(
    0,
    ...rows
      .filter(({ key, count }) => count > (limits.get(key) ?? 0))
      .map(({ wait }) => Math.max(1, wait))
  )
}

/**
 * Returns a 429 Response when the client must wait, otherwise `null`.
 * Call before forwarding `email-otp/send-verification-otp` upstream.
 */
export async function checkOtpSendRateLimit(
  headers: Headers,
  body: string
): Promise<Response | null> {
  const network = networkOf(clientIpFromHeaders(headers))
  const email = emailOf(body)
  const counters = await Promise.all(
    [
      ...NETWORK_LIMITS.map((limit) => ({ ...limit, who: `ip:${network}` })),
      ...(email
        ? EMAIL_LIMITS.map((limit) => ({ ...limit, who: `email:${email}` }))
        : []),
    ].map(async ({ who, max, seconds }) => ({
      key: await hash(`${who}:${seconds}`),
      max,
      seconds,
    }))
  )

  let wait: number
  try {
    wait = await countRequest(counters)
  } catch (error) {
    // Must not keep people from signing in.
    console.warn(
      "[markx auth] could not count a code request",
      loggableError(error)
    )
    return null
  }
  if (wait === 0) return null
  const when =
    wait > MINUTE_S ? `${Math.ceil(wait / MINUTE_S)} minutes` : `${wait}s`
  return Response.json(
    {
      message: `Please wait ${when} before requesting another code.`,
      code: "TOO_MANY_REQUESTS",
    },
    { status: 429, headers: { "Retry-After": String(wait) } }
  )
}
