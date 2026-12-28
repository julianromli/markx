import { beforeEach, describe, expect, it, vi } from "vitest"

import { getShareMeta, serveShareCover } from "@/lib/server/share-cover.server"
import { shareCoverHtml } from "@/lib/server/share-cover-html"
import type { ShareCoverSource } from "@/lib/server/shared-board.server"

const { loadShareCoverSource, findOwnerImageKeys } = vi.hoisted(() => ({
  loadShareCoverSource: vi.fn(),
  findOwnerImageKeys: vi.fn(),
}))
vi.mock("@/lib/server/shared-board.server", () => ({
  loadShareCoverSource,
  findOwnerImageKeys,
}))

const source = (pictures: number, coverStyle = "board"): ShareCoverSource => ({
  boardId: "b1",
  ownerUserId: "u1",
  title: "Refs",
  coverStyle,
  slice: {
    folders: [{ id: "f", name: "Refs", x: 0, y: 0, z: 1 }],
    bookmarks: [],
    notes: [],
    images: Array.from({ length: pictures }, (_, i) => ({
      id: `i${i}`,
      folderId: "f",
      imageId: `a${i}`,
      mime: "image/png",
      naturalWidth: 4,
      naturalHeight: 3,
      x: i,
      y: 0,
      z: 1,
    })),
    hasOnboarded: true,
    zCounter: 1,
  },
})

type StoredObject = {
  body: Uint8Array<ArrayBuffer>
  type?: string
  version?: string
}

const objects = new Map<string, StoredObject>()
const quickAction = vi.fn()
const env = {
  BROWSER: { quickAction },
  MARKX_BUCKET: {
    get: (key: string) => {
      const object = objects.get(key)
      if (!object) return Promise.resolve(null)
      const response = new Response(object.body)
      return Promise.resolve({
        body: response.body,
        size: object.body.byteLength,
        arrayBuffer: () => response.arrayBuffer(),
        httpMetadata: { contentType: object.type },
        customMetadata: { version: object.version },
      })
    },
    put: (
      key: string,
      body: ArrayBuffer,
      options: { customMetadata: { version: string } }
    ) => {
      objects.set(key, {
        body: new Uint8Array(body),
        version: options.customMetadata.version,
      })
      return Promise.resolve()
    },
  },
} as unknown as Env

const waitUntil = vi.fn()
const request = (query = "") =>
  serveShareCover(new Request(`https://markx.test/s/tok/og${query}`), env, {
    waitUntil,
  })

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, "warn").mockImplementation(() => {})
  objects.clear()
  for (let i = 0; i < 8; i++) {
    objects.set(`key${i}`, { body: new Uint8Array([i]), type: "image/png" })
  }
  findOwnerImageKeys.mockImplementation((_owner, ids: string[]) =>
    Promise.resolve(new Map(ids.map((id) => [id, id.replace("a", "key")])))
  )
  quickAction.mockImplementation(() =>
    Promise.resolve(new Response("jpeg", { status: 200 }))
  )
})

describe("serveShareCover", () => {
  it("leaves the board page and its images to other handlers", async () => {
    for (const path of ["/s/tok", "/s/tok/asset/og", "/og.png"]) {
      const other = new Request(`https://markx.test${path}`)
      expect(await serveShareCover(other, env, { waitUntil })).toBeNull()
    }
  })

  it("draws a cover once, and again only when the board changes", async () => {
    loadShareCoverSource.mockResolvedValue(source(6))
    const first = await request()
    expect(first?.headers.get("Content-Type")).toBe("image/jpeg")
    expect(await first?.text()).toBe("jpeg")
    expect(await (await request())?.text()).toBe("jpeg")
    expect(quickAction).toHaveBeenCalledTimes(1)

    loadShareCoverSource.mockResolvedValue({ ...source(6), title: "Renamed" })
    await request()
    expect(quickAction).toHaveBeenCalledTimes(2)
  })

  it("sends crawlers to the default image when there is no cover", async () => {
    const expectDefault = async () => {
      const response = await request()
      expect(response?.status).toBe(302)
      expect(response?.headers.get("Location")).toMatch(/^\/og\.png/)
      expect(response?.headers.get("Cache-Control")).toBe("no-store")
    }
    // Link turned off or unknown.
    loadShareCoverSource.mockResolvedValue(null)
    await expectDefault()
    // No pictures.
    loadShareCoverSource.mockResolvedValue(source(0))
    await expectDefault()
    // The browser is over its limit.
    loadShareCoverSource.mockResolvedValue(source(6))
    quickAction.mockResolvedValue(new Response("slow down", { status: 429 }))
    await expectDefault()
    expect(objects.has("share-covers/b1/board.jpg")).toBe(false)
  })

  it("tells the dialog about a failure instead of redirecting", async () => {
    loadShareCoverSource.mockResolvedValue(source(6))
    quickAction.mockRejectedValue(new Error("no browser"))
    expect((await request("?style=folder"))?.status).toBe(503)
  })

  it("draws no style the board has too few pictures for", async () => {
    loadShareCoverSource.mockResolvedValue(source(2))
    expect((await request("?style=board"))?.status).toBe(404)
    expect((await request("?style=nonsense"))?.status).toBe(404)
    expect(quickAction).not.toHaveBeenCalled()
  })
})

describe("getShareMeta", () => {
  it("gives a new image address when the owner picks another style", async () => {
    loadShareCoverSource.mockResolvedValue(source(6, "board"))
    const board = await getShareMeta("tok", "https://markx.test")
    loadShareCoverSource.mockResolvedValue(source(6, "folder"))
    const folder = await getShareMeta("tok", "https://markx.test")
    expect(board).toMatchObject({
      title: "Refs",
      description: "6 images on a markx board.",
      url: "https://markx.test/s/tok",
    })
    expect(board?.imageUrl).toMatch(/^https:\/\/markx\.test\/s\/tok\/og\?v=/)
    expect(folder?.imageUrl).not.toBe(board?.imageUrl)
  })

  it("has no image without pictures, and nothing for a dead link", async () => {
    loadShareCoverSource.mockResolvedValue(source(0))
    const empty = await getShareMeta("tok", "https://markx.test")
    expect(empty).toMatchObject({ title: "Refs", imageUrl: null })
    loadShareCoverSource.mockResolvedValue(null)
    expect(await getShareMeta("tok", "https://markx.test")).toBeNull()
  })
})

describe("shareCoverHtml", () => {
  it("escapes the title", () => {
    const html = shareCoverHtml({
      style: "folder",
      title: `<img src=x onerror="alert(1)">`,
      summary: "",
      pictures: [{ dataUrl: "data:,", ratio: 1, focus: "corner" }],
    })
    expect(html).not.toContain("<img src=x")
    expect(html).toContain("&lt;img src=x")
  })
})
