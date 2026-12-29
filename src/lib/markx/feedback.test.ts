import { describe, expect, it } from "vitest"

import {
  MAX_FEEDBACK_LENGTH,
  MAX_SCREENSHOT_BYTES,
  feedbackToFormData,
  parseFeedback,
  screenshotError,
} from "@/lib/markx/feedback"
import type { FeedbackInput } from "@/lib/markx/feedback"

const image = (bytes: number, type = "image/png") =>
  new File([new Uint8Array(bytes)], "shot", { type })

const parse = (input: Partial<FeedbackInput>) =>
  parseFeedback(feedbackToFormData({ type: "bug", message: "hi", ...input }))

describe("parseFeedback", () => {
  it("trims the message and leaves out what was not given", () => {
    expect(parse({ message: "  hi \n" })).toEqual({
      type: "bug",
      message: "hi",
      page: undefined,
      screenshot: undefined,
    })
  })

  it("keeps a route pattern but never a real address", () => {
    const page = (value: string) =>
      parseFeedback(
        feedbackToFormData({ type: "bug", message: "hi", page: value })
      ).page
    expect(page("/folder/$folderId")).toBe("/folder/$folderId")
    expect(page("/s/secret-token")).toBeUndefined()
  })

  it("keeps the screenshot", () => {
    expect(parse({ screenshot: image(5) }).screenshot?.size).toBe(5)
  })

  it.each<[string, Partial<FeedbackInput>]>([
    ["an unknown type", { type: "praise" as "bug" }],
    ["a blank message", { message: "   " }],
    ["a long message", { message: "a".repeat(MAX_FEEDBACK_LENGTH + 1) }],
    ["a large screenshot", { screenshot: image(MAX_SCREENSHOT_BYTES + 1) }],
    ["an SVG", { screenshot: image(5, "image/svg+xml") }],
  ])("rejects %s", (_, input) => {
    expect(() => parse(input)).toThrow()
  })
})

describe("screenshotError", () => {
  it("allows exactly 10 MB and explains why others are refused", () => {
    expect(screenshotError(image(MAX_SCREENSHOT_BYTES))).toBeNull()
    expect(screenshotError(image(MAX_SCREENSHOT_BYTES + 1))).toContain("10 MB")
    expect(screenshotError(image(5, "application/pdf"))).toContain("PNG")
  })
})
