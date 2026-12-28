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

describe("ensureStill", () => {
  it("reads several videos at once, but not all of them", async () => {
    const loading: string[] = []
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(function (
      this: HTMLMediaElement
    ) {
      if (this.src) loading.push(this.src)
    })
    const stills = Array.from({ length: 6 }, (_, i) =>
      ensureStill(video(`still${i}`))
    )
    await vi.waitFor(() => expect(loading).toHaveLength(4))
    expect(getMediaLinks).toHaveBeenCalledOnce()
    void stills
  })
})
