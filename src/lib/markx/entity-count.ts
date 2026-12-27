import type { MarkxState } from "@/lib/markx/types"

/** Total placeable entities in the workspace snapshot. */
export function countMarkxEntities(state: MarkxState): number {
  return (
    state.folders.length +
    state.bookmarks.length +
    state.notes.length +
    state.images.length
  )
}
