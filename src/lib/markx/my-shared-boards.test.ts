import { beforeEach, describe, expect, it, vi } from "vitest"

import {
  loadMySharedBoards,
  setMySharedBoard,
  useMySharedBoards,
  useSharedTitles,
} from "@/lib/markx/my-shared-boards"
import { act, renderHook } from "@testing-library/react"

const list = vi.hoisted(() => vi.fn())
vi.mock("@/lib/server/shared-board", () => ({ listBoardsForHome: list }))

const row = (folderId: string) => ({
  folderId,
  boardId: `board-${folderId}`,
})
const found = (mine: Array<ReturnType<typeof row>>) => ({
  mine,
  titles: [{ boardId: "theirs", title: "Launch" }],
})
const show = (userId: string | null) =>
  renderHook((id: string | null) => useMySharedBoards(id, null), {
    initialProps: userId,
  })
const settle = () => act(async () => {})

beforeEach(async () => {
  vi.useRealTimers()
  list.mockReset().mockResolvedValue(found([row("a")]))
  await loadMySharedBoards(null)
})

describe("useMySharedBoards", () => {
  it("asks nothing for a guest", async () => {
    const { result } = show(null)
    await settle()
    expect(list).not.toHaveBeenCalled()
    expect(result.current.size).toBe(0)
  })

  it("knows the names of the boards that shortcuts open", async () => {
    show("user")
    const { result } = renderHook(() => useSharedTitles("user"))
    await settle()
    expect(result.current.get("theirs")).toBe("Launch")
    expect(renderHook(() => useSharedTitles("other")).result.current.size).toBe(
      0
    )
  })

  it("loads once for all the boards a user opens", async () => {
    const first = show("user")
    await settle()
    expect(first.result.current.get("a")).toBe("board-a")
    first.unmount()

    const second = show("user")
    expect(second.result.current.get("a")).toBe("board-a")
    await settle()
    expect(list).toHaveBeenCalledTimes(1)
  })

  it("loads again after half an hour", async () => {
    vi.useFakeTimers()
    await loadMySharedBoards("user")
    vi.advanceTimersByTime(31 * 60 * 1000)
    await loadMySharedBoards("user")
    expect(list).toHaveBeenCalledTimes(2)
  })

  it("tries again on the next board after a failure", async () => {
    list.mockRejectedValueOnce(new Error("offline"))
    await loadMySharedBoards("user")
    await loadMySharedBoards("user")
    expect(list).toHaveBeenCalledTimes(2)
  })

  it("never shows one account the boards of another", async () => {
    let answer = (_rows: unknown) => {}
    list.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const { result, rerender } = show("first")
    list.mockResolvedValueOnce(found([row("b")]))
    rerender("second")
    await settle()
    await act(async () => answer(found([row("a")])))
    expect([...result.current.keys()]).toEqual(["b"])

    rerender(null)
    await settle()
    expect(result.current.size).toBe(0)
  })

  it("keeps a share and an unshare made while the list loads", async () => {
    let answer = (_rows: unknown) => {}
    list.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const { result } = show("user")
    act(() => {
      setMySharedBoard("user", "new", "board-new")
      setMySharedBoard("user", "a", null)
    })
    await act(async () => answer(found([row("a"), row("b")])))
    expect([...result.current.keys()].sort()).toEqual(["b", "new"])
  })

  it("ignores an old load after signing out and in again", async () => {
    let answer = (_rows: unknown) => {}
    list.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const { result, rerender } = show("user")
    rerender(null)
    list.mockResolvedValueOnce(found([row("new")]))
    rerender("user")
    await settle()
    await act(async () => answer(found([row("old")])))
    expect([...result.current.keys()]).toEqual(["new"])
  })

  it("ignores a share that finishes after its user left", async () => {
    const { result, rerender } = show("first")
    await settle()
    list.mockResolvedValueOnce(found([]))
    rerender("second")
    await settle()
    act(() => setMySharedBoard("first", "a", "board-a"))
    expect(result.current.size).toBe(0)
  })
})
