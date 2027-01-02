import { drizzle } from "drizzle-orm/pg-proxy"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { createEmptyState } from "@/lib/markx/seed"
import {
  loadSharedBoardByIdForCaller,
  loadSharedBoardSnapshotForCaller,
} from "@/lib/server/shared-board.server"

const fake = vi.hoisted(() => ({
  queries: [] as string[],
  rows: [] as unknown[][],
}))

vi.mock("@/lib/db/client", () => ({
  withDb: (run: (connection: unknown) => unknown) =>
    run({
      db: drizzle((query) => {
        fake.queries.push(query)
        return Promise.resolve({ rows: fake.rows })
      }),
    }),
}))

const now = "2026-12-27 00:00:00+00"
const folder = { id: "folder", name: "Now", x: 0, y: 0, z: 1 }

/** One row of the query, in the order of its columns. */
function row(options: {
  role?: string
  allowEdit?: boolean
  isLinkOn?: boolean
  folders?: unknown[]
}): unknown[] {
  const { role = null, allowEdit = false, isLinkOn = true } = options
  const folders = options.folders ?? [folder]
  return [
    ...["board", "owner", "owner@example.com", "folder", "Then", "board"],
    ...[3, 0, [], now, now],
    ...[allowEdit, role, isLinkOn, { ...createEmptyState(), folders }, now],
  ]
}

beforeEach(() => {
  fake.queries.length = 0
  fake.rows = []
})

describe("opening a shared board", () => {
  it("takes one query", async () => {
    fake.rows = [row({ role: "editor" })]
    expect(await loadSharedBoardByIdForCaller("me", "board")).toMatchObject({
      title: "Now",
      version: 3,
      role: "editor",
      access: "edit",
    })
    await loadSharedBoardSnapshotForCaller("token", "me")
    expect(fake.queries).toHaveLength(2)
  })

  it("lets a viewer in only while the link is on", async () => {
    fake.rows = [row({ role: "viewer" })]
    expect(await loadSharedBoardByIdForCaller("me", "board")).toMatchObject({
      role: "viewer",
      access: "view",
    })
    fake.rows = [row({ role: "viewer", isLinkOn: false })]
    expect(await loadSharedBoardByIdForCaller("me", "board")).toBeNull()
  })

  it("keeps out people without a role, unless they have the link", async () => {
    fake.rows = [row({ allowEdit: true })]
    expect(await loadSharedBoardByIdForCaller("me", "board")).toBeNull()
    expect(await loadSharedBoardSnapshotForCaller("token", "me")).toMatchObject(
      { role: null, access: "edit", requiresLogin: true }
    )
  })

  it("does not open through a link that is off, even for the owner", async () => {
    fake.rows = [row({ isLinkOn: false })]
    expect(await loadSharedBoardSnapshotForCaller("token", "owner")).toBeNull()
    expect(await loadSharedBoardByIdForCaller("owner", "board")).toMatchObject({
      role: "owner",
    })
  })

  it("does not open a board whose folder was deleted", async () => {
    fake.rows = [row({ role: "editor", folders: [] })]
    expect(await loadSharedBoardByIdForCaller("me", "board")).toBeNull()
  })
})
