/**
 * Writes the folder icon in every color, from the original blue artwork.
 *
 *   bun scripts/folder-colors.ts
 *
 * Only fills change: the paths are copied as they are. Each layer keeps its
 * OKLCH lightness from the blue icon and takes the variant's hue. Yellow is the
 * exception: it is lifted, because at blue's lightness it reads as mustard.
 * Chroma is the blue layer's, lowered only as far as sRGB needs, because a color
 * outside the screen's gamut gets clipped and its lightness shifts.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

type Vec = [number, number, number]
type Matrix = [Vec, Vec, Vec]

const ASSETS = join(import.meta.dirname, "../src/assets/markx")
const OUT = join(ASSETS, "folders")

/** Hue of the blue icon's most used layer; the other layers sit around it. */
const BLUE_HUE = 215.7

/**
 * `hue` is that same layer's hue in the variant. `drift` scales how far the
 * darker layers turn from it: negative turns them the other way, so yellow
 * deepens toward orange instead of green. `lift` is added to the lightness of
 * every layer but the near-white highlights.
 */
const VARIANTS: Record<string, { hue: number; drift: number; lift?: number }> =
  {
    red: { hue: 22, drift: 1 },
    orange: { hue: 58, drift: -1 },
    yellow: { hue: 100, drift: -1, lift: 0.08 },
    green: { hue: 148, drift: 1 },
    purple: { hue: 300, drift: -1 },
    pink: { hue: 352, drift: 1 },
  }

const P3_TO_XYZ: Matrix = [
  [0.4865709486, 0.2656676932, 0.1982172852],
  [0.2289745641, 0.6917385218, 0.0792869141],
  [0, 0.0451133819, 1.0439443689],
]
const XYZ_TO_LMS: Matrix = [
  [0.819022437996703, 0.3619062600528904, -0.1288737815209879],
  [0.0329836539323885, 0.9292868615863434, 0.0361446663506424],
  [0.0481771893596242, 0.2642395317527308, 0.6335478284694309],
]
const LMS_TO_OKLAB: Matrix = [
  [0.210454268309314, 0.7936177747023054, -0.0040720430116193],
  [1.9779985324311684, -2.4285922420485799, 0.450593709617411],
  [0.0259040424655478, 0.7827717124575296, -0.8086757549230774],
]
const OKLAB_TO_LMS: Matrix = [
  [1, 0.3963377773761749, 0.2158037573099136],
  [1, -0.1055613458156586, -0.0638541728258133],
  [1, -0.0894841775298119, -1.2914855480194092],
]
const LMS_TO_SRGB: Matrix = [
  [4.0767416360759583, -3.3077115392580629, 0.2309699031821043],
  [-1.2684379732850315, 2.6097573492876882, -0.341319376002657],
  [-0.0041960761386756, -0.7034186179359362, 1.7076146940746117],
]

const apply = (m: Matrix, v: Vec): Vec =>
  m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]) as Vec

function p3ToOklch(p3: Vec): Vec {
  const linear = p3.map((c) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  ) as Vec
  const lms = apply(XYZ_TO_LMS, apply(P3_TO_XYZ, linear))
  const [l, a, b] = apply(LMS_TO_OKLAB, lms.map(Math.cbrt) as Vec)
  return [l, Math.hypot(a, b), ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360]
}

function oklchToLinearSrgb([l, c, h]: Vec): Vec {
  const rad = (h * Math.PI) / 180
  const lms = apply(OKLAB_TO_LMS, [l, c * Math.cos(rad), c * Math.sin(rad)])
  return apply(LMS_TO_SRGB, lms.map((x) => x ** 3) as Vec)
}

/** The color itself, or the same lightness and hue at the most chroma sRGB has. */
function fitSrgb([l, c, h]: Vec): Vec {
  const fits = (chroma: number) =>
    oklchToLinearSrgb([l, chroma, h]).every((x) => x >= 0 && x <= 1)
  if (fits(c)) return [l, c, h]
  let low = 0
  let high = c
  for (let i = 0; i < 30; i++) {
    const mid = (low + high) / 2
    if (fits(mid)) low = mid
    else high = mid
  }
  return [l, low, h]
}

function toHex(color: Vec): string {
  const channels = oklchToLinearSrgb(color).map((x) => {
    const v = Math.min(1, Math.max(0, x))
    const encoded = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055
    return Math.round(encoded * 255)
      .toString(16)
      .padStart(2, "0")
  })
  return `#${channels.join("").toUpperCase()}`
}

const css = ([l, c, h]: Vec) =>
  `oklch(${l.toFixed(5)} ${c.toFixed(5)} ${h.toFixed(3)})`

// Each path has a hex `fill`, the same hex in `style` for browsers without
// wide color, and the display-p3 color that current browsers draw.
const FILL =
  /fill="#[0-9A-F]{6}"( fill-opacity="[\d.]+")? style="fill:#[0-9A-F]{6};fill:color\(display-p3 ([\d.]+) ([\d.]+) ([\d.]+)\);/g

const source = readFileSync(join(ASSETS, "pixel-folder.svg"), "utf8")

/** Without `change`, the original colors stay and OKLCH is only added. */
function recolor(change?: (blue: Vec) => Vec): string {
  let count = 0
  const svg = source.replace(
    FILL,
    (
      original: string,
      opacity: string | undefined,
      r: string,
      g: string,
      b: string
    ) => {
      count++
      const blue = p3ToOklch([Number(r), Number(g), Number(b)])
      if (!change) return `${original}fill:${css(blue)};`
      const color = change(blue)
      const hex = toHex(color)
      return `fill="${hex}"${opacity ?? ""} style="fill:${hex};fill:${css(color)};`
    }
  )
  const paths = source.match(/<path /g)?.length ?? 0
  if (count !== paths) {
    throw new Error(`Recolored ${count} of ${paths} paths`)
  }
  return svg
}

mkdirSync(OUT, { recursive: true })
writeFileSync(join(OUT, "pixel-folder-blue.svg"), recolor())
for (const [name, { hue, drift, lift = 0 }] of Object.entries(VARIANTS)) {
  const svg = recolor(([l, c, h]) =>
    fitSrgb([
      l < 0.95 ? l + lift : l,
      c,
      (hue + (h - BLUE_HUE) * drift + 360) % 360,
    ])
  )
  writeFileSync(join(OUT, `pixel-folder-${name}.svg`), svg)
}
