import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createEmptyState } from "@/lib/markx/seed"
import type { MarkxState } from "@/lib/markx/types"
import { handleMediaRequest } from "@/lib/server/media-route"
import { createMediaPath, createUploadPath } from "@/lib/server/media.server"
import type { Mutation } from "./board-store.server"
import { ToolError } from "./tool-error"
import {
  CannotCopyError,
  copyVideoFromUrl,
  sniffVideoType,
} from "./video-source.server"

/** 1280x720, 30 fps. */
const VIDEO = new Uint8Array(readFileSync("e2e/fixtures/clip.webm"))

const { kv, bucket } = vi.hoisted(() => ({
  kv: new Map<string, string>(),
  bucket: new Map<string, Uint8Array>(),
}))
vi.mock("cloudflare:workers", () => ({
  env: {
    OAUTH_KV: {
      get: (key: string) => Promise.resolve(kv.get(key) ?? null),
      put: (key: string, value: string) => Promise.resolve(kv.set(key, value)),
    },
    MARKX_BUCKET: {
      get: (
        key: string,
        { range }: { range: { offset: number; length: number } }
      ) => {
        const bytes = bucket.get(key)
        return Promise.resolve(
          bytes
            ? new Response(
                bytes.slice(range.offset, range.offset + range.length)
              )
            : null
        )
      },
    },
  },
}))

let state: MarkxState
let hasAccess: boolean
/** Ids with a row in `assets`, whether or not a board uses them yet. */
const reserved = new Set<string>()
const store = vi.fn(
  async (
    userId: string,
    input: { assetId: string; mime: string; body: ReadableStream }
  ) => {
    if (reserved.has(input.assetId)) return { ok: false }
    reserved.add(input.assetId)
    bucket.set(
      `users/${userId}/images/${input.assetId}`,
      new Uint8Array(await new Response(input.body).arrayBuffer())
    )
    return { ok: true }
  }
)
const storeImage = vi.fn(
  async (
    userId: string,
    { imageId, file }: { imageId: string; file: Blob; onlyNew?: boolean }
  ) => {
    if (reserved.has(imageId)) return { ok: false }
    reserved.add(imageId)
    bucket.set(
      `users/${userId}/images/${imageId}`,
      new Uint8Array(await file.arrayBuffer())
    )
    return { ok: true }
  }
)
vi.mock("@/lib/server/assets.server", () => ({
  uploadImageAssetForUser: (...args: Parameters<typeof storeImage>) =>
    storeImage(...args),
  streamVideoAssetForUser: (...args: Parameters<typeof store>) =>
    store(...args),
}))
vi.mock("@/lib/server/asset-helpers", () => ({
  assetKey: (userId: string, id: string) => `users/${userId}/images/${id}`,
}))
vi.mock("./board-store.server", () => ({
  loadBoard: () => {
    if (!hasAccess) throw new ToolError("No access.")
    return Promise.resolve({ state, ownerUserId: "owner" })
  },
  mutateBoard: (
    _target: unknown,
    mutate: (current: MarkxState) => Mutation<unknown>
  ) => {
    const mutation = mutate(state)
    state = mutation.state
    return Promise.resolve(mutation.result)
  },
}))

const claims = {
  kind: "video" as const,
  userId: "u1",
  folderId: null,
  assetId: "asset-id-1",
}

const put = (path: string, body: Uint8Array | string = VIDEO) =>
  handleMediaRequest(
    new Request(`https://markx.app${path}`, {
      method: "PUT",
      body: body as BodyInit,
      headers: { "content-length": String(body.length) },
    }),
    {} as Env
  ) as Promise<Response>

