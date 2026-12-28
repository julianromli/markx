import { describe, expect, it } from "vitest"

import {
  filterDeletedImageIdsForState,
  mergeWorkspaceStates,
  prepareThreeWayMerge,
  threeWayMergeWorkspaceStates,
} from "@/lib/markx/merge-workspace"
import { createEmptyState } from "@/lib/markx/seed"
import type { Bookmark, MarkxState } from "@/lib/markx/types"

function stateWithFolder(id: string, name = id): MarkxState {
  return {
    ...createEmptyState(),
    folders: [{ id, name, x: 0, y: 0, z: 1 }],
    zCounter: 1,
  }
}

function stateWithImage(imageId: string): MarkxState {
  return {
    ...createEmptyState(),
    images: [
      {
        id: "board-" + imageId,
        folderId: null,
        imageId,
        mime: "image/png",
        naturalWidth: 1,
        naturalHeight: 1,
        x: 0,
        y: 0,
        z: 1,
      },
    ],
    zCounter: 1,
  }
}

describe("mergeWorkspaceStates", () => {
  it("unions folders with different ids", () => {
    const local = stateWithFolder("laptop")
    const cloud = stateWithFolder("mobile")
    const merged = mergeWorkspaceStates(local, cloud)
    expect(merged.folders.map((folder) => folder.id)).toEqual([
      "mobile",
      "laptop",
    ])
  })

  it("keeps the cloud entity when ids collide", () => {
    const local = stateWithFolder("same", "local-name")
    const cloud = stateWithFolder("same", "cloud-name")
    const merged = mergeWorkspaceStates(local, cloud)
    expect(merged.folders).toHaveLength(1)
    expect(merged.folders[0]?.name).toBe("cloud-name")
  })

  it("takes the max zCounter and ORs hasOnboarded", () => {
    const local: MarkxState = {
      ...createEmptyState(),
      hasOnboarded: true,
      zCounter: 3,
    }
    const cloud: MarkxState = {
      ...createEmptyState(),
      hasOnboarded: false,
      zCounter: 9,
    }
    const merged = mergeWorkspaceStates(local, cloud)
    expect(merged.hasOnboarded).toBe(true)
    expect(merged.zCounter).toBe(9)
  })
})

describe("filterDeletedImageIdsForState", () => {
  it("drops delete ids that the written state still references", () => {
    const state = stateWithImage("keep-me")
    expect(filterDeletedImageIdsForState(["keep-me", "gone"], state)).toEqual([
      "gone",
    ])
  })

  it("returns an empty list when nothing was queued", () => {
    expect(
      filterDeletedImageIdsForState(undefined, createEmptyState())
    ).toEqual([])
  })
})

function bookmark(id: string, folderId = "f1"): Bookmark {
  return {
    id,
    folderId,
    url: `https://example.com/${id}`,
    title: id,
    x: 0,
    y: 0,
    z: 1,
  }
}

function stateWithBookmarks(ids: string[]): MarkxState {
  return {
    ...createEmptyState(),
    folders: [{ id: "f1", name: "F", x: 0, y: 0, z: 1 }],
    bookmarks: ids.map((id) => bookmark(id)),
    zCounter: 1,
  }
}

describe("threeWayMergeWorkspaceStates", () => {
  it("keeps a cloud-only add (extension bookmark) and a local-only add", () => {
    const base = stateWithBookmarks(["shared"])
    const local = stateWithBookmarks(["shared", "local-add"])
    const cloud = stateWithBookmarks(["shared", "extension-add"])
    const merged = threeWayMergeWorkspaceStates(base, local, cloud)
    expect(merged.bookmarks.map((item) => item.id)).toEqual([
      "shared",
      "extension-add",
      "local-add",
    ])
  })

  it("honors a local delete and a cloud delete", () => {
    const base = stateWithBookmarks(["keep", "local-deleted", "cloud-deleted"])
    const local = stateWithBookmarks(["keep", "cloud-deleted"])
    const cloud = stateWithBookmarks(["keep", "local-deleted"])
    const merged = threeWayMergeWorkspaceStates(base, local, cloud)
    expect(merged.bookmarks.map((item) => item.id)).toEqual(["keep"])
  })

  it("merges one entity field by field, and local wins a shared field", () => {
    const base = stateWithFolder("same", "base-name")
    const local = stateWithFolder("same", "local-name")
    const cloud = stateWithFolder("same", "cloud-name")
    local.folders[0].x = 500
    cloud.folders[0].y = 300
    const merged = threeWayMergeWorkspaceStates(base, local, cloud)
    expect(merged.folders).toEqual([
      { id: "same", name: "local-name", x: 500, y: 300, z: 1 },
    ])
  })

  it("keeps the local entity when only the other side is unchanged", () => {
    const base = stateWithFolder("same")
    const local = stateWithFolder("same", "renamed")
    const cloud = stateWithFolder("same")
    const merged = threeWayMergeWorkspaceStates(base, local, cloud)
    expect(merged.folders[0]).toBe(local.folders[0])
  })
})

describe("prepareThreeWayMerge", () => {
  it("gives each local state its own result", () => {
    const base = stateWithBookmarks(["changed", "same", "gone"])
    const cloud = stateWithBookmarks(["changed", "same", "new"])
    cloud.bookmarks[0].title = "cloud"
    const merge = prepareThreeWayMerge(base, cloud)

    const moved = stateWithBookmarks(["changed", "same", "gone"])
    moved.bookmarks[0].x = 50
    const deleted = stateWithBookmarks(["same", "gone", "mine"])

    const first = merge(moved)
    expect(first.bookmarks.map((item) => item.id)).toEqual([
      "changed",
      "same",
      "new",
    ])
    expect(first.bookmarks[0]).toMatchObject({ title: "cloud", x: 50 })
    // Unchanged cards keep their object, so they do not render again.
    expect(first.bookmarks[1]).toBe(moved.bookmarks[1])

    expect(merge(deleted).bookmarks.map((item) => item.id)).toEqual([
      "same",
      "new",
      "mine",
    ])
    expect(merge(moved)).toEqual(first)
  })
})
