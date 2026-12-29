import { z } from "zod"

export const FEEDBACK_TYPES = ["bug", "idea", "question"] as const
export type FeedbackType = (typeof FEEDBACK_TYPES)[number]

export const MAX_FEEDBACK_LENGTH = 2000

export const feedbackSchema = z.object({
  type: z.enum(FEEDBACK_TYPES),
  message: z.string().trim().min(1).max(MAX_FEEDBACK_LENGTH),
  /**
   * Route pattern, such as `/folder/$folderId`. Never the real address, which
   * can hold a share token.
   */
  page: z.string().max(100).optional(),
})
export type FeedbackInput = z.infer<typeof feedbackSchema>
