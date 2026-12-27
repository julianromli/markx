import type { BoardItemModel } from "./geometry"
import type { MarkxState } from "./types"

export type WorkspaceLocation =
  { mode: "home" } | { mode: "folder"; folderId: string }

export type ClassifiedItemIds = {
  folderIds: string[]
  bookmarkIds: string[]
  noteIds: string[]
  imageIds: string[]
}

const models = new WeakMap<BoardItemModel["data"], BoardItemModel>()

/**
 * The board model of an entity. Entities are never mutated, so each has one
 * model for life: an unchanged item stays `===` across state changes, and the
 * memoized board item skips it.
 */
function modelOf<TKind extends BoardItemModel["kind"]>(
  kind: TKind,
  data: Extract<BoardItemModel, { kind: TKind }>["data"]
): BoardItemModel {
  const known = models.get(data)
  if (known) return known
  const model = { id: data.id, kind, data } as BoardItemModel
  models.set(data, model)
  return model
}

export function selectWorkspaceItems(
  state: MarkxState,
  location: WorkspaceLocation
): BoardItemModel[] {
  const items: BoardItemModel[] = []
  const folderId = location.mode === "home" ? null : location.folderId
  if (folderId == null) {
    for (const folder of state.folders) items.push(modelOf("folder", folder))
  } else {
    for (const bookmark of state.bookmarks) {
      if (bookmark.folderId === folderId) {
        items.push(modelOf("bookmark", bookmark))
      }
    }
  }
  // Older saved notes and images may have no folderId at all.
  for (const note of state.notes) {
    if ((note.folderId ?? null) === folderId) items.push(modelOf("note", note))
  }
  for (const image of state.images) {
    if ((image.folderId ?? null) === folderId) {
      items.push(modelOf("image", image))
    }
  }
  return items
}

export function classifyItemIds(
  state: MarkxState,
  ids: readonly string[]
): ClassifiedItemIds {
  const selected = new Set(ids)
  return {
    folderIds: state.folders.filter((item) => selected.has(item.id)).map(idOf),
    bookmarkIds: state.bookmarks
      .filter((item) => selected.has(item.id))
      .map(idOf),
    noteIds: state.notes.filter((item) => selected.has(item.id)).map(idOf),
    imageIds: state.images.filter((item) => selected.has(item.id)).map(idOf),
  }
}

function idOf(item: { id: string }): string {
  return item.id
}
