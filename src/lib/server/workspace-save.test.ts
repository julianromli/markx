import { drizzle } from "drizzle-orm/pg-proxy"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { createEmptyState } from "@/lib/markx/seed"
import { cleanupExpiredAssetsIfDue } from "@/lib/server/assets.server"
import { noteAssetPurgeDue } from "@/lib/server/edge-kv.server"
import {
  getWorkspaceVersionForUser,
  saveWorkspaceForUser,
} from "@/lib/server/workspace.server"

type Fake = {
  db: { current?: unknown }
  queries: string[]
  results: unknown[][][]
  kv: Map<string, string>
  kvMetadata: Map<string, unknown>
  kvDown: boolean
  failedPuts: number
  inTransaction: boolean
  deletedObjects: string[]
}

const fake = vi.hoisted((): Fake => ({
  db: {},
  queries: [],
  results: [],
  kv: new Map(),
  kvMetadata: new Map(),
  kvDown: false,
  failedPuts: 0,
  inTransaction: false,
  deletedObjects: [],
}))

vi.mock("@/lib/db/client", () => ({
  withDb: (run: (connection: unknown) => unknown) =>
    run({ db: fake.db.current }),
}))
vi.mock("cloudflare:workers", () => ({
  env: {
    MARKX_BUCKET: {
      delete: async (keys: string[]) => void fake.deletedObjects.push(...keys),
    },
    OAUTH_KV: {
      get: async (key: string) => {
        if (fake.kvDown) throw new Error("KV is down")
        return fake.kv.get(key) ?? null
      },
      getWithMetadata: async (key: string) => {
        if (fake.kvDown) throw new Error("KV is down")
        return {
          value: fake.kv.get(key) ?? null,
          metadata: fake.kvMetadata.get(key) ?? null,
        }
      },
      put: async (
        key: string,
        value: string,
        options?: { metadata?: unknown }
      ) => {
        if (fake.failedPuts-- > 0) throw new Error("429 Too Many Requests")
        fake.kv.set(key, value)
        fake.kvMetadata.set(key, options?.metadata)
      },
    },
  },
  waitUntil: () => {},
}))

const VERSION_KEY = "markx:workspace-version:user"
const PURGE_KEY = "markx:asset-purge-due"
const now = "2026-12-27 00:00:00+00"
const row = (version: number) => [
  "ws",
  "user",
  createEmptyState(),
  version,
  now,
  now,
]
const save = () =>
  saveWorkspaceForUser("user", { state: createEmptyState(), baseVersion: 4 })

beforeEach(() => {
  fake.queries.length = 0
  fake.results.length = 0
  fake.kv.clear()
  fake.kvMetadata.clear()
  fake.kvDown = false
  fake.failedPuts = 0
  fake.deletedObjects.length = 0
  const db = drizzle((sql) => {
    fake.queries.push(fake.inTransaction ? `tx: ${sql}` : sql)
    return Promise.resolve({ rows: fake.results.shift() ?? [] })
  })
  // pg-proxy has no transactions; run the callback on the same connection.
  Object.assign(db, {
    transaction: async (run: (tx: unknown) => unknown) => {
      fake.inTransaction = true
      try {
        return await run(db)
      } finally {
        fake.inTransaction = false
      }
    },
  })
  fake.db.current = db
})

