import { createServerFn } from "@tanstack/react-start"
import { getRequestHeader } from "@tanstack/react-start/server"

import { authMiddleware, requireUser } from "@/lib/auth/middleware"
import { parseFeedback } from "@/lib/markx/feedback"
import { saveFeedbackForUser } from "@/lib/server/feedback.server"
import { createFixedWindowRateLimiter } from "@/lib/server/guest-guards"
import { enforceRateLimit } from "@/lib/server/guest-rate-limit"

const feedbackLimiter = createFixedWindowRateLimiter({
  limit: 5,
  windowMs: 10 * 60_000,
})

/** Save feedback from a signed-in user. */
export const sendFeedback = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: FormData) => parseFeedback(data))
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const user = requireUser(context)
    enforceRateLimit(feedbackLimiter, "feedback")
    await saveFeedbackForUser(user, data, getRequestHeader("user-agent"))
    return { ok: true }
  })
