import { cleanup, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { Board } from "./board"
import { readBoardCamera, saveBoardCamera } from "@/lib/markx/board-camera"
import { CULL_MIN_ITEMS } from "@/lib/markx/culling"
import type { BoardItemModel } from "@/lib/markx/geometry"

beforeEach(() => {
  // jsdom has no matchMedia.
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
})
afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const folder = (i: number): BoardItemModel => ({
  id: `f${i}`,
  kind: "folder",
  data: { id: `f${i}`, name: `${i}`, x: 10_000 + i * 300, y: 10_000, z: i },
})
const folders = (count: number) =>
  Array.from({ length: count }, (_, i) => folder(i))

function board(items: BoardItemModel[], renderItem: () => null) {
  return (
    <Board
      items={items}
      selectedIds={new Set()}
      onSelectedIdsChange={() => {}}
      onRaiseZ={() => {}}
      onMoveItems={() => {}}
      onResizeItem={() => {}}
      onOpenItem={() => {}}
      onTrashDrop={() => {}}
      trashRef={{ current: null }}
      renderItem={renderItem}
    />
  )
}

it("does not render every card when a large board arrives after mount", () => {
  const renderItem = vi.fn(() => null)
  const { rerender, container } = render(board([], renderItem))
  rerender(board(folders(CULL_MIN_ITEMS * 3), renderItem))
  expect(container.querySelectorAll("[data-board-item]")).toHaveLength(
    CULL_MIN_ITEMS * 3
  )
  expect(renderItem).not.toHaveBeenCalled()
})

it("keeps cards mounted when a board grows past the culling limit", () => {
  const renderItem = vi.fn(() => null)
  const items = folders(CULL_MIN_ITEMS + 1)
  const { rerender, container } = render(board(items.slice(0, -1), renderItem))
  const first = container.querySelector('[data-board-item="f0"]')!
  const content = first.firstElementChild
  expect(content).not.toBeNull()
  rerender(board(items, renderItem))
  expect(first.firstElementChild).toBe(content)
})

it("exposes a read-only note as a group, so its copy button is reachable", () => {
  const note = {
    id: "n",
    kind: "note",
    data: { id: "n", x: 0, y: 0, z: 1, content: "" },
  } as BoardItemModel
  const base = board([note], () => null)
  const { container, rerender } = render(base)
  const role = () =>
    container.querySelector('[data-board-item="n"]')!.getAttribute("role")
  expect(role()).toBe("button")
  rerender(<Board {...base.props} readOnly />)
  expect(role()).toBe("group")
})

describe("remembered camera", () => {
  const saved = { x: 80, y: 40, zoom: 0.85 }
  const at = (id: string, x: number): BoardItemModel => ({
    id,
    kind: "folder",
    data: { id, name: id, x, y: 0, z: 1 },
  })
  const home = (items: BoardItemModel[]) => (
    <Board {...board(items, () => null).props} cameraKey="home" />
  )
  /** Screen x of a board x, read from the painted camera. */
  function screenX(container: HTMLElement, x: number) {
    const layer = container.querySelector<HTMLElement>(".origin-top-left")!
    const [, tx, zoom] = /translate3d\((.+?)px.*scale\((.+)\)/.exec(
      layer.style.transform
    )!
    return Number(tx) + x * Number(zoom)
  }
  const inView = (x: number) => x > -200 && x < 1000

  beforeEach(() => {
    vi.stubGlobal("innerWidth", 1000)
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 1000, 800)
    )
    saveBoardCamera("home", saved)
  })

  it("returns when synced items replace the cached ones", () => {
    const { container, rerender } = render(home([at("a", 5000)]))
    expect(inView(screenX(container, 5000))).toBe(true)
    rerender(home([at("a", 0)]))
    expect(screenX(container, 0)).toBe(saved.x)
  })

  it("leaves the camera alone once someone moved it", () => {
    const { container, rerender } = render(home([at("a", 5000)]))
    const viewport = container.firstElementChild!
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => {
      run()
      return 1
    })
    viewport.dispatchEvent(
      new WheelEvent("wheel", { deltaX: 40, cancelable: true })
    )
    const moved = screenX(container, 0)
    rerender(home([at("a", 0)]))
    expect(screenX(container, 0)).toBe(moved)
  })

  it("shows an item when the board is too wide to fit", () => {
    saveBoardCamera("home", { x: 80, y: 90_000, zoom: 1 })
    const { container } = render(home([at("a", 0), at("b", 100_000)]))
    expect(inView(screenX(container, 0))).toBe(true)
  })

  it("saves again on the way out when storage refused it", () => {
    const { container, unmount } = render(home([at("a", 0)]))
    vi.useFakeTimers()
    container.firstElementChild!.dispatchEvent(
      new WheelEvent("wheel", { deltaX: 40, cancelable: true })
    )
    const refuse = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("quota")
      })
    vi.advanceTimersByTime(1000)
    vi.useRealTimers()
    expect(refuse).toHaveBeenCalled()
    refuse.mockRestore()
    unmount()
    expect(readBoardCamera("home")?.x).toBe(saved.x - 40)
  })
})
