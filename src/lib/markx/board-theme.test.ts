import { beforeEach, describe, expect, it, vi } from "vitest"

import {
  BOARD_THEME_KEY,
  getBoardTheme,
  setBoardTheme,
  subscribeBoardTheme,
} from "./board-theme"

/** Another tab writes, then this one is told. */
function changeElsewhere(value: string) {
  localStorage.setItem(BOARD_THEME_KEY, value)
  window.dispatchEvent(new StorageEvent("storage", { key: BOARD_THEME_KEY }))
}

describe("board theme", () => {
  beforeEach(() => {
    setBoardTheme("dots")
    localStorage.clear()
  })

  it("stores the choice and tells listeners", () => {
    const listener = vi.fn()
    const unsubscribe = subscribeBoardTheme(listener)
    setBoardTheme("blue-mat")
    expect(getBoardTheme().id).toBe("blue-mat")
    expect(localStorage.getItem(BOARD_THEME_KEY)).toBe("blue-mat")
    expect(listener).toHaveBeenCalledOnce()
    unsubscribe()
  })

  it("follows a change from another tab, and ignores unknown themes", () => {
    const unsubscribe = subscribeBoardTheme(() => {})
    changeElsewhere("blue-mat")
    expect(getBoardTheme().id).toBe("blue-mat")
    changeElsewhere("from-the-future")
    expect(getBoardTheme().id).toBe("dots")
    unsubscribe()
  })

  it("notices a change made while no board was open", () => {
    subscribeBoardTheme(() => {})()
    expect(getBoardTheme().id).toBe("dots")
    changeElsewhere("blackboard")
    expect(getBoardTheme().id).toBe("blackboard")
  })
})
