import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react"
import type { PointerEvent, ReactNode, RefObject } from "react"

import { MinusIcon } from "@phosphor-icons/react/dist/csr/Minus"
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus"

import type { BoardApi } from "@/components/markx/board"
import { FOLDER_MAP_COLORS } from "@/components/markx/folder-colors"
import { NOTE_COLORS } from "@/components/markx/note-color-choices"
import { ZoomMenu } from "@/components/markx/zoom-menu"
import { useReserveBottomChrome } from "@/hooks/use-reserve-bottom-chrome"
import type { BoardViewStore } from "@/lib/markx/board-view-store"
import { viewRect } from "@/lib/markx/culling"
import {
  DRAG_THRESHOLD,
  MAX_ZOOM,
  MIN_ZOOM,
  boardBounds,
  getBoardItemRect,
} from "@/lib/markx/geometry"
import type { BoardItemModel } from "@/lib/markx/geometry"
import {
  MINIMAP_SIZE,
  minimapFrame,
  minimapGrab,
  minimapOpens,
  minimapShownView,
  minimapViewRect,
  toMinimapRect,
} from "@/lib/markx/minimap"
import type { MinimapFrame } from "@/lib/markx/minimap"
import { DEFAULT_FOLDER_COLOR } from "@/lib/markx/state"
import type { ZoomStore } from "@/lib/markx/zoom-store"
import { cn } from "@/lib/utils"

const ZOOM_STEP = 1.25
/** Matches the `duration-300` of the fold. */
const FOLD_MS = 300
/** Links and media: they have no color of their own. */
const NEUTRAL = "#a9adb5"
/** How strongly items outside the view are drawn. */
const OUTSIDE_ALPHA = 0.4

function itemColor(item: BoardItemModel): string {
  // A newer version may have saved a color that this one does not know.
  if (item.kind === "note") {
    return (
      (NOTE_COLORS as Partial<Record<string, string>>)[item.data.color] ??
      NEUTRAL
    )
  }
  if (item.kind === "folder") {
    const { color = DEFAULT_FOLDER_COLOR } = item.data
    return (
      (FOLDER_MAP_COLORS as Partial<Record<string, string>>)[color] ?? NEUTRAL
    )
  }
  return NEUTRAL
}

type ZoomDockProps = {
  items: BoardItemModel[]
  boardApiRef: RefObject<BoardApi | null>
  viewStore: BoardViewStore
  zoomStore: ZoomStore
}

/**
 * Zoom controls that grow out of the board's bottom right corner. A minimap
 * unfolds above them while part of the board is out of view. Place it over the
 * board, in the same positioned parent. Not for phones.
 */
