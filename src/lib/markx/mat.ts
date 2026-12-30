import type { Camera } from "./geometry"

/** One mat unit in board px; the CSS tile in `.markx-mat-grid` matches. */
export const MAT_UNIT = 60
/** The grid gets coarser when its lines would be closer than this on screen. */
const MIN_SPACING = 42

/**
 * How many units one grid square covers: the smallest of 1, 2, or 5 times a
 * power of ten that keeps the lines apart, so rulers show round numbers.
 */
export function matStep(zoom: number): number {
  const smallest = MIN_SPACING / (MAT_UNIT * zoom)
  const power = Math.floor(Math.log10(smallest))
  for (const factor of [1, 2, 5]) {
    const step = factor * 10 ** power
    if (step >= smallest) return step
  }
  return 10 ** (power + 1)
}

/** Like `gridPlacement`, for the lines of a mat. */
export function matPlacement({ x, y, zoom }: Camera): {
  x: number
  y: number
  scale: number
} {
  const scale = zoom * matStep(zoom)
  const spacing = MAT_UNIT * scale
  const offset = (value: number) =>
    (((value % spacing) + spacing) % spacing) - spacing
  return { x: offset(x), y: offset(y), scale }
}

export type RulerTick = {
  /** Screen px from the start of the view. */
  at: number
  size: "major" | "half" | "minor"
  /** Set on major ticks. */
  label?: string
}

/** Ticks per grid square. */
const DIVISIONS = 10

/**
 * Ticks between two screen positions along one axis.
 * `origin` is where the board's 0 is on screen: the camera's x or y.
 */
export function rulerTicks(
  origin: number,
  zoom: number,
  from: number,
  to: number
): RulerTick[] {
  const step = matStep(zoom)
  const gap = (MAT_UNIT * zoom * step) / DIVISIONS
  const ticks: RulerTick[] = []
  const last = Math.floor((to - origin) / gap)
  for (let i = Math.ceil((from - origin) / gap); i <= last; i += 1) {
    const at = origin + i * gap
    if (i % DIVISIONS === 0) {
      // Steps go down to hundredths; rounding drops float noise and "-0".
      const value = Math.round((i / DIVISIONS) * step * 100) / 100
      ticks.push({ at, size: "major", label: String(value) })
    } else {
      ticks.push({ at, size: i % (DIVISIONS / 2) === 0 ? "half" : "minor" })
    }
  }
  return ticks
}
