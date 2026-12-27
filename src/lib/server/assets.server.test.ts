import { drizzle } from "drizzle-orm/pg-proxy"
import { describe, expect, it } from "vitest"

import { createEmptyState } from "@/lib/markx/seed"
import type { MarkxState } from "@/lib/markx/types"
import { reconcileAssetRows } from "@/lib/server/assets.server"

const withImage: MarkxState = {
  ...createEmptyState(),
  images: [
    {
      id: "img",
      folderId: null,
      imageId: "original",
      thumbId: "preview",
      mime: "image/png",
      naturalWidth: 10,
      naturalHeight: 10,
      x: 0,
      y: 0,
      z: 1,
    },
  ],
}

async function queriesFor(state: MarkxState, deletedImageIds?: string[]) {
  const queries: Array<{ sql: string; params: unknown[] }> = []
  const db = drizzle((sql, params) => {
    queries.push({ sql, params })
    return Promise.resolve({ rows: [] })
  })
  await reconcileAssetRows(
    // Same query builder; only the driver's raw result type differs.
    db as unknown as Parameters<typeof reconcileAssetRows>[0],
    "user",
    state,
    deletedImageIds
  )
  return queries
}

describe("reconcileAssetRows", () => {
  it("restores assets of an image that undo brought back", async () => {
    const [restore, ...rest] = await queriesFor(withImage)
    expect(rest).toEqual([])
    expect(restore.params[0]).toBeNull()
    expect(restore.params.slice(-2)).toEqual(["original", "preview"])
  })

  it("leaves rows past the retention period to the cleanup", async () => {
    const [restore] = await queriesFor(withImage)
    expect(restore.sql).toContain('"deleted_at" >= ')
    const cutoff = new Date(String(restore.params[2])).getTime()
    const week = 7 * 24 * 60 * 60 * 1000
    expect(Math.abs(Date.now() - week - cutoff)).toBeLessThan(5000)
  })

  it("soft-deletes removed assets but never ones still on the board", async () => {
    const [remove, restore] = await queriesFor(withImage, ["original", "gone"])
    expect(remove.params.slice(1)).toEqual(["user", "gone"])
    expect(remove.params[0]).not.toBeNull()
    expect(remove.sql).toContain('"deleted_at" is null')
    expect(restore.params[0]).toBeNull()
  })

  it("runs no query for a board without images", async () => {
    expect(await queriesFor(createEmptyState())).toEqual([])
  })
})
