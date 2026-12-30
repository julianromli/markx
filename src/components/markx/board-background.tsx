import { useImperativeHandle, useLayoutEffect, useRef } from "react"
import type { Ref, RefObject } from "react"

import type { BoardTheme } from "@/lib/markx/board-theme"
import type { BoardView } from "@/lib/markx/board-view-store"
import { gridPlacement } from "@/lib/markx/geometry"
import type { Camera } from "@/lib/markx/geometry"
import { matPlacement, rulerTicks } from "@/lib/markx/mat"

export type BoardBackgroundApi = {
  /** Follow the camera. Called every frame of a pan or zoom. */
  paint: (view: BoardView) => void
}

type BoardBackgroundProps = {
  theme: BoardTheme
  /** Where the grid is before the first paint. */
  initialCamera: Camera
  /** The current view, for when the theme changes while the camera rests. */
  getView: () => BoardView
  gridRef: RefObject<HTMLDivElement | null>
  ref: Ref<BoardBackgroundApi>
}

function gridTransform(theme: BoardTheme, camera: Camera): string {
  const { x, y, scale } = theme.mat
    ? matPlacement(camera)
    : gridPlacement(camera)
  return `translate3d(${x}px, ${y}px, 0) scale(${scale})`
}

/** Everything behind the cards. */
export function BoardBackground({
  theme,
  initialCamera,
  getView,
  gridRef,
  ref,
}: BoardBackgroundProps) {
  const rulersRef = useRef<BoardBackgroundApi>(null)

  useImperativeHandle(
    ref,
    () => ({
      paint: (view) => {
        if (gridRef.current) {
          gridRef.current.style.transform = gridTransform(theme, view.camera)
        }
        rulersRef.current?.paint(view)
      },
    }),
    [gridRef, theme]
  )

  // Rendering another theme puts the grid at the initial camera.
  useLayoutEffect(() => {
    if (gridRef.current) {
      const { camera } = getView()
      gridRef.current.style.transform = gridTransform(theme, camera)
    }
  }, [getView, gridRef, theme])

  return (
    // The grid is larger than the view. Clip it here, or it would make the
    // board scrollable and focusing a card would shift the camera.
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 overflow-clip"
    >
      {theme.mat ? <div className="markx-mat-surface" /> : null}
      <div
        ref={gridRef}
        className={theme.mat ? "markx-mat-grid" : "markx-dot-grid"}
        suppressHydrationWarning
        style={{ transform: gridTransform(theme, initialCamera) }}
      />
      {theme.mat ? <Rulers getView={getView} ref={rulersRef} /> : null}
    </div>
  )
}

/** From the edge of the view to the ruler's line. */
const INSET = 12
/** Length of a tick, and distance from the ruler's line to its numbers. */
const TICKS = { major: 13, half: 9, minor: 5 }
const LABEL_OFFSET = 21
/** Strips just deep enough for a line, ticks, and numbers. */
const STRIP = { horizontal: 42, vertical: 56 }
/** Numbers this close to a corner would run into the other ruler. */
const CORNER = 48

const SIDES = ["top", "bottom", "left", "right"] as const
type Side = (typeof SIDES)[number]

function drawRuler(
  canvas: HTMLCanvasElement,
  side: Side,
  { camera, size }: BoardView
): void {
  const horizontal = side === "top" || side === "bottom"
  const width = horizontal ? size.width : STRIP.vertical
  const height = horizontal ? STRIP.horizontal : size.height
  const ratio = window.devicePixelRatio || 1
  const pixelWidth = Math.round(width * ratio)
  const pixelHeight = Math.round(height * ratio)
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth
    canvas.height = pixelHeight
    canvas.style.width = `${width}px`
    canvas.style.height = `${height}px`
  }
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  ctx.clearRect(0, 0, width, height)

  const length = horizontal ? width : height
  /** Distance from the view's edge to a position across the strip. */
  const across = (depth: number) =>
    side === "top" || side === "left"
      ? depth
      : (horizontal ? height : width) - depth
  /** On a device pixel, or a 1px line smears over two. */
  const crisp = (value: number) =>
    (Math.round(value * ratio - 0.5) + 0.5) / ratio
  const line = (x1: number, y1: number, x2: number, y2: number) => {
    if (horizontal) {
      ctx.moveTo(x1, y1)
      ctx.lineTo(x2, y2)
    } else {
      ctx.moveTo(y1, x1)
      ctx.lineTo(y2, x2)
    }
  }

  ctx.lineWidth = 1
  ctx.strokeStyle = "rgba(255, 255, 255, 0.6)"
  ctx.fillStyle = "rgba(255, 255, 255, 0.85)"
  ctx.font = '500 11px "Geist Variable", sans-serif'
  ctx.textAlign = horizontal ? "center" : side === "left" ? "left" : "right"
  ctx.textBaseline = "middle"

  const base = crisp(across(INSET))
  ctx.beginPath()
  line(INSET, base, length - INSET, base)
  const origin = horizontal ? camera.x : camera.y
  for (const { at, size: tick, label } of rulerTicks(
    origin,
    camera.zoom,
    INSET,
    length - INSET
  )) {
    const position = crisp(at)
    line(position, base, position, across(INSET + TICKS[tick]))
    if (label === undefined || at < CORNER || at > length - CORNER) continue
    const labelAt = across(INSET + LABEL_OFFSET)
    if (horizontal) ctx.fillText(label, at, labelAt)
    else ctx.fillText(label, across(INSET + LABEL_OFFSET - 4), at)
  }
  ctx.stroke()
}

/**
 * Rulers along the edges of the view. They stay put while their numbers follow
 * the camera, so they are drawn to thin canvases, never through React.
 */
function Rulers({
  getView,
  ref,
}: Pick<BoardBackgroundProps, "getView"> & { ref: Ref<BoardBackgroundApi> }) {
  const canvasesRef = useRef(new Map<Side, HTMLCanvasElement>())

  useImperativeHandle(
    ref,
    () => ({
      paint: (view) => {
        for (const [side, canvas] of canvasesRef.current) {
          drawRuler(canvas, side, view)
        }
      },
    }),
    []
  )

  useLayoutEffect(() => {
    let mounted = true
    const paint = () => {
      if (!mounted) return
      for (const [side, canvas] of canvasesRef.current) {
        drawRuler(canvas, side, getView())
      }
    }
    paint()
    // A canvas does not redraw itself once the web font arrives.
    void document.fonts.load('500 11px "Geist Variable"').then(paint, () => {})
    return () => {
      mounted = false
    }
  }, [getView])

  return SIDES.map((side) => (
    <canvas
      key={side}
      data-ruler={side}
      ref={(canvas) => {
        const { current: canvases } = canvasesRef
        if (canvas) canvases.set(side, canvas)
        return () => {
          canvases.delete(side)
        }
      }}
      className="absolute"
      style={{
        [side === "bottom" ? "bottom" : "top"]: 0,
        [side === "right" ? "right" : "left"]: 0,
      }}
    />
  ))
}
