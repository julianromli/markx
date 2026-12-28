import { describe, expect, it } from "vitest"

import {
  MINIMAP_SIZE,
  minimapFrame,
  minimapGrab,
  minimapOpens,
  minimapShownView,
  minimapViewRect,
  toMinimapRect,
} from "./minimap"

const bounds = { x: -100, y: 50, width: 2000, height: 1000 }
const around = { x: -200, y: 0, width: 2400, height: 1200 }

describe("minimapOpens", () => {
  it("stays closed while everything is in view, or the board is empty", () => {
    expect(minimapOpens(bounds, around, 1, false)).toBe(false)
    expect(minimapOpens(null, around, 1, true)).toBe(false)
  })

  it("opens when content is cut off on any side", () => {
    for (const [dx, dy] of [
      [500, 0],
      [-500, 0],
      [0, 500],
      [0, -500],
    ]) {
      const view = { ...around, x: around.x + dx, y: around.y + dy }
      expect(minimapOpens(bounds, view, 1, false)).toBe(true)
    }
  })

  it("does not flicker at the edge", () => {
    const view = { ...around, x: bounds.x + 10 }
    expect(minimapOpens(bounds, view, 1, false)).toBe(false)
    expect(minimapOpens(bounds, view, 1, true)).toBe(true)
    // The same 10 board units are 40 px on screen here.
    expect(minimapOpens(bounds, view, 4, false)).toBe(true)
  })
})

describe("minimapFrame", () => {
  it("centers the whole board on the map", () => {
    const view = { x: 0, y: 0, width: 400, height: 300 }
    const rect = toMinimapRect(bounds, minimapFrame(bounds, view))
    expect(rect.x).toBeGreaterThanOrEqual(9.99)
    expect(rect.y).toBeGreaterThanOrEqual(9.99)
    expect(rect.x + rect.width / 2).toBeCloseTo(MINIMAP_SIZE.width / 2)
    expect(rect.y + rect.height / 2).toBeCloseTo(MINIMAP_SIZE.height / 2)
  })

  it("holds still while panning, and leaves room for a larger view", () => {
    const view = { x: 0, y: 0, width: 9000, height: 5000 }
    const frame = minimapFrame(bounds, view)
    expect(minimapFrame(bounds, { ...view, x: 7000 })).toEqual(frame)
    expect(minimapFrame(bounds, { ...view, y: 7000 })).toEqual(frame)
    expect(toMinimapRect(view, frame).width).toBeLessThan(MINIMAP_SIZE.width)
  })
})

it("keeps the view's outline on the map when it is far away", () => {
  const view = { x: 1e6, y: -1e6, width: 400, height: 300 }
  const rect = minimapViewRect(view, minimapFrame(bounds, view))
  expect(rect.x).toBeLessThan(MINIMAP_SIZE.width)
  expect(rect.y + rect.height).toBeGreaterThan(0)
})

it("picks the view up where pressed, or centers it on the press", () => {
  const view = { x: 0, y: 0, width: 400, height: 300 }
  expect(minimapGrab({ x: 50, y: 50 }, view)).toEqual({
    inside: true,
    grab: { x: 150, y: 100 },
  })
  expect(minimapGrab({ x: 900, y: 50 }, view)).toEqual({
    inside: false,
    grab: { x: 0, y: 0 },
  })
})

it("picks up the outline where it is shown when the view is off the map", () => {
  const board = { x: 0, y: 0, width: 2000, height: 1000 }
  const view = { x: 3000, y: 0, width: 400, height: 300 }
  const frame = minimapFrame(board, view)
  const press = {
    x: (196 - frame.x) / frame.scale,
    y: (30.5 - frame.y) / frame.scale,
  }
  expect(minimapGrab(press, view).inside).toBe(false)
  expect(minimapGrab(press, minimapShownView(view, frame)).inside).toBe(true)
})
