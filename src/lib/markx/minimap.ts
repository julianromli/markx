import { pointInRect } from "./geometry"
import type { Rect } from "./geometry"

/** Size of the map inside the zoom dock, in CSS px. */
export const MINIMAP_SIZE = { width: 200, height: 124 }
const PADDING = 10
/** How much of the view's outline stays on the map after panning far away. */
const VIEW_MIN_VISIBLE = 8
/**
 * Screen px of content that must be cut off before the map opens. It closes
 * only when nothing is, so panning along an edge does not flicker it.
 */
const OPEN_OVERFLOW = 24

/** Board coordinates to map px: `map = board * scale + offset`. */
export type MinimapFrame = { scale: number; x: number; y: number }

/** Whether the map is useful: part of the board is outside the view. */
export function minimapOpens(
  bounds: Rect | null,
  view: Rect,
  zoom: number,
  wasOpen: boolean
): boolean {
  if (!bounds || view.width <= 0 || view.height <= 0) return false
  const overflow = Math.max(
    view.x - bounds.x,
    view.y - bounds.y,
    bounds.x + bounds.width - (view.x + view.width),
    bounds.y + bounds.height - (view.y + view.height)
  )
  return overflow * zoom > (wasOpen ? 0 : OPEN_OVERFLOW)
}

/**
 * Frame the whole board on the map. The scale depends on the size of the view
 * but not on where it is, so the map stays still while panning.
 */
export function minimapFrame(bounds: Rect, view: Rect): MinimapFrame {
  const scale = Math.min(
    (MINIMAP_SIZE.width - PADDING * 2) / Math.max(1, bounds.width, view.width),
    (MINIMAP_SIZE.height - PADDING * 2) /
      Math.max(1, bounds.height, view.height)
  )
  return {
    scale,
    x: MINIMAP_SIZE.width / 2 - (bounds.x + bounds.width / 2) * scale,
    y: MINIMAP_SIZE.height / 2 - (bounds.y + bounds.height / 2) * scale,
  }
}

export function toMinimapRect(rect: Rect, frame: MinimapFrame): Rect {
  return {
    x: rect.x * frame.scale + frame.x,
    y: rect.y * frame.scale + frame.y,
    width: rect.width * frame.scale,
    height: rect.height * frame.scale,
  }
}

/** The view on the map, held at the edge when it is really further out. */
export function minimapViewRect(view: Rect, frame: MinimapFrame): Rect {
  const rect = toMinimapRect(view, frame)
  const hold = (start: number, length: number, size: number) =>
    Math.min(
      size - VIEW_MIN_VISIBLE,
      Math.max(VIEW_MIN_VISIBLE - length, start)
    )
  return {
    ...rect,
    x: hold(rect.x, rect.width, MINIMAP_SIZE.width),
    y: hold(rect.y, rect.height, MINIMAP_SIZE.height),
  }
}

/** The outline as shown on the map, back in board coordinates. */
export function minimapShownView(view: Rect, frame: MinimapFrame): Rect {
  const shown = minimapViewRect(view, frame)
  return {
    ...view,
    x: (shown.x - frame.x) / frame.scale,
    y: (shown.y - frame.y) / frame.scale,
  }
}

/**
 * A press on the map. Inside the view it picks the view up where it was
 * pressed; anywhere else it brings the view's center there. `grab` is added to
 * the pointer's board position to get the view's center.
 */
export function minimapGrab(
  point: { x: number; y: number },
  view: Rect
): { inside: boolean; grab: { x: number; y: number } } {
  const inside = pointInRect(point.x, point.y, view)
  return {
    inside,
    grab: inside
      ? {
          x: view.x + view.width / 2 - point.x,
          y: view.y + view.height / 2 - point.y,
        }
      : { x: 0, y: 0 },
  }
}