export function ZoomDock({
  items,
  boardApiRef,
  viewStore,
  zoomStore,
}: ZoomDockProps) {
  const [open, setOpen] = useState(false)
  const reserveRef = useRef<HTMLDivElement>(null)
  // Toasts share this corner. They follow the final height, not each frame of
  // the unfolding: the offset is a variable that the whole page inherits.
  useReserveBottomChrome(reserveRef)

  return (
    <div
      role="group"
      aria-label="Zoom and map"
      data-map-open={open}
      className="absolute right-0 bottom-0 z-20 w-[216px] select-none max-md:hidden"
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        ref={reserveRef}
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-0",
          open
            ? "h-[172px] pointer-coarse:h-[180px]"
            : "h-10 pointer-coarse:h-12"
        )}
      />
      {/* The shape is its own layer, so its shadow is not redrawn with the map. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 drop-shadow-[0_0_1px_rgba(51,61,78,0.35)]"
      >
        <div className="absolute inset-0 rounded-tl-2xl bg-white" />
        <Fillet className="right-0 bottom-full" />
        <Fillet className="right-full bottom-0" />
      </div>
      <div
        className={cn(
          "relative overflow-hidden px-2 transition-[height,opacity] duration-300 ease-[var(--ease-out-strong)] motion-reduce:transition-none",
          open ? "h-[132px] opacity-100" : "h-0 opacity-0"
        )}
      >
        <Minimap
          items={items}
          boardApiRef={boardApiRef}
          viewStore={viewStore}
          open={open}
          onOpenChange={setOpen}
        />
      </div>
      <div className="relative flex h-10 items-center justify-between px-1.5 text-ink/80 pointer-coarse:h-12">
        <ZoomStepButtons boardApiRef={boardApiRef} viewStore={viewStore}>
          <ZoomMenu
            zoomStore={zoomStore}
            onZoomPreset={(percent) =>
              boardApiRef.current?.setZoomPercent(percent)
            }
            side="top"
            triggerClassName="flex h-7 items-center gap-0.5 rounded-md px-1.5 text-[12px] leading-none font-medium transition-[background-color,transform] duration-150 ease-[var(--ease-out-strong)] outline-none hover:bg-black/[0.04] focus-visible:ring-2 focus-visible:ring-black/10 active:scale-[0.96] pointer-coarse:h-11"
            valueClassName="min-w-[2.25rem] text-right tabular-nums"
          />
        </ZoomStepButtons>
        <div aria-hidden className="h-4 w-px bg-black/10" />
        <DockButton onClick={() => boardApiRef.current?.fitToContent()}>
          Fit
        </DockButton>
      </div>
    </div>
  )
}

/** The concave corner where the dock meets the edge of the window. */
function Fillet({ className }: { className: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={cn("absolute size-4 fill-white", className)}
    >
      <path d="M16 0V16H0A16 16 0 0 0 16 0Z" />
    </svg>
  )
}

function DockButton({
  label,
  disabled = false,
  onClick,
  children,
}: {
  label?: string
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      // Not `disabled`: reaching the limit would drop keyboard focus.
      aria-disabled={disabled || undefined}
      onClick={disabled ? undefined : onClick}
      className={cn(
        "flex h-7 min-w-7 items-center justify-center rounded-md px-1.5 text-[12px] leading-none font-medium transition-[background-color,transform,opacity] duration-150 ease-[var(--ease-out-strong)] outline-none focus-visible:ring-2 focus-visible:ring-black/10 pointer-coarse:h-11 pointer-coarse:min-w-11",
        disabled
          ? "cursor-default opacity-30"
          : "hover:bg-black/[0.04] active:scale-[0.96]"
      )}
    >
      {children}
    </button>
  )
}

/** Subscribes to the zoom on its own, only to know when a limit is reached. */
function ZoomStepButtons({
  boardApiRef,
  viewStore,
  children,
}: Pick<ZoomDockProps, "boardApiRef" | "viewStore"> & {
  children: ReactNode
}) {
  const limit = () => {
    // Not the zoom percent: it is rounded, so it shows 2% before the limit.
    const zoom = viewStore.get()?.camera.zoom
    if (zoom === undefined) return null
    return zoom <= MIN_ZOOM ? "min" : zoom >= MAX_ZOOM ? "max" : null
  }
  const reached = useSyncExternalStore(viewStore.subscribe, limit, limit)
  return (
    <>
      <DockButton
        label="Zoom out"
        disabled={reached === "min"}
        onClick={() => boardApiRef.current?.zoomBy(1 / ZOOM_STEP)}
      >
        <MinusIcon className="size-3.5" weight="bold" />
      </DockButton>
      {children}
      <DockButton
        label="Zoom in"
        disabled={reached === "max"}
        onClick={() => boardApiRef.current?.zoomBy(ZOOM_STEP)}
      >
        <PlusIcon className="size-3.5" weight="bold" />
      </DockButton>
    </>
  )
}

/** Everything on the board, at rest. Redrawn only when it changes. */
function drawItems(
  items: readonly BoardItemModel[],
  frame: MinimapFrame,
  ratio: number
): HTMLCanvasElement {
  const canvas = document.createElement("canvas")
  canvas.width = MINIMAP_SIZE.width * ratio
  canvas.height = MINIMAP_SIZE.height * ratio
  const ctx = canvas.getContext("2d")
  if (!ctx) return canvas
  ctx.scale(ratio, ratio)
  for (const item of [...items].sort((a, b) => a.data.z - b.data.z)) {
    const { x, y, width, height } = toMinimapRect(getBoardItemRect(item), frame)
    const w = Math.max(1.5, width)
    const h = Math.max(1.5, height)
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, Math.min(2, w / 4, h / 4))
    ctx.fillStyle = itemColor(item)
    ctx.fill()
    // Pale notes would get lost on the pale map without an edge.
    if (w > 4 && h > 4) {
      ctx.strokeStyle = "rgba(0, 10, 20, 0.14)"
      ctx.lineWidth = 0.5
      ctx.stroke()
    }
  }
  return canvas
}

/**
 * The map follows every frame of a pan or zoom, so it draws to a canvas
 * straight from the view store. React only renders it when items change.
 */
