import { describe, expect, it } from "vitest"

import { MAX_FEEDBACK_LENGTH, feedbackSchema } from "@/lib/markx/feedback"

describe("feedbackSchema", () => {
  it("trims the message", () => {
    const parsed = feedbackSchema.parse({ type: "bug", message: "  hi \n" })
    expect(parsed.message).toBe("hi")
  })

  it.each([
    ["an unknown type", { type: "praise", message: "hi" }],
    ["a blank message", { type: "idea", message: "   " }],
    [
      "a message that is too long",
      { type: "idea", message: "a".repeat(MAX_FEEDBACK_LENGTH + 1) },
    ],
  ])("rejects %s", (_, input) => {
    expect(feedbackSchema.safeParse(input).success).toBe(false)
  })
})
