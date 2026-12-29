import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { BoardImage } from "./types"
import { ensureStill, resolveClip } from "./videos"

const { getMediaLinks, blobs, completeMedia } = vi.hoisted(() => ({
  getMediaLinks: vi.fn(({ data }: { data: { assetIds: string[] } }) =>
    Promise.resolve(
      data.assetIds.map((id) => (id.startsWith("gone") ? null : `/media/${id}`))
    )
  ),
  blobs: new Map<string, Blob>(),
  completeMedia: vi.fn(),
}))
vi.mock("@/lib/server/assets", () => ({ getMediaLinks }))
vi.mock("./storage", () => ({
  getImageBlob: (id: string) => Promise.resolve(blobs.get(id)),
  saveImageBlobs: vi.fn(),
}))
vi.mock("./store", () => ({
  store: {
    getSyncEngine: () => ({ enqueueAssets: () => Promise.resolve() }),
    actions: { completeMedia },
  },
}))

const OWN = { kind: "own" } as const
const video = (imageId: string, clipId?: string): BoardImage => ({
  id: `item-${imageId}`,
  folderId: null,
  imageId,
  clipId,
  mime: "video/mp4",
  naturalWidth: 1920,
  naturalHeight: 1080,
  x: 0,
  y: 0,
  z: 1,
})

beforeEach(() => {
  getMediaLinks.mockClear()
  vi.stubGlobal("URL", {
    ...URL,
    createObjectURL: () => "blob:local",
    revokeObjectURL: () => undefined,
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("resolveClip", () => {
  it("asks once for the links of all videos in view, and remembers them", async () => {
    const items = [video("a1", "a1-clip"), video("b1"), video("c1")]
    const found = await Promise.all(items.map((i) => resolveClip(i, OWN)))
    expect(found.map((source) => source?.src)).toEqual([
      "/media/a1-clip",
      "/media/b1",
      "/media/c1",
    ])
    expect(found[0]?.isClip).toBe(true)
    await resolveClip(items[0], OWN)
    expect(getMediaLinks).toHaveBeenCalledOnce()
  })

  it("plays the original while the clip is not uploaded, and asks again", async () => {
    const item = video("a2", "gone-clip")
    expect(await resolveClip(item, OWN)).toMatchObject({ src: "/media/a2" })
    await resolveClip(item, OWN)
    const asked = getMediaLinks.mock.calls.flatMap(([c]) => c.data.assetIds)
    expect(asked).toEqual(["gone-clip", "a2", "gone-clip"])
  })

  it("prefers the file on this device", async () => {
    blobs.set("a3", new Blob(["x"]))
    expect(await resolveClip(video("a3"), OWN)).toMatchObject({
      src: "blob:local",
    })
    expect(getMediaLinks).not.toHaveBeenCalled()
  })
})

describe("ensureStill for images", () => {
  const image = (imageId: string, side: number): BoardImage => ({
    ...video(imageId),
    mime: "image/png",
    naturalWidth: side,
    naturalHeight: side,
  })
  const decode = vi.fn(() => Promise.resolve({ close: () => undefined }))

  beforeEach(() => {
    decode.mockClear()
    completeMedia.mockClear()
    vi.stubGlobal("createImageBitmap", decode)
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null)
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
      (done, type) => done(new Blob(["light"], { type }))
    )
  })

  it("gives a large image a light copy, once", async () => {
    blobs.set("shot", new Blob(["x"], { type: "image/png" }))
    const item = image("shot", 3000)
    expect(await Promise.all([ensureStill(item), ensureStill(item)])).toEqual([
      true,
      true,
    ])
    expect(decode).toHaveBeenCalledExactlyOnceWith(
      expect.any(Blob),
      expect.objectContaining({ resizeWidth: 960 })
    )
    expect(completeMedia).toHaveBeenCalledExactlyOnceWith("item-shot", {
      thumbId: expect.any(String),
    })
  })

  it("leaves a light image as it is, without decoding it", async () => {
    blobs.set("icon", new Blob(["x"], { type: "image/png" }))
    expect(await ensureStill(image("icon", 64))).toBe(false)
    expect(decode).not.toHaveBeenCalled()
    expect(completeMedia).not.toHaveBeenCalled()
  })

  it("asks for no copy of an image that has one", async () => {
    const item = { ...image("done", 3000), thumbId: "light" }
    expect(await ensureStill(item)).toBe(false)
    expect(decode).not.toHaveBeenCalled()
  })
})

describe("ensureStill", () => {
  it("reads several videos at once, but not all of them", async () => {
    const loading: HTMLMediaElement[] = []
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(function (
      this: HTMLMediaElement
    ) {
      if (this.hasAttribute("src")) loading.push(this)
    })
    const items = Array.from({ length: 6 }, (_, i) => video(`still${i}`))
    const stills = Promise.all(items.map(ensureStill))
    await vi.waitFor(() => expect(loading).toHaveLength(4))
    expect(getMediaLinks).toHaveBeenCalledOnce()

    // One that ends, even badly, lets the next one start.
    for (let i = 0; i < items.length; i += 1) {
      await vi.waitFor(() => expect(loading.length).toBeGreaterThan(i))
      loading[i].dispatchEvent(new Event("error"))
    }
    expect(await stills).toEqual(items.map(() => false))
  })

  it("tries a few times, then says that there is none", async () => {
    let loads = 0
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(function (
      this: HTMLMediaElement
    ) {
      if (!this.hasAttribute("src")) return
      loads += 1
      setTimeout(() => this.dispatchEvent(new Event("error")))
    })
    const item = video("broken")
    expect(await Promise.all([ensureStill(item), ensureStill(item)])).toEqual([
      false,
      false,
    ])
    expect(loads).toBe(1)
    for (let i = 0; i < 4; i += 1) expect(await ensureStill(item)).toBe(false)
    expect(loads).toBe(3)
  })
})
