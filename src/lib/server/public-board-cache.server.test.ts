import { beforeEach, describe, expect, it, vi } from "vitest"

import { createEmptyState } from "@/lib/markx/seed"
import {
  cachedPublicBoard,
  forgetPublicBoards,
} from "@/lib/server/public-board-cache.server"
import type { PublicBoard } from "@/lib/server/public-board-cache.server"

/** An R2 bucket and KV namespace in memory, with R2's conditional writes. */
const { bucket, objects, version } = vi.hoisted(() => {
  const store = new Map<string, { etag: string; text: string }>()
  let etags = 0
  return {
    objects: store,
    version: { latest: null as string | null },
    bucket: {
      get: vi.fn((key: string) => {
        const object = store.get(key)
        return Promise.resolve(
          object
            ? {
                etag: object.etag,
                json: () => Promise.resolve(JSON.parse(object.text)),
              }
            : null
        )
      }),
      put: vi.fn(
        (
          key: string,
          text: string,
          { onlyIf }: { onlyIf?: Headers | { etagMatches: string } } = {}
        ) => {
          const current = store.get(key)
          if (onlyIf instanceof Headers) {
            if (current) return Promise.resolve(null)
          } else if (onlyIf && current?.etag !== onlyIf.etagMatches) {
            return Promise.resolve(null)
          }
          store.set(key, { etag: `e${(etags += 1)}`, text })
          return Promise.resolve({})
        }
      ),
    },
  }
})
vi.mock("cloudflare:workers", () => ({
  env: {
    MARKX_BUCKET: bucket,
    OAUTH_KV: { get: () => Promise.resolve(version.latest) },
  },
}))

const board = (workspaceVersion = 5): PublicBoard => ({
  boardId: "b",
  ownerUserId: "u",
  title: "Refs",
  slice: createEmptyState(),
  coverStyle: "board",
  version: 1,
  updatedAt: "",
  allowEdit: false,
  workspaceVersion,
  files: {},
})

beforeEach(() => {
  objects.clear()
  version.latest = null
  vi.useRealTimers()
})

describe("cachedPublicBoard", () => {
  it("loads a board once and then answers from the copy", async () => {
    const load = vi.fn(() => Promise.resolve(board()))
    expect(await cachedPublicBoard("tok", load)).toEqual(board())
    expect(await cachedPublicBoard("tok", load)).toEqual(board())
    expect(load).toHaveBeenCalledTimes(1)
  })

  it("loads again after the owner saved, a day later, or on request", async () => {
    const load = vi.fn(() => Promise.resolve(board()))
    await cachedPublicBoard("tok", load)
    version.latest = "5"
    await cachedPublicBoard("tok", load)
    expect(load).toHaveBeenCalledTimes(1)

    version.latest = "6"
    load.mockResolvedValue(board(6))
    expect(await cachedPublicBoard("tok", load)).toEqual(board(6))
    await cachedPublicBoard("tok", load)
    expect(load).toHaveBeenCalledTimes(2)

    await cachedPublicBoard("tok", load, { fresh: true })
    expect(load).toHaveBeenCalledTimes(3)

    vi.useFakeTimers({ now: Date.now() + 25 * 60 * 60 * 1000 })
    await cachedPublicBoard("tok", load)
    expect(load).toHaveBeenCalledTimes(4)
  })

  it.each([true, false])(
    "does not undo a link change during the load (copy stored before: %s)",
    async (stored) => {
      if (stored) await cachedPublicBoard("tok", async () => board())
      await cachedPublicBoard(
        "tok",
        async () => {
          await forgetPublicBoards(["tok"])
          return board()
        },
        { fresh: true }
      )
      expect(await cachedPublicBoard("tok", async () => null)).toBeNull()
    }
  )

  it("stores nothing until the link change must have been committed", async () => {
    vi.useFakeTimers()
    await forgetPublicBoards(["tok"])
    // Reads the old state, because the change is not committed yet.
    await cachedPublicBoard("tok", async () => board())
    expect(await cachedPublicBoard("tok", async () => null)).toBeNull()

    vi.advanceTimersByTime(60_000)
    const load = vi.fn(async () => board())
    await cachedPublicBoard("tok", load)
    await cachedPublicBoard("tok", load)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it("stores nothing for a link that grants nothing", async () => {
    await cachedPublicBoard("made-up", async () => null)
    expect(objects.size).toBe(0)
    const load = vi.fn()
    expect(await cachedPublicBoard("x".repeat(201), load)).toBeNull()
    expect(load).not.toHaveBeenCalled()
  })

  it("still answers when R2 fails, but a link change then fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    bucket.get.mockRejectedValueOnce(new Error("r2"))
    expect(await cachedPublicBoard("tok", async () => board())).toEqual(board())
    bucket.put.mockRejectedValueOnce(new Error("r2"))
    await forgetPublicBoards(["tok"])
    bucket.put.mockRejectedValueOnce(new Error("r2"))
    bucket.put.mockRejectedValueOnce(new Error("r2"))
    await expect(forgetPublicBoards(["tok"])).rejects.toThrow("r2")
    warn.mockRestore()
  })
})
