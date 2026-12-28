import type { BoardImage, Bookmark, Folder, Note } from "./types"

export type Camera = {
  x: number
  y: number
  zoom: number
}

export type Rect = {
  x: number
  y: number
  width: number
  height: number
}

export type BoardItemModel =
  | { id: string; kind: "folder"; data: Folder }
  | { id: string; kind: "bookmark"; data: Bookmark }
  | { id: string; kind: "note"; data: Note }
  | { id: string; kind: "image"; data: BoardImage }

export type LiveResize = {
  x: number
  width: number
  height: number
}

export function screenToBoard(
  screenX: number,
  screenY: number,
  camera: Camera,
  viewport: DOMRect
): { x: number; y: number } {
  return {
    x: (screenX - viewport.left - camera.x) / camera.zoom,
    y: (screenY - viewport.top - camera.y) / camera.zoom,
  }
}

export function normalizeRect(
  a: { x: number; y: number },
  b: { x: number; y: number }
): Rect {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return {
    x,
    y,
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  }
}

export function intersects(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  )
}

export function pointInRect(x: number, y: number, rect: Rect): boolean {
  return (
    x >= rect.x &&
    x <= rect.x + rect.width &&
    y >= rect.y &&
    y <= rect.y + rect.height
  )
}

export function aabbBetweenCenters(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): Rect {
  const acx = a.x + a.width / 2
  const acy = a.y + a.height / 2
  const bcx = b.x + b.width / 2
  const bcy = b.y + b.height / 2
  return normalizeRect({ x: acx, y: acy }, { x: bcx, y: bcy })
}

export const FOLDER_SIZE = { width: 200, height: 185 }
export const BOOKMARK_SIZE = { width: 480, height: 252 }
export const NOTE_SIZE = { width: 300, height: 300 }
export const IMAGE_FIT_SIZE = 480
export const MIN_BOOKMARK_SIZE = { width: 220, height: 120 }
export const MIN_NOTE_SIZE = { width: 160, height: 120 }
export const MIN_IMAGE_SIZE = { width: 80, height: 80 }
export const RESIZE_HANDLE_SIZE = 20

export function fitImageToWidth(
  naturalWidth: number,
  naturalHeight: number,
  target = IMAGE_FIT_SIZE
): { width: number; height: number } {
  const ratio = naturalWidth / naturalHeight
  if (ratio >= 1) {
    return { width: target, height: Math.round(target / ratio) }
  }
  return { width: Math.round(target * ratio), height: target }
}

export function getBoardItemRect(item: BoardItemModel): Rect {
  if (item.kind === "folder") {
    return {
      x: item.data.x,
      y: item.data.y,
      width: FOLDER_SIZE.width,
      height: FOLDER_SIZE.height,
    }
  }

  const size =
    item.kind === "note"
      ? {
          width: item.data.width ?? NOTE_SIZE.width,
          height: item.data.height ?? NOTE_SIZE.height,
        }
      : item.kind === "image"
        ? item.data.width && item.data.height
          ? { width: item.data.width, height: item.data.height }
          : fitImageToWidth(item.data.naturalWidth, item.data.naturalHeight)
        : {
            width: item.data.width ?? BOOKMARK_SIZE.width,
            height: item.data.height ?? BOOKMARK_SIZE.height,
          }

  return { x: item.data.x, y: item.data.y, ...size }
}

export type Direction = "up" | "down" | "left" | "right"

export const DIRECTION_VECTORS: Record<Direction, { x: number; y: number }> = {
  right: { x: 1, y: 0 },
  left: { x: -1, y: 0 },
  down: { x: 0, y: 1 },
  up: { x: 0, y: -1 },
}

/**
 * Spatial keyboard navigation: the best candidate when moving focus from one
 * item in a direction. Candidates must sit strictly ahead on the direction
 * axis; scoring penalizes perpendicular drift 3× so an arrow picks the item
 * the eye would call "the next one over", not the geometrically closest.
 */
