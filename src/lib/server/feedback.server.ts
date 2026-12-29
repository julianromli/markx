import { nanoid } from "nanoid"

import type { AuthUser } from "@/lib/auth/middleware"
import { withDb } from "@/lib/db/client"
import { feedback } from "@/lib/db/schema"
import type { FeedbackInput } from "@/lib/markx/feedback"

export async function saveFeedbackForUser(
  user: Pick<AuthUser, "id" | "email">,
  input: FeedbackInput,
  userAgent: string | undefined
): Promise<void> {
  await withDb(({ db }) =>
    db.insert(feedback).values({
      id: nanoid(),
      userId: user.id,
      email: user.email,
      type: input.type,
      message: input.message,
      page: input.page,
      userAgent: userAgent?.slice(0, 500),
    })
  )
}
