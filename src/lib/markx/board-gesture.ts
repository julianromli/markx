import {
  DRAG_THRESHOLD,
  MIN_BOOKMARK_SIZE,
  MIN_IMAGE_SIZE,
  MIN_NOTE_SIZE,
  RESIZE_HANDLE_SIZE,
  cameraFromTouchPinchPan,
  clampBottomRightResize,
  getBoardItemRect,
  hitTestBoardItems,
  intersects,
  normalizeRect,
  pointInRect,
  pointerCentroid,
  pointerDistance,
  screenToBoard,
} from "./geometry"
import type { BoardItemModel, Camera, LiveResize, Rect } from "./geometry"

/**
 * Board gesture machine: turns raw pointer input into board intents.
 *
 * It owns no DOM and no React state. `Board` feeds it pointer events plus a
 * context snapshot and executes the returned effects. Previews (camera,
 * offsets, marquee, live resize) are effects too, so a test can drive a whole
 * gesture and assert what would be committed.
 */

type Point = { x: number; y: number }

export type ScreenRect = {
  left: number
  top: number
  right: number
  bottom: number
}

export type GestureContext = {
  items: readonly BoardItemModel[]
  selectedIds: ReadonlySet<string>
  editingId?: string
  camera: Camera
  /** Viewport rect in screen coordinates (`getBoundingClientRect`). */
  viewport: { left: number; top: number; width: number; height: number }
  /** Coarse pointer (touch): bigger resize hit zone. */
  coarse: boolean
  /** Phone layout: drop target is the delete dock instead of the trash. */
  mobileDock: boolean
  trashRect: ScreenRect | null
  dockRect: ScreenRect | null
  /**
   * Phone select mode: a tap adds or removes an item, and a one-finger drag
   * on blank space draws a marquee instead of panning.
   */
  touchSelectMode?: boolean
  /**
   * View-only board: items cannot be moved, resized, or selected. A press on
   * an item pans the board instead (a double press still opens it).
   */
  readOnly?: boolean
}

export type PointerInput = {
  pointerId: number
  pointerType: string
  button: number
  x: number
  y: number
  time: number
  altKey?: boolean
  metaKey?: boolean
  ctrlKey?: boolean
  shiftKey?: boolean
}

export type GestureEffect =
  | { type: "select"; ids: Set<string> }
  | { type: "open"; id: string }
  | { type: "raise"; ids: string[] }
  | { type: "capture"; pointerIds: number[] }
  | { type: "release"; pointerId: number }
  | { type: "camera"; camera: Camera }
  | { type: "marquee"; rect: Rect | null }
  | { type: "liveOffsets"; offsets: Map<string, Point> }
  | { type: "liveResize"; resize: Map<string, LiveResize> }
  | { type: "moveStart"; count: number }
  | { type: "moveEnd" }
  | { type: "trashArmed"; armed: boolean }
  /** Call {@link BoardGesture.tick} after `delayMs` (dock dwell). */
  | { type: "armLater"; delayMs: number }
  | { type: "commitMove"; updates: Array<{ id: string; x: number; y: number }> }
  | { type: "commitResize"; id: string; rect: LiveResize }
  | { type: "trashDrop"; ids: string[] }
  | { type: "blankPress" }
  | { type: "flush" }

type DragMode = "pan" | "marquee" | "move" | "pending" | "resize" | "touchPan"

type Drag = {
  mode: DragMode
  pointerId: number
  startScreen: Point
  startBoard: Point
  originCamera: Camera
  itemId?: string
  origins?: Map<string, Point>
  originRect?: Rect
  minSize?: { width: number; height: number }
  aspectRatio?: number
  resizeRect?: LiveResize
  lastCentroid?: Point
  lastDistance?: number
  armed?: boolean
  /** When the pointer entered the phone delete dock, or null. */
  overDockSince?: number | null
  lastPointer?: Point
  /** Marquee adds to the selection that existed when it started. */
  baseSelection?: Set<string>
  /** What was selected before a marquee's press, for Escape. */
  selectionBefore?: ReadonlySet<string>
  /** Select mode: a tap (no drag) on an already selected item deselects it. */
  deselectOnTap?: boolean
  /** Latest move, replayed when the board moves under a still pointer. */
  lastInput?: PointerInput
  /** How close to each edge the pointer must be to pan. See `widenEdgeLimits`. */
  edgeLimits?: Edges
  /** How long the pointer has been at an edge. */
  edgeHeldMs?: number
  /** The board panned by itself, so a cancel has to put the view back. */
  edgePanned?: boolean
}

