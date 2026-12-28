import { beforeEach, describe, expect, it, vi } from "vitest"

import {
  flushBoardViews,
  noteBoardView,
  readPendingBoardViews,
} from "@/lib/server/board-views.server"

/** KV in memory, with pages of two keys. */
const { keys } = vi.hoisted(() => ({
  keys: new Map<string, { value: string; metadata: unknown }>(),
}))
vi.mock("cloudflare:workers", () => ({
  env: {
    OAUTH_KV: {
      get: async (key: string) => keys.get(key)?.value ?? null,
      put: async (
        key: string,
        value: string,
        options?: { metadata: unknown }
      ) => {
        keys.set(key, { value, metadata: options?.metadata })
      },
      list: async (options: { prefix: string; cursor?: string }) => {
        const names = [...keys.keys()]
          .filter((name) => name.startsWith(options.prefix))
          .sort()
        const start = Number(options.cursor ?? 0)
        return {
          keys: names.slice(start, start + 2).map((name) => ({
            name,
            metadata: keys.get(name)?.metadata,
          })),
          list_complete: start + 2 >= names.length,
          cursor: String(start + 2),
        }
      },
    },
  },
}))

const DAY = 24 * 60 * 60 * 1000
const today = Date.UTC(2026, 11, 29, 3)

beforeEach(() => keys.clear())

describe("board views", () => {
  it("adds finished days once, and today's on the next run", async () => {
    await noteBoardView("a", "old", today - DAY)
    await noteBoardView("a", "newer", today - DAY + 1)
    await noteBoardView("a", "newest", today - DAY + 2)
    await noteBoardView("b", "other", today - DAY)
    await noteBoardView("a", "today", today)
    expect(await readPendingBoardViews("a", today)).toEqual({
      count: 4,
      seeds: ["today", "newest", "newer", "old"],
    })

    const save = vi.fn(async () => {})
    await flushBoardViews(save, today)
    await flushBoardViews(save, today)
    expect(save.mock.calls).toEqual([
      [
        [
          { boardId: "a", count: 3, seeds: ["newest", "newer", "old"] },
          { boardId: "b", count: 1, seeds: ["other"] },
        ],
      ],
    ])
    expect(await readPendingBoardViews("a", today)).toEqual({
      count: 1,
      seeds: ["today"],
    })

    await flushBoardViews(save, today + DAY)
    expect(save).toHaveBeenLastCalledWith([
      { boardId: "a", count: 1, seeds: ["today"] },
    ])
  })

  it("tries a day again when saving it failed", async () => {
    await noteBoardView("a", "seed", today - DAY)
    const save = vi.fn().mockRejectedValueOnce(new Error("database"))
    await expect(flushBoardViews(save, today)).rejects.toThrow("database")
    await flushBoardViews(save, today + DAY)
    expect(save).toHaveBeenCalledTimes(2)
  })
})
