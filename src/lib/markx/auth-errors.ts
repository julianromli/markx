export type AuthFailure = {
  /** Shown to the user. Never the auth server's own message. */
  error: string
  /** The user has to wait before asking for another code. */
  isRateLimited?: boolean
}

const UNREACHABLE = "Couldn't reach markx. Check your connection and try again."

/** Status and message of what the auth client returns or throws. */
function readError(error: unknown): { status: number; message: string } {
  const { status, message } = (error ?? {}) as {
    status?: unknown
    message?: unknown
  }
  return {
    status: typeof status === "number" ? status : 0,
    message: typeof message === "string" ? message : "",
  }
}

export function sendCodeFailure(error: unknown): AuthFailure {
  const { status, message } = readError(error)
  if (import.meta.env.VITE_GUEST_MODE === "true") {
    return {
      error:
        "Sign-in is off on this copy of markx. CONTRIBUTING.md explains how to turn it on.",
    }
  }
  if (status === 0) return { error: UNREACHABLE }
  if (status === 429) {
    // `otp-send-rate-limit.ts` says how long. Only the time is taken from it.
    const wait = /\b(\d{1,4}) ?(s|minutes)\b/.exec(message)
    const time = wait
      ? `${wait[1]} ${wait[2] === "s" ? "seconds" : "minutes"}`
      : "a few minutes"
    return {
      error: `Please wait ${time} before requesting another code.`,
      isRateLimited: true,
    }
  }
  if (status === 400 || status === 422) {
    return {
      error: "We can't send a code to that email address. Check it for typos.",
    }
  }
  return { error: "Couldn't send the code. Please try again in a moment." }
}

export function verifyCodeFailure(error: unknown): AuthFailure {
  const { status, message } = readError(error)
  if (status === 0) return { error: UNREACHABLE }
  if (status === 429) {
    return { error: "Too many attempts. Wait a few minutes and try again." }
  }
  if (status === 403 || /too many attempts/i.test(message)) {
    return { error: "Too many wrong codes. Request a new one." }
  }
  if (/expired/i.test(message)) {
    return { error: "This code has expired. Request a new one." }
  }
  if (status < 500) {
    return {
      error: "That code isn't right. Check it, or request a new one.",
    }
  }
  return { error: "Couldn't check the code. Please try again in a moment." }
}
