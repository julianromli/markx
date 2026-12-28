import { imageAssetIds } from "@/lib/markx/board-items"
import type { MarkxState } from "@/lib/markx/types"

function mergeById<T extends { id: string }>(
  local: readonly T[],
  cloud: readonly T[]
): T[] {
  const merged = new Map(cloud.map((item) => [item.id, item]))
  for (const item of local) {
    if (!merged.has(item.id)) merged.set(item.id, item)
  }
  return [...merged.values()]
}

/**
 * Merge non-overlapping workspace additions automatically.
 * Cloud wins when both devices changed the same entity.
 */
export function mergeWorkspaceStates(
  local: MarkxState,
  cloud: MarkxState
): MarkxState {
  return {
    folders: mergeById(local.folders, cloud.folders),
    bookmarks: mergeById(local.bookmarks, cloud.bookmarks),
    notes: mergeById(local.notes, cloud.notes),
    images: mergeById(local.images, cloud.images),
    hasOnboarded: local.hasOnboarded || cloud.hasOnboarded,
    zCounter: Math.max(local.zCounter, cloud.zCounter),
  }
}

/**
 * Soft-delete only asset ids that are not still referenced by the state
 * that will be written. Needed when a merge keeps a cloud image that the
 * client had queued for deletion.
 */
export function filterDeletedImageIdsForState(
  deletedImageIds: readonly string[] | undefined,
  state: MarkxState
): string[] {
  if (!deletedImageIds || deletedImageIds.length === 0) return []
  const retained = new Set(state.images.flatMap(imageAssetIds))
  return deletedImageIds.filter((id) => !retained.has(id))
}

/**
 * 3-way merge against the last adopted cloud snapshot.
 *
 * - Local-only adds (not in base) are kept.
 * - Cloud-only adds (not in base) are kept — this is what prevents an
 *   open tab from overwriting a bookmark the extension just wrote.
 * - Local deletes (in base, missing locally) are honored.
 * - Cloud deletes (in base, missing in cloud) are honored.
 * - Items both sides still have are merged field by field, see
 *   {@link mergeItem}.
 *
 * An item the cloud did not change keeps its local object, so adopting a
 * remote change only renders the cards that really changed.
 */
export function threeWayMergeWorkspaceStates(
  base: MarkxState,
  local: MarkxState,
  cloud: MarkxState
): MarkxState {
  return prepareThreeWayMerge(base, cloud)(local)
}

/**
 * {@link threeWayMergeWorkspaceStates} for many local states, such as every
 * undo step. What the cloud changed is worked out once, not once per state.
 */
export function prepareThreeWayMerge(
  base: MarkxState,
  cloud: MarkxState
): (local: MarkxState) => MarkxState {
  const folders = prepareById(base.folders, cloud.folders)
  const bookmarks = prepareById(base.bookmarks, cloud.bookmarks)
  const notes = prepareById(base.notes, cloud.notes)
  const images = prepareById(base.images, cloud.images)
  return (local) => ({
    folders: folders(local.folders),
    bookmarks: bookmarks(local.bookmarks),
    notes: notes(local.notes),
    images: images(local.images),
    hasOnboarded: local.hasOnboarded || cloud.hasOnboarded,
    zCounter: Math.max(local.zCounter, cloud.zCounter),
  })
}

function isSameItem<T extends object>(a: T, b: T): boolean {
  if (a === b) return true
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof T>
  return [...keys].every((key) => Object.is(a[key], b[key]))
}

/**
 * Combine two versions of one item that the cloud changed, so moving a card
 * here and editing it on another device both survive. When both sides changed
 * the same field, the local value wins: it is the one the user is looking at.
 */
function mergeItem<T extends object>(base: T, local: T, cloud: T): T {
  if (isSameItem(local, cloud)) return local
  if (isSameItem(local, base)) return cloud
  const merged = { ...cloud }
  const keys = new Set([...Object.keys(base), ...Object.keys(local)])
  for (const key of keys as Set<keyof T>) {
    if (Object.is(local[key], base[key])) continue
    if (key in local) merged[key] = local[key]
    else delete merged[key]
  }
  return merged
}

function prepareById<T extends { id: string }>(
  base: readonly T[],
  cloud: readonly T[]
): (local: readonly T[]) => T[] {
  const baseMap = new Map(base.map((item) => [item.id, item]))
  /** The base version of every item the cloud changed since. */
  const changed = new Map<string, T>()
  for (const item of cloud) {
    const before = baseMap.get(item.id)
    if (before && !isSameItem(item, before)) changed.set(item.id, before)
  }

  return (local) => {
    const localMap = new Map(local.map((item) => [item.id, item]))
    const kept = new Map<string, T>()
    // Cloud order first so remote additions land where the cloud put them.
    for (const item of cloud) {
      const mine = localMap.get(item.id)
      if (mine) {
        const before = changed.get(item.id)
        kept.set(item.id, before ? mergeItem(before, mine, item) : mine)
      } else if (!baseMap.has(item.id)) kept.set(item.id, item)
    }
    for (const item of local) {
      if (!kept.has(item.id) && !baseMap.has(item.id)) kept.set(item.id, item)
    }
    return [...kept.values()]
  }
}
