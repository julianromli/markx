import { act, fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ShareDialog } from "./share-dialog"
import type {
  SharedBoardAccessView,
  UpdateShareSlugResult,
} from "@/lib/markx/shared-board"

const server = vi.hoisted(() => ({
  getSharedBoardAccess: vi.fn(),
  updateSharedBoardLinkSlug: vi.fn(),
  updateSharedBoardCoverStyle: vi.fn(),
  regenerateSharedBoardLink: vi.fn(),
}))

vi.mock("@/lib/server/shared-board", () => ({
  ...server,
  createSharedBoard: vi.fn(),
  deleteSharedBoard: vi.fn(),
  removeSharedBoardMember: vi.fn(),
  updateSharedBoardLinkToggles: vi.fn(),
}))

function accessView(token: string): SharedBoardAccessView {
  return {
    boardId: "b1",
    title: "UI Resources",
    link: {
      id: "l1",
      token,
      allowRead: true,
      allowEdit: false,
      createdAt: "2026-12-27T00:00:00.000Z",
    },
    members: [],
    viewCount: 0,
    recentViewerSeeds: [],
    cover: { style: "board", available: ["board", "folder"], version: "v1" },
  }
}

function dialog(open: boolean, onUnshared = () => {}) {
  return (
    <ShareDialog
      open={open}
      onOpenChange={() => {}}
      folder={{ id: "f1", name: "UI Resources", x: 0, y: 0, z: 1 }}
      initialBoardId="b1"
      onShared={() => {}}
      onUnshared={onUnshared}
    />
  )
}

const linkValue = async () =>
  (await screen.findByLabelText<HTMLInputElement>("Share link")).value

describe("ShareDialog", () => {
  it("offers to share again after another device unshared the board", async () => {
    server.getSharedBoardAccess.mockResolvedValueOnce(null)
    const onUnshared = vi.fn()
    render(dialog(true, onUnshared))
    await screen.findByRole("button", { name: /share board/i })
    expect(onUnshared).toHaveBeenCalledTimes(1)
  })
})

describe("ShareDialog custom link", () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it("suggests the folder name, then shows the saved link", async () => {
    server.getSharedBoardAccess.mockResolvedValue(accessView("kYrB2ZWm"))
    server.updateSharedBoardLinkSlug.mockResolvedValue({
      ok: true,
      token: "ui-resources",
    })
    render(dialog(true))
    fireEvent.click(await screen.findByLabelText("Customize link"))
    expect(await linkValue()).toBe("ui-resources")
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await screen.findByLabelText("Customize link")
    expect(await linkValue()).toMatch(/\/s\/ui-resources$/)
  })

  it("keeps the new name when a reopened dialog loads the old one late", async () => {
    server.getSharedBoardAccess.mockResolvedValueOnce(accessView("kYrB2ZWm"))
    const save = Promise.withResolvers<UpdateShareSlugResult>()
    server.updateSharedBoardLinkSlug.mockReturnValue(save.promise)
    const view = render(dialog(true))
    fireEvent.click(await screen.findByLabelText("Customize link"))
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    const reload = Promise.withResolvers<SharedBoardAccessView>()
    server.getSharedBoardAccess.mockReturnValueOnce(reload.promise)
    view.rerender(dialog(false))
    view.rerender(dialog(true))
    await act(async () => {
      save.resolve({ ok: true, token: "ui-resources" })
      await save.promise
    })
    await act(async () => {
      reload.resolve(accessView("kYrB2ZWm"))
      await reload.promise
    })
    await screen.findByLabelText("Customize link")
    expect(await linkValue()).toMatch(/\/s\/ui-resources$/)
  })
})

describe("ShareDialog link preview", () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  const option = (name: string) => screen.findByRole("radio", { name })

  it("saves the picked style", async () => {
    server.getSharedBoardAccess.mockResolvedValue(accessView("tok"))
    server.updateSharedBoardCoverStyle.mockResolvedValue(true)
    render(dialog(true))
    expect((await option("Board")).ariaChecked).toBe("true")
    fireEvent.click(await option("Folder"))
    await vi.waitFor(() =>
      expect(server.updateSharedBoardCoverStyle).toHaveBeenCalledWith({
        data: { boardId: "b1", style: "folder" },
      })
    )
    expect((await option("Folder")).ariaChecked).toBe("true")
  })

  it("goes back to the old style when saving fails", async () => {
    server.getSharedBoardAccess.mockResolvedValue(accessView("tok"))
    const save = Promise.withResolvers<boolean>()
    server.updateSharedBoardCoverStyle.mockReturnValue(save.promise)
    render(dialog(true))
    fireEvent.click(await option("Folder"))
    expect((await option("Folder")).ariaChecked).toBe("true")
    save.reject(new Error("offline"))
    await vi.waitFor(async () =>
      expect((await option("Board")).ariaChecked).toBe("true")
    )
  })

  it("goes back to a style that was refreshed after opening", async () => {
    const view = accessView("tok")
    server.getSharedBoardAccess.mockResolvedValueOnce(view)
    server.getSharedBoardAccess.mockResolvedValueOnce({
      ...view,
      cover: { ...view.cover, style: "folder" },
    })
    server.regenerateSharedBoardLink.mockResolvedValue({ token: "tok" })
    const save = Promise.withResolvers<boolean>()
    server.updateSharedBoardCoverStyle.mockReturnValue(save.promise)
    render(dialog(true))
    fireEvent.click(await screen.findByLabelText("Regenerate link"))
    await vi.waitFor(async () =>
      expect((await option("Folder")).ariaChecked).toBe("true")
    )
    fireEvent.click(await option("Board"))
    expect((await option("Board")).ariaChecked).toBe("true")
    save.resolve(false)
    await vi.waitFor(async () =>
      expect((await option("Folder")).ariaChecked).toBe("true")
    )
  })

  it("saves quick picks in order", async () => {
    const first = Promise.withResolvers<boolean>()
    const save = server.updateSharedBoardCoverStyle
    save.mockReturnValueOnce(first.promise).mockResolvedValue(true)
    server.getSharedBoardAccess.mockResolvedValue(accessView("tok"))
    render(dialog(true))
    fireEvent.click(await option("Folder"))
    fireEvent.click(await option("Board"))
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    first.resolve(true)
    await vi.waitFor(() =>
      expect(save).toHaveBeenLastCalledWith({
        data: { boardId: "b1", style: "board" },
      })
    )
    expect((await option("Board")).ariaChecked).toBe("true")
  })

  it("draws an only style, with a retry, without showing a choice", async () => {
    server.getSharedBoardAccess.mockResolvedValue({
      ...accessView("tok"),
      cover: { style: "folder", available: ["folder"], version: "v1" },
    })
    render(dialog(true))
    await screen.findByLabelText("Share link")
    expect(screen.queryByText("Link preview")).toBeNull()
    expect(screen.queryByRole("radio")).toBeNull()

    const url = "/s/tok/og?v=v1&style=folder"
    const image = () =>
      [...document.images].find((img) => img.getAttribute("src") === url)
    const first = image()
    expect(first?.closest("[hidden]")).toBeTruthy()
    vi.useFakeTimers()
    try {
      fireEvent.error(first!)
      act(() => void vi.advanceTimersByTime(11_000))
      expect(image()).toBeDefined()
      expect(image()).not.toBe(first)
    } finally {
      vi.useRealTimers()
    }
  })
})
