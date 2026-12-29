import { describe, expect, it } from "vitest"

import { createEmptyState } from "@/lib/markx/seed"
import { isValidShareSlug } from "@/lib/markx/share-slug"
import type { MarkxState } from "@/lib/markx/types"
import {
  generateShareToken,
  isUniqueViolation,
  mergeBoardSave,
  restoreForEditor,
  withFreshShareToken,
} from "@/lib/server/shared-board.server"
import { parseSharedBoardAssetPath } from "@/lib/server/shared-board-asset"

describe("generateShareToken", () => {
  it("produces short tokens without look-alike characters", () => {
    for (let i = 0; i < 200; i++) {
      expect(generateShareToken()).toMatch(/^[2-9a-km-np-zA-HJKMNP-Z]{8}$/)
    }
  })

  it("never produces a code that could be a custom name", () => {
    let nameLike = 0
    for (let i = 0; i < 5000; i++) {
      if (isValidShareSlug(generateShareToken())) nameLike += 1
    }
    expect(nameLike).toBe(0)
  })

  it("does not collide across many generations", () => {
    const seen = new Set<string>()
    let collisions = 0
    for (let i = 0; i < 5000; i++) {
      const t = generateShareToken()
      if (seen.has(t)) collisions += 1
      seen.add(t)
    }
    // ~46 bits of entropy → collisions should be effectively zero.
    expect(collisions).toBe(0)
  })
})

/** The shape drizzle throws: its own error with the Postgres one as cause. */
function pgError(code: string): Error {
  return new Error("Failed query", {
    cause: Object.assign(new Error("pg"), { code }),
  })
}

describe("withFreshShareToken", () => {
  it("retries with a new token when the first one is in use", async () => {
    const tried: string[] = []
    const token = await withFreshShareToken((candidate) => {
      tried.push(candidate)
      return tried.length === 1
        ? Promise.reject(pgError("23505"))
        : Promise.resolve()
    })
    expect(tried).toHaveLength(2)
    expect(token).toBe(tried[1])
    expect(tried[0]).not.toBe(tried[1])
  })

  it("does not retry other database errors", async () => {
    let calls = 0
    await expect(
      withFreshShareToken(() => {
        calls += 1
        return Promise.reject(pgError("42P01"))
      })
    ).rejects.toThrow("Failed query")
    expect(calls).toBe(1)
  })

  it("recognises wrapped and bare unique violations only", () => {
    expect(isUniqueViolation(pgError("23505"))).toBe(true)
    expect(isUniqueViolation(pgError("23503"))).toBe(false)
    expect(isUniqueViolation("23505")).toBe(false)
  })
})

describe("mergeBoardSave", () => {
  const board = (positions: Record<string, number>): MarkxState => ({
    ...createEmptyState(),
    folders: Object.entries(positions).map(([id, x]) => ({
      id,
      name: id,
      x,
      y: 0,
      z: 1,
    })),
  })

  it("keeps the owner's changes even when the version matches", () => {
    const baseState = board({ a: 0, b: 0, gone: 0 })
    const state = board({ a: 500, b: 0, gone: 0 })
    const cloud = board({ a: 0, b: 77, added: 1 })
    const merged = mergeBoardSave(
      { state, baseState, baseVersion: 1 },
      cloud,
      1
    )
    expect(merged).toEqual(board({ a: 500, b: 77, added: 1 }))
  })

  it("accepts a save without a base from an older tab", () => {
    const state = board({ a: 500 })
    expect(mergeBoardSave({ state, baseVersion: 1 }, board({ a: 0 }), 1)).toBe(
      state
    )
  })
})

describe("restoreForEditor", () => {
  const note = (id: string, folderId: string | null, content = "") => ({
    id,
    folderId,
    content,
    color: "yellow" as const,
    font: "sans" as const,
    fontSize: "m" as const,
    x: 0,
    y: 0,
    z: 1,
  })
  const folder = { id: "f", name: "Board", x: 0, y: 0, z: 1 }
  const cloud = {
    ...createEmptyState(),
    folders: [folder],
    notes: [note("a", "f"), note("b", "f"), note("c", "f")],
  }

  it("keeps edits and new items, but not deletes or moves elsewhere", () => {
    const edited = {
      ...cloud,
      // "b" is deleted, "c" moved to Home, "new" added.
      notes: [note("a", "f", "edited"), note("c", null), note("new", "f")],
    }
    expect(restoreForEditor(edited, cloud, "f").notes).toEqual([
      note("a", "f", "edited"),
      note("new", "f"),
      note("b", "f"),
      note("c", "f"),
    ])
  })

  it("leaves the owner's folder as it is", () => {
    const edited = { ...cloud, folders: [{ ...folder, shortcutTo: "/s/x" }] }
    expect(restoreForEditor(edited, cloud, "f").folders).toEqual([folder])
    const deleted = { ...cloud, folders: [] }
    expect(restoreForEditor(deleted, cloud, "f").folders).toEqual([folder])
  })
})

describe("parseSharedBoardAssetPath", () => {
  it("matches a well-formed asset path", () => {
    expect(parseSharedBoardAssetPath("/s/abc123/asset/img-9")).toEqual({
      token: "abc123",
      imageId: "img-9",
    })
  })

  it("is case-insensitive about leading slashes", () => {
    expect(parseSharedBoardAssetPath("s/tok/asset/im")).toEqual({
      token: "tok",
      imageId: "im",
    })
  })

  it("decodes both parts and rejects malformed escapes", () => {
    expect(parseSharedBoardAssetPath("/s/tok/asset/a%2Fb")).toEqual({
      token: "tok",
      imageId: "a/b",
    })
    expect(parseSharedBoardAssetPath("/s/tok/asset/%E0%A4")).toBeNull()
  })

  it("rejects non-asset /s/:token paths (the viewer route)", () => {
    expect(parseSharedBoardAssetPath("/s/abc123")).toBeNull()
    expect(parseSharedBoardAssetPath("/s/abc123/")).toBeNull()
  })

  it("rejects unrelated paths", () => {
    expect(parseSharedBoardAssetPath("/folder/x")).toBeNull()
    expect(parseSharedBoardAssetPath("/api/auth/ok")).toBeNull()
    expect(parseSharedBoardAssetPath("/")).toBeNull()
    expect(parseSharedBoardAssetPath("/s/t/asset/")).toBeNull()
    expect(parseSharedBoardAssetPath("/s/t/asset/x/extra")).toBeNull()
  })
})
