import { describe, expect, it } from "vitest"

import { MAX_ZOOM, MIN_ZOOM } from "./geometry"
import { MAT_UNIT, matPlacement, matStep, rulerTicks } from "./mat"

describe("matStep", () => {
  it("uses round steps", () => {
    expect(matStep(1)).toBe(1)
    expect(matStep(0.5)).toBe(2)
    expect(matStep(0.2)).toBe(5)
    expect(matStep(0.08)).toBe(10)
    expect(matStep(2)).toBeCloseTo(0.5)
  })
})

describe("matPlacement", () => {
  it("keeps lines on the board's units, and the tile near its drawn size", () => {
    for (let zoom = MIN_ZOOM; zoom <= MAX_ZOOM; zoom *= 1.13) {
      const camera = { x: 123.4, y: -987.6, zoom }
      const { x, y, scale } = matPlacement(camera)
      expect(scale).toBeGreaterThanOrEqual(0.7 - 1e-9)
      expect(scale).toBeLessThanOrEqual(1.75 + 1e-9)
      const spacing = MAT_UNIT * scale
      for (const [offset, origin] of [
        [x, camera.x],
        [y, camera.y],
      ]) {
        expect(offset).toBeLessThanOrEqual(0)
        expect(offset).toBeGreaterThanOrEqual(-spacing)
        const squares = (origin - offset) / spacing
        expect(squares).toBeCloseTo(Math.round(squares), 6)
      }
    }
  })
})

describe("rulerTicks", () => {
  const labels = (origin: number, zoom: number, to = 200) =>
    rulerTicks(origin, zoom, 0, to).flatMap(({ label, at }) =>
      label === undefined ? [] : [[label, Math.round(at)]]
    )

  it("numbers the grid lines from the board's zero", () => {
    expect(labels(60, 1)).toEqual([
      ["-1", 0],
      ["0", 60],
      ["1", 120],
      ["2", 180],
    ])
  })

  it("changes the step with the zoom", () => {
    expect(labels(0, 0.5).map(([label]) => label)).toEqual(["0", "2", "4", "6"])
    expect(labels(0, 4, 150).map(([label]) => label)).toEqual([
      "0",
      "0.2",
      "0.4",
      "0.6",
    ])
  })

  it("divides each square in ten with a longer tick halfway", () => {
    const sizes = rulerTicks(0, 1, 0, 59).map(({ size }) => size)
    expect(sizes).toHaveLength(10)
    expect(sizes[0]).toBe("major")
    expect(sizes.filter((size) => size === "half")).toHaveLength(1)
    expect(sizes[5]).toBe("half")
  })
})
