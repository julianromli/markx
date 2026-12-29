import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { serveSharedBoardAsset } from "@/lib/server/shared-board-asset"

const board = vi.hoisted(() => ({ load: vi.fn() }))
vi.mock("@/lib/server/public-board-cache.server", () => ({
  cachedPublicBoard: board.load,
}))
vi.mock("@/lib/server/shared-board.server", () => ({
  findSharedBoardImageByToken: () => Promise.resolve(undefined),
}))

const files = { img: { objectKey: "users/o/images/img", mime: "image/png" } }
const get = vi.fn()
const env = { MARKX_BUCKET: { get } } as unknown as Env
const store = new Map<string, Response>()
const ask = (headers?: HeadersInit) =>
  serveSharedBoardAsset(
    new Request("https://markx.test/s/tok/asset/img", { headers }),
    env
  )
/** Copies are written after the response. */
const settle = () => new Promise((resolve) => setTimeout(resolve))

beforeEach(() => {
  store.clear()
  board.load.mockReset().mockResolvedValue({ files })
  get.mockReset().mockImplementation(async () => ({
    body: "bytes",
    size: 5,
    httpEtag: '"e"',
    httpMetadata: { contentType: "image/png" },
  }))
  vi.stubGlobal("caches", {
    open: async () => ({
      match: async (url: string) => store.get(new URL(url).href)?.clone(),
      put: async (url: string, response: Response) =>
        void store.set(new URL(url).href, response),
    }),
  })
})
afterEach(() => vi.unstubAllGlobals())

describe("images of a public board", () => {
  it("come from the copy nearby, without KV, R2, or the database", async () => {
    await (await ask())?.text()
    await settle()
    const again = await ask()
    expect(await again?.text()).toBe("bytes")
    expect(again?.headers.get("Cache-Control")).toBe("private, max-age=3600")
    expect(again?.headers.get("Content-Type")).toBe("image/png")
    expect(again?.headers.get("Content-Security-Policy")).toContain("sandbox")
    expect(get).toHaveBeenCalledTimes(1)
    expect(board.load).toHaveBeenCalledTimes(1)

    for (const known of ['W/"e"', "*"]) {
      const unchanged = await ask({ "If-None-Match": known })
      expect(unchanged?.status).toBe(304)
    }
    expect(get).toHaveBeenCalledTimes(1)
  })

  it("need a working link, even with the bytes nearby", async () => {
    await ask()
    await settle()
    // The list of files is only kept for seconds.
    const lookup = "https://markx.test/edge-cache/board-files?id=tok"
    expect(store.get(lookup)?.headers.get("Cache-Control")).toBe(
      "public, max-age=30"
    )
    store.delete(lookup)
    board.load.mockResolvedValue(null)
    expect((await ask())?.status).toBe(404)
  })

  it("cannot replace the list of files of another board", async () => {
    // Ids come from users, and storage keys contain them.
    const id = "../../../../files/victim"
    const evil = [id, "../../../../board-files?id=victim"]
    for (const name of evil) {
      board.load.mockResolvedValueOnce({
        files: {
          [name]: { objectKey: `users/a/images/${name}`, mime: "image/png" },
        },
      })
      const response = await serveSharedBoardAsset(
        new Request(
          `https://markx.test/s/evil${name.length}/asset/${encodeURIComponent(name)}`
        ),
        env
      )
      expect(response?.status).toBe(200)
    }
    await settle()
    const lists = [...store.keys()].filter((key) => !key.includes("/image?"))
    expect(lists).toHaveLength(2)
    expect(lists.every((key) => key.includes("?id=evil"))).toBe(true)
  })

  it("keeps no part of a file, and no large file", async () => {
    await ask({ Range: "bytes=0-1" })
    get.mockResolvedValueOnce({
      body: "big",
      size: 50 * 1024 * 1024,
      httpEtag: '"b"',
      httpMetadata: {},
    })
    await ask()
    await settle()
    expect([...store.keys()].filter((key) => key.includes("/image?"))).toEqual(
      []
    )
  })

  it("still come from R2 when the cache fails", async () => {
    vi.stubGlobal("caches", {
      open: () => Promise.reject(new Error("no cache")),
    })
    expect(await (await ask())?.text()).toBe("bytes")
    expect(await (await ask())?.text()).toBe("bytes")
  })
})