export function findNearestInDirection(
  items: readonly { id: string; rect: Rect }[],
  fromId: string,
  direction: Direction
): string | null {
  const from = items.find((item) => item.id === fromId)
  if (!from) return null
  const fromCx = from.rect.x + from.rect.width / 2
  const fromCy = from.rect.y + from.rect.height / 2
  const vector = DIRECTION_VECTORS[direction]

  let bestId: string | null = null
  let bestScore = Infinity
  for (const item of items) {
    if (item.id === fromId) continue
    const cx = item.rect.x + item.rect.width / 2
    const cy = item.rect.y + item.rect.height / 2
    const ahead = (cx - fromCx) * vector.x + (cy - fromCy) * vector.y
    if (ahead <= 0) continue
    const drift = Math.abs((cx - fromCx) * vector.y - (cy - fromCy) * vector.x)
    const score = ahead + drift * 3
    if (score < bestScore) {
      bestScore = score
      bestId = item.id
    }
  }
  return bestId
}

export function hitTestBoardItems(
  items: readonly BoardItemModel[],
  boardX: number,
  boardY: number
): BoardItemModel | null {
  let top: BoardItemModel | null = null
  for (const item of items) {
    if (top && item.data.z <= top.data.z) continue
    if (pointInRect(boardX, boardY, getBoardItemRect(item))) top = item
  }
  return top
}

export function isInBottomRightResizeZone(
  boardX: number,
  boardY: number,
  rect: Rect,
  handleSize: number = RESIZE_HANDLE_SIZE
): boolean {
  return pointInRect(boardX, boardY, {
    x: rect.x + rect.width - handleSize,
    y: rect.y + rect.height - handleSize,
    width: handleSize,
    height: handleSize,
  })
}

export function clampBottomRightResize(
  origin: Rect,
  boardDx: number,
  boardDy: number,
  minSize: { width: number; height: number },
  aspectRatio?: number
): LiveResize {
  let width = origin.width + boardDx
  let height = origin.height + boardDy

  if (aspectRatio) {
    if (width >= height * aspectRatio) height = width / aspectRatio
    else width = height * aspectRatio
  }

  if (width < minSize.width) {
    width = minSize.width
    if (aspectRatio) height = width / aspectRatio
  }
  if (height < minSize.height) {
    height = minSize.height
    if (aspectRatio) width = height * aspectRatio
  }

  return { x: origin.x, width, height }
}

export function withLiveResize(
  item: BoardItemModel,
  resize: LiveResize | undefined
): BoardItemModel {
  if (!resize || item.kind === "folder") return item
  return {
    ...item,
    data: {
      ...item.data,
      x: resize.x,
      width: resize.width,
      height: resize.height,
    },
  } as BoardItemModel
}

/**
 * Wide enough that people do not run into either end. Beyond 64x, browsers
 * round item positions to more than a screen pixel (they lay out in 1/64 px).
 */
export const MIN_ZOOM = 0.02
export const MAX_ZOOM = 64
/** Fit never magnifies a few small items more than this. */
const FIT_MAX_ZOOM = 2
/** The first view on a phone stays readable, even if items are cut off. */
const FIRST_VIEW_MIN_ZOOM = 0.25
/** Common zoom levels offered in the zoom menu (percent). */
export const ZOOM_PRESET_PERCENTS = [
  10, 25, 50, 75, 100, 125, 150, 200, 400,
] as const
export const DRAG_THRESHOLD = 5

/** Browsers report a trackpad pinch as `deltaY = -100 * ln(scale)`. */
const PINCH_RATE = 1 / 100
/**
 * Most one pinch event may count for. A mouse wheel with Ctrl looks the same
 * as a pinch but reports 100 or more per notch; this makes a notch ~16%.
 */
const PINCH_MAX_DELTA = 15
/** Cmd + scroll reports scrolled pixels, which add up much faster. */
const SCROLL_ZOOM_RATE = 0.0015

