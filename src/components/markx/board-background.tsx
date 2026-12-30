import { useImperativeHandle, useLayoutEffect, useRef } from "react"
import type { ReactNode, Ref } from "react"

import { PitchLines } from "@/components/markx/pitch-lines"
import type { BoardTheme } from "@/lib/markx/board-theme"
import type { BoardView } from "@/lib/markx/board-view-store"
import { gridPlacement, tilePlacement } from "@/lib/markx/geometry"
import type { Camera } from "@/lib/markx/geometry"
import { matPlacement, rulerTicks } from "@/lib/markx/mat"

export type BoardBackgroundApi = {
  /** Follow the camera. Called every frame of a pan or zoom. */
  paint: (view: BoardView) => void
  /** Let the compositor scale the pixels it has while the camera moves. */
  setLayerHint: (on: boolean) => void
}

type BoardBackgroundProps = {
  theme: BoardTheme
  /** Where the layers are before the first paint. */
  initialCamera: Camera
  /** The current view, for when the theme changes while the camera rests. */
  getView: () => BoardView
  ref: Ref<BoardBackgroundApi>
}

/** Something that moves with the board. Only its transform ever changes. */
type Layer = {
  className: string
  transform: (camera: Camera) => string
  content?: ReactNode
}

type Placement = { x: number; y: number; scale: number }

const placed = ({ x, y, scale }: Placement) =>
  `translate3d(${x}px, ${y}px, 0) scale(${scale})`

/** Sizes in board px; the tiles in `.markx-turf` and `.markx-mown` match. */
const TURF = { size: 320, min: 224, max: 448 }
/** One light and one dark band. Ten bands are as long as the field. */
const MOWN = { size: 252, min: 105, max: 3360 }

const LAYERS: Record<BoardTheme["kind"], Layer[]> = {
  dots: [
    {
      className: "markx-dot-grid",
      transform: (camera) => placed(gridPlacement(camera)),
    },
  ],
  mat: [
    {
      className: "markx-mat-grid",
      transform: (camera) => placed(matPlacement(camera)),
    },
  ],
  pitch: [
    {
      className: "markx-turf",
      transform: (camera) => placed(tilePlacement(camera, TURF)),
    },
    {
      className: "markx-mown",
      // The bands run up and down the whole view, so they only move sideways.
      transform: (camera) => {
        const { x, scale } = tilePlacement(camera, MOWN)
        return `translate3d(${x}px, 0, 0) scaleX(${scale})`
      },
    },
    {
      className: "markx-pitch",
      transform: ({ x, y, zoom }) => placed({ x, y, scale: zoom }),
      content: <PitchLines />,
    },
  ],
}

/** Everything behind the cards. */
export function BoardBackground({
  theme,
  initialCamera,
  getView,
  ref,
}: BoardBackgroundProps) {
  const rulersRef = useRef<RulersApi>(null)
  const layerElsRef = useRef(new Map<Layer, HTMLElement>())
  const layers = LAYERS[theme.kind]

  useImperativeHandle(ref, () => {
    const { current: els } = layerElsRef
    return {
      paint: (view) => {
        for (const [layer, el] of els) {
          el.style.transform = layer.transform(view.camera)
        }
        rulersRef.current?.paint(view)
      },
      setLayerHint: (on) => {
        for (const el of els.values()) {
          if (on) el.style.setProperty("will-change", "transform")
          else el.style.removeProperty("will-change")
        }
      },
    }
  }, [])

  // Another theme's layers start at the initial camera.
  useLayoutEffect(() => {
    const { camera } = getView()
    for (const [layer, el] of layerElsRef.current) {
      el.style.transform = layer.transform(camera)
    }
  }, [getView, layers])

  return (
    // The layers are larger than the view. Clip them here, or they would make
    // the board scrollable and focusing a card would shift the camera.
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 overflow-clip"
    >
      {theme.kind === "mat" ? <div className="markx-mat-surface" /> : null}
      {layers.map((layer) => (
        <div
          key={layer.className}
          ref={(el) => {
            const { current: els } = layerElsRef
            if (el) els.set(layer, el)
            return () => {
              els.delete(layer)
            }
          }}
          className={layer.className}
          suppressHydrationWarning
          style={{ transform: layer.transform(initialCamera) }}
        >
          {layer.content}
        </div>
      ))}
      {theme.kind === "mat" ? (
        <Rulers getView={getView} ref={rulersRef} />
      ) : null}
    </div>
  )
}

/**
 * A small, still sample of a background for the picker. Its parent needs the
 * theme's `data-board-theme`, a size, and clipping.
 */
export function BoardBackgroundPreview({ kind }: Pick<BoardTheme, "kind">) {
  if (kind === "pitch") {
    return (
      <>
        <span
          className="markx-turf"
          style={{ scale: 0.4, width: "300%", height: "300%" }}
        />
        <span
          className="markx-mown"
          style={{ scale: "0.1 1", width: "1100%" }}
        />
        <PitchLines className="absolute inset-0 size-full [stroke-width:0.8] p-1.5" />
      </>
    )
  }
  const mat = kind === "mat"
  return (
    <>
      {mat ? <span className="markx-mat-surface" /> : null}
      <span
        className={mat ? "markx-mat-grid" : "markx-dot-grid"}
        style={{ scale: mat ? 0.35 : 0.7, width: "300%", height: "300%" }}
      />
    </>
  )
}

type RulersApi = Pick<BoardBackgroundApi, "paint">

/** From the edge of the view to the ruler's line. */
const INSET = 12
/** Length of a tick, and distance from the ruler's line to its numbers. */
const TICKS = { major: 13, half: 9, minor: 5 }
const LABEL_OFFSET = 21
/** On the sides, numbers run away from the ruler and start a bit closer. */
const SIDE_LABEL_AT = INSET + LABEL_OFFSET - 4
/** Strips just deep enough for a line, ticks, and numbers like "-1234.5". */
const STRIP = { horizontal: 42, vertical: 84 }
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
    // The board has no end: squeeze the numbers that are longer still.
    else {
      const room = STRIP.vertical - SIDE_LABEL_AT - 2
      ctx.fillText(label, across(SIDE_LABEL_AT), at, room)
    }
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
}: Pick<BoardBackgroundProps, "getView"> & { ref: Ref<RulersApi> }) {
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