type Edges = { left: number; top: number; right: number; bottom: number }

export const DOUBLE_CLICK_MS = 350
/**
 * The phone dock must be held for a moment before it arms, so a drag that
 * merely passes near the bottom edge does not delete anything.
 */
export const DOCK_ARM_DWELL_MS = 180

/** A drag this close to an edge of the view (screen px) pans the board. */
export const EDGE_PAN_ZONE = 40
/** Pan speed at the edge itself and beyond it, in screen px per second. */
export const EDGE_PAN_SPEED = 900
/** Passing through the zone, on the way to the trash for one, does not pan. */
export const EDGE_PAN_DWELL_MS = 150
/** No panning this close to where a drop deletes. */
const EDGE_PAN_TRASH_MARGIN = 32
/** A late frame (a busy tab) must not throw the board across the screen. */
const EDGE_PAN_MAX_STEP_MS = 50

function edgeDistances(e: Point, { viewport: v }: GestureContext): Edges {
  return {
    left: e.x - v.left,
    top: e.y - v.top,
    right: v.left + v.width - e.x,
    bottom: v.top + v.height - e.y,
  }
}

/**
 * Where the pan starts at each edge. Something picked up inside the zone must
 * not pan at once, so there it starts at the pointer, and moves out to the
 * full zone as the pointer moves away from the edge.
 */
function widenEdgeLimits(limits: Edges | undefined, at: Edges): Edges {
  const widen = (edge: keyof Edges) =>
    Math.max(limits?.[edge] ?? -Infinity, Math.min(EDGE_PAN_ZONE, at[edge]))
  return {
    left: widen("left"),
    top: widen("top"),
    right: widen("right"),
    bottom: widen("bottom"),
  }
}

function toViewportRect(ctx: GestureContext): DOMRect {
  const { left, top, width, height } = ctx.viewport
  return { left, top, width, height, x: left, y: top } as DOMRect
}

function inScreenRect(x: number, y: number, r: ScreenRect | null): boolean {
  return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
}

/**
 * Bottom-right resize hit zone in board units. Fine pointers keep the small
 * desktop zone. Coarse pointers get a 44 CSS px zone, capped at 45% of each
 * side so a small card at low zoom still has room to be moved.
 */
export function resizeZoneSize(
  rect: { width: number; height: number },
  coarse: boolean,
  zoom: number
): { width: number; height: number } {
  if (!coarse) return { width: RESIZE_HANDLE_SIZE, height: RESIZE_HANDLE_SIZE }
  const size = Math.max(RESIZE_HANDLE_SIZE, 44 / zoom)
  return {
    width: Math.min(size, rect.width * 0.45),
    height: Math.min(size, rect.height * 0.45),
  }
}

export class BoardGesture {
  private pointers = new Map<number, Point>()
  private drag: Drag | null = null
  private lastClick: { id: string; time: number } | null = null
  /** Second tap of a double tap, until the finger lifts. */
  private pendingOpen:
    | (Point & {
        id: string
        pointerId: number
        time: number
      })
    | null = null
  anchorId: string | null = null

  get mode(): DragMode | null {
    return this.drag?.mode ?? null
  }

  get activePointerCount(): number {
    return this.pointers.size
  }

