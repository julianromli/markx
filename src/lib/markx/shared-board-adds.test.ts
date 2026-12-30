import { beforeEach, expect, it, vi } from "vitest"

import { UploadRefused, addToBoard, storeForBoard } from "./shared-board-adds"
import { createEmptyState } from "./state"

const upload = vi.hoisted(() => vi.fn())
vi.mock("./upload-asset", () => ({ uploadAsset: upload }))
vi.mock("./image-urls", () => ({ cacheImageUrl: vi.fn() }))

const file = (type: string) => new Blob(["x"], { type })
const picture = {
  original: file("image/png"),
  preview: file("image/webp"),
  mime: "image/png",
  naturalWidth: 10,
  naturalHeight: 10,
}

beforeEach(() => upload.mockReset().mockResolvedValue({ ok: true }))

it("stores the original and its preview for the board", async () => {
  const stored = await storeForBoard("board-1", picture)
  expect(upload.mock.calls.map(([input]) => input)).toEqual([
    expect.objectContaining({
      imageId: stored.imageId,
      mime: "image/png",
      boardId: "board-1",
    }),
    expect.objectContaining({
      imageId: stored.thumbId,
      mime: "image/webp",
      boardId: "board-1",
    }),
  ])
  expect(stored).not.toHaveProperty("original")
})

it("says whose storage is full", async () => {
  upload.mockResolvedValue({ ok: false, reason: "storage_full" })
  const stored = storeForBoard("board-1", picture)
  await expect(stored).rejects.toThrow(UploadRefused)
  await expect(stored).rejects.toThrow("board's owner is full")
})

it("does not blame access when the server failed", async () => {
  upload.mockResolvedValue({ ok: false })
  await expect(storeForBoard("board-1", picture)).rejects.not.toThrow(
    UploadRefused
  )
})

it("puts a new item on top", () => {
  const state = { ...createEmptyState(), zCounter: 7 }
  const data = {
    id: "n",
    folderId: "f",
    content: "",
    color: "yellow",
    font: "sans",
    fontSize: "m",
    x: 1,
    y: 2,
  } as const
  const next = addToBoard(state, { kind: "notes", data })
  expect(next.notes).toEqual([{ ...data, z: next.zCounter }])
  expect(next.zCounter).toBeGreaterThan(7)
})
