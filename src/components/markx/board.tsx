import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import type {
  FocusEvent as ReactFocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from "react"

import { BoardItem } from "@/components/markx/board-item"
import { DeleteDock } from "@/components/markx/delete-dock"
import { useBoardCulling } from "@/components/markx/use-board-culling"
import { useCoarsePointer } from "@/hooks/use-coarse-pointer"
import { useIsMobile } from "@/hooks/use-mobile"
import { vibrateDeleteFeedback } from "@/lib/markx/delete-dock"
import { cn } from "@/lib/utils"
import { readBoardCamera, saveBoardCamera } from "@/lib/markx/board-camera"
import type { BoardViewStore } from "@/lib/markx/board-view-store"
import { cameraShowsAny } from "@/lib/markx/culling"
import { BoardGesture } from "@/lib/markx/board-gesture"
import type {
  GestureContext,
  GestureEffect,
  PointerInput,
  ScreenRect,
} from "@/lib/markx/board-gesture"
import {
  DIRECTION_VECTORS,
  RESIZE_HANDLE_SIZE,
  boardBounds,
  cameraBetween,
  cameraCenterOn,
  cameraFitContent,
  cameraFitContentAtMost,
  cameraToReveal,
  cameraZoomAround,
  cameraZoomAroundViewportCenter,
  farOutlineLevel,
  findNearestInDirection,
  getBoardItemRect,
  gridPlacement,
  hitTestBoardItems,
  screenToBoard,
  wheelZoomScale,
  withLiveResize,
} from "@/lib/markx/geometry"
import type {
  BoardItemModel,
  Camera,
  Direction,
  LiveResize,
  Rect,
} from "@/lib/markx/geometry"

export type { BoardItemModel } from "@/lib/markx/geometry"

/** Keyboard nudge distance in board units (Shift for the coarse step). */
const KEYBOARD_MOVE_STEP = 10
const KEYBOARD_MOVE_STEP_SHIFT = 50

const ARROW_DIRECTIONS: Partial<Record<string, Direction>> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
}

export type BoardApi = {
  getViewCenter: () => { x: number; y: number }
  /** The visible area in board coordinates, for placing items the user didn't point at. */
  getViewBounds: () => Rect
  /** Zoom to a percent (MIN_ZOOM to MAX_ZOOM), keeping the viewport center stable. */
  setZoomPercent: (percent: number) => void
  /** Zoom by a factor around the viewport center. Quick repeats add up. */
  zoomBy: (factor: number) => void
  /** Pan (keeping zoom) so this board point is in the center of the view. */
  panTo: (point: { x: number; y: number }, options?: { glide: boolean }) => void
  /** Fit all board items in the viewport with padding. */
  fitToContent: () => void
  /** Pan (keeping zoom) so the item is in the center of the view. */
  centerOn: (id: string) => void
}

type BoardProps = {
  items: BoardItemModel[]
  selectedIds: Set<string>
  onSelectedIdsChange: (ids: Set<string>) => void
  onRaiseZ: (ids: string[]) => void
  onMoveItems: (updates: Array<{ id: string; x: number; y: number }>) => void
  onResizeItem: (
    id: string,
    rect: { x: number; width: number; height: number }
  ) => void
  onOpenItem: (id: string) => void
  /** Leave out where nothing can be deleted: then there is no dock either. */
  onTrashDrop?: (ids: string[]) => void
  renderItem: (
    item: BoardItemModel,
    selected: boolean,
    dragging: boolean,
    /** Render a cheap stand-in; the board is large and zoomed far out. */
    simple: boolean
  ) => ReactNode
  trashRef: React.RefObject<HTMLElement | null>
  /** Desktop sidebar trash (and any host chrome) can mirror armed feedback. */
  onTrashArmedChange?: (armed: boolean) => void
  /** True while items are past the move threshold (drag in progress). */
  onItemMoveDragChange?: (active: boolean) => void
  onZoomChange?: (zoomPercent: number) => void
  /** Told about every camera change and resize, for the minimap. */
  viewStore?: BoardViewStore
  onContextPoint?: (point: { x: number; y: number }) => void
  /** A press on empty canvas (ends note editing, among others). */
  onBlankPress?: () => void
  /** Phone select mode: taps toggle items, blank drags draw a marquee. */
  touchSelectMode?: boolean
  /** View-only board: no item moves, resizes, or selection; presses pan. */
  readOnly?: boolean
  /** Rename via keyboard (F2). Pointer rename stays on the context menu. */
  onRenameItem?: (id: string) => void
  /** Accessible name for each item, announced when it receives focus. */
  getItemLabel?: (item: BoardItemModel) => string
  editingId?: string
  boardApiRef?: React.RefObject<BoardApi | null>
  /**
   * Remember the pan and zoom under this name and reopen there. Read once, on
   * mount: give each board its own React key.
   */
  cameraKey?: string
  className?: string
}

/** WebKit's non-standard event; `scale` counts from the gesture's start. */
type SafariGestureEvent = Event &
  Pick<MouseEvent, "clientX" | "clientY"> & { scale: number }

type Offsets = ReadonlyMap<string, { x: number; y: number }>
type Resizes = ReadonlyMap<string, LiveResize>

const NO_IDS: ReadonlySet<string> = new Set()
const NO_OFFSETS: Offsets = new Map()
const NO_RESIZES: Resizes = new Map()

/** How long the camera must rest before the board is redrawn sharp. */
const CAMERA_IDLE_MS = 150
/**
 * How far a zoom may stretch what is already drawn. Zooming out shows more of
 * the board at the old, larger scale, which grows with the square of this:
 * without a limit, leaving a deep zoom froze the tab.
 */
const REDRAW_RATIO = 3
/** Fit and the zoom presets glide to their target. */
const CAMERA_GLIDE_MS = 280
/** Room for card shadows around the outermost items. */
const SHEET_MARGIN = 80
/** Give dragged items their own layer, up to this many (each costs memory). */
const MAX_DRAG_LAYERS = 24

/**
 * `translate3d` keeps the board on its own compositor layer at all times, so
 * starting a pan does not repaint it. See `markCameraMoving` for zoom.
 */
function cameraTransform({ x, y, zoom }: Camera): string {
  return `translate3d(${x}px, ${y}px, 0) scale(${zoom})`
}

function gridTransform(camera: Camera): string {
  const { x, y, scale } = gridPlacement(camera)
  return `translate3d(${x}px, ${y}px, 0) scale(${scale})`
}

function sameIds(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false
  for (const id of a) if (!b.has(id)) return false
  return true
}

