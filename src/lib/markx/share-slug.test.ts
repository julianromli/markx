import { describe, expect, it } from "vitest"

import {
  SHARE_SLUG_MAX,
  cleanShareSlugInput,
  isValidShareSlug,
  toShareSlug,
} from "./share-slug"

describe("isValidShareSlug", () => {
  it("accepts lowercase words joined by single hyphens", () => {
    expect(isValidShareSlug("ui-resources-2026")).toBe(true)
    expect(isValidShareSlug("abc")).toBe(true)
  })

  it("rejects slugs that are too short, too long, or malformed", () => {
    for (const slug of [
      "",
      "ab",
      "a".repeat(SHARE_SLUG_MAX + 1),
      "-abc",
      "abc-",
      "a--b",
      "ABC",
      "a b c",
      "a/asset/b",
      "caf\u00e9",
    ]) {
      expect(isValidShareSlug(slug), slug).toBe(false)
    }
  })
})

describe("cleanShareSlugInput", () => {
  it("turns free text into slug characters", () => {
    expect(cleanShareSlugInput("  Caf\u00e9 & Resto!! Jakarta")).toBe(
      "cafe-resto-jakarta"
    )
  })

  it("keeps a trailing hyphen so the next word can be typed", () => {
    expect(cleanShareSlugInput("my ")).toBe("my-")
    expect(toShareSlug("my ")).toBe("my")
  })

  it("never ends in a hyphen after the length cut", () => {
    const slug = toShareSlug("a".repeat(SHARE_SLUG_MAX - 1) + " b")
    expect(isValidShareSlug(slug)).toBe(true)
  })
})