/** How much a wheel event multiplies the zoom by, or null when it pans. */
export function wheelZoomScale({
  deltaY,
  ctrlKey,
  metaKey,
}: Pick<WheelEvent, "deltaY" | "ctrlKey" | "metaKey">): number | null {
  // Browsers set ctrlKey on a pinch, also on a Mac.
  if (ctrlKey) {
    const delta = Math.max(-PINCH_MAX_DELTA, Math.min(PINCH_MAX_DELTA, deltaY))
    return Math.exp(-delta * PINCH_RATE)
  }
  return metaKey ? Math.exp(-deltaY * SCROLL_ZOOM_RATE) : null
}

/** Zoom while keeping what is under `point` (viewport px) in place. */
export function cameraZoomAround(
  camera: Camera,
  nextZoom: number,
  point: { x: number; y: number }
): Camera {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nextZoom))
  const boardX = (point.x - camera.x) / camera.zoom
  const boardY = (point.y - camera.y) / camera.zoom
  return { zoom, x: point.x - boardX * zoom, y: point.y - boardY * zoom }
}

/**
 * Zoom around the viewport center so content under the middle of the screen
 * stays put while the scale changes.
 */
export function cameraZoomAroundViewportCenter(
  camera: Camera,
  nextZoom: number,
  viewport: Pick<DOMRect, "width" | "height">
): Camera {
  return cameraZoomAround(camera, nextZoom, {
    x: viewport.width / 2,
    y: viewport.height / 2,
  })
}

/**
 * Two-finger pan + pinch: keep the board point under `prevCentroid` mapped to
 * `nextCentroid` after scaling zoom by the finger-distance ratio.
 */
export function cameraFromTouchPinchPan(
  camera: Camera,
  viewport: Pick<DOMRect, "left" | "top">,
  prevCentroid: { x: number; y: number },
  nextCentroid: { x: number; y: number },
  prevDistance: number,
  nextDistance: number
): Camera {
  const scale =
    prevDistance > 0 && nextDistance > 0 ? nextDistance / prevDistance : 1
  const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, camera.zoom * scale))

  const prevCx = prevCentroid.x - viewport.left
  const prevCy = prevCentroid.y - viewport.top
  const boardX = (prevCx - camera.x) / camera.zoom
  const boardY = (prevCy - camera.y) / camera.zoom

  const nextCx = nextCentroid.x - viewport.left
  const nextCy = nextCentroid.y - viewport.top
  return {
    zoom: nextZoom,
    x: nextCx - boardX * nextZoom,
    y: nextCy - boardY * nextZoom,
  }
}

/**
 * The camera a fraction `t` (0..1) of the way between two others. Zoom moves
 * by equal ratios, which looks steady, and the pan follows it so the point
 * both cameras agree on stays still, as in a pinch.
 */
export function cameraBetween(from: Camera, to: Camera, t: number): Camera {
  if (t >= 1) return to
  const zoom = from.zoom * (to.zoom / from.zoom) ** t
  const progress =
    Math.abs(to.zoom - from.zoom) < 1e-6
      ? t
      : (zoom - from.zoom) / (to.zoom - from.zoom)
  return {
    zoom,
    x: from.x + (to.x - from.x) * progress,
    y: from.y + (to.y - from.y) * progress,
  }
}

/** Dot spacing in board units; the CSS tile in `.markx-dot-grid` matches. */
export const GRID_SIZE = 20
/** Below this many screen px between dots, every other dot is dropped. */
const GRID_MIN_SPACING = 14

/**
 * Where to draw one screenful of the repeating dot grid so it looks attached
 * to the board: a scale for the tile, and an offset within a single tile.
 */
export function gridPlacement({ x, y, zoom }: Camera): {
  x: number
  y: number
  scale: number
} {
  let scale = zoom
  while (GRID_SIZE * scale < GRID_MIN_SPACING) scale *= 2
  while (GRID_SIZE * scale >= GRID_MIN_SPACING * 2) scale /= 2
  const spacing = GRID_SIZE * scale
  const offset = (value: number) =>
    (((value % spacing) + spacing) % spacing) - spacing
  return { x: offset(x), y: offset(y), scale }
}

