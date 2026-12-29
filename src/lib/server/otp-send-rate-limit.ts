/**
 * Limits on requests for a sign-in code, per email address and per network.
 *
 * Each code costs one of the emails the account may send per day. Cloudflare
 * counts per location and only roughly, and Neon Auth can also be called
 * directly, so this stops repeated clicks and simple abuse, not a determined
 * attacker.
 */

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
    const tail = end ? end.split(":").length : 0
    while (groups.length < 8 - tail) groups.push("0")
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

type OtpLimiters = Partial<
  Record<"OTP_EMAIL_LIMITER" | "OTP_NETWORK_LIMITER", RateLimit>
>

/** An unavailable limiter must not keep people from signing in. */
async function isOver(
  limiter: RateLimit | undefined,
  key: string
): Promise<boolean> {
  if (!limiter) return false
  try {
    return !(await limiter.limit({ key })).success
  } catch (error) {
    console.warn("[markx auth] could not check the code limit", error)
    return false
  }
}

/**
 * Returns a 429 Response when the client must wait, otherwise `null`.
 * Call before forwarding `email-otp/send-verification-otp` upstream.
 *
 * The network comes first, so that one network cannot use up the limit of
 * somebody else's address.
 */
export async function checkOtpSendRateLimit(
  headers: Headers,
  body: string,
  env: OtpLimiters
): Promise<Response | null> {
  const email = emailOf(body)
  if (
    !(await isOver(
      env.OTP_NETWORK_LIMITER,
      networkOf(clientIpFromHeaders(headers))
    )) &&
    !(email && (await isOver(env.OTP_EMAIL_LIMITER, email)))
  ) {
    return null
  }
  return Response.json(
    {
      message: "Please wait a minute before requesting another code.",
      code: "TOO_MANY_REQUESTS",
    },
    { status: 429, headers: { "Retry-After": "60" } }
  )
}
