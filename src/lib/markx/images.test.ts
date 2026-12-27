import { describe, expect, it } from "vitest"

import { imageFileName, prepareImage, previewSize } from "./images"

describe("previewSize", () => {
  it("fits the long side and keeps the ratio", () => {
    expect(previewSize({ width: 2880, height: 1800 })).toEqual({
      width: 960,
      height: 600,
    })
    expect(previewSize({ width: 3000, height: 6000 })).toEqual({
      width: 480,
      height: 960,
    })
  })

  it("never upscales", () => {
    expect(previewSize({ width: 320, height: 200 })).toEqual({
      width: 320,
      height: 200,
    })
  })

  it("keeps a full-page screenshot readable instead of shrinking it to a sliver", () => {
    expect(previewSize({ width: 1440, height: 12000 })).toEqual({
      width: 480,
      height: 4000,
    })
  })

  it("caps the decoded area of extreme ratios", () => {
    const { width, height } = previewSize({ width: 600, height: 60000 })
    expect(width * height).toBeLessThan(4_100_000)
    expect(height / width).toBeCloseTo(100, 0)
  })
})

describe("imageFileName", () => {
  it("uses the original's own format", () => {
    expect(imageFileName("a", "image/png")).toBe("markx-a.png")
    expect(imageFileName("a", "image/jpeg")).toBe("markx-a.jpg")
    expect(imageFileName("a", "image/svg+xml")).toBe("markx-a.svg")
  })
})

describe("prepareImage", () => {
  it("rejects files that are not images or are too large", async () => {
    expect(
      await prepareImage(new File(["x"], "a.txt", { type: "text/plain" }))
    ).toBeNull()
    const huge = new File([""], "a.png", { type: "image/png" })
    Object.defineProperty(huge, "size", { value: 21 * 1024 * 1024 })
    expect(await prepareImage(huge)).toBeNull()
  })
})
