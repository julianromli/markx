import { describe, expect, it } from "vitest"

import {
  GRID_SIZE,
  MAX_ZOOM,
  MIN_ZOOM,
  cameraFitContentAtMost,
  cameraShowsAny,
  farOutlineLevel,
  cameraBetween,
  gridPlacement,
  SLOT_STEP_RATIO,
  cameraFitContent,
  cameraFromTouchPinchPan,
  cameraZoomAroundViewportCenter,
  clampBottomRightResize,
  findEmptySlot,
  findNearestInDirection,
  getBoardItemRect,
  hitTestBoardItems,
  isInBottomRightResizeZone,
  overlapRatio,
  pointerCentroid,
  pointerDistance,
  wheelZoomScale,
  withLiveResize,
} from "./geometry"
import type { BoardItemModel } from "./geometry"

const items: BoardItemModel[] = [
  {
    id: "back",
    kind: "note",
    data: {
      id: "back",
      folderId: null,
      content: "",
      color: "yellow",
      font: "sans",
      fontSize: "m",
      x: 10,
      y: 20,
      z: 1,
    },
  },
  {
    id: "front",
    kind: "image",
    data: {
      id: "front",
      folderId: null,
      imageId: "asset",
      mime: "image/png",
      naturalWidth: 800,
      naturalHeight: 400,
      x: 20,
      y: 30,
      z: 2,
    },
  },
]

describe("board geometry helpers", () => {
  it("derives default item rectangles and hit-tests by z order", () => {
    expect(getBoardItemRect(items[0])).toEqual({
      x: 10,
      y: 20,
      width: 300,
      height: 300,
    })
    expect(getBoardItemRect(items[1])).toEqual({
      x: 20,
      y: 30,
      width: 480,
      height: 240,
    })
    expect(hitTestBoardItems(items, 25, 35)?.id).toBe("front")
    expect(hitTestBoardItems(items, 1000, 1000)).toBeNull()
  })

  it("detects the resize handle zone inclusively", () => {
    const rect = { x: 10, y: 20, width: 100, height: 80 }
    expect(isInBottomRightResizeZone(90, 80, rect, 20)).toBe(true)
    expect(isInBottomRightResizeZone(89, 80, rect, 20)).toBe(false)
  })

  it("clamps free and aspect-locked bottom-right resizing", () => {
    const origin = { x: 10, y: 20, width: 100, height: 50 }
    expect(
      clampBottomRightResize(origin, -200, -200, {
        width: 60,
        height: 40,
      })
    ).toEqual({ x: 10, width: 60, height: 40 })
    expect(
      clampBottomRightResize(origin, 100, 10, { width: 20, height: 20 }, 2)
    ).toEqual({ x: 10, width: 200, height: 100 })
  })

  it("applies live dimensions without mutating the source item", () => {
    const resized = withLiveResize(items[0], {
      x: 30,
      width: 200,
      height: 160,
    })
    expect(resized.data).toMatchObject({ x: 30, width: 200, height: 160 })
    expect(items[0].data.x).toBe(10)
  })
})

describe("overlapRatio", () => {
  const subject = { x: 0, y: 0, width: 100, height: 100 }

  it("returns 0 when the rects are apart or merely touching", () => {
    expect(
      overlapRatio(subject, { x: 200, y: 200, width: 50, height: 50 })
    ).toBe(0)
    expect(overlapRatio(subject, { x: 100, y: 0, width: 50, height: 50 })).toBe(
      0
    )
  })

  it("measures coverage as a fraction of the subject's own area", () => {
    // Half the width, all the height -> half the subject is covered.
    expect(
      overlapRatio(subject, { x: 50, y: 0, width: 100, height: 100 })
    ).toBeCloseTo(0.5)
    // A quarter in each axis -> a sixteenth of the area.
    expect(
      overlapRatio(subject, { x: 75, y: 75, width: 100, height: 100 })
    ).toBeCloseTo(0.0625)
  })

  it("reports 1 when fully covered, and is not symmetric", () => {
    const big = { x: -50, y: -50, width: 400, height: 400 }
    expect(overlapRatio(subject, big)).toBeCloseTo(1)
    expect(overlapRatio(big, subject)).toBeLessThan(0.1)
  })

  it("returns 0 for a zero-area subject", () => {
    expect(overlapRatio({ x: 0, y: 0, width: 0, height: 0 }, subject)).toBe(0)
  })
})

