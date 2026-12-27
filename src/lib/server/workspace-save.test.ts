import { drizzle } from "drizzle-orm/pg-proxy"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { createEmptyState } from "@/lib/markx/seed"
import { cleanupExpiredAssetsIfDue } from "@/lib/server/assets.server"
import {
  getWorkspaceVersionForUser,
  saveWorkspaceForUser,
} from "@/lib/server/workspace.server"

type Fake = {
  db: { current?: unknown }
  queries: string[]
  results: unknown[][][]
  kv: Map<string, string>
  limit: { ok: boolean }
}

const fake = vi.hoisted((): Fake => ({
  db: {},
  queries: [],
  results: [],
  kv: new Map(),
  limit: { ok: true },
}))

vi.mock("@/lib/db/client", () => ({
  withDb: (run: (connection: unknown) => unknown) =>
    run({ db: fake.db.current }),
}))
vi.mock("cloudflare:workers", () => ({
  env: {
    OAUTH_KV: {
      get: async (key: string) => fake.kv.get(key) ?? null,
      put: async (key: string, value: string) => void fake.kv.set(key, value),
      delete: async (key: string) => void fake.kv.delete(key),
    },
  },
  waitUntil: () => {},
}))
vi.mock("@/lib/server/subscription.server", () => ({
  getEntitlementsForUser: async () => ({}),
  assertWorkspaceEntityLimit: () =>
    fake.limit.ok ? { ok: true } : { ok: false, count: 101, limit: 100 },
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
  fake.limit.ok = true
  const db = drizzle((sql) => {
    fake.queries.push(sql)
    return Promise.resolve({ rows: fake.results.shift() ?? [] })
  })
  // pg-proxy has no transactions; run the callback on the same connection.
  Object.assign(db, { transaction: (run: (tx: unknown) => unknown) => run(db) })
  fake.db.current = db
})

describe("saveWorkspaceForUser", () => {
  it("saves with a single update that never reads the old state", async () => {
    fake.results.push([[5, now]])
    expect(await save()).toMatchObject({ ok: true, version: 5 })
    expect(fake.queries).toHaveLength(1)
    expect(fake.queries[0]).toMatch(/^update "workspaces".*"version" = \$\d+\)/)
    expect(fake.kv.get(VERSION_KEY)).toBe("5")
  })

  it("returns the cloud state when another writer was first", async () => {
    fake.results.push([], [row(9)])
    expect(await save()).toMatchObject({
      ok: false,
      reason: "conflict",
      cloudVersion: 9,
    })
    expect(fake.kv.size).toBe(0)
  })

  it("reports a missing workspace", async () => {
    expect(await save()).toMatchObject({ ok: false, reason: "error" })
  })

  it("writes nothing over the limit, and reports a conflict first", async () => {
    fake.limit.ok = false
    fake.results.push([row(4)])
    expect(await save()).toMatchObject({ reason: "entity_limit", limit: 100 })
    fake.results.push([row(9)])
    expect(await save()).toMatchObject({ reason: "conflict" })
    expect(fake.queries.every((sql) => sql.startsWith("select"))).toBe(true)
  })
})

describe("getWorkspaceVersionForUser", () => {
  it("asks the database only when KV has no marker", async () => {
    fake.results.push([[7]])
    expect(await getWorkspaceVersionForUser("user")).toBe(7)
    expect(await getWorkspaceVersionForUser("user")).toBe(7)
    expect(fake.queries).toHaveLength(1)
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

  it("runs when due, then notes the next due time", async () => {
    fake.kv.set(PURGE_KEY, String(monday.getTime()))
    fake.results.push([], [["2026-12-26 00:00:00+00"]])
    await cleanupExpiredAssetsIfDue(monday)
    expect(fake.queries).toHaveLength(2)
    expect(fake.kv.get(PURGE_KEY)).toBe(
      String(Date.parse("2027-01-02T00:00:00Z"))
    )
  })

  it("always runs on Sunday and clears a finished due time", async () => {
    fake.kv.set(PURGE_KEY, String(sunday.getTime() + 1))
    fake.results.push([], [[null]])
    await cleanupExpiredAssetsIfDue(sunday)
    expect(fake.queries).toHaveLength(2)
    expect(fake.kv.has(PURGE_KEY)).toBe(false)
  })
})
