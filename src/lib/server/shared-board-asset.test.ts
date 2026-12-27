import { drizzle } from "drizzle-orm/pg-proxy"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { serveSharedBoardAsset } from "@/lib/server/shared-board-asset"
import { recordSharedBoardView } from "@/lib/server/shared-board.server"

type Fake = {
  db: { current?: unknown }
  queries: Array<{ sql: string; params: unknown[] }>
  rows: { current: unknown[][] }
}

const { db, queries, rows } = vi.hoisted((): Fake => ({
  db: {},
  queries: [],
  rows: { current: [] },
}))
vi.mock("@/lib/db/client", () => ({
  withDb: (run: (connection: unknown) => unknown) => run({ db: db.current }),
}))

beforeEach(() => {
  queries.length = 0
  rows.current = []
  db.current = drizzle((sql, params) => {
    queries.push({ sql, params })
    return Promise.resolve({ rows: rows.current })
  })
})

describe("serveSharedBoardAsset", () => {
  const get = vi.fn()
  const env = { MARKX_BUCKET: { get } } as unknown as Env
  const request = new Request("https://markx.test/s/tok/asset/img")

  it("requires a live link toggle and the image to be in the shared folder", async () => {
    const response = await serveSharedBoardAsset(request, env)
    expect(response?.status).toBe(404)
    expect(response?.headers.get("Cache-Control")).toBe("no-store")
    expect(get).not.toHaveBeenCalled()
    expect(queries[0].sql).toMatch(/"allow_read" or .*"allow_edit"/)
    expect(queries[0].sql).toContain(`'folderId', "shared_boards"."folder_id"`)
    expect(queries[0].params).toContain("tok")
  })

  it("never lets a shared cache or a long max-age outlive the link", async () => {
    rows.current = [["key", "image/png"]]
    const object = { httpEtag: '"e"', httpMetadata: {} }
    get.mockResolvedValueOnce({ ...object, body: "bytes" })
    const fresh = await serveSharedBoardAsset(request, env)
    expect(fresh?.status).toBe(200)
    expect(fresh?.headers.get("Cache-Control")).toBe("private, max-age=3600")

    get.mockResolvedValueOnce(object)
    const unchanged = await serveSharedBoardAsset(request, env)
    expect(unchanged?.status).toBe(304)
  })
})

describe("recordSharedBoardView", () => {
  it("casts the seed, which Postgres cannot infer a type for", async () => {
    await recordSharedBoardView("tok", "seed")
    expect(queries[0].sql).toMatch(/jsonb_build_array\(\$\d+::text\)/)
  })
})