describe("findEmptySlot", () => {
  const bounds = { x: 0, y: 0, width: 1000, height: 1000 }
  const size = { width: 200, height: 200 }
  // Centred top-left: 500 - 100 = 400 on both axes.
  const centred = { x: 400, y: 400 }

  it("centres the item in the viewport when the board is empty", () => {
    expect(findEmptySlot([], bounds, size)).toEqual(centred)
  })

  it("accounts for the item's own size rather than returning the raw centre", () => {
    const wide = findEmptySlot([], bounds, { width: 480, height: 252 })
    expect(wide).toEqual({ x: 500 - 240, y: 500 - 126 })
  })

  it("steps diagonally until overlap falls within the limit", () => {
    const blocker = { ...centred, ...size }
    const step = Math.round(size.width * SLOT_STEP_RATIO)
    const slot = findEmptySlot([blocker], bounds, size)

    // Lands on the diagonal, offset by a whole number of steps.
    const offset = slot.x - centred.x
    expect(offset).toBe(slot.y - centred.y)
    expect(offset % step).toBe(0)

    // It is the *first* such candidate: this one passes, the previous fails.
    expect(overlapRatio({ ...slot, ...size }, blocker)).toBeLessThanOrEqual(
      0.25
    )
    const previous = { x: slot.x - step, y: slot.y - step }
    expect(overlapRatio({ ...previous, ...size }, blocker)).toBeGreaterThan(
      0.25
    )
  })

  it("tolerates overlap at or below the limit", () => {
    // Covers 10% of the candidate: under the 25% limit, so the centre stands.
    const graze = { x: centred.x + 180, y: centred.y, width: 200, height: 100 }
    expect(findEmptySlot([graze], bounds, size)).toEqual(centred)
  })

  it("keeps the item inside the viewport, falling back to the centre", () => {
    // A blocker spanning the whole search diagonal leaves no clear candidate.
    const wall = { x: 0, y: 0, width: 1000, height: 1000 }
    expect(findEmptySlot([wall], bounds, size)).toEqual(centred)
  })

  it("never returns a slot extending past the viewport", () => {
    const blockers = Array.from({ length: 40 }, (_, i) => ({
      x: centred.x + i * 16,
      y: centred.y + i * 16,
      width: 200,
      height: 200,
    }))
    const slot = findEmptySlot(blockers, bounds, size)
    expect(slot.x + size.width).toBeLessThanOrEqual(bounds.x + bounds.width)
    expect(slot.y + size.height).toBeLessThanOrEqual(bounds.y + bounds.height)
  })

  it("still returns the centred slot when the item exceeds the viewport", () => {
    const tiny = { x: 0, y: 0, width: 50, height: 50 }
    expect(findEmptySlot([], tiny, size)).toEqual({ x: -75, y: -75 })
  })

  it("respects a panned viewport's board-space origin", () => {
    const panned = { x: 2000, y: 1500, width: 800, height: 600 }
    expect(findEmptySlot([], panned, size)).toEqual({ x: 2300, y: 1700 })
  })
})

describe("cameraZoomAroundViewportCenter", () => {
  it("keeps the board point under the viewport center stable", () => {
    const camera = { x: 100, y: 50, zoom: 1 }
    const viewport = { width: 800, height: 600 }
    const centerBoardBefore = {
      x: (400 - camera.x) / camera.zoom,
      y: (300 - camera.y) / camera.zoom,
    }
    const next = cameraZoomAroundViewportCenter(camera, 2, viewport)
    expect(next.zoom).toBe(2)
    expect((400 - next.x) / next.zoom).toBeCloseTo(centerBoardBefore.x)
    expect((300 - next.y) / next.zoom).toBeCloseTo(centerBoardBefore.y)
  })
})

