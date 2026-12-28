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
/** Simple cards are cheaper, so more of them fit in a frame. */
export const SIMPLE_MOUNT_BATCH = 32
/**
 * Below the first zoom, cards mount in their simple version; from the second
 * they are upgraded. The gap keeps a small zoom wobble from doing either.
 */
const FAR_ZOOM = 0.4
const NEAR_ZOOM = 0.45

export type CullState = {
  /** Items close enough to the view to be painted. */
  visible: ReadonlySet<string>
  /** Items whose content has been mounted at some point. */
  mounted: ReadonlySet<string>
  /**
   * Items mounted with full detail. The rest of `mounted` shows a simple
   * card. Never downgraded: swapping back would cost more than it saves.
   */
  detailed: ReadonlySet<string>
}

/** Whether the board counts as seen from far away at this zoom. */
export function isFarZoom(zoom: number, wasFar: boolean): boolean {
  return zoom < (wasFar ? NEAR_ZOOM : FAR_ZOOM)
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

/** Whether any part of any item is in the view. */
export function cameraShowsAny(
  camera: Camera,
  items: readonly BoardItemModel[],
  size: { width: number; height: number }
): boolean {
  const view = viewRect(camera, size)
  return items.some((item) => intersects(getBoardItemRect(item), view))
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
 * One culling pass. Mounts (or, up close, upgrades) at most `batch` cards,
 * those in view first, and reports through `pending` whether another pass is
 * needed.
 */
export function cullItems({
  items,
  view,
  region,
  previous,
  offsets,
  far = false,
  batch = far ? SIMPLE_MOUNT_BATCH : MOUNT_BATCH,
}: {
  items: readonly BoardItemModel[]
  view: Rect
  region: Rect
  previous: CullState
  /** Live positions of items being dragged. */
  offsets?: ReadonlyMap<string, Offset>
  /** Mount simple cards; see {@link isFarZoom}. */
  far?: boolean
  batch?: number
}): { state: CullState; pending: boolean } {
  const ready = far ? previous.mounted : previous.detailed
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
    if (ready.has(item.id)) continue
    if (intersects(view, rect)) inView.push(item.id)
    else nearby.push(item.id)
  }

  const missing = [...inView, ...nearby]
  const pending = missing.length > batch
  if (missing.length === 0 && sameIds(visible, previous.visible)) {
    return { state: previous, pending }
  }
  const added = missing.slice(0, batch)
  const extend = (ids: ReadonlySet<string>) =>
    added.length > 0 ? new Set([...ids, ...added]) : ids
  return {
    state: {
      visible,
      mounted: extend(previous.mounted),
      detailed: far ? previous.detailed : extend(previous.detailed),
    },
    pending,
  }
}