  pointerDown(e: PointerInput, ctx: GestureContext): GestureEffect[] {
    this.pointers.set(e.pointerId, { x: e.x, y: e.y })
    this.pendingOpen = null

    if (this.pointers.size >= 2) return this.beginTouchPan(e.pointerId, ctx)
    if (this.drag != null) return []

    const cam = ctx.camera
    const base = {
      pointerId: e.pointerId,
      startScreen: { x: e.x, y: e.y },
      originCamera: { ...cam },
    }

    if (e.button === 1 || (e.button === 0 && e.altKey)) {
      this.drag = { ...base, mode: "pan", startBoard: { x: 0, y: 0 } }
      return [{ type: "capture", pointerIds: [e.pointerId] }]
    }
    if (e.button !== 0) return []

    const boardPoint = screenToBoard(e.x, e.y, cam, toViewportRect(ctx))
    const hit = hitTestBoardItems(ctx.items, boardPoint.x, boardPoint.y)
    const effects: GestureEffect[] = []

    const selectMode = !!ctx.touchSelectMode && e.pointerType === "touch"

    if (!hit && ctx.readOnly) {
      // View-only: blank space pans for every pointer type; no marquee.
      this.drag = { ...base, mode: "pan", startBoard: boardPoint }
      return [
        { type: "blankPress" },
        { type: "capture", pointerIds: [e.pointerId] },
      ]
    }

    if (!hit) {
      if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !selectMode) {
        effects.push({ type: "select", ids: new Set() })
      }
      effects.push({ type: "blankPress" })
      effects.push({ type: "capture", pointerIds: [e.pointerId] })
      if (e.pointerType === "touch" && !selectMode) {
        this.drag = { ...base, mode: "pan", startBoard: boardPoint }
        return effects
      }
      this.drag = {
        ...base,
        mode: "marquee",
        startBoard: boardPoint,
        baseSelection: selectMode ? new Set(ctx.selectedIds) : undefined,
        selectionBefore: ctx.selectedIds,
      }
      effects.push({
        type: "marquee",
        rect: { x: boardPoint.x, y: boardPoint.y, width: 0, height: 0 },
      })
      return effects
    }

    if (hit.id === ctx.editingId) return []

    if (ctx.readOnly) {
      const last = this.lastClick
      if (last && last.id === hit.id && e.time - last.time < DOUBLE_CLICK_MS) {
        return this.doublePress(hit.id, e)
      }
      this.lastClick = { id: hit.id, time: e.time }
      this.drag = { ...base, mode: "pan", startBoard: boardPoint }
      return [{ type: "capture", pointerIds: [e.pointerId] }]
    }

    // On touch, only a selected card shows its handle, so only a selected
    // card can be resized; a press near another card's corner moves it.
    if (hit.kind !== "folder" && (!ctx.coarse || ctx.selectedIds.has(hit.id))) {
      const rect = getBoardItemRect(hit)
      const zone = resizeZoneSize(rect, ctx.coarse, cam.zoom)
      if (
        pointInRect(boardPoint.x, boardPoint.y, {
          x: rect.x + rect.width - zone.width,
          y: rect.y + rect.height - zone.height,
          ...zone,
        })
      ) {
        if (!ctx.selectedIds.has(hit.id)) {
          effects.push({ type: "select", ids: new Set([hit.id]) })
          this.anchorId = hit.id
        }
        effects.push({ type: "raise", ids: [hit.id] })
        effects.push({ type: "capture", pointerIds: [e.pointerId] })
        this.drag = {
          ...base,
          mode: "resize",
          startBoard: boardPoint,
          itemId: hit.id,
          originRect: rect,
          minSize:
            hit.kind === "note"
              ? MIN_NOTE_SIZE
              : hit.kind === "image"
                ? MIN_IMAGE_SIZE
                : MIN_BOOKMARK_SIZE,
          aspectRatio:
            hit.kind === "image"
              ? hit.data.naturalWidth / hit.data.naturalHeight
              : undefined,
        }
        return effects
      }
    }

    if (selectMode) return this.selectModePress(hit, e, ctx, base, boardPoint)

    const last = this.lastClick
    if (last && last.id === hit.id && e.time - last.time < DOUBLE_CLICK_MS) {
      return this.doublePress(hit.id, e)
    }
    this.lastClick = { id: hit.id, time: e.time }

    const nextSelection = this.selectionForPress(hit, e, ctx)
    if (nextSelection.changed) {
      effects.push({ type: "select", ids: nextSelection.ids })
    }
    effects.push({ type: "raise", ids: [...nextSelection.ids] })