describe("cameraFromTouchPinchPan", () => {
  const viewport = { left: 0, top: 0 }

  it("pans when fingers move without changing distance", () => {
    const camera = { x: 0, y: 0, zoom: 1 }
    const prev = { x: 100, y: 100 }
    const next = { x: 140, y: 160 }
    const result = cameraFromTouchPinchPan(camera, viewport, prev, next, 80, 80)
    expect(result.zoom).toBe(1)
    expect(result.x).toBe(40)
    expect(result.y).toBe(60)
  })

  it("zooms around the centroid when distance changes in place", () => {
    const camera = { x: 0, y: 0, zoom: 1 }
    const centroid = { x: 200, y: 150 }
    const boardBefore = {
      x: (200 - camera.x) / camera.zoom,
      y: (150 - camera.y) / camera.zoom,
    }
    const result = cameraFromTouchPinchPan(
      camera,
      viewport,
      centroid,
      centroid,
      100,
      200
    )
    expect(result.zoom).toBe(2)
    expect((200 - result.x) / result.zoom).toBeCloseTo(boardBefore.x)
    expect((150 - result.y) / result.zoom).toBeCloseTo(boardBefore.y)
  })

  it("clamps zoom to MIN/MAX", () => {
    const camera = { x: 0, y: 0, zoom: 1 }
    const centroid = { x: 100, y: 100 }
    const zoomedOut = cameraFromTouchPinchPan(
      camera,
      viewport,
      centroid,
      centroid,
      1000,
      1
    )
    expect(zoomedOut.zoom).toBe(MIN_ZOOM)
    const zoomedIn = cameraFromTouchPinchPan(
      camera,
      viewport,
      centroid,
      centroid,
      1,
      1000
    )
    expect(zoomedIn.zoom).toBe(MAX_ZOOM)
  })
})

describe("pointerCentroid / pointerDistance", () => {
  it("averages pointer positions and measures span", () => {
    const pointers = [
      { x: 0, y: 0 },
      { x: 100, y: 50 },
    ]
    expect(pointerCentroid(pointers)).toEqual({ x: 50, y: 25 })
    expect(pointerDistance(pointers)).toBeCloseTo(Math.hypot(100, 50))
  })

  it("returns null / 0 for insufficient pointers", () => {
    expect(pointerCentroid([])).toBeNull()
    expect(pointerDistance([{ x: 1, y: 2 }])).toBe(0)
  })
})

describe("cameraFitContent", () => {
  it("fits a single item inside the viewport with padding", () => {
    const note: BoardItemModel = {
      id: "n1",
      kind: "note",
      data: {
        id: "n1",
        folderId: null,
        content: "",
        color: "yellow",
        font: "sans",
        fontSize: "m",
        x: 0,
        y: 0,
        z: 1,
        width: 200,
        height: 100,
      },
    }
    const camera = cameraFitContent([note], { width: 800, height: 600 }, 48)
    const scaledW = 200 * camera.zoom
    const scaledH = 100 * camera.zoom
    expect(scaledW).toBeLessThanOrEqual(800 - 96)
    expect(scaledH).toBeLessThanOrEqual(600 - 96)
  })

  it("returns a default camera when the board is empty", () => {
    expect(cameraFitContent([], { width: 800, height: 600 })).toEqual({
      x: 80,
      y: 40,
      zoom: 0.85,
    })
  })
})

describe("findNearestInDirection", () => {
  const rect = (x: number, y: number, width = 100, height = 100) => ({
    x,
    y,
    width,
    height,
  })
  const grid = [
    { id: "center", rect: rect(200, 200) },
    { id: "right", rect: rect(400, 200) },
    { id: "right-far", rect: rect(700, 200) },
    { id: "left", rect: rect(0, 200) },
    { id: "above", rect: rect(200, 0) },
    { id: "below", rect: rect(200, 400) },
    { id: "diagonal", rect: rect(450, 450) },
  ]

  it("picks the nearest item strictly ahead on the direction axis", () => {
    expect(findNearestInDirection(grid, "center", "right")).toBe("right")
    expect(findNearestInDirection(grid, "center", "left")).toBe("left")
    expect(findNearestInDirection(grid, "center", "up")).toBe("above")
    expect(findNearestInDirection(grid, "center", "down")).toBe("below")
  })

  it("penalizes perpendicular drift over pure distance", () => {
    // "diagonal" is closer to center than "below", but far off the down axis.
    expect(findNearestInDirection(grid, "center", "down")).toBe("below")
  })

  it("returns null when nothing lies in that direction", () => {
    expect(findNearestInDirection(grid, "left", "left")).toBeNull()
    expect(findNearestInDirection(grid, "above", "up")).toBeNull()
  })

  it("returns null for an unknown origin", () => {
    expect(findNearestInDirection(grid, "missing", "right")).toBeNull()
  })
})