/**
 * How many times the outline of selected items must double to stay visible,
 * since it shrinks with the board. 0 while their own border is enough.
 */
export function farOutlineLevel(zoom: number): number {
  return zoom >= 0.3 ? 0 : Math.min(4, Math.floor(Math.log2(0.3 / zoom)) + 1)
}

/** Average of active pointer screen positions. */
export function pointerCentroid(
  pointers: Iterable<{ x: number; y: number }>
): { x: number; y: number } | null {
  let count = 0
  let sx = 0
  let sy = 0
  for (const p of pointers) {
    sx += p.x
    sy += p.y
    count++
  }
  if (count === 0) return null
  return { x: sx / count, y: sy / count }
}

/** Distance between the first two pointer screen positions. */
export function pointerDistance(
  pointers: Iterable<{ x: number; y: number }>
): number {
  let a: { x: number; y: number } | undefined
  let b: { x: number; y: number } | undefined
  for (const p of pointers) {
    if (!a) {
      a = p
      continue
    }
    b = p
    break
  }
  if (!a || !b) return 0
  return Math.hypot(b.x - a.x, b.y - a.y)
}

/** Smallest rect around every item, or null for an empty board. */
export function boardBounds(items: readonly BoardItemModel[]): Rect | null {
  if (items.length === 0) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const item of items) {
    const r = getBoardItemRect(item)
    minX = Math.min(minX, r.x)
    minY = Math.min(minY, r.y)
    maxX = Math.max(maxX, r.x + r.width)
    maxY = Math.max(maxY, r.y + r.height)
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/**
 * Frame all items in the viewport with padding. Empty boards fall back to a
 * comfortable default camera.
 */
export function cameraFitContent(
  items: readonly BoardItemModel[],
  viewport: Pick<DOMRect, "width" | "height">,
  padding = 48
): Camera {
  const bounds = boardBounds(items)
  if (!bounds || viewport.width <= 0 || viewport.height <= 0) {
    return { x: 80, y: 40, zoom: 0.85 }
  }

  const contentW = Math.max(1, bounds.width)
  const contentH = Math.max(1, bounds.height)
  const availW = Math.max(1, viewport.width - padding * 2)
  const availH = Math.max(1, viewport.height - padding * 2)
  const zoom = Math.min(
    FIT_MAX_ZOOM,
    Math.max(MIN_ZOOM, Math.min(availW / contentW, availH / contentH))
  )
  const contentCx = bounds.x + bounds.width / 2
  const contentCy = bounds.y + bounds.height / 2
  return {
    zoom,
    x: viewport.width / 2 - contentCx * zoom,
    y: viewport.height / 2 - contentCy * zoom,
  }
}

/**
 * Fraction of the new item's own area that may be covered by an existing item
 * before a candidate slot counts as occupied. Cards are large (a bookmark is
 * 480x252), so demanding zero overlap would push new items far away on a busy
 * board. Allowing a slight graze keeps them close and still legible.
 */
export const SLOT_OVERLAP_LIMIT = 0.25

/** Diagonal step between candidate slots, as a fraction of the item's width. */
export const SLOT_STEP_RATIO = 0.08

/**
 * How much of `subject` is covered by `other`, as a fraction of `subject`'s
 * area. Returns 0 when they don't intersect, 1 when `subject` is fully covered.
 */
export function overlapRatio(subject: Rect, other: Rect): number {
  const area = subject.width * subject.height
  if (area <= 0) return 0

  const overlapWidth =
    Math.min(subject.x + subject.width, other.x + other.width) -
    Math.max(subject.x, other.x)
  const overlapHeight =
    Math.min(subject.y + subject.height, other.y + other.height) -
    Math.max(subject.y, other.y)

  if (overlapWidth <= 0 || overlapHeight <= 0) return 0
  return (overlapWidth * overlapHeight) / area
}

/**
 * Pick where to drop an item the user did not point at (sidebar button,
 * keyboard shortcut). Starts centred in the viewport, then steps diagonally
 * until the candidate is clear enough, stopping before it would leave the
 * visible area.
 *
 * `viewBounds` is the viewport expressed in board coordinates. The returned
 * point is the item's top-left corner, matching how items store `x`/`y`.
 *
 * When every candidate is blocked, falls back to the centred slot: an item that
 * overlaps is recoverable, an item off-screen looks like nothing happened.
 */
export function findEmptySlot(
  occupied: readonly Rect[],
  viewBounds: Rect,
  size: { width: number; height: number }
): { x: number; y: number } {
  const origin = {
    x: viewBounds.x + viewBounds.width / 2 - size.width / 2,
    y: viewBounds.y + viewBounds.height / 2 - size.height / 2,
  }

  const step = Math.max(1, Math.round(size.width * SLOT_STEP_RATIO))

  for (let i = 0; ; i += 1) {
    const candidate = {
      x: origin.x + step * i,
      y: origin.y + step * i,
      width: size.width,
      height: size.height,
    }

    // Stop once the candidate would extend past the visible area. The origin is
    // always tried, even on a viewport too small to contain the item.
    if (
      i > 0 &&
      (candidate.x + candidate.width > viewBounds.x + viewBounds.width ||
        candidate.y + candidate.height > viewBounds.y + viewBounds.height)
    ) {
      return origin
    }

    const blocked = occupied.some(
      (rect) => overlapRatio(candidate, rect) > SLOT_OVERLAP_LIMIT
    )
    if (!blocked) return { x: candidate.x, y: candidate.y }
  }
}

/**
 * First paint on a phone: fit every item, but never zoom in past `maxZoom`
 * (small boards would otherwise open huge).
 */
export function cameraFitContentAtMost(
  items: readonly BoardItemModel[],
  viewport: Pick<DOMRect, "width" | "height">,
  maxZoom: number,
  padding = 24
): Camera {
  const fit = cameraFitContent(items, viewport, padding)
  const zoom = Math.min(maxZoom, Math.max(FIRST_VIEW_MIN_ZOOM, fit.zoom))
  return zoom === fit.zoom
    ? fit
    : cameraZoomAroundViewportCenter(fit, zoom, viewport)
}

/** Whether any part of any item is in the view. */
export function cameraShowsAny(
  { x, y, zoom }: Camera,
  items: readonly BoardItemModel[],
  viewport: Pick<DOMRect, "width" | "height">
): boolean {
  const view = {
    x: -x / zoom,
    y: -y / zoom,
    width: viewport.width / zoom,
    height: viewport.height / zoom,
  }
  return items.some((item) => intersects(getBoardItemRect(item), view))
}

/** Keep the zoom; put the center of `rect` (board units) at the view center. */
export function cameraCenterOn(
  camera: Camera,
  rect: Rect,
  viewport: Pick<DOMRect, "width" | "height">
): Camera {
  return {
    ...camera,
    x: viewport.width / 2 - (rect.x + rect.width / 2) * camera.zoom,
    y: viewport.height / 2 - (rect.y + rect.height / 2) * camera.zoom,
  }
}

/**
 * Pan vertically so `rect` (board units) sits inside the visible band
 * [visibleTop, visibleBottom] (viewport px), e.g. above a virtual keyboard.
 * The top edge wins when the item is taller than the band.
 */
export function cameraToReveal(
  camera: Camera,
  rect: Rect,
  visibleTop: number,
  visibleBottom: number,
  margin = 12
): Camera {
  const top = camera.y + rect.y * camera.zoom
  const bottom = top + rect.height * camera.zoom
  let dy = 0
  if (bottom > visibleBottom - margin) dy = visibleBottom - margin - bottom
  if (top + dy < visibleTop + margin) dy = visibleTop + margin - top
  return dy === 0 ? camera : { ...camera, y: camera.y + dy }
}
