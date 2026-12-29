import { z } from "zod"

export const FEEDBACK_TYPES = ["bug", "idea", "question"] as const
export type FeedbackType = (typeof FEEDBACK_TYPES)[number]

export const MAX_FEEDBACK_LENGTH = 2000
export const MAX_SCREENSHOT_BYTES = 10 * 1024 * 1024

/** Accepted screenshots and their file extension. No SVG: it can run scripts. */
export const SCREENSHOT_EXTENSIONS = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
} as const
type ScreenshotMime = keyof typeof SCREENSHOT_EXTENSIONS
export const SCREENSHOT_MIMES = Object.keys(
  SCREENSHOT_EXTENSIONS
) as ScreenshotMime[]

const SCREENSHOT_TYPE_ERROR = "Use a PNG, JPEG, WebP, or GIF image."
const SCREENSHOT_SIZE_ERROR = "The image must be 10 MB or smaller."

const screenshotSchema = z
  .file()
  .min(1, SCREENSHOT_TYPE_ERROR)
  .max(MAX_SCREENSHOT_BYTES, SCREENSHOT_SIZE_ERROR)
  .mime(SCREENSHOT_MIMES, SCREENSHOT_TYPE_ERROR)

/** Why a file cannot be attached, or null when it can. */
export function screenshotError(file: File): string | null {
  const result = screenshotSchema.safeParse(file)
  return result.success ? null : result.error.issues[0].message
}

const feedbackSchema = z.object({
  type: z.enum(FEEDBACK_TYPES),
  message: z.string().trim().min(1).max(MAX_FEEDBACK_LENGTH),
  // Route pattern of a page that has the form. Anything else is left out: a
  // real address can hold a share token.
  page: z.enum(["/", "/folder/$folderId"]).optional().catch(undefined),
  screenshot: screenshotSchema.optional(),
})
export type FeedbackInput = z.infer<typeof feedbackSchema>

/** Feedback travels as `FormData`, so the screenshot is sent as it is. */
export function feedbackToFormData(
  input: Omit<FeedbackInput, "page"> & { page?: string }
): FormData {
  const data = new FormData()
  data.set("type", input.type)
  data.set("message", input.message)
  if (input.page) data.set("page", input.page)
  if (input.screenshot) data.set("screenshot", input.screenshot)
  return data
}

export function parseFeedback(data: FormData): FeedbackInput {
  return feedbackSchema.parse({
    type: data.get("type"),
    message: data.get("message"),
    page: data.get("page") ?? undefined,
    screenshot: data.get("screenshot") ?? undefined,
  })
}