beforeEach(() => {
  state = createEmptyState()
  hasAccess = true
  reserved.clear()
  bucket.clear()
  store.mockClear()
  storeImage.mockClear()
  // The Workers runtime has this one; it only adds a length check.
  vi.stubGlobal(
    "FixedLengthStream",
    class extends TransformStream {
      constructor(_length: number) {
        super()
      }
    }
  )
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("video upload links", () => {
  it("put the uploaded file on the board with its real size", async () => {
    const path = await createUploadPath({ ...claims, title: "Demo" }, 60)
    const response = await put(path)
    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({
      item: {
        kind: "video",
        title: "Demo",
        mime: "video/webm",
        natural_width: 1280,
        natural_height: 720,
      },
    })
    expect(state.images[0].imageId).toBe("asset-id-1")
    // The file belongs to the board's owner and arrives unchanged.
    expect(bucket.get("users/owner/images/asset-id-1")).toEqual(VIDEO)
  })

  it("work once", async () => {
    const path = await createUploadPath(claims, 60)
    await put(path)
    const again = await put(path)
    expect(again.status).toBe(400)
    expect(await again.json()).toMatchObject({
      error: expect.stringContaining("already used"),
    })
    expect(state.images).toHaveLength(1)
  })

  it("take one of two uploads at the same moment, and keep its file", async () => {
    const path = await createUploadPath(claims, 60)
    // Still a WebM file, but not the same bytes.
    const other = new Uint8Array([...VIDEO, ...new Uint8Array(500)])
    const answers = await Promise.all([put(path, VIDEO), put(path, other)])
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 400])
    expect(state.images).toHaveLength(1)
    const kept = answers[0].status === 201 ? VIDEO : other
    expect(bucket.get("users/owner/images/asset-id-1")).toEqual(kept)
  })

  it("can be tried again after a file that is no video", async () => {
    const path = await createUploadPath(claims, 60)
    const refused = await put(path, "<html>".padEnd(100))
    expect(refused.status).toBe(400)
    expect(store).not.toHaveBeenCalled()
    expect((await put(path)).status).toBe(201)
  })

  it("refuse a file that only starts like a video", async () => {
    const path = await createUploadPath(claims, 60)
    const broken = VIDEO.slice(0, 200)
    expect((await put(path, broken)).status).toBe(400)
    expect(state.images).toEqual([])
  })

  it("expire, and end with the user's access to the board", async () => {
    const path = await createUploadPath(claims, 60)
    hasAccess = false
    expect((await put(path)).status).toBe(400)
    hasAccess = true
    vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ["Date"] })
    expect((await put(path)).status).toBe(404)
    expect(store).not.toHaveBeenCalled()
  })

  it("cannot be made from a link to watch a video, or used as one", async () => {
    const asset = { objectKey: "users/u2/images/a", mime: "video/mp4" }
    const watch = await createMediaPath(asset, 60)
    const token = watch.slice("/media/".length)
    expect((await put(`/media/upload/${token}`)).status).toBe(404)

    const upload = await createUploadPath(claims, 60)
    const response = await handleMediaRequest(
      new Request(
        `https://markx.app/media/${upload.slice("/media/upload/".length)}`
      ),
      {} as Env
    )
    expect(response?.status).toBe(404)
  })

  it("refuse a file over the limit before reading it", async () => {
    const path = await createUploadPath(claims, 60)
    const response = await handleMediaRequest(
      new Request(`https://markx.app${path}`, {
        method: "PUT",
        body: "x",
        headers: { "content-length": "96000000" },
      }),
      {} as Env
    )
    expect(response?.status).toBe(413)
  })
})

