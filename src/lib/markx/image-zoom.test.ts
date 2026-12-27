import { describe, expect, it } from "vitest"

import { viewerZoom } from "./image-zoom"

const phone = { width: 380, height: 650 }

describe("viewerZoom", () => {
  it("reaches actual size on a large screenshot", () => {
    const zoom = viewerZoom({ width: 2880, height: 1800 }, phone)
    expect(zoom.max).toBeCloseTo(2880 / 380)
    expect(zoom.step).toBe(2.5)
  })

  it("fills the width when a full-page screenshot is double-tapped", () => {
    const zoom = viewerZoom({ width: 1440, height: 9000 }, phone)
    const restingWidth = 1440 * (650 / 9000)
    expect(restingWidth * zoom.step).toBeCloseTo(phone.width)
    expect(zoom.max).toBeGreaterThan(zoom.step)
  })

  it("does not blur a narrow screenshot to fill the width", () => {
    const zoom = viewerZoom({ width: 200, height: 8000 }, phone)
    const restingWidth = 200 * (650 / 8000)
    expect(restingWidth * zoom.step).toBeCloseTo(200)
  })

  it("still zooms a small image", () => {
    expect(viewerZoom({ width: 100, height: 100 }, phone).max).toBe(4)
  })

  it("has usable limits before the stage is measured", () => {
    expect(
      viewerZoom({ width: 100, height: 100 }, { width: 0, height: 0 })
    ).toEqual({ max: 4, step: 2.5 })
  })
})