describe("saveWorkspaceForUser", () => {
  it("saves in a single statement that never reads the old state", async () => {
    fake.results.push([[5, now]])
    expect(await save()).toMatchObject({ ok: true, version: 5 })
    expect(fake.queries).toHaveLength(1)
    expect(fake.queries[0]).toMatch(
      /^with "saved" as \(update "workspaces".*"version" = \$\d+\)/
    )
    expect(fake.queries[0]).not.toContain('"assets"')
    await vi.waitFor(() => expect(fake.kv.get(VERSION_KEY)).toBe("5"))
  })

  it("changes images only along with the workspace", async () => {
    fake.results.push([[5, now]])
    const image = {
      id: "card",
      folderId: null,
      imageId: "kept",
      mime: "image/png",
      naturalWidth: 1,
      naturalHeight: 1,
      x: 0,
      y: 0,
      z: 1,
    }
    await saveWorkspaceForUser("user", {
      state: { ...createEmptyState(), images: [image] },
      baseVersion: 4,
      deletedImageIds: ["gone"],
    })
    expect(fake.queries).toHaveLength(1)
    expect(
      fake.queries[0].match(
        /update "assets" set .*? where \(exists \(select 1 from "saved"\)/g
      )
    ).toHaveLength(2)
  })

  it("announces the version again when KV limits the write rate", async () => {
    fake.failedPuts = 1
    fake.results.push([[5, now]])
    expect(await save()).toMatchObject({ ok: true })
    expect(fake.kv.has(VERSION_KEY)).toBe(false)
    await vi.waitFor(() => expect(fake.kv.get(VERSION_KEY)).toBe("5"), 3000)
  })

  it("does not announce an old version over a newer one", async () => {
    fake.failedPuts = 1
    fake.results.push([[5, now]])
    await save()
    fake.kv.set(VERSION_KEY, "6")
    await new Promise((resolve) => setTimeout(resolve, 1300))
    expect(fake.kv.get(VERSION_KEY)).toBe("6")
  })

  it("returns the cloud state when another writer was first", async () => {
    fake.results.push([], [row(9)])
    expect(await save()).toMatchObject({
      ok: false,
      reason: "conflict",
      cloudVersion: 9,
    })
    // Outside a transaction, Hyperdrive could return a cached older row.
    expect(fake.queries[1]).toMatch(/^tx: select/)
    expect(fake.kv.size).toBe(0)
  })

  it("reports a missing workspace", async () => {
    expect(await save()).toMatchObject({ ok: false, reason: "error" })
  })
})

describe("getWorkspaceVersionForUser", () => {
  it("asks the database only when KV has no marker", async () => {
    fake.results.push([[7]])
    expect(await getWorkspaceVersionForUser("user")).toBe(7)
    await vi.waitFor(() => expect(fake.kv.get(VERSION_KEY)).toBe("7"))
    expect(await getWorkspaceVersionForUser("user")).toBe(7)
    expect(fake.queries).toHaveLength(1)
  })

  it("asks again when the marker is more than an hour old", async () => {
    fake.kv.set(VERSION_KEY, "7")
    fake.kvMetadata.set(VERSION_KEY, { at: Date.now() - 61 * 60 * 1000 })
    fake.results.push([[8]])
    expect(await getWorkspaceVersionForUser("user")).toBe(8)
  })
})

describe("cleanupExpiredAssetsIfDue", () => {
  const monday = new Date("2026-12-28T03:00:00Z")
  const sunday = new Date("2026-12-27T03:00:00Z")

  it("leaves the database asleep until something is due", async () => {
    await cleanupExpiredAssetsIfDue(monday)
    fake.kv.set(PURGE_KEY, String(monday.getTime() + 1))
    await cleanupExpiredAssetsIfDue(monday)
    expect(fake.queries).toEqual([])
  })

  it("deletes expired rows, and files that no other account uses", async () => {
    fake.kv.set(PURGE_KEY, String(monday.getTime()))
    fake.results.push(
      [
        ["img", "users/user/img"],
        ["shared", "users/owner/shared"],
      ],
      [["users/owner/shared"]],
      [],
      [],
      [[null]]
    )
    await cleanupExpiredAssetsIfDue(monday)
    expect(fake.deletedObjects).toEqual(["users/user/img"])
    expect(fake.queries[2]).toMatch(/^tx: delete from "assets"/)
  })

  it("runs when due, then notes the next due time", async () => {
    fake.kv.set(PURGE_KEY, String(monday.getTime()))
    fake.results.push([], [["2026-12-26 00:00:00+00"]])
    await cleanupExpiredAssetsIfDue(monday)
    expect(fake.queries).toHaveLength(2)
    expect(fake.kv.get(PURGE_KEY)).toBe(
      String(Date.parse("2027-01-02T00:00:00Z"))
    )
  })

  it("always runs on Sunday, and looks again in a week when none are left", async () => {
    fake.kv.set(PURGE_KEY, String(sunday.getTime() + 1))
    fake.results.push([], [[null]])
    await cleanupExpiredAssetsIfDue(sunday)
    expect(fake.queries).toHaveLength(2)
    const inAWeek = Date.now() + 7 * 24 * 60 * 60 * 1000
    expect(Math.abs(Number(fake.kv.get(PURGE_KEY)) - inAWeek)).toBeLessThan(
      5000
    )
  })

  it("keeps the earliest due time, and rechecks when it is unknown", async () => {
    const stored = () => fake.kv.get(PURGE_KEY)
    await noteAssetPurgeDue(100)
    await vi.waitFor(() => expect(stored()).toBe("100"))
    await noteAssetPurgeDue(200)
    // Long enough for a wrong background write to land.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(stored()).toBe("100")

    fake.kvDown = true
    await noteAssetPurgeDue(200)
    await vi.waitFor(() => expect(stored()).toBe("0"))
    fake.kvDown = false
    fake.results.push([], [[null]])
    await cleanupExpiredAssetsIfDue(monday)
    expect(fake.queries).toHaveLength(2)
  })

  it("runs when KV cannot say whether anything is due", async () => {
    fake.kvDown = true
    fake.results.push([], [[null]])
    await cleanupExpiredAssetsIfDue(monday)
    expect(fake.queries).toHaveLength(2)
  })
})
