import { and, eq, isNotNull } from "drizzle-orm"
import { nanoid } from "nanoid"

import type { AuthUser } from "@/lib/auth/middleware"
import { withDb } from "@/lib/db/client"
import { feedback } from "@/lib/db/schema"
import { SCREENSHOT_EXTENSIONS } from "@/lib/markx/feedback"
import type { FeedbackInput } from "@/lib/markx/feedback"
import {
  deleteScreenshot,
  putScreenshot,
} from "@/lib/server/feedback-storage.server"
import { loggableError } from "@/lib/server/log-error"

export async function saveFeedbackForUser(
  user: Pick<AuthUser, "id" | "email">,
  input: FeedbackInput,
  userAgent: string | undefined
): Promise<void> {
  const id = nanoid()
  const { screenshot } = input
  const screenshotKey = screenshot
    ? `${id}.${SCREENSHOT_EXTENSIONS[screenshot.type as keyof typeof SCREENSHOT_EXTENSIONS]}`
    : null

  if (screenshot && screenshotKey) {
    await putScreenshot(screenshotKey, screenshot)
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
      await deleteScreenshot(screenshotKey).catch(() => undefined)
    }
    throw error
  }
}

/**
 * Delete screenshots of solved feedback that are still there. Only on Sundays,
 * when `cleanupExpiredAssetsIfDue` wakes the database anyway.
 */
export async function cleanupSolvedScreenshotsIfDue(now: Date): Promise<void> {
  if (now.getUTCDay() !== 0) return
  await withDb(async ({ db }) => {
    const solved = await db
      .select({ id: feedback.id, key: feedback.screenshotKey })
      .from(feedback)
      .where(
        and(eq(feedback.status, "solved"), isNotNull(feedback.screenshotKey))
      )
      .limit(200)
    for (const { id, key } of solved) {
      if (!key) continue
      try {
        await deleteScreenshot(key)
        await db
          .update(feedback)
          .set({ screenshotKey: null })
          .where(eq(feedback.id, id))
      } catch (error) {
        // The key stays, so the next run tries again.
        console.error(
          `[feedback] could not delete screenshot ${key}`,
          loggableError(error)
        )
      }
    }
  })
}
