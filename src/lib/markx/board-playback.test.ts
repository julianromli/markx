import { afterEach, describe, expect, it, vi } from "vitest"

import {
  claimPlayer,
  dropPlayer,
  savePosition,
  savedPosition,
} from "./board-playback"

afterEach(() => {
  for (const id of ["a", "b", "c", "d"]) dropPlayer(id)
})

describe("board players", () => {
  it("lets the least recently used one go when there are too many", () => {
    const release = { a: vi.fn(), b: vi.fn(), c: vi.fn(), d: vi.fn() }
    claimPlayer("a", release.a, false)
    claimPlayer("b", release.b, false)
    claimPlayer("c", release.c, false)
    claimPlayer("a", release.a, false)
    claimPlayer("d", release.d, false)
    expect(release.b).toHaveBeenCalledOnce()
    expect(release.a).not.toHaveBeenCalled()
  })

  it("keeps a single one on touch devices", () => {
    const first = vi.fn()
    claimPlayer("a", first, true)
    claimPlayer("b", vi.fn(), true)
    expect(first).toHaveBeenCalledOnce()
  })

  it("remembers where a video was", () => {
    savePosition("a", 4.2)
    expect(savedPosition("a")).toBe(4.2)
    expect(savedPosition("never-played")).toBe(0)
  })
})
