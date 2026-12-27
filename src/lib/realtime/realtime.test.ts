// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from "vitest"

import { addToOutbox, readOutbox, removeFromOutbox } from "./outbox"
import { applyOp } from "./use-realtime-board"
import type { BoardOp, ClientItem } from "../../../convex/items"

const note: ClientItem = {
  kind: "note",
  itemId: "n",
  content: "hi",
  color: "yellow",
  font: "sans",
  fontSize: "m",
  x: 0,
  y: 0,
  z: 1,
}
const bookmark: ClientItem = {
  kind: "bookmark",
  itemId: "b",
  url: "https://example.com",
  title: "Example",
  x: 0,
  y: 0,
  z: 2,
}

describe("applyOp", () => {
  const move: BoardOp = {
    type: "update",
    patches: [{ itemId: "n", x: 50, y: undefined }],
  }
  const write: BoardOp = {
    type: "update",
    patches: [{ itemId: "n", content: "bye" }],
  }

  it("keeps two people's changes to one card, in either order", () => {
    const expected = [{ ...note, x: 50, content: "bye" }]
    expect(applyOp(applyOp([note], move), write)).toEqual(expected)
    expect(applyOp(applyOp([note], write), move)).toEqual(expected)
  })

  it("changes nothing when an operation is sent twice", () => {
    const ops: BoardOp[] = [
      { type: "create", item: bookmark },
      move,
      { type: "remove", itemIds: ["n"] },
    ]
    for (const op of ops) {
      const once = applyOp([note], op)
      expect(applyOp(once, op)).toEqual(once)
    }
  })

  it("never writes note fields to a bookmark or revives a deleted card", () => {
    const patches = [
      { itemId: "b", content: "x", z: 9 },
      { itemId: "gone", x: 1 },
    ]
    expect(applyOp([bookmark], { type: "update", patches })).toEqual([
      { ...bookmark, z: 9 },
    ])
  })
})

describe("outbox", () => {
  beforeEach(() => window.localStorage.clear())

  it("keeps operations in order, per board, until they are confirmed", () => {
    const op = (itemId: string): BoardOp => ({
      type: "remove",
      itemIds: [itemId],
    })
    const first = addToOutbox("one", op("a"))
    addToOutbox("one", op("b"))
    addToOutbox("two", op("c"))
    expect(readOutbox("one").map((entry) => entry.op)).toEqual([
      op("a"),
      op("b"),
    ])
    removeFromOutbox("one", first)
    expect(readOutbox("one").map((entry) => entry.op)).toEqual([op("b")])
    expect(readOutbox("two")).toHaveLength(1)
  })
})