function Minimap({
  items,
  boardApiRef,
  viewStore,
  open,
  onOpenChange,
}: Pick<ZoomDockProps, "items" | "boardApiRef" | "viewStore"> & {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const openRef = useRef(open)
  const closedAtRef = useRef(-Infinity)
  const frameRef = useRef<MinimapFrame | null>(null)
  const dragRef = useRef<{
    pointerId: number
    start: { x: number; y: number }
    grab: { x: number; y: number }
    moved: boolean
  } | null>(null)

  // Layout effect: when the folder changes, its cleanup runs before the new
  // board publishes its view, so the old items are never drawn for it.
  useLayoutEffect(() => {
    const bounds = boardBounds(items)
    // Drawn once at full size. Zooming far out only shrinks it.
    const fullFrame = bounds && minimapFrame(bounds, bounds)
    let layer: { canvas: HTMLCanvasElement; ratio: number } | null = null
    const draw = () => {
      const canvas = canvasRef.current
      const current = viewStore.get()
      if (!canvas || !current) return
      const view = viewRect(current.camera, current.size)
      // Dragging the view over the whole board must not fold the map away.
      const next =
        (dragRef.current !== null && openRef.current) ||
        minimapOpens(bounds, view, current.camera.zoom, openRef.current)
      if (next !== openRef.current) {
        openRef.current = next
        if (!next) closedAtRef.current = performance.now()
        onOpenChange(next)
      }
      // Folded away. Until then it keeps moving while it closes.
      if (!next && performance.now() - closedAtRef.current > FOLD_MS) return
      if (!bounds || !fullFrame) return
      const frame = minimapFrame(bounds, view)
      frameRef.current = frame

      const ratio = window.devicePixelRatio || 1
      const width = Math.round(MINIMAP_SIZE.width * ratio)
      const height = Math.round(MINIMAP_SIZE.height * ratio)
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
      }
      const ctx = canvas.getContext("2d")
      if (!ctx) return
      if (layer?.ratio !== ratio) {
        layer = { canvas: drawItems(items, fullFrame, ratio), ratio }
      }
      const { canvas: itemLayer } = layer
      // Both frames center the board on the map, so only the size differs.
      const shrink = frame.scale / fullFrame.scale
      const w = MINIMAP_SIZE.width * shrink
      const h = MINIMAP_SIZE.height * shrink
      const drawLayer = () =>
        ctx.drawImage(
          itemLayer,
          (MINIMAP_SIZE.width - w) / 2,
          (MINIMAP_SIZE.height - h) / 2,
          w,
          h
        )
      const rect = minimapViewRect(view, frame)
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, width, height)
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      ctx.globalAlpha = OUTSIDE_ALPHA
      drawLayer()
      ctx.globalAlpha = 1

      ctx.save()
      ctx.beginPath()
      ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 3)
      ctx.clip()
      // Clear first: the dimmed copy under it would tint the bright one.
      ctx.clearRect(0, 0, MINIMAP_SIZE.width, MINIMAP_SIZE.height)
      ctx.fillStyle = "rgba(255, 255, 255, 0.75)"
      ctx.fillRect(0, 0, MINIMAP_SIZE.width, MINIMAP_SIZE.height)
      drawLayer()
      ctx.restore()
      ctx.beginPath()
      ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 3)
      ctx.strokeStyle = "rgba(34, 34, 34, 0.85)"
      ctx.lineWidth = 1.5
      ctx.stroke()
    }
    draw()
    return viewStore.subscribe(draw)
  }, [items, onOpenChange, viewStore])

  const boardPoint = (e: PointerEvent<HTMLElement>, frame: MinimapFrame) => {
    const box = e.currentTarget.getBoundingClientRect()
    return {
      x: (e.clientX - box.left - frame.x) / frame.scale,
      y: (e.clientY - box.top - frame.y) / frame.scale,
    }
  }

  const onPointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    const { current: frame } = frameRef
    const current = viewStore.get()
    if (e.button !== 0 || !frame || !current || dragRef.current) return
    const point = boardPoint(e, frame)
    const { inside, grab } = minimapGrab(
      point,
      minimapShownView(viewRect(current.camera, current.size), frame)
    )
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = {
      pointerId: e.pointerId,
      start: { x: e.clientX, y: e.clientY },
      grab,
      moved: false,
    }
    if (!inside) boardApiRef.current?.panTo(point, { glide: true })
  }

  const onPointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    const { current: drag } = dragRef
    const { current: frame } = frameRef
    if (!frame || drag?.pointerId !== e.pointerId) return
    if (!drag.moved) {
      const distance = Math.hypot(
        e.clientX - drag.start.x,
        e.clientY - drag.start.y
      )
      if (distance < DRAG_THRESHOLD) return
      drag.moved = true
    }
    const point = boardPoint(e, frame)
    boardApiRef.current?.panTo({
      x: point.x + drag.grab.x,
      y: point.y + drag.grab.y,
    })
  }

  const endDrag = (e: PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current?.pointerId !== e.pointerId) return
    dragRef.current = null
    // The view may have ended where the map is not needed.
    const current = viewStore.get()
    if (current) viewStore.set(current)
  }

  return (
    // The board itself is reachable by keyboard; the map is a pointer shortcut.
    <canvas
      ref={canvasRef}
      aria-hidden
      data-minimap
      className="mt-2 block touch-none rounded-lg bg-canvas outline outline-1 -outline-offset-1 outline-black/5"
      style={MINIMAP_SIZE}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
    />
  )
}