    const origins = new Map<string, Point>()
    for (const item of ctx.items) {
      if (nextSelection.ids.has(item.id)) {
        origins.set(item.id, { x: item.data.x, y: item.data.y })
      }
    }
    effects.push({ type: "capture", pointerIds: [e.pointerId] })
    this.drag = {
      ...base,
      mode: "pending",
      startBoard: boardPoint,
      itemId: hit.id,
      origins,
    }
    return effects
  }

  /**
   * A mouse opens on the second press. A finger opens when it lifts: browsers
   * only let a page open a link from a touch once it ends, so opening earlier
   * is blocked as a popup.
   */
  private doublePress(id: string, e: PointerInput): GestureEffect[] {
    this.lastClick = null
    if (e.pointerType === "mouse") return [{ type: "open", id }]
    this.pendingOpen = {
      id,
      pointerId: e.pointerId,
      x: e.x,
      y: e.y,
      time: e.time,
    }
    return [{ type: "capture", pointerIds: [e.pointerId] }]
  }

  /** Keep a finger's position current while no gesture is running. */
  trackPointer(e: Pick<PointerInput, "pointerId" | "x" | "y">): void {
    if (this.pointers.has(e.pointerId)) {
      this.pointers.set(e.pointerId, { x: e.x, y: e.y })
    }
  }

  pointerMove(e: PointerInput, ctx: GestureContext): GestureEffect[] {
    if (this.pointers.has(e.pointerId)) {
      this.pointers.set(e.pointerId, { x: e.x, y: e.y })
    }
    const drag = this.drag
    if (!drag) return []

    if (drag.mode === "touchPan") {
      if (this.pointers.size < 2) return []
      const centroid = pointerCentroid(this.pointers.values())
      const distance = pointerDistance(this.pointers.values())
      if (!centroid || !drag.lastCentroid) return []
      const camera = cameraFromTouchPinchPan(
        ctx.camera,
        toViewportRect(ctx),
        drag.lastCentroid,
        centroid,
        drag.lastDistance ?? distance,
        distance
      )
      drag.lastCentroid = centroid
      drag.lastDistance = distance
      return [{ type: "camera", camera }]
    }

    if (drag.pointerId !== e.pointerId) return []

    const dx = e.x - drag.startScreen.x
    const dy = e.y - drag.startScreen.y

    if (drag.mode === "pan") {
      // A press that turned into a pan is not half of a double press.
      if (Math.hypot(dx, dy) >= DRAG_THRESHOLD) this.lastClick = null
      return [
        {
          type: "camera",
          camera: {
            ...drag.originCamera,
            x: drag.originCamera.x + dx,
            y: drag.originCamera.y + dy,
          },
        },
      ]
    }

    drag.lastInput = e
    drag.edgeLimits = widenEdgeLimits(
      drag.edgeLimits ??
        widenEdgeLimits(undefined, edgeDistances(drag.startScreen, ctx)),
      edgeDistances(e, ctx)
    )

    if (drag.mode === "marquee") {
      const current = screenToBoard(e.x, e.y, ctx.camera, toViewportRect(ctx))
      const rect = normalizeRect(drag.startBoard, current)
      // Shift on press keeps the selection, so Shift-drag must add to it too.
      const additive = !!(e.metaKey || e.ctrlKey || e.shiftKey)
      const ids = drag.baseSelection
        ? new Set(drag.baseSelection)
        : additive
          ? new Set(ctx.selectedIds)
          : new Set<string>()
      for (const item of ctx.items) {
        if (intersects(rect, getBoardItemRect(item))) ids.add(item.id)
      }
      return [
        { type: "marquee", rect },
        { type: "select", ids },
      ]
    }

    if (drag.mode === "resize" && drag.originRect && drag.itemId) {
      const delta = this.boardDelta(drag, e, ctx)
      const next = clampBottomRightResize(
        drag.originRect,
        delta.x,
        delta.y,
        drag.minSize ?? MIN_BOOKMARK_SIZE,
        drag.aspectRatio
      )
      drag.resizeRect = next
      return [{ type: "liveResize", resize: new Map([[drag.itemId, next]]) }]
    }

    const effects: GestureEffect[] = []
    if (drag.mode === "pending") {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return []
      drag.mode = "move"
      // A press that turned into a drag is not half of a double press.
      this.lastClick = null
      effects.push({ type: "moveStart", count: drag.origins?.size ?? 1 })
    }

    if (drag.mode === "move" && drag.origins) {
      const delta = this.boardDelta(drag, e, ctx)
      const offsets = new Map<string, Point>()
      for (const [id, origin] of drag.origins) {
        offsets.set(id, { x: origin.x + delta.x, y: origin.y + delta.y })
      }
      effects.push({ type: "liveOffsets", offsets })
      drag.lastPointer = { x: e.x, y: e.y }
      effects.push(...this.updateArmed(e.x, e.y, e.time, ctx))
    }
    return effects
  }

  /**
   * How far the pointer went on the board since the press. The board can move
   * too (edge pan, or a scroll during the drag), so this is not the distance
   * on screen.
   */
  private boardDelta(drag: Drag, e: Point, { camera }: GestureContext): Point {
    const { startScreen: from, originCamera: origin } = drag
    // Kept apart so an unmoved camera gives exactly the distance on screen,
    // without rounding errors.
    if (camera.zoom === origin.zoom) {
      return {
        x: (e.x - from.x - (camera.x - origin.x)) / camera.zoom,
        y: (e.y - from.y - (camera.y - origin.y)) / camera.zoom,
      }
    }
    // The view's own offset on screen, which the press recorded implicitly.
    const left = from.x - origin.x - drag.startBoard.x * origin.zoom
    const top = from.y - origin.y - drag.startBoard.y * origin.zoom
    return {
      x: (e.x - left - camera.x) / camera.zoom - drag.startBoard.x,
      y: (e.y - top - camera.y) / camera.zoom - drag.startBoard.y,
    }
  }

  /**
   * Pan while something is held at an edge of the view. Call once per frame
   * with the time since the last call (0 for the first), for as long as it
   * returns effects; null means the pointer is not at an edge.
   */
  edgePan(elapsedMs: number, ctx: GestureContext): GestureEffect[] | null {
    const drag = this.drag
    const input = drag?.lastInput
    const limits = drag?.edgeLimits
    if (
      !input ||
      !limits ||
      (drag.mode !== "move" &&
        drag.mode !== "marquee" &&
        drag.mode !== "resize")
    ) {
      return null
    }
    const at = edgeDistances(input, ctx)
    const pull = (edge: keyof Edges) =>
      Math.min(1, Math.max(0, (limits[edge] - at[edge]) / EDGE_PAN_ZONE))
    const x = pull("left") - pull("right")
    const y = pull("top") - pull("bottom")
    if ((x === 0 && y === 0) || this.isNearDropTarget(drag, input, ctx)) {
      drag.edgeHeldMs = 0
      return null
    }
    const held = (drag.edgeHeldMs ?? 0) + elapsedMs
    drag.edgeHeldMs = held
    if (held < EDGE_PAN_DWELL_MS) return []

    drag.edgePanned = true
    const step =
      (EDGE_PAN_SPEED * Math.min(elapsedMs, EDGE_PAN_MAX_STEP_MS)) / 1000
    // Squared: slow and easy to aim at the start of the zone.
    const camera = {
      ...ctx.camera,
      x: ctx.camera.x + x * Math.abs(x) * step,
      y: ctx.camera.y + y * Math.abs(y) * step,
    }
    return [{ type: "camera", camera }, ...this.replay({ ...ctx, camera })]
  }

  /** Bring a drag up to date after the board moved under a still pointer. */
  replay(ctx: GestureContext): GestureEffect[] {
    const input = this.drag?.lastInput
    return input ? this.pointerMove(input, ctx) : []
  }

  /**
   * Escape: drop a drag without committing it, also one that has not passed
   * the threshold yet. Null if there is none.
   */
  cancelDrag(): GestureEffect[] | null {
    const drag = this.drag
    if (!drag || drag.mode === "pan" || drag.mode === "touchPan") return null
    const effects = this.abort({ revertCamera: true })
    if (drag.selectionBefore) {
      effects.push({ type: "select", ids: new Set(drag.selectionBefore) })
    }
    return effects
  }

  pointerUp(e: PointerInput, ctx: GestureContext): GestureEffect[] {
    this.pointers.delete(e.pointerId)
    const effects: GestureEffect[] = [
      { type: "release", pointerId: e.pointerId },
    ]
    const open = this.pendingOpen
    this.pendingOpen = null
    if (
      open?.pointerId === e.pointerId &&
      // Not a slide off the card, nor a hold that opened the context menu.
      Math.hypot(e.x - open.x, e.y - open.y) < DRAG_THRESHOLD &&
      e.time - open.time < DOUBLE_CLICK_MS
    ) {
      effects.push({ type: "open", id: open.id })
    }
    const drag = this.drag
    if (!drag) return effects

    if (drag.mode === "touchPan") {
      // Stay in touchPan until every finger lifts so the remaining finger
      // does not accidentally start a marquee or card drag.
      if (this.pointers.size === 0) {
        effects.push({ type: "flush" })
        this.drag = null
      } else if (this.pointers.size >= 2) {
        const centroid = pointerCentroid(this.pointers.values())
        if (centroid) {
          drag.lastCentroid = centroid
          drag.lastDistance = pointerDistance(this.pointers.values())
        }
      }
      return effects
    }

    if (drag.pointerId !== e.pointerId) return effects
    effects.push({ type: "flush" })

    if (drag.mode === "pending" && drag.deselectOnTap && drag.itemId) {
      const ids = new Set(ctx.selectedIds)
      ids.delete(drag.itemId)
      effects.push({ type: "select", ids })
    }

    if (drag.mode === "marquee") effects.push({ type: "marquee", rect: null })

    if (drag.mode === "resize" && drag.itemId) {
      if (drag.resizeRect) {
        effects.push({
          type: "commitResize",
          id: drag.itemId,
          rect: drag.resizeRect,
        })
      }
      effects.push({ type: "liveResize", resize: new Map() })
    }

    if (drag.mode === "move" && drag.origins) {
      const dropOnTarget = ctx.mobileDock
        ? !!drag.armed && this.isOverDropTarget(e.x, e.y, ctx)
        : this.isOverDropTarget(e.x, e.y, ctx)
      if (dropOnTarget) {
        effects.push({ type: "trashDrop", ids: [...drag.origins.keys()] })
      } else {
        const delta = this.boardDelta(drag, e, ctx)
        effects.push({
          type: "commitMove",
          updates: [...drag.origins.entries()].map(([id, origin]) => ({
            id,
            x: origin.x + delta.x,
            y: origin.y + delta.y,
          })),
        })
      }
      effects.push({ type: "liveOffsets", offsets: new Map() })
      effects.push(...this.endMoveUi(drag))
    }

    this.drag = null
    return effects
  }

  /**
   * The browser took the pointer (native scroll, system gesture, call).
   * Cancel coordinates are unreliable (Chromium reports 0,0), so a cancel
   * never commits: it drops every preview and reverts to the origin.
   */
  pointerCancel(e: PointerInput): GestureEffect[] {
    this.pointers.delete(e.pointerId)
    this.lastClick = null
    this.pendingOpen = null
    const effects: GestureEffect[] = [
      { type: "release", pointerId: e.pointerId },
    ]
    const drag = this.drag
    if (!drag) return effects
    if (drag.mode === "touchPan") {
      if (this.pointers.size === 0) {
        effects.push({ type: "flush" })
        this.drag = null
      }
      return effects
    }
    if (drag.pointerId !== e.pointerId) return effects
    return [...effects, ...this.abort({ revertCamera: true })]
  }

  /** Drop an in-progress one-finger gesture without committing it. */
  private abort({ revertCamera }: { revertCamera: boolean }): GestureEffect[] {
    const drag = this.drag
    if (!drag || drag.mode === "touchPan") return []
    const effects: GestureEffect[] = [{ type: "flush" }]
    if ((drag.mode === "pan" || drag.edgePanned) && revertCamera) {
      effects.push({ type: "camera", camera: drag.originCamera })
    }
    if (drag.mode === "marquee") effects.push({ type: "marquee", rect: null })
    if (drag.mode === "resize") {
      effects.push({ type: "liveResize", resize: new Map() })
    }
    if (drag.mode === "move" || drag.mode === "pending") {
      effects.push({ type: "liveOffsets", offsets: new Map() })
      if (drag.mode === "move") effects.push(...this.endMoveUi(drag))
    }
    this.drag = null
    return effects
  }

  private endMoveUi(drag: Drag): GestureEffect[] {
    const effects: GestureEffect[] = [{ type: "moveEnd" }]
    if (drag.armed) effects.push({ type: "trashArmed", armed: false })
    drag.armed = false
    return effects
  }

  private beginTouchPan(
    pointerId: number,
    ctx: GestureContext
  ): GestureEffect[] {
    // A second finger takes over from where a one-finger pan got to; only
    // a real cancel reverts the camera.
    const effects = this.abort({ revertCamera: false })
    effects.push({ type: "capture", pointerIds: [...this.pointers.keys()] })
    const centroid = pointerCentroid(this.pointers.values())
    if (!centroid || this.pointers.size < 2) return effects
    this.drag = {
      mode: "touchPan",
      pointerId,
      startScreen: { ...centroid },
      startBoard: { x: 0, y: 0 },
      originCamera: { ...ctx.camera },
      lastCentroid: centroid,
      lastDistance: pointerDistance(this.pointers.values()),
    }
    return effects
  }

  /** Re-check the dock dwell without a new pointer event. */
  tick(time: number, ctx: GestureContext): GestureEffect[] {
    const drag = this.drag
    if (drag?.mode !== "move" || !drag.lastPointer) return []
    return this.updateArmed(drag.lastPointer.x, drag.lastPointer.y, time, ctx)
  }

  private updateArmed(
    x: number,
    y: number,
    time: number,
    ctx: GestureContext
  ): GestureEffect[] {
    const drag = this.drag
    if (!drag) return []
    const over = this.isOverDropTarget(x, y, ctx)
    let armed = over
    const effects: GestureEffect[] = []
    if (ctx.mobileDock) {
      if (!over) drag.overDockSince = null
      else drag.overDockSince ??= time
      const held = over ? time - (drag.overDockSince ?? time) : 0
      armed = over && held >= DOCK_ARM_DWELL_MS
      if (over && !armed && !drag.armed) {
        effects.push({ type: "armLater", delayMs: DOCK_ARM_DWELL_MS - held })
      }
    }
    if (armed !== !!drag.armed) {
      drag.armed = armed
      effects.push({ type: "trashArmed", armed })
    }
    return effects
  }

  /** Only dragged items can be deleted; other drags may pan there. */
  private isNearDropTarget(
    drag: Drag,
    { x, y }: Point,
    ctx: GestureContext
  ): boolean {
    const target = ctx.mobileDock ? ctx.dockRect : ctx.trashRect
    if (drag.mode !== "move" || !target) return false
    const margin = EDGE_PAN_TRASH_MARGIN
    return inScreenRect(x, y, {
      left: target.left - margin,
      top: target.top - margin,
      right: target.right + margin,
      bottom: target.bottom + margin,
    })
  }

  private isOverDropTarget(x: number, y: number, ctx: GestureContext): boolean {
    return inScreenRect(x, y, ctx.mobileDock ? ctx.dockRect : ctx.trashRect)
  }

  private selectModePress(
    hit: BoardItemModel,
    e: PointerInput,
    ctx: GestureContext,
    base: { pointerId: number; startScreen: Point; originCamera: Camera },
    boardPoint: Point
  ): GestureEffect[] {
    const effects: GestureEffect[] = []
    const wasSelected = ctx.selectedIds.has(hit.id)
    const ids = new Set(ctx.selectedIds)
    ids.add(hit.id)
    if (!wasSelected) effects.push({ type: "select", ids })
    this.anchorId = hit.id
    const origins = new Map<string, Point>()
    for (const item of ctx.items) {
      if (ids.has(item.id))
        origins.set(item.id, { x: item.data.x, y: item.data.y })
    }
    effects.push({ type: "capture", pointerIds: [e.pointerId] })
    this.drag = {
      ...base,
      mode: "pending",
      startBoard: boardPoint,
      itemId: hit.id,
      origins,
      deselectOnTap: wasSelected,
    }
    return effects
  }

  private selectionForPress(
    hit: BoardItemModel,
    e: PointerInput,
    ctx: GestureContext
  ): { ids: Set<string>; changed: boolean } {
    if (e.shiftKey && this.anchorId) {
      const anchor = ctx.items.find((i) => i.id === this.anchorId)
      let ids = new Set([hit.id])
      if (anchor) {
        const a = getBoardItemRect(anchor)
        const b = getBoardItemRect(hit)
        const union = normalizeRect(
          { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) },
          {
            x: Math.max(a.x + a.width, b.x + b.width),
            y: Math.max(a.y + a.height, b.y + b.height),
          }
        )
        ids = new Set()
        for (const item of ctx.items) {
          const r = getBoardItemRect(item)
          if (pointInRect(r.x + r.width / 2, r.y + r.height / 2, union)) {
            ids.add(item.id)
          }
        }
      }
      return { ids, changed: true }
    }
    if (e.metaKey || e.ctrlKey) {
      const ids = new Set(ctx.selectedIds)
      if (ids.has(hit.id)) ids.delete(hit.id)
      else ids.add(hit.id)
      this.anchorId = hit.id
      return { ids, changed: true }
    }
    this.anchorId = hit.id
    if (ctx.selectedIds.has(hit.id)) {
      // Keep multi-selection when dragging an already-selected item.
      return { ids: new Set(ctx.selectedIds), changed: false }
    }
    return { ids: new Set([hit.id]), changed: true }
  }
}
