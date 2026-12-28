import { describe, expect, it, vi } from "vitest"

import { createMarkxStore } from "@/lib/markx/store"
import type { MarkxStoreDependencies } from "@/lib/markx/store"
import { createEmptyState } from "@/lib/markx/state"
import type { LinkMetadata } from "@/lib/markx/types"

function makeStore(enrich?: MarkxStoreDependencies["enrich"]) {
  return createMarkxStore({
    storage: {
      load: vi.fn(async () => createEmptyState()),
      save: vi.fn(async () => {}),
    },
    enrich: enrich ?? vi.fn(async () => ({ title: "", faviconUrl: "" })),
    sweepOrphanImages: vi.fn(async () => {}),
  })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

describe("one undo history", () => {
  it("MX-05 toast Undo after Cmd+Z does not duplicate a deleted bookmark", () => {
    const store = makeStore()
    const folder = store.actions.createFolder(0, 0, "F")
    const bookmark = store.actions.createBookmark(folder.id, "a.com", 0, 0)!

    store.actions.deleteBookmarks([bookmark.id])
    const entry = store.actions.lastEntryId()
    store.actions.undo() // keyboard or header Undo
    const undone = store.actions.undoEntry(entry) // then the toast Undo

    expect(undone).toBe(false)
    const copies = store
      .getState()
      .bookmarks.filter((b) => b.id === bookmark.id)
    expect(copies).toHaveLength(1)
  })

  it("MX-05 toast Undo restores the delete when it is still the latest step", () => {
    const store = makeStore()
    const folder = store.actions.createFolder(0, 0, "F")
    const bookmark = store.actions.createBookmark(folder.id, "a.com", 0, 0)!
    store.actions.deleteBookmarks([bookmark.id])
    expect(store.actions.undoEntry(store.actions.lastEntryId())).toBe(true)
    expect(store.getState().bookmarks.map((b) => b.id)).toEqual([bookmark.id])
    expect(store.getHistory().canRedo).toBe(true)
  })

  it("MX-05b toast Undo does not restore a bookmark into a folder that no longer exists", () => {
    const store = makeStore()
    const folder = store.actions.createFolder(0, 0, "F")
    const bookmark = store.actions.createBookmark(folder.id, "a.com", 0, 0)!
    store.actions.deleteBookmarks([bookmark.id])
    const entry = store.actions.lastEntryId()
    store.actions.deleteFolders([folder.id])
    expect(store.actions.undoEntry(entry)).toBe(false)
    expect(store.getState().folders.map((f) => f.id)).not.toContain(folder.id)

    const folderIds = new Set(store.getState().folders.map((f) => f.id))
    const orphans = store
      .getState()
      .bookmarks.filter((b) => !folderIds.has(b.folderId))
    expect(orphans).toHaveLength(0)
  })

  it("MX-07 redo of a bookmark created while enrich was pending does not leave a stuck loading shimmer", async () => {
    const pending = deferred<LinkMetadata>()
    const store = makeStore(vi.fn(() => pending.promise))
    const folder = store.actions.createFolder(0, 0, "F")
    const bookmark = store.actions.createBookmark(folder.id, "a.com", 0, 0)!

    store.actions.undo()
    pending.resolve({ title: "Arrived late", faviconUrl: "" })
    await Promise.resolve()
    await Promise.resolve()
    store.actions.redo()

    const restored = store
      .getState()
      .bookmarks.find((b) => b.id === bookmark.id)
    expect(restored?.enrichStatus).not.toBe("pending")
    expect(restored?.title).toBe("Arrived late")
  })
})

describe("store item actions", () => {
  it("changes a folder's name and color in one undo step", () => {
    const store = makeStore()
    const { id } = store.actions.createFolder(0, 0, "F", "pink")
    store.actions.updateFolder(id, { name: "G", color: "yellow" })
    expect(store.getState().folders[0]).toMatchObject({
      name: "G",
      color: "yellow",
    })
    store.actions.undo()
    expect(store.getState().folders[0]).toMatchObject({
      name: "F",
      color: "pink",
    })
  })

  it("MX-06 createBookmark returns null instead of throwing on a bad link", () => {
    const store = makeStore()
    const folder = store.actions.createFolder(0, 0, "F")
    for (const text of ["https://", "my reading list", "https://[x"]) {
      expect(() =>
        store.actions.createBookmark(folder.id, text, 0, 0)
      ).not.toThrow()
      expect(store.actions.createBookmark(folder.id, text, 0, 0)).toBeNull()
    }
    expect(store.getState().bookmarks).toHaveLength(0)
  })

  it("MX-15 moving a note and a bookmark together is one undo step", () => {
    const store = makeStore()
    const from = store.actions.createFolder(0, 0, "From")
    const to = store.actions.createFolder(300, 0, "To")
    const note = store.actions.createNote(0, 0, from.id)
    const bookmark = store.actions.createBookmark(from.id, "a.com", 0, 0)!
    store.actions.moveItems([note.id, bookmark.id], {
      mode: "folder",
      folderId: to.id,
    })
    store.actions.undo()
    expect(store.getState().notes[0]?.folderId).toBe(from.id)
    expect(store.getState().bookmarks[0]?.folderId).toBe(from.id)
  })

  it("MX-15 moveItems moves a note from a folder to Home in one undo step", () => {
    const store = makeStore()
    const folder = store.actions.createFolder(0, 0, "F")
    const note = store.actions.createNote(0, 0, folder.id)
    expect(store.actions.moveItems([note.id], { mode: "home" })).toEqual({
      moved: 1,
      skipped: 0,
    })
    expect(store.getState().notes[0]?.folderId).toBeNull()
    store.actions.undo()
    expect(store.getState().notes[0]?.folderId).toBe(folder.id)
  })
})
