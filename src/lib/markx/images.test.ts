import { assetFileName } from "./asset-file-name"
import { afterEach, describe, expect, it, vi } from "vitest"

import {
  OWN_IMAGES,
  prepareImage,
  previewSize,
  resolveImageBlob,
  resolvePreview,
} from "./images"

const fetchSharedBoardImage = vi.hoisted(() => vi.fn())
vi.mock("@/lib/server/shared-board", () => ({ fetchSharedBoardImage }))

describe("resolveImageBlob", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("asks the board, not the caller's own storage, on a shared board", async () => {
    fetchSharedBoardImage.mockResolvedValueOnce(new Response("bytes"))
    const blob = await resolveImageBlob("a", { kind: "board", boardId: "b1" })
    expect(blob?.size).toBe(5)
    expect(fetchSharedBoardImage).toHaveBeenCalledWith({
      data: { boardId: "b1", imageId: "a" },
    })
  })

  it("reads through the link when opened with a share token", async () => {
    const fetchMock = vi.fn(async () => new Response("bytes"))
    vi.stubGlobal("fetch", fetchMock)
    await resolveImageBlob("a", { kind: "link", token: "t" })
    expect(fetchMock).toHaveBeenCalledWith("/s/t/asset/a")
  })

  it("is undefined when the image is not available", async () => {
    fetchSharedBoardImage.mockResolvedValueOnce(
      new Response("Not Found", { status: 404 })
    )
    const board = { kind: "board", boardId: "b1" } as const
    expect(await resolveImageBlob("a", board)).toBeUndefined()
    expect(await resolveImageBlob("a", OWN_IMAGES)).toBeUndefined()
  })
})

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

describe("resolvePreview", () => {
  it("falls back to the original when the preview request fails", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValueOnce("blob:original")
    fetchSharedBoardImage
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce(new Response("bytes"))
    const preview = await resolvePreview(["thumb-1", "orig-1"], {
      kind: "board",
      boardId: "b1",
    })
    expect(preview).toEqual({ assetId: "orig-1", url: "blob:original" })
  })
})

describe("assetFileName", () => {
  it("uses the original's own format", () => {
    expect(assetFileName("a", "image/png")).toBe("markx-a.png")
    expect(assetFileName("a", "image/jpeg")).toBe("markx-a.jpg")
    expect(assetFileName("a", "image/svg+xml")).toBe("markx-a.svg")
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
