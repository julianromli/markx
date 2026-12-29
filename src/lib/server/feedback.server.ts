import { nanoid } from "nanoid"

import type { AuthUser } from "@/lib/auth/middleware"
import { withDb } from "@/lib/db/client"
import { feedback } from "@/lib/db/schema"
import { SCREENSHOT_EXTENSIONS } from "@/lib/markx/feedback"
import type { FeedbackInput } from "@/lib/markx/feedback"

export async function saveFeedbackForUser(
  user: Pick<AuthUser, "id" | "email">,
  input: FeedbackInput,
  userAgent: string | undefined
): Promise<void> {
  const { env } = await import("cloudflare:workers")
  const id = nanoid()
  const { screenshot } = input
  const screenshotKey = screenshot
    ? `feedback/${id}.${SCREENSHOT_EXTENSIONS[screenshot.type as keyof typeof SCREENSHOT_EXTENSIONS]}`
    : null

  if (screenshot && screenshotKey) {
    await env.MARKX_BUCKET.put(screenshotKey, screenshot, {
      httpMetadata: { contentType: screenshot.type },
    })
  }
  try {
    await withDb(({ db }) =>
      db.insert(feedback).values({
        id,
        userId: user.id,
        email: user.email,
        type: input.type,
        message: input.message,
        screenshotKey,
        page: input.page,
        userAgent: userAgent?.slice(0, 500),
      })
    )
  } catch (error) {
    // Without a row, nothing would ever point to the screenshot.
    if (screenshotKey) {
      await env.MARKX_BUCKET.delete(screenshotKey).catch(() => undefined)
    }
    throw error
  }
}
