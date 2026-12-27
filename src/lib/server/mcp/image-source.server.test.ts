import { afterEach, describe, expect, it, vi } from "vitest"

import {
  fetchBookmarkPreview,
  loadImageFromBase64,
  loadImageFromUrl,
} from "./image-source.server"

const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="

describe("image sources", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("reads type and size from the bytes, not the claimed type", () => {
    expect(
      loadImageFromBase64(`data:image/svg+xml;base64,${PNG_1X1}`)
    ).toMatchObject({ mime: "image/png", width: 1, height: 1 })
  })

  it("refuses SVG, which could run script on the app origin", () => {
    const svg = btoa(
      '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'
    )
    expect(() => loadImageFromBase64(svg)).toThrow(/Only PNG/)
  })

  const gif = (width: number, height: number) =>
    btoa(
      "GIF89a" +
        String.fromCharCode(width & 255, width >> 8, height & 255, height >> 8)
    )

  it("refuses images too thin to show", () => {
    expect(loadImageFromBase64(gif(500, 100))).toMatchObject({ width: 500 })
    expect(() => loadImageFromBase64(gif(5000, 1))).toThrow(/too long and thin/)
  })

  it("accepts a bookmark preview of any shape", async () => {
    const bytes = Uint8Array.from(atob(gif(5000, 1)), (c) => c.charCodeAt(0))
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(bytes))
    const preview = await fetchBookmarkPreview("https://example.com/og.gif")
    expect(preview.headers.get("content-type")).toBe("image/gif")
  })

  it("refuses non-images and broken base64", () => {
    expect(() => loadImageFromBase64(btoa("hello"))).toThrow(/not a readable/)
    expect(() => loadImageFromBase64("***")).toThrow(/base64/)
  })

  it("never fetches private addresses", async () => {
    await expect(
      loadImageFromUrl("http://169.254.169.254/latest/meta-data")
    ).rejects.toThrow("Could not download that URL.")
  })
})