describe("audit fixes: camera helpers", () => {
  it("MX-31 first paint on a phone fits all items without zooming past the cap", () => {
    const folders = [
      {
        id: "a",
        kind: "folder" as const,
        data: { id: "a", name: "A", x: 320, y: 360, z: 1 },
      },
      {
        id: "b",
        kind: "folder" as const,
        data: { id: "b", name: "B", x: 780, y: 180, z: 2 },
      },
    ]
    const vp = { width: 390, height: 664 }
    const cam = cameraFitContentAtMost(folders, vp, 0.5)
    expect(cam.zoom).toBeLessThanOrEqual(0.5)
    for (const item of folders) {
      const r = getBoardItemRect(item)
      expect(cam.x + r.x * cam.zoom).toBeGreaterThanOrEqual(0)
      expect(cam.x + (r.x + r.width) * cam.zoom).toBeLessThanOrEqual(vp.width)
      expect(cam.y + r.y * cam.zoom).toBeGreaterThanOrEqual(0)
      expect(cam.y + (r.y + r.height) * cam.zoom).toBeLessThanOrEqual(vp.height)
    }
  })

  it("MX-33 cameraToReveal lifts an item above a keyboard band", async () => {
    const { cameraToReveal } = await import("./geometry")
    const cam = { x: 0, y: 0, zoom: 0.5 }
    const rect = { x: 0, y: 1000, width: 300, height: 300 }
    const next = cameraToReveal(cam, rect, 0, 300)
    const top = next.y + rect.y * next.zoom
    const bottom = top + rect.height * next.zoom
    expect(bottom).toBeLessThanOrEqual(300)
    expect(top).toBeGreaterThanOrEqual(0)
    expect(
      cameraToReveal(cam, { x: 0, y: 100, width: 50, height: 50 }, 0, 300)
    ).toBe(cam)
  })

  it("cameraCenterOn centers an item at the current zoom", async () => {
    const { cameraCenterOn } = await import("./geometry")
    const next = cameraCenterOn(
      { x: 0, y: 0, zoom: 2 },
      { x: 100, y: 100, width: 50, height: 50 },
      { width: 400, height: 400 }
    )
    expect(next).toEqual({ x: 200 - 125 * 2, y: 200 - 125 * 2, zoom: 2 })
  })
})

describe("cameraBetween", () => {
  const viewport = { width: 1000, height: 800 }
  const from = { x: 80, y: 40, zoom: 0.5 }

  it("starts and ends exactly on the given cameras", () => {
    const to = { x: -300, y: 20, zoom: 2 }
    expect(cameraBetween(from, to, 0)).toEqual(from)
    expect(cameraBetween(from, to, 1)).toBe(to)
  })

  it("keeps the view center still while zooming around it", () => {
    const to = cameraZoomAroundViewportCenter(from, 2, viewport)
    const mid = cameraBetween(from, to, 0.5)
    expect(mid.zoom).toBeCloseTo(1)
    expect((500 - mid.x) / mid.zoom).toBeCloseTo((500 - from.x) / from.zoom)
    expect((400 - mid.y) / mid.zoom).toBeCloseTo((400 - from.y) / from.zoom)
  })

  it("pans evenly when the zoom does not change", () => {
    expect(cameraBetween(from, { ...from, x: 180 }, 0.5).x).toBeCloseTo(130)
  })
})