/**
 * The canvas. Per-frame motion (camera, dragged items, marquee) is written
 * straight to the DOM from refs, once per animation frame, and never goes
 * through React. React renders only when something discrete changes: items,
 * selection, the start or end of a drag, or cards entering the view.
 */

export function Board({
  items,
  selectedIds,
  onSelectedIdsChange,
  onRaiseZ,
  onMoveItems,
  onResizeItem,
  onOpenItem,
  onTrashDrop,
  renderItem,
  trashRef,
  onTrashArmedChange,
  onItemMoveDragChange,
  onZoomChange,
  viewStore,
  onContextPoint,
  onRenameItem,
  onBlankPress,
  touchSelectMode = false,
  readOnly = false,
  getItemLabel,
  editingId,
  boardApiRef,
  cameraKey,
  className,
}: BoardProps) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const deleteDockHitRef = useRef<HTMLDivElement>(null)
  const isMobile = useIsMobile()
  const hasDock = isMobile && onTrashDrop !== undefined
  const coarse = useCoarsePointer()
  const [moveDockOpen, setMoveDockOpen] = useState(false)
  const [trashArmed, setTrashArmed] = useState(false)
  const [dragItemCount, setDragItemCount] = useState(1)
  const trashArmedRef = useRef(false)
  const onTrashArmedChangeRef = useRef(onTrashArmedChange)
  const onItemMoveDragChangeRef = useRef(onItemMoveDragChange)
  const onZoomChangeRef = useRef(onZoomChange)
  const onSelectedIdsChangeRef = useRef(onSelectedIdsChange)
  // Only the starting position: after mount the camera lives in `cameraRef` and
  // `paint` writes it to the layer. This style value never changes, so React
  // never overwrites it.
  // Start zoomed-out on small screens so the large default items (bookmarks,
  // notes, folders) are visible without an immediate pinch-out. The lazy
  // initializer reads window once on the client; the wrapper div carries
  // `suppressHydrationWarning` to absorb the resulting style delta from SSR.
  const [savedCamera] = useState(() =>
    cameraKey === undefined ? null : readBoardCamera(cameraKey)
  )
  const [initialCamera] = useState<Camera>(() => {
    if (savedCamera) return savedCamera
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      return { x: 16, y: 24, zoom: 0.5 }
    }
    return { x: 80, y: 40, zoom: 0.85 }
  })
  const cameraRef = useRef(initialCamera)
  /** The camera as opened or last saved; anything else is worth saving. */
  const settledCameraRef = useRef(initialCamera)
  const lastNotifiedZoomRef = useRef(Math.round(initialCamera.zoom * 100))
  const sizeRef = useRef({ width: 0, height: 0 })
  const layerRef = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const glideFrameRef = useRef<number | null>(null)
  /** Where the running glide ends. */
  const glideTargetRef = useRef<Camera | null>(null)
  const marqueeElRef = useRef<HTMLDivElement>(null)
  const itemElsRef = useRef(new Map<string, HTMLElement>())
  /** Zoom the board was last drawn at while moving; null when at rest. */
  const drawnZoomRef = useRef<number | null>(null)
  const cameraIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const marqueeRef = useRef<Rect | null>(null)
  const liveOffsetsRef = useRef<Offsets>(NO_OFFSETS)
  /** Offsets at the last culling pass of this drag. */
  const culledOffsetRef = useRef<{ x: number; y: number } | null>(null)
  const [draggingIds, setDraggingIds] = useState(NO_IDS)
  const liveResizeRef = useRef<Resizes>(NO_RESIZES)
  const [liveResize, setLiveResize] = useState<Resizes>(NO_RESIZES)
  const gestureRef = useRef(new BoardGesture())
  const lastPointerTypeRef = useRef<string>("mouse")
  /** Item a double tap opens once its `touchend` arrives. */
  const touchOpenIdRef = useRef<string | null>(null)
  const touchEndedRef = useRef(false)
  const onOpenItemRef = useRef(onOpenItem)
  /** Item that shows full detail because it is the only one selected. */
  const [detailId, setDetailId] = useState<string | null>(null)
  const armTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const selectedRef = useRef(selectedIds)
  const itemsRef = useRef(items)
  /** Roving-tabindex stop for keyboard users reaching the canvas via Tab. */
  const [tabStopId, setTabStopId] = useState<string | null>(null)
  /**
   * Whether the last input came from keyboard or pointer. Focus events can't
   * tell them apart, but only keyboard focus should change the selection —
   * otherwise Cmd+click multi-select would collapse on every click.
   */
  const modalityRef = useRef<"pointer" | "keyboard">("pointer")
  const prevEditingIdRef = useRef<string | null>(null)
  /**
   * Ids present since this board mounted. The `.board-item-in` entrance
   * animation is for newly created items only — without this gate it fires
   * for every item on initial load, navigation, and sync remounts.
   * `null` until the first layout effect seeds it (SSR-safe).
   */
  const seenIdsRef = useRef<Set<string> | null>(null)
  const previousItemsRef = useRef(items)
  /** Board item that last had focus (kept while focus is "nowhere"). */
  const focusedIdRef = useRef<string | null>(null)
  /** True while the board itself moves focus (no selection change). */
  const restoringFocusRef = useRef(false)
  const [exitingItems, setExitingItems] = useState<BoardItemModel[]>([])
  const [exitingIds, setExitingIds] = useState<Set<string>>(new Set())
  const exitTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const exitFrameRef = useRef<number | null>(null)

  // Input is handled and painted at most once per frame.
  const rafIdRef = useRef<number | null>(null)
  const queuedMovesRef = useRef(new Map<number, PointerInput>())
  const dirtyRef = useRef({ camera: false, offsets: false, marquee: false })

  const { cull, updateCulling } = useBoardCulling({
    itemCount: items.length,
    cameraRef,
    sizeRef,
    itemsRef,
    offsetsRef: liveOffsetsRef,
  })

  useLayoutEffect(() => {
    onTrashArmedChangeRef.current = onTrashArmedChange
    onItemMoveDragChangeRef.current = onItemMoveDragChange
    onZoomChangeRef.current = onZoomChange
    onOpenItemRef.current = onOpenItem
    onSelectedIdsChangeRef.current = onSelectedIdsChange
    selectedRef.current = selectedIds
    itemsRef.current = items
  })

  const setLayerHint = useCallback((on: boolean) => {
    for (const el of [layerRef.current, gridRef.current]) {
      if (on) el?.style.setProperty("will-change", "transform")
      else el?.style.removeProperty("will-change")
    }
  }, [])

  const saveCamera = useCallback(() => {
    const { current: camera } = cameraRef
    if (cameraKey === undefined || camera === settledCameraRef.current) return
    if (saveBoardCamera(cameraKey, camera)) settledCameraRef.current = camera
  }, [cameraKey])

  // Jumps (centering an item) never "come to rest", and a tab can close
  // mid-pan, so save on the way out too.
  useEffect(() => {
    window.addEventListener("pagehide", saveCamera)
    return () => {
      window.removeEventListener("pagehide", saveCamera)
      saveCamera()
    }
  }, [saveCamera])

  const markCameraMoving = useCallback(() => {
    if (cameraIdleTimerRef.current != null) {
      clearTimeout(cameraIdleTimerRef.current)
    }
    cameraIdleTimerRef.current = setTimeout(() => {
      cameraIdleTimerRef.current = null
      drawnZoomRef.current = null
      setLayerHint(false)
      saveCamera()
    }, CAMERA_IDLE_MS)
  }, [saveCamera, setLayerHint])

  /**
   * While the camera moves, `will-change` lets the compositor scale the
   * existing pixels instead of redrawing every card at each zoom level. It is
   * dropped once the camera rests, which redraws the board sharp, and for one
   * frame whenever a long zoom has stretched those pixels too far. Call once
   * per frame: dropping and restoring it within one frame redraws nothing.
   */
  const paintLayerHint = useCallback(() => {
    if (cameraIdleTimerRef.current == null) return
    const { zoom } = cameraRef.current
    const drawn = drawnZoomRef.current
    if (drawn === null) {
      drawnZoomRef.current = zoom
      setLayerHint(true)
    } else if (zoom < drawn / REDRAW_RATIO || zoom > drawn * REDRAW_RATIO) {
      drawnZoomRef.current = null
      setLayerHint(false)
    }
  }, [setLayerHint])

  /**
   * Touch resize handles size themselves to 44 screen px. Only selected items
   * show one, so only they get the variable: on the camera layer it would be
   * inherited by, and restyle, every element on the board at each zoom step.
   */
  const syncResizeZone = useCallback(() => {
    if (!coarse) return
    const zone = `${Math.max(RESIZE_HANDLE_SIZE, 44 / cameraRef.current.zoom)}px`
    for (const id of selectedRef.current) {
      itemElsRef.current.get(id)?.style.setProperty("--resize-zone", zone)
    }
  }, [coarse])

  const publishView = useCallback(() => {
    viewStore?.set({ camera: cameraRef.current, size: sizeRef.current })
  }, [viewStore])

  const paintCamera = useCallback(() => {
    const layer = layerRef.current
    if (!layer) return
    const { current: camera } = cameraRef
    paintLayerHint()
    layer.style.transform = cameraTransform(camera)
    // Steps, not a width per zoom: only selected items match the rule, and
    // they restyle a few times over the whole range instead of every frame.
    const level = String(farOutlineLevel(camera.zoom))
    if (layer.dataset.farOutline !== level) layer.dataset.farOutline = level
    if (gridRef.current) gridRef.current.style.transform = gridTransform(camera)
    updateCulling()
    const percent = Math.round(camera.zoom * 100)
    if (percent !== lastNotifiedZoomRef.current) {
      lastNotifiedZoomRef.current = percent
      onZoomChangeRef.current?.(percent)
    }
    syncResizeZone()
    publishView()
  }, [paintLayerHint, publishView, syncResizeZone, updateCulling])

  const paintOffsets = useCallback(() => {
    const offsets = liveOffsetsRef.current
    const ownLayer = offsets.size <= MAX_DRAG_LAYERS
    for (const item of itemsRef.current) {
      const offset = offsets.get(item.id)
      const el = offset && itemElsRef.current.get(item.id)
      if (!el) continue
      const { x, y } = item.data
      el.style.transform = `translate(${offset.x - x}px, ${offset.y - y}px)`
      if (ownLayer) el.style.willChange = "transform"
    }
    // Every dragged item moves by the same amount, so one stands for all.
    const first = offsets.values().next().value
    const last = culledOffsetRef.current
    if (!first) return
    if (!last) {
      culledOffsetRef.current = first
      return
    }
    const { zoom } = cameraRef.current
    const { width, height } = sizeRef.current
    if (
      Math.abs(first.x - last.x) * zoom > width / 4 ||
      Math.abs(first.y - last.y) * zoom > height / 4
    ) {
      culledOffsetRef.current = first
      updateCulling(true)
    }
  }, [updateCulling])

  /**
   * End a drag preview: put items back where the data says. A committed move
   * renders right after this, before the browser paints.
   */
  const clearOffsets = useCallback(() => {
    const offsets = liveOffsetsRef.current
    if (offsets.size === 0) return
    liveOffsetsRef.current = NO_OFFSETS
    culledOffsetRef.current = null
    for (const id of offsets.keys()) {
      const el = itemElsRef.current.get(id)
      el?.style.removeProperty("transform")
      el?.style.removeProperty("will-change")
    }
    setDraggingIds(NO_IDS)
    updateCulling(true)
  }, [updateCulling])

  const paintMarquee = useCallback(() => {
    const el = marqueeElRef.current
    const rect = marqueeRef.current
    if (!el) return
    el.style.display = rect ? "block" : "none"
    if (!rect) return
    el.style.transform = `translate(${rect.x}px, ${rect.y}px)`
    el.style.width = `${rect.width}px`
    el.style.height = `${rect.height}px`
    el.style.borderWidth = `${1 / cameraRef.current.zoom}px`
  }, [])

  const stopGlide = useCallback(() => {
    if (glideFrameRef.current != null)
      cancelAnimationFrame(glideFrameRef.current)
    glideFrameRef.current = null
    glideTargetRef.current = null
  }, [])

  const commitCamera = useCallback(
    (next: Camera) => {
      stopGlide()
      cameraRef.current = next
      dirtyRef.current.camera = false
      paintCamera()
    },
    [paintCamera, stopGlide]
  )

  /** Animate to a camera. Any pan, zoom, or press takes over from there. */
  const glideTo = useCallback(
    (target: Camera) => {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        commitCamera(target)
        return
      }
      stopGlide()
      const from = cameraRef.current
      let start: number | null = null
      const step = (now: number) => {
        start ??= now
        const t = Math.min(1, (now - start) / CAMERA_GLIDE_MS)
        cameraRef.current = cameraBetween(from, target, 1 - (1 - t) ** 3)
        markCameraMoving()
        paintCamera()
        glideFrameRef.current = t < 1 ? requestAnimationFrame(step) : null
        if (t >= 1) glideTargetRef.current = null
      }
      glideTargetRef.current = target
      glideFrameRef.current = requestAnimationFrame(step)
    },
    [commitCamera, markCameraMoving, paintCamera, stopGlide]
  )

  const setTrashArmedState = useCallback((next: boolean) => {
    if (trashArmedRef.current === next) return
    trashArmedRef.current = next
    setTrashArmed(next)
    onTrashArmedChangeRef.current?.(next)
    if (next) vibrateDeleteFeedback("armed")
  }, [])

  const clearMoveTrashUi = useCallback(() => {
    setMoveDockOpen(false)
    setTrashArmedState(false)
    onItemMoveDragChangeRef.current?.(false)
  }, [setTrashArmedState])

  useEffect(() => {
    if (!boardApiRef) return
    boardApiRef.current = {
      getViewCenter: () => {
        const viewport = viewportRef.current
        if (!viewport) return { x: 0, y: 0 }
        const rect = viewport.getBoundingClientRect()
        return screenToBoard(
          rect.left + rect.width / 2,
          rect.top + rect.height / 2,
          cameraRef.current,
          rect
        )
      },
      getViewBounds: () => {
        const viewport = viewportRef.current
        if (!viewport) return { x: 0, y: 0, width: 0, height: 0 }
        const rect = viewport.getBoundingClientRect()
        const cam = cameraRef.current
        const origin = screenToBoard(rect.left, rect.top, cam, rect)
        return {
          x: origin.x,
          y: origin.y,
          width: rect.width / cam.zoom,
          height: rect.height / cam.zoom,
        }
      },
      setZoomPercent: (percent: number) => {
        const viewport = viewportRef.current
        if (!viewport) return
        const rect = viewport.getBoundingClientRect()
        const next = cameraZoomAroundViewportCenter(
          cameraRef.current,
          percent / 100,
          rect
        )
        glideTo(next)
      },
      zoomBy: (factor: number) => {
        const viewport = viewportRef.current
        if (!viewport) return
        const from = glideTargetRef.current ?? cameraRef.current
        glideTo(
          cameraZoomAroundViewportCenter(
            from,
            from.zoom * factor,
            viewport.getBoundingClientRect()
          )
        )
      },
      panTo: (point, options) => {
        const viewport = viewportRef.current
        if (!viewport) return
        const next = cameraCenterOn(
          cameraRef.current,
          { ...point, width: 0, height: 0 },
          viewport.getBoundingClientRect()
        )
        if (options?.glide) {
          glideTo(next)
          return
        }
        markCameraMoving()
        commitCamera(next)
      },
      fitToContent: () => {
        const viewport = viewportRef.current
        if (!viewport) return
        const rect = viewport.getBoundingClientRect()
        const next = cameraFitContent(itemsRef.current, rect)
        glideTo(next)
      },
      centerOn: (id: string) => {
        const viewport = viewportRef.current
        const item = itemsRef.current.find((i) => i.id === id)
        if (!viewport || !item) return
        commitCamera(
          cameraCenterOn(
            cameraRef.current,
            getBoardItemRect(item),
            viewport.getBoundingClientRect()
          )
        )
      },
    }
  })

  /** Write everything that changed since the last frame. */
  const paint = () => {
    const dirty = dirtyRef.current
    dirtyRef.current = { camera: false, offsets: false, marquee: false }
    if (dirty.camera) paintCamera()
    if (dirty.offsets) paintOffsets()
    if (dirty.marquee) paintMarquee()
    // One card changes size, and its content depends on it, so React renders
    // it; the other items are memoized.
    setLiveResize(liveResizeRef.current)
  }

  const schedulePaint = () => {
    if (rafIdRef.current != null) return
    rafIdRef.current = requestAnimationFrame((now) => {
      rafIdRef.current = null
      runQueuedMovesRef.current()
      runEdgePanRef.current(now)
      paint()
    })
  }

  useEffect(() => {
    return () => {
      if (rafIdRef.current != null) cancelAnimationFrame(rafIdRef.current)
      rafIdRef.current = null
      if (armTimerRef.current) clearTimeout(armTimerRef.current)
      if (cameraIdleTimerRef.current) clearTimeout(cameraIdleTimerRef.current)
      cameraIdleTimerRef.current = null
      stopGlide()
    }
  }, [stopGlide])

  const hitTest = useCallback(
    (boardX: number, boardY: number) =>
      hitTestBoardItems(itemsRef.current, boardX, boardY),
    []
  )

  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const measure = () => {
      sizeRef.current = {
        width: viewport.clientWidth,
        height: viewport.clientHeight,
      }
      publishView()
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => {
      measure()
      updateCulling()
    })
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [publishView, updateCulling])

  // The host shows the zoom, and does not know where this board opened.
  useLayoutEffect(() => {
    onZoomChangeRef.current?.(Math.round(initialCamera.zoom * 100))
  }, [initialCamera])

  // Phones open on a fixed camera that cut items off; fit them on first
  // paint instead, without zooming past the old 50% default. A remembered
  // camera is kept, unless the items have since moved out of its view. Items
  // can come from the local cache first, so check again when they change, for
  // as long as nobody has moved the camera.
  const autoCameraRef = useRef<Camera | null>(null)
  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!viewport || typeof window === "undefined") return
    const phone = window.innerWidth < 768
    if ((!phone && !savedCamera) || items.length === 0) return
    const { current: auto } = autoCameraRef
    if (auto && cameraRef.current !== auto) return
    const rect = viewport.getBoundingClientRect()
    if (
      (auto || savedCamera) &&
      cameraShowsAny(cameraRef.current, items, rect)
    ) {
      autoCameraRef.current = cameraRef.current
      return
    }
    let next = savedCamera
    if (!next || !cameraShowsAny(next, items, rect)) {
      next = phone
        ? cameraFitContentAtMost(items, rect, 0.5)
        : cameraFitContent(items, rect)
      // Fit stops at a minimum zoom, so the middle of a very spread out board
      // can be empty.
      if (!cameraShowsAny(next, items, rect)) {
        next = cameraCenterOn(next, getBoardItemRect(items[0]), rect)
      }
    }
    commitCamera(next)
    autoCameraRef.current = next
    settledCameraRef.current = next
  }, [commitCamera, items, savedCamera])

  useLayoutEffect(() => {
    updateCulling(true)
    // A render caused by new item data (sync) must not undo a drag preview.
    if (liveOffsetsRef.current.size > 0) paintOffsets()
  }, [items, paintOffsets, updateCulling])

  // `items` too: undo and redo can remount a card that is still selected.
  useLayoutEffect(syncResizeZone, [items, selectedIds, syncResizeZone])

  // Focusing an off-screen item makes the browser scroll the viewport, which
  // the camera knows nothing about. Turn that scroll into a pan.
  const onScroll = () => {
    const viewport = viewportRef.current
    if (!viewport) return
    const { scrollLeft, scrollTop } = viewport
    if (scrollLeft === 0 && scrollTop === 0) return
    viewport.scrollTo(0, 0)
    const { current: camera } = cameraRef
    commitCamera({
      ...camera,
      x: camera.x - scrollLeft,
      y: camera.y - scrollTop,
    })
  }

  // Keep the note being edited above the virtual keyboard: when the visual
  // viewport shrinks, pan the board so the note sits in the visible band.
  useEffect(() => {
    const vv = typeof window === "undefined" ? null : window.visualViewport
    if (!editingId || !vv) return
    const reveal = () => {
      const viewport = viewportRef.current
      const item = itemsRef.current.find((i) => i.id === editingId)
      if (!viewport || !item) return
      const rect = viewport.getBoundingClientRect()
      const visibleBottom = vv.offsetTop + vv.height - rect.top
      const visibleTop = Math.max(0, vv.offsetTop - rect.top)
      const next = cameraToReveal(
        cameraRef.current,
        getBoardItemRect(item),
        visibleTop,
        Math.min(rect.height, visibleBottom)
      )
      if (next !== cameraRef.current) commitCamera(next)
    }
    reveal()
    vv.addEventListener("resize", reveal)
    return () => vv.removeEventListener("resize", reveal)
  }, [commitCamera, editingId])

  // Any keypress implies keyboard modality until the next pointer press.
  useEffect(() => {
    const onKey = () => {
      modalityRef.current = "keyboard"
      // A keyboard context menu (Shift+F10) must not be treated as touch.
      lastPointerTypeRef.current = "keyboard"
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  // Record ids after each commit; during render, an id not yet in the set is
  // a genuinely new item and gets the entrance animation for that one commit.
  useLayoutEffect(() => {
    const seen = seenIdsRef.current ?? new Set<string>()
    for (const item of items) seen.add(item.id)
    seenIdsRef.current = seen
  }, [items])

  useLayoutEffect(() => {
    const previousItems = previousItemsRef.current
    const currentIds = new Set(items.map((item) => item.id))
    const removedItems = previousItems.filter(
      (item) => !currentIds.has(item.id)
    )
    previousItemsRef.current = items

    setExitingItems((previous) => {
      const next = previous.filter((item) => !currentIds.has(item.id))
      for (const item of removedItems) {
        if (!next.some((candidate) => candidate.id === item.id)) {
          next.push(item)
        }
      }
      return next.length === previous.length &&
        next.every((item, index) => item === previous[index])
        ? previous
        : next
    })
    setExitingIds((previous) => {
      const next = new Set([...previous].filter((id) => !currentIds.has(id)))
      return next.size === previous.size ? previous : next
    })

    if (exitFrameRef.current != null) {
      cancelAnimationFrame(exitFrameRef.current)
      exitFrameRef.current = null
    }

    if (removedItems.length === 0) return

    // A deleted item must not take keyboard focus with it: move focus to
    // the nearest remaining item instead of dropping it on <body>.
    const focusedRemoved = removedItems.find(
      (item) => item.id === focusedIdRef.current
    )
    const active = document.activeElement
    if (
      focusedRemoved &&
      (active == null ||
        active === document.body ||
        active.getAttribute("data-board-item") === focusedRemoved.id)
    ) {
      const from = getBoardItemRect(focusedRemoved)
      let nearest: BoardItemModel | null = null
      let best = Infinity
      for (const item of items) {
        const r = getBoardItemRect(item)
        const d = Math.hypot(r.x - from.x, r.y - from.y)
        if (d < best) {
          best = d
          nearest = item
        }
      }
      focusedIdRef.current = null
      if (nearest) {
        const id = nearest.id
        setTabStopId(id)
        requestAnimationFrame(() => {
          // Only focus moves; the selection stays empty. Selecting here
          // opened the phone Selection toolbar under the delete toast, and
          // a second Delete press would delete the neighbour too.
          restoringFocusRef.current = true
          focusItem(id)
          restoringFocusRef.current = false
        })
      }
    }

    const removedIds = removedItems.map((item) => item.id)
    exitFrameRef.current = requestAnimationFrame(() => {
      exitFrameRef.current = null
      setExitingIds((previous) => {
        const next = new Set(previous)
        for (const id of removedIds) {
          if (!currentIds.has(id)) next.add(id)
        }
        return next
      })

      for (const id of removedIds) {
        const existingTimer = exitTimersRef.current.get(id)
        if (existingTimer != null) clearTimeout(existingTimer)
        exitTimersRef.current.set(
          id,
          setTimeout(() => {
            exitTimersRef.current.delete(id)
            setExitingItems((previous) =>
              previous.filter((item) => item.id !== id)
            )
            setExitingIds((previous) => {
              if (!previous.has(id)) return previous
              const next = new Set(previous)
              next.delete(id)
              return next
            })
          }, 150)
        )
      }
    })
  }, [items])

  useEffect(() => {
    return () => {
      if (exitFrameRef.current != null) {
        cancelAnimationFrame(exitFrameRef.current)
      }
      for (const timer of exitTimersRef.current.values()) {
        clearTimeout(timer)
      }
      exitTimersRef.current.clear()
    }
  }, [])

  /**
   * Full detail swaps the card's elements. Never during a press: a touch keeps
   * sending its events to the element it started on, so replacing that one
   * loses the `touchend` (which keeps a long-press menu open).
   */
  const updateDetail = useCallback(() => {
    if (gestureRef.current.mode !== null) return
    const ids = selectedRef.current
    setDetailId(ids.size === 1 ? [...ids][0] : null)
  }, [])
  useEffect(updateDetail, [selectedIds, updateDetail])

  const focusItem = (id: string) => {
    itemElsRef.current.get(id)?.focus()
  }

  const registerItem = useCallback((id: string, el: HTMLElement | null) => {
    if (el) itemElsRef.current.set(id, el)
    else itemElsRef.current.delete(id)
  }, [])

  // Return focus to the note card when keyboard-driven editing ends, so the
  // user lands back where they were instead of on <body>.
  useEffect(() => {
    const prev = prevEditingIdRef.current
    prevEditingIdRef.current = editingId ?? null
    if (prev && !editingId && modalityRef.current === "keyboard") {
      focusItem(prev)
    }
  }, [editingId])

  const selectAndFocus = (id: string) => {
    onSelectedIdsChange(new Set([id]))
    gestureRef.current.anchorId = id
    setTabStopId(id)
    // tabIndex=-1 elements accept programmatic focus, so this works before
    // the roving-tabindex rerender lands.
    focusItem(id)
  }

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (editingId) return
    const target = e.target as HTMLElement
    // Only act when the item wrapper itself has focus; inner controls (note
    // editor, buttons) keep their native key behavior.
    if (!target.hasAttribute("data-board-item")) return
    const id = target.getAttribute("data-board-item")
    if (!id) return

    if (e.key === "Enter") {
      e.preventDefault()
      onOpenItem(id)
      return
    }
    if (e.key === "F2") {
      e.preventDefault()
      onRenameItem?.(id)
      return
    }

    const direction = ARROW_DIRECTIONS[e.key]
    if (!direction) return
    e.preventDefault()

    if (e.altKey) {
      if (selectedRef.current.size === 0) return
      const step = e.shiftKey ? KEYBOARD_MOVE_STEP_SHIFT : KEYBOARD_MOVE_STEP
      const vector = DIRECTION_VECTORS[direction]
      const updates: Array<{ id: string; x: number; y: number }> = []
      for (const selectedId of selectedRef.current) {
        const item = itemsRef.current.find((i) => i.id === selectedId)
        if (!item) continue
        updates.push({
          id: selectedId,
          x: item.data.x + vector.x * step,
          y: item.data.y + vector.y * step,
        })
      }
      if (updates.length > 0) onMoveItems(updates)
      return
    }
    if (e.metaKey || e.ctrlKey || e.shiftKey) return

    const rects = itemsRef.current.map((item) => ({
      id: item.id,
      rect: getBoardItemRect(item),
    }))
    const next = findNearestInDirection(rects, id, direction)
    if (next) selectAndFocus(next)
  }

  const getViewportRect = () => viewportRef.current!.getBoundingClientRect()

  const releasePointer = (target: HTMLDivElement, pointerId: number) => {
    try {
      target.releasePointerCapture(pointerId)
    } catch {
      // already released
    }
  }

  const capturePointer = (target: HTMLDivElement, pointerId: number) => {
    try {
      target.setPointerCapture(pointerId)
    } catch {
      // synthetic pointer events (test/automation) have no active pointer
    }
  }

  const screenRectOf = (el: HTMLElement | null): ScreenRect | null => {
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
  }

  const gestureContext = (): GestureContext => {
    const viewport = getViewportRect()
    return {
      items: itemsRef.current,
      selectedIds: selectedRef.current,
      editingId,
      camera: cameraRef.current,
      viewport: {
        left: viewport.left,
        top: viewport.top,
        width: viewport.width,
        height: viewport.height,
      },
      coarse,
      mobileDock: hasDock,
      trashRect: isMobile ? null : screenRectOf(trashRef.current),
      dockRect: hasDock ? screenRectOf(deleteDockHitRef.current) : null,
      touchSelectMode,
      readOnly,
    }
  }

  const toInput = (e: ReactPointerEvent<HTMLDivElement>): PointerInput => ({
    pointerId: e.pointerId,
    pointerType: e.pointerType,
    button: e.button,
    x: e.clientX,
    y: e.clientY,
    time: Date.now(),
    altKey: e.altKey,
    metaKey: e.metaKey,
    ctrlKey: e.ctrlKey,
    shiftKey: e.shiftKey,
  })

  const moveCamera = (next: Camera) => {
    stopGlide()
    cameraRef.current = next
    dirtyRef.current.camera = true
    markCameraMoving()
    schedulePaint()
  }

  const runEffects = (target: HTMLDivElement, effects: GestureEffect[]) => {
    for (const effect of effects) {
      switch (effect.type) {
        case "select":
          // A marquee reports its hits on every move; most change nothing.
          if (sameIds(selectedRef.current, effect.ids)) break
          selectedRef.current = effect.ids
          onSelectedIdsChange(effect.ids)
          break
        case "open":
          // A lifted finger waits for its `touchend`, which browsers send
          // right after `pointerup`. No standard promises that order, so
          // open here if it has already been.
          if (
            lastPointerTypeRef.current === "touch" &&
            !touchEndedRef.current
          ) {
            touchOpenIdRef.current = effect.id
          } else {
            onOpenItem(effect.id)
          }
          break
        case "raise":
          onRaiseZ(effect.ids)
          break
        case "capture":
          for (const id of effect.pointerIds) capturePointer(target, id)
          break
        case "release":
          releasePointer(target, effect.pointerId)
          break
        case "camera":
          moveCamera(effect.camera)
          break
        case "marquee":
          marqueeRef.current = effect.rect
          dirtyRef.current.marquee = true
          schedulePaint()
          break
        case "liveOffsets":
          if (effect.offsets.size === 0) {
            clearOffsets()
            break
          }
          if (liveOffsetsRef.current.size === 0) {
            setDraggingIds(new Set(effect.offsets.keys()))
          }
          liveOffsetsRef.current = effect.offsets
          dirtyRef.current.offsets = true
          schedulePaint()
          break
        case "liveResize":
          liveResizeRef.current =
            effect.resize.size > 0 ? effect.resize : NO_RESIZES
          schedulePaint()
          if (effect.resize.size === 0) setLiveResize(NO_RESIZES)
          break
        case "moveStart":
          setDragItemCount(effect.count)
          onItemMoveDragChangeRef.current?.(true)
          if (hasDock) setMoveDockOpen(true)
          break
        case "moveEnd":
          clearMoveTrashUi()
          break
        case "trashArmed":
          setTrashArmedState(effect.armed)
          break
        case "armLater":
          if (armTimerRef.current) clearTimeout(armTimerRef.current)
          armTimerRef.current = setTimeout(() => {
            armTimerRef.current = null
            if (!viewportRef.current) return
            runEffects(
              viewportRef.current,
              gestureRef.current.tick(Date.now(), gestureContext())
            )
          }, effect.delayMs + 10)
          break
        case "commitMove":
          onMoveItems(effect.updates)
          break
        case "commitResize":
          onResizeItem(effect.id, effect.rect)
          break
        case "trashDrop":
          vibrateDeleteFeedback("commit")
          onTrashDrop?.(effect.ids)
          break
        case "blankPress":
          onBlankPress?.()
          break
        case "flush":
          paint()
          break
      }
    }
  }

  /**
   * High-rate mice and pens send several moves per frame. Only the latest
   * position matters, so moves wait for the frame; any other pointer event
   * runs them first to keep the order.
   */
  const runQueuedMoves = () => {
    const viewport = viewportRef.current
    const moves = [...queuedMovesRef.current.values()]
    queuedMovesRef.current.clear()
    if (!viewport) return
    for (const move of moves) {
      runEffects(
        viewport,
        gestureRef.current.pointerMove(move, gestureContext())
      )
    }
  }
  const runQueuedMovesRef = useRef(runQueuedMoves)
  useLayoutEffect(() => {
    runQueuedMovesRef.current = runQueuedMoves
  })

  /** Time of the last frame at an edge; null when no drag is held there. */
  const edgePanTimeRef = useRef<number | null>(null)
  /** A still pointer sends no events, so this keeps asking for frames. */
  const runEdgePan = (now: number) => {
    const viewport = viewportRef.current
    if (!viewport || gestureRef.current.mode === null) {
      edgePanTimeRef.current = null
      return
    }
    const elapsed = now - (edgePanTimeRef.current ?? now)
    const effects = gestureRef.current.edgePan(elapsed, gestureContext())
    edgePanTimeRef.current = effects ? now : null
    if (!effects) return
    runEffects(viewport, effects)
    schedulePaint()
  }
  const runEdgePanRef = useRef(runEdgePan)

  /** Keep a dragged item under the pointer when a scroll moves the board. */
  const replayDrag = () => {
    if (!viewportRef.current) return
    runEffects(viewportRef.current, gestureRef.current.replay(gestureContext()))
  }
  const replayDragRef = useRef(replayDrag)

  const cancelDrag = () => {
    runQueuedMoves()
    const effects = gestureRef.current.cancelDrag()
    if (!effects || !viewportRef.current) return false
    runEffects(viewportRef.current, effects)
    return true
  }
  const cancelDragRef = useRef(cancelDrag)
  useLayoutEffect(() => {
    runEdgePanRef.current = runEdgePan
    replayDragRef.current = replayDrag
    cancelDragRef.current = cancelDrag
  })

  // Before the workspace's own Escape, which clears the selection.
  useEffect(() => {
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !cancelDragRef.current()) return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener("keydown", onEscape, true)
    return () => window.removeEventListener("keydown", onEscape, true)
  }, [])

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!viewportRef.current) return
    stopGlide()
    runQueuedMoves()
    edgePanTimeRef.current = null
    modalityRef.current = "pointer"
    lastPointerTypeRef.current = e.pointerType
    touchOpenIdRef.current = null
    touchEndedRef.current = false
    if (e.pointerType === "touch") {
      // Touch long-press opens the context menu without a native
      // `contextmenu` event (see onContextMenu), so record the point here.
      onContextPoint?.(
        screenToBoard(
          e.clientX,
          e.clientY,
          cameraRef.current,
          getViewportRect()
        )
      )
    }
    runEffects(
      e.currentTarget,
      gestureRef.current.pointerDown(toInput(e), gestureContext())
    )
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!viewportRef.current) return
    if (gestureRef.current.mode == null) {
      // No gesture: only keep finger positions fresh (a later second
      // finger computes the pinch centroid from them).
      gestureRef.current.trackPointer({
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
      })
      return
    }
    queuedMovesRef.current.set(e.pointerId, toInput(e))
    schedulePaint()
  }

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!viewportRef.current) return
    runQueuedMoves()
    runEffects(
      e.currentTarget,
      gestureRef.current.pointerUp(toInput(e), gestureContext())
    )
    // `touchend` follows `pointerup`, so wait for it.
    setTimeout(updateDetail)
  }

  const onPointerCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    runQueuedMoves()
    runEffects(e.currentTarget, gestureRef.current.pointerCancel(toInput(e)))
    setTimeout(updateDetail)
  }

  const moveCameraRef = useRef(moveCamera)
  useLayoutEffect(() => {
    moveCameraRef.current = moveCamera
  })

  useEffect(() => {
    const el = viewportRef.current
    if (!el) return

    const zoomAt = (
      e: Pick<MouseEvent, "clientX" | "clientY">,
      scale: number
    ) => {
      const { left, top } = el.getBoundingClientRect()
      const { current: camera } = cameraRef
      moveCameraRef.current(
        cameraZoomAround(camera, camera.zoom * scale, {
          x: e.clientX - left,
          y: e.clientY - top,
        })
      )
      replayDragRef.current()
    }

    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const scale = wheelZoomScale(e)
      if (scale !== null) {
        zoomAt(e, scale)
        return
      }

      const prev = cameraRef.current
      // Trackpad pan (two-finger scroll).
      const next: Camera = {
        ...prev,
        x: prev.x - e.deltaX,
        y: prev.y - e.deltaY,
      }
      moveCameraRef.current(next)
      replayDragRef.current()
    }

    // Safari on a Mac sends a trackpad pinch as gesture events, not as wheel
    // events with ctrlKey, and zooms the whole page unless they are canceled.
    // On touch screens they come on top of the pointer events that already
    // zoom the board, so there they are only canceled.
    let gestureScale = 1
    const onGestureStart = (e: Event) => {
      e.preventDefault()
      gestureScale = 1
    }
    const onGestureChange = (event: Event) => {
      const e = event as SafariGestureEvent
      e.preventDefault()
      if (navigator.maxTouchPoints > 0 || !(e.scale > 0)) return
      zoomAt(e, e.scale / gestureScale)
      gestureScale = e.scale
    }

    // After a long press opens the context menu, Chromium can still treat
    // the lift as a tap and send compat mousedown/click events, which land
    // on the menu backdrop and close it (MX-22). Cancel that touchend. The
    // same goes for whatever a double tap opens. Opening from `touchend` is
    // what Safari on iOS accepts as a user action; it blocks a new tab
    // requested any earlier in the touch.
    const onTouchEnd = (e: TouchEvent) => {
      touchEndedRef.current = true
      const openId = touchOpenIdRef.current
      touchOpenIdRef.current = null
      if (openId !== null) {
        e.preventDefault()
        onOpenItemRef.current(openId)
        return
      }
      if (document.querySelector('[role="menu"]')) e.preventDefault()
    }

    el.addEventListener("wheel", onWheel, { passive: false })
    el.addEventListener("touchend", onTouchEnd, { passive: false })
    el.addEventListener("gesturestart", onGestureStart)
    el.addEventListener("gesturechange", onGestureChange)
    return () => {
      el.removeEventListener("wheel", onWheel)
      el.removeEventListener("touchend", onTouchEnd)
      el.removeEventListener("gesturestart", onGestureStart)
      el.removeEventListener("gesturechange", onGestureChange)
    }
  }, [])

  const renderedItems = useMemo(() => {
    const currentIds = new Set(items.map((item) => item.id))
    return [
      ...items,
      ...exitingItems.filter((item) => !currentIds.has(item.id)),
    ]
  }, [exitingItems, items])
  const itemIds = useMemo(() => new Set(items.map((item) => item.id)), [items])
  const tabStop =
    tabStopId && itemIds.has(tabStopId)
      ? tabStopId
      : gestureRef.current.anchorId && itemIds.has(gestureRef.current.anchorId)
        ? gestureRef.current.anchorId
        : (items[0]?.id ?? null)

  const onFocusItem = useCallback((id: string) => {
    focusedIdRef.current = id
    setTabStopId(id)
    if (
      modalityRef.current === "keyboard" &&
      !restoringFocusRef.current &&
      !selectedRef.current.has(id)
    ) {
      onSelectedIdsChangeRef.current(new Set([id]))
      gestureRef.current.anchorId = id
    }
  }, [])
  const onBlurItem = useCallback((e: ReactFocusEvent) => {
    if (e.relatedTarget) focusedIdRef.current = null
  }, [])

  // Latched: turning the styles off again would replay every fade at once.
  const largeBoardRef = useRef(false)
  if (cull) largeBoardRef.current = true

  // Every card clips its own corners, and Chromium will not merge clipped
  // content that is far apart: a big board became hundreds of compositor
  // layers, regrouped on every frame. A painted sheet under all of them makes
  // the area contiguous, so the board stays one layer. It has to paint
  // something to count, hence an alpha too low to change any pixel.
  const sheet = useMemo(() => {
    const bounds = boardBounds(renderedItems)
    return bounds ? (
      <div
        aria-hidden
        className="pointer-events-none absolute"
        style={{
          left: bounds.x - SHEET_MARGIN,
          top: bounds.y - SHEET_MARGIN,
          width: bounds.width + SHEET_MARGIN * 2,
          height: bounds.height + SHEET_MARGIN * 2,
          backgroundColor: "rgba(0, 0, 0, 0.001)",
        }}
      />
    ) : null
  }, [renderedItems])

  // Built once per real change, so an unrelated render of the board (or of
  // its parent) does not walk every item.
  const itemNodes = useMemo(
    () =>
      renderedItems.map((item) => {
        const { id } = item
        const leaving = exitingIds.has(id)
        const resize = liveResize.get(id)
        const dragging =
          !leaving && (draggingIds.has(id) || resize !== undefined)
        const mounted =
          cull === null || id === editingId || cull.mounted.has(id)
        // A card selected on its own is about to be resized or opened, so it
        // gets its handle. A marquee can select hundreds: they stay simple.
        // See `updateDetail`.
        const simple =
          cull !== null &&
          !cull.detailed.has(id) &&
          id !== editingId &&
          id !== detailId
        return (
          <BoardItem
            key={id}
            item={withLiveResize(item, resize)}
            selected={!leaving && selectedIds.has(id)}
            dragging={dragging}
            armed={dragging && trashArmed}
            leaving={leaving}
            passive={readOnly && item.kind === "note"}
            animateIn={
              !leaving &&
              seenIdsRef.current != null &&
              !seenIdsRef.current.has(id)
            }
            tabStop={id === tabStop}
            mounted={mounted}
            visible={
              cull === null ||
              id === editingId ||
              // Just deleted: stays painted until its exit animation ends.
              !itemIds.has(id) ||
              cull.visible.has(id)
            }
            simple={simple}
            renderItem={renderItem}
            getItemLabel={getItemLabel}
            register={registerItem}
            onFocusItem={onFocusItem}
            onBlurItem={onBlurItem}
          />
        )
      }),
    [
      cull,
      detailId,
      draggingIds,
      editingId,
      exitingIds,
      getItemLabel,
      itemIds,
      liveResize,
      onBlurItem,
      onFocusItem,
      registerItem,
      readOnly,
      renderItem,
      renderedItems,
      selectedIds,
      tabStop,
      trashArmed,
    ]
  )

  // Keep DOM order stable. Stacking uses `style.zIndex` (item.data.z); hit-testing
  // sorts by z independently. Sorting the list here would move nodes on raiseZ and
  // re-fire `.board-item-in` @starting-style (visible blink on first select).
  return (
    <div
      ref={viewportRef}
      role="group"
      aria-label="Board"
      className={cn(
        "relative h-full w-full cursor-default touch-none overflow-hidden bg-canvas select-none",
        className
      )}
      onKeyDown={onKeyDown}
      onScroll={onScroll}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onContextMenu={(e) => {
        if (!viewportRef.current) return
        const nativeType = (e.nativeEvent as Partial<PointerEvent>).pointerType
        const fromTouch = nativeType
          ? nativeType === "touch"
          : lastPointerTypeRef.current === "touch"
        if (fromTouch) {
          // Base UI already opens the menu from its own touch long-press
          // timer. Its native-contextmenu path adds a "release outside
          // closes" mouseup listener, and Chromium's compat mouseup after a
          // long hold then closes the menu (MX-22). Keep the event away
          // from it, and keep the browser's own menu away too.
          e.preventDefault()
          e.stopPropagation()
          return
        }
        const viewport = getViewportRect()
        const boardPoint = screenToBoard(
          e.clientX,
          e.clientY,
          cameraRef.current,
          viewport
        )
        onContextPoint?.(boardPoint)
        const hit = hitTest(boardPoint.x, boardPoint.y)
        if (!hit) return
        if (!selectedIds.has(hit.id)) {
          onSelectedIdsChange(new Set([hit.id]))
          gestureRef.current.anchorId = hit.id
          onRaiseZ([hit.id])
        }
      }}
    >
      {/* The grid is larger than the view. Clip it here, or it would make the
          board scrollable and focusing a card would shift the camera. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 overflow-clip"
      >
        <div
          ref={gridRef}
          className="markx-dot-grid"
          suppressHydrationWarning
          style={{ transform: gridTransform(initialCamera) }}
        />
      </div>
      <div
        ref={layerRef}
        className={cn(
          "absolute top-0 left-0 origin-top-left",
          largeBoardRef.current && "board-large"
        )}
        suppressHydrationWarning
        style={{ transform: cameraTransform(initialCamera) }}
      >
        {sheet}
        {itemNodes}
        <div
          ref={marqueeElRef}
          className="pointer-events-none absolute hidden border border-selection/70 bg-selection/10"
        />
      </div>

      {hasDock ? (
        <DeleteDock
          open={moveDockOpen}
          armed={trashArmed}
          count={dragItemCount}
          hitRef={deleteDockHitRef}
        />
      ) : null}
    </div>
  )
}
