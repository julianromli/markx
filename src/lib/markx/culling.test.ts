import { describe, expect, it } from "vitest"

import {
  cameraShowsAny,
  cullItems,
  cullRegion,
  isFarZoom,
  regionCovers,
  viewRect,
} from "./culling"
import type { CullState } from "./culling"
import type { BoardItemModel } from "./geometry"

const note = (id: string, x: number, y: number): BoardItemModel => ({
  id,
  kind: "note",
  data: {
    id,
    folderId: null,
    content: "",
    color: "yellow",
    font: "sans",
    fontSize: "m",
    x,
    y,
    z: 1,
    width: 100,
    height: 100,
  },
})

const EMPTY: CullState = {
  visible: new Set(),
  mounted: new Set(),
  detailed: new Set(),
}
const view = { x: 0, y: 0, width: 1000, height: 800 }
const region = cullRegion(view)

describe("viewRect", () => {
  it("converts the camera to the visible area in board units", () => {
    expect(
      viewRect({ x: -200, y: 100, zoom: 0.5 }, { width: 1000, height: 800 })
    ).toEqual({ x: 400, y: -200, width: 2000, height: 1600 })
  })
})

describe("regionCovers", () => {
  it("holds for small pans and breaks when the view leaves the region", () => {
    expect(regionCovers(region, { ...view, x: 400 })).toBe(true)
    expect(regionCovers(region, { ...view, x: 501 })).toBe(false)
    expect(regionCovers(region, { ...view, y: -401 })).toBe(false)
  })

  it("breaks after zooming far in, when the region is mostly off-screen", () => {
    const zoomed = { x: 400, y: 300, width: 200, height: 160 }
    expect(regionCovers(region, zoomed)).toBe(false)
  })
})

describe("cullItems", () => {
  it("shows items near the view and leaves far ones unmounted", () => {
    const items = [
      note("in", 10, 10),
      note("near", 1200, 10),
      note("far", 5000, 10),
    ]
    const { state, pending } = cullItems({
      items,
      view,
      region,
      previous: EMPTY,
    })
    expect([...state.visible]).toEqual(["in", "near"])
    expect([...state.mounted]).toEqual(["in", "near"])
    expect(pending).toBe(false)
  })

  it("mounts in batches, items in view first", () => {
    const items = [
      note("near", 1200, 10),
      note("a", 10, 10),
      note("b", 200, 10),
    ]
    const first = cullItems({ items, view, region, previous: EMPTY, batch: 2 })
    expect([...first.state.mounted]).toEqual(["a", "b"])
    expect(first.pending).toBe(true)
    const second = cullItems({
      items,
      view,
      region,
      previous: first.state,
      batch: 2,
    })
    expect([...second.state.mounted]).toEqual(["a", "b", "near"])
    expect(second.pending).toBe(false)
  })

  it("keeps content mounted after it leaves the view", () => {
    const items = [note("a", 10, 10)]
    const first = cullItems({ items, view, region, previous: EMPTY }).state
    const away = { ...view, x: 9000 }
    const { state } = cullItems({
      items,
      view: away,
      region: cullRegion(away),
      previous: first,
    })
    expect(state.visible.size).toBe(0)
    expect(state.mounted.has("a")).toBe(true)
  })

  it("returns the same state when nothing changed", () => {
    const items = [note("a", 10, 10)]
    const first = cullItems({ items, view, region, previous: EMPTY }).state
    expect(cullItems({ items, view, region, previous: first }).state).toBe(
      first
    )
  })

  it("uses the live position of a dragged item", () => {
    const items = [note("a", 5000, 10)]
    const { state } = cullItems({
      items,
      view,
      region,
      previous: EMPTY,
      offsets: new Map([["a", { x: 100, y: 10 }]]),
    })
    expect(state.visible.has("a")).toBe(true)
  })

  it("mounts simple cards from far away and upgrades them up close", () => {
    const items = [note("a", 10, 10)]
    const far = cullItems({
      items,
      view,
      region,
      previous: EMPTY,
      far: true,
    }).state
    expect(far.mounted.has("a")).toBe(true)
    expect(far.detailed.has("a")).toBe(false)

    const near = cullItems({ items, view, region, previous: far }).state
    expect(near.detailed.has("a")).toBe(true)

    const again = cullItems({ items, view, region, previous: near, far: true })
    expect(again.state).toBe(near)
  })
})

describe("isFarZoom", () => {
  it("does not flip back and forth around one zoom level", () => {
    expect(isFarZoom(0.42, false)).toBe(false)
    expect(isFarZoom(0.39, false)).toBe(true)
    expect(isFarZoom(0.42, true)).toBe(true)
    expect(isFarZoom(0.45, true)).toBe(false)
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