describe("gridPlacement", () => {
  it("keeps dots on fixed board points at every zoom", () => {
    for (const zoom of [
      0.02, 0.07, 0.25, 0.4, 0.69, 0.71, 0.85, 1, 1.4, 2, 9, 64,
    ]) {
      const camera = { x: -1234.5, y: 987.6, zoom }
      const { x, y, scale } = gridPlacement(camera)
      const spacing = GRID_SIZE * scale
      expect(spacing).toBeGreaterThanOrEqual(14)
      expect(spacing).toBeLessThan(28)
      // The board origin is always a whole number of dots away.
      const columns = (camera.x - x) / spacing
      const rows = (camera.y - y) / spacing
      expect(columns).toBeCloseTo(Math.round(columns))
      expect(rows).toBeCloseTo(Math.round(rows))
      // The grid starts at or before the viewport's top-left corner.
      expect(x).toBeLessThanOrEqual(0)
      expect(x).toBeGreaterThanOrEqual(-spacing)
      expect(y).toBeLessThanOrEqual(0)
      expect(y).toBeGreaterThanOrEqual(-spacing)
    }
  })
})

describe("wheelZoomScale", () => {
  const wheel = (deltaY: number, keys = {}) =>
    wheelZoomScale({ deltaY, ctrlKey: false, metaKey: false, ...keys })

  it("follows the fingers one to one during a trackpad pinch", () => {
    // Spreading the fingers to 1.5x, reported in 20 steps.
    const step = (-100 * Math.log(1.5)) / 20
    let zoom = 1
    for (let i = 0; i < 20; i += 1) zoom *= wheel(step, { ctrlKey: true })!
    expect(zoom).toBeCloseTo(1.5)
  })

  it("undoes a pinch exactly when it is reversed", () => {
    const back = wheel(8, { ctrlKey: true })! * wheel(-8, { ctrlKey: true })!
    expect(back).toBeCloseTo(1)
  })

  it("zooms about 16% per notch of a mouse wheel, whatever its size", () => {
    expect(wheel(-100, { ctrlKey: true })).toBeCloseTo(1.16, 2)
    expect(wheel(-240, { ctrlKey: true })).toBeCloseTo(1.16, 2)
    expect(wheel(-100, { metaKey: true })).toBeCloseTo(1.16, 2)
  })

  it("leaves a plain scroll to panning", () => {
    expect(wheel(-100)).toBeNull()
  })
})

describe("zoom limits for framing content", () => {
  const viewport = { width: 1000, height: 800 }
  const at = (x: number): BoardItemModel => ({
    id: String(x),
    kind: "folder",
    data: { id: String(x), name: "", x, y: 0, z: 1 },
  })

  it("fits a very wide board completely", () => {
    const { zoom } = cameraFitContent([at(0), at(20_000)], viewport)
    expect(20_200 * zoom).toBeLessThanOrEqual(1000)
    expect(zoom).toBeGreaterThan(MIN_ZOOM)
  })

  it("does not blow up a single small item", () => {
    expect(cameraFitContent([at(0)], viewport).zoom).toBe(2)
  })

  it("opens a huge board on a phone at a readable zoom", () => {
    const wide = [at(0), at(20_000)]
    expect(cameraFitContentAtMost(wide, viewport, 0.5).zoom).toBe(0.25)
  })
})

describe("cameraShowsAny", () => {
  const viewport = { width: 1000, height: 800 }
  const folders: BoardItemModel[] = [
    {
      id: "f",
      kind: "folder",
      data: { id: "f", name: "", x: 500, y: 400, z: 1 },
    },
  ]

  it("tells whether an item is in view at the camera's zoom", () => {
    expect(cameraShowsAny({ x: 0, y: 0, zoom: 1 }, folders, viewport)).toBe(
      true
    )
    expect(cameraShowsAny({ x: 0, y: 0, zoom: 3 }, folders, viewport)).toBe(
      false
    )
    expect(cameraShowsAny({ x: -1200, y: 0, zoom: 3 }, folders, viewport)).toBe(
      false
    )
    expect(
      cameraShowsAny({ x: -1200, y: -1000, zoom: 3 }, folders, viewport)
    ).toBe(true)
    expect(cameraShowsAny({ x: 0, y: 0, zoom: 1 }, [], viewport)).toBe(false)
  })
})

describe("farOutlineLevel", () => {
  it("doubles the outline each time the zoom halves", () => {
    expect([1, 0.3, 0.29, 0.14, 0.07, 0.03, 0.02].map(farOutlineLevel)).toEqual(
      [0, 0, 1, 2, 3, 4, 4]
    )
  })
})
