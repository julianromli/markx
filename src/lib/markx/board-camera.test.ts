// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest"

import {
  BOARD_CAMERAS_KEY,
  readBoardCamera,
  saveBoardCamera,
} from "./board-camera"

describe("board camera storage", () => {
  beforeEach(() => localStorage.clear())

  it("remembers each board on its own", () => {
    saveBoardCamera("home", { x: 1, y: 2, zoom: 1 })
    saveBoardCamera("folder:a", { x: -300, y: 40, zoom: 0.5 })
    expect(readBoardCamera("home")).toEqual({ x: 1, y: 2, zoom: 1 })
    expect(readBoardCamera("folder:a")).toEqual({ x: -300, y: 40, zoom: 0.5 })
    expect(readBoardCamera("folder:b")).toBeNull()
  })

  it.each([
    "not json",
    "null",
    "7",
    '{"home":1}',
    '[["home",null]]',
    '[["home",{"x":null,"y":0,"zoom":1}]]',
    '[["home",{"x":0,"y":0,"zoom":0}]]',
  ])("ignores a damaged value: %s", (raw) => {
    localStorage.setItem(BOARD_CAMERAS_KEY, raw)
    expect(readBoardCamera("home")).toBeNull()
    saveBoardCamera("home", { x: 1, y: 2, zoom: 1 })
    expect(readBoardCamera("home")).toEqual({ x: 1, y: 2, zoom: 1 })
  })

  it("forgets the boards that were saved longest ago", () => {
    saveBoardCamera("old", { x: 0, y: 0, zoom: 1 })
    saveBoardCamera("kept", { x: 0, y: 0, zoom: 1 })
    for (let i = 0; i < 199; i += 1) {
      if (i === 100) saveBoardCamera("kept", { x: 5, y: 0, zoom: 1 })
      saveBoardCamera(`folder:${i}`, { x: i, y: 0, zoom: 1 })
    }
    expect(readBoardCamera("old")).toBeNull()
    expect(readBoardCamera("kept")?.x).toBe(5)
  })
})
