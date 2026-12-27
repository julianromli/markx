import { getBoardItemRect, intersects } from "./geometry"
import type { BoardItemModel, Camera, Rect } from "./geometry"

/**
 * Viewport culling: which cards need content in the DOM, and which of those
 * need to be laid out and painted.
 *
 * Every item keeps its (empty, cheap) wrapper, so focus order, accessible
 * names, and `[data-board-item]` lookups never depend on the camera. Card
 * content mounts the first time it comes near the view, then stays mounted
 * and is only hidden, so coming back to it costs no React work.
 */

/** Smaller boards render in full; culling would only add bookkeeping. */
export const CULL_MIN_ITEMS = 100
/** Extra area on each side of the view, as a fraction of its size. */
const REGION_MARGIN = 0.5
/** Recompute after zooming in this far, so few hidden cards stay painted. */
const REGION_MAX_RATIO = 4
/** Cards mounted per frame, so revealing a full board never blocks input. */
export const MOUNT_BATCH = 16

export type CullState = {
  /** Items close enough to the view to be painted. */
  visible: ReadonlySet<string>
  /** Items whose content has been mounted at some point. */
  mounted: ReadonlySet<string>
}

export type Offset = { x: number; y: number }

export function viewRect(
  camera: Camera,
  size: { width: number; height: number }
): Rect {
  return {
    x: -camera.x / camera.zoom,
    y: -camera.y / camera.zoom,
    width: size.width / camera.zoom,
    height: size.height / camera.zoom,
  }
}

export function cullRegion(view: Rect): Rect {
  const dx = view.width * REGION_MARGIN
  const dy = view.height * REGION_MARGIN
  return {
    x: view.x - dx,
    y: view.y - dy,
    width: view.width + dx * 2,
    height: view.height + dy * 2,
  }
}

/** True while `region` still covers `view` without being wastefully large. */
export function regionCovers(region: Rect, view: Rect): boolean {
  return (
    view.x >= region.x &&
    view.y >= region.y &&
    view.x + view.width <= region.x + region.width &&
    view.y + view.height <= region.y + region.height &&
    region.width <= view.width * REGION_MAX_RATIO
  )
}

function sameIds(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false
  for (const id of a) if (!b.has(id)) return false
  return true
}

/**
 * One culling pass. Mounts at most `batch` new cards, those in view first,
 * and reports through `pending` whether another pass is needed.
 */
export function cullItems({
  items,
  view,
  region,
  previous,
  offsets,
  batch = MOUNT_BATCH,
}: {
  items: readonly BoardItemModel[]
  view: Rect
  region: Rect
  previous: CullState
  /** Live positions of items being dragged. */
  offsets?: ReadonlyMap<string, Offset>
  batch?: number
}): { state: CullState; pending: boolean } {
  const visible = new Set<string>()
  const inView: string[] = []
  const nearby: string[] = []
  for (const item of items) {
    const rect = getBoardItemRect(item)
    const live = offsets?.get(item.id)
    if (live) {
      rect.x = live.x
      rect.y = live.y
    }
    if (!intersects(region, rect)) continue
    visible.add(item.id)
    if (previous.mounted.has(item.id)) continue
    if (intersects(view, rect)) inView.push(item.id)
    else nearby.push(item.id)
  }

  const missing = [...inView, ...nearby]
  const mounted =
    missing.length > 0
      ? new Set([...previous.mounted, ...missing.slice(0, batch)])
      : previous.mounted
  const pending = missing.length > batch
  if (mounted === previous.mounted && sameIds(visible, previous.visible)) {
    return { state: previous, pending }
  }
  return { state: { visible, mounted }, pending }
}