describe("image upload links", () => {
  const imageClaims = { ...claims, kind: "image" as const }
  /** 64x64. */
  const PNG = new Uint8Array(readFileSync("public/favicon-markx.png"))

  it("put the uploaded image on the board, once", async () => {
    const path = await createUploadPath({ ...imageClaims, x: 5, y: 6 }, 60)
    const response = await put(path, PNG)
    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({
      item: {
        kind: "image",
        mime: "image/png",
        natural_width: 64,
        natural_height: 64,
        x: 5,
        y: 6,
      },
    })
    expect(bucket.get("users/owner/images/asset-id-1")).toEqual(PNG)

    const again = await put(path, PNG)
    expect(again.status).toBe(400)
    expect(await again.json()).toMatchObject({
      error: expect.stringContaining("already used"),
    })
    expect(state.images).toHaveLength(1)
    expect(storeImage).toHaveBeenLastCalledWith(
      "owner",
      expect.objectContaining({ onlyNew: true })
    )
  })

  it("say so when the storage is full", async () => {
    const full = { ok: false, reason: "storage_full" }
    storeImage.mockResolvedValueOnce(full)
    store.mockResolvedValueOnce(full)
    const responses = [
      await put(await createUploadPath(imageClaims, 60), PNG),
      await put(await createUploadPath(claims, 60), VIDEO),
    ]
    for (const response of responses) {
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({
        error: expect.stringContaining("storage of this markx account is full"),
      })
    }
    expect(state.images).toHaveLength(0)
  })

  it("take images only, and stay usable after a wrong file", async () => {
    const path = await createUploadPath(imageClaims, 60)
    expect((await put(path, VIDEO)).status).toBe(400)
    expect((await put(path, "<svg></svg>")).status).toBe(400)
    expect(storeImage).not.toHaveBeenCalled()
    expect((await put(path, PNG)).status).toBe(201)

    const video = await createUploadPath(
      { ...claims, assetId: "asset-id-2" },
      60
    )
    expect((await put(video, PNG)).status).toBe(400)
  })

  it("accept what the web app accepts, and no more", async () => {
    const limit = 20 * 1024 * 1024
    const send = async (size: number) => {
      const file = new Uint8Array(size)
      file.set(PNG)
      return put(await createUploadPath(imageClaims, 60), file)
    }
    const refused = await send(limit + 1)
    expect(refused.status).toBe(413)
    expect(await refused.json()).toEqual({
      error: "The image is larger than 20 MB.",
    })
    expect((await send(limit)).status).toBe(201)
  })
})

describe("sniffVideoType", () => {
  const box = (text: string) =>
    new TextEncoder().encode(`\0\0\0\x20${text}`.padEnd(64, "\0"))

  it("knows videos by their bytes", () => {
    expect(sniffVideoType(VIDEO)).toBe("video/webm")
    expect(sniffVideoType(box("ftypisom"))).toBe("video/mp4")
    expect(sniffVideoType(box("ftypqt  "))).toBe("video/quicktime")
    expect(sniffVideoType(box("moov"))).toBe("video/quicktime")
  })

  it("refuses pictures and sound in the same container", () => {
    expect(sniffVideoType(box("ftypavif"))).toBeNull()
    expect(sniffVideoType(box("ftypheic"))).toBeNull()
    expect(sniffVideoType(box("ftypM4A "))).toBeNull()
    expect(sniffVideoType(new Uint8Array(0))).toBeNull()
  })
})

describe("copyVideoFromUrl", () => {
  const copy = (url = "https://cdn.test/a.webm") =>
    copyVideoFromUrl("owner", "asset-id-2", url)
  const answer = (body: BodyInit | null, init?: ResponseInit) =>
    vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(() => Promise.resolve(new Response(body, init)))

  it("stores the file and reads its size", async () => {
    answer(VIDEO, { headers: { "content-length": String(VIDEO.length) } })
    expect(await copy()).toEqual({
      mime: "video/webm",
      width: 1280,
      height: 720,
    })
  })

  it("says when the card can only link to the file", async () => {
    answer("x", { headers: { "content-length": "96000000" } })
    await expect(copy()).rejects.toThrow(CannotCopyError)
    answer("x")
    await expect(copy()).rejects.toThrow(/how large/)
    answer("no", { status: 403 })
    await expect(copy()).rejects.toThrow(CannotCopyError)
  })

  it("points to bookmarks for a web page", async () => {
    answer("<html>", {
      headers: { "content-type": "text/html; charset=utf-8" },
    })
    await expect(copy("https://site.test/post")).rejects.toThrow(
      /add_bookmarks/
    )
  })

  it("refuses a missing file, and a page instead of a file", async () => {
    answer("no", { status: 404 })
    await expect(copy()).rejects.toThrow(ToolError)
    answer("<html>", { headers: { "content-length": "6" } })
    await expect(copy()).rejects.toThrow(ToolError)
  })

  it("never fetches private addresses", async () => {
    const web = vi.spyOn(globalThis, "fetch")
    await expect(copy("http://169.254.169.254/a.mp4")).rejects.toThrow()
    expect(web).not.toHaveBeenCalled()
  })
})
