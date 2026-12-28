import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { handleMediaRequest } from "./media-route"
import { createMediaPath, readMediaPath } from "./media.server"

const { kv, upload, readKey } = vi.hoisted(() => ({
  readKey: vi.fn(),
  kv: new Map<string, string>(),
  upload: vi.fn(() => Promise.resolve({ ok: true })),
}))
vi.mock("cloudflare:workers", () => ({
  env: {
    OAUTH_KV: {
      get: (key: string) => {
        readKey(key)
        return Promise.resolve(kv.get(key) ?? null)
      },
      put: (key: string, value: string) => {
        kv.set(key, value)
        return Promise.resolve()
      },
    },
  },
}))
vi.mock("@/lib/server/assets.server", () => ({
  streamVideoAssetForUser: upload,
}))
vi.mock("@/lib/auth/jwt", () => ({
  extractBearer: (header: string | null) => header?.replace("Bearer ", ""),
  verifyNeonJwt: (token?: string) =>
    Promise.resolve(token === "good" ? { id: "u1" } : null),
}))

const SIZE = 1000
/** Like R2: every range key is present, and a start past the end gets it all. */
const get = vi.fn((_key: string, options: { range?: Headers }) => {
  const [, from, to] =
    /bytes=(\d*)-(\d*)/.exec(options.range?.get("range") ?? "") ?? []
  const range =
    from === "" ? { suffix: Number(to) } : from ? { offset: Number(from) } : {}
  return Promise.resolve({
    body: new Response("x").body,
    size: SIZE,
    httpEtag: '"e"',
    httpMetadata: { contentType: "video/mp4" },
    range: {
      offset: undefined,
      suffix: undefined,
      length: from && to ? Number(to) - Number(from) + 1 : undefined,
      ...range,
    },
  })
})
const env = { MARKX_BUCKET: { get } } as unknown as Env
const asset = { objectKey: "users/u1/images/a", mime: "video/mp4" }

const open = (path: string, init?: RequestInit) =>
  handleMediaRequest(new Request(`https://markx.test${path}`, init), env)

beforeEach(() => {
  get.mockClear()
  upload.mockClear()
})
afterEach(() => {
  vi.useRealTimers()
})

describe("media links", () => {
  it("open the one file they were made for, without showing where it is", async () => {
    const path = await createMediaPath(asset, 60, "markx-a.mp4")
    expect(path).not.toContain("users")
    const response = await open(path)
    expect(response?.status).toBe(200)
    expect(get.mock.calls[0][0]).toBe(asset.objectKey)
    expect(response?.headers.get("content-disposition")).toBe(
      'attachment; filename="markx-a.mp4"'
    )
    expect(response?.headers.get("cache-control")).toContain("private")
  })

  it("stop working when they expire or are changed", async () => {
    vi.useFakeTimers()
    const path = await createMediaPath(asset, 60)
    const last = path.at(-2) === "A" ? "B" : "A"
    expect(
      await readMediaPath(`${path.slice(0, -2)}${last}${path.at(-1)}`)
    ).toBeNull()
    expect(await readMediaPath(path)).toMatchObject(asset)
    vi.advanceTimersByTime(61_000)
    expect(await readMediaPath(path)).toBeNull()
    expect((await open(path))?.status).toBe(404)
    expect(get).not.toHaveBeenCalled()
  })

  it.each([
    ["bytes=0-1", 206, "bytes 0-1/1000"],
    ["bytes=990-", 206, "bytes 990-999/1000"],
    ["bytes=-10", 206, "bytes 990-999/1000"],
    ["bytes=5000-", 416, "bytes */1000"],
  ])("answer %s, which players need to seek", async (range, status, header) => {
    const path = await createMediaPath(asset, 60)
    const response = await open(path, { headers: { range } })
    expect(response?.status).toBe(status)
    expect(response?.headers.get("content-range")).toBe(header)
  })

  it("answer HEAD with the size of the whole file", async () => {
    const path = await createMediaPath(asset, 60)
    const response = await open(path, {
      method: "HEAD",
      headers: { range: "bytes=0-1" },
    })
    expect(response?.status).toBe(200)
    expect(response?.headers.get("content-length")).toBe("1000")
  })

  it("do not read the key again for every bad token", async () => {
    await createMediaPath(asset, 60)
    readKey.mockClear()
    for (let i = 0; i < 5; i += 1) {
      expect((await open(`/media/${"x".repeat(60)}`))?.status).toBe(404)
    }
    expect(readKey).not.toHaveBeenCalled()
  })

  it("stop working soon after the key is deleted", async () => {
    vi.useFakeTimers()
    const path = await createMediaPath(asset, 3600)
    kv.clear()
    vi.advanceTimersByTime(11 * 60_000)
    expect(await readMediaPath(path)).toBeNull()
  })

  it("leave other paths alone", async () => {
    expect(await open("/folder/x")).toBeNull()
  })
})

describe("video uploads", () => {
  const put = (headers: Record<string, string>, id = "asset-id-1") =>
    open(`/api/video/${id}`, {
      method: "PUT",
      body: "video",
      headers: {
        authorization: "Bearer good",
        "content-type": "video/mp4",
        "content-length": "5",
        ...headers,
      },
    })

  it("store the caller's video", async () => {
    expect((await put({}))?.status).toBe(200)
    expect(upload).toHaveBeenCalledWith(
      "u1",
      expect.objectContaining({ assetId: "asset-id-1", mime: "video/mp4" })
    )
  })

  it("need a session, a video type, and a size within the limit", async () => {
    expect((await put({ authorization: "" }))?.status).toBe(401)
    expect((await put({ "content-type": "text/html" }))?.status).toBe(400)
    expect((await put({}, "short"))?.status).toBe(400)
    expect((await put({ "content-length": "0" }))?.status).toBe(411)
    expect((await put({ "content-length": "200000000" }))?.status).toBe(413)
    expect(upload).not.toHaveBeenCalled()
  })
})
