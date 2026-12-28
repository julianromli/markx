import { cleanup, render } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { Board } from "./board"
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
