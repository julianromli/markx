import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { SharedBoardView } from "./shared-board-view"
import { createEmptyState } from "@/lib/markx/seed"
import type { SharedBoardSnapshot } from "@/lib/markx/shared-board"

const session = vi.hoisted(() => ({
  current: { user: null as { id: string } | null, isPending: false },
}))

vi.mock("@/lib/markx/hooks", () => ({
  useAuthSession: () => session.current,
}))
// The canvas needs layout APIs jsdom lacks; the header chrome is what we test.
const board = vi.hoisted(() => ({
  props: null as null | {
    items: Array<{ id: string; data: { x: number } }>
    onMoveItems: (moves: Array<{ id: string; x: number; y: number }>) => void
    onOpenItem: (id: string) => void
  },
}))
vi.mock("@/components/markx/board", () => ({
  Board: (props: NonNullable<typeof board.props>) => {
    board.props = props
    return null
  },
}))
// The dock itself is tested in e2e/t21; here, that it gets this board's items.
vi.mock("@/components/markx/zoom-dock", () => ({
  ZoomDock: ({ items }: { items: Array<{ id: string }> }) => (
    <div data-testid="dock">{items.map((item) => item.id).join(" ")}</div>
  ),
}))
// jsdom has no matchMedia.
const mobile = vi.hoisted(() => ({ current: false }))
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => mobile.current }))
const saveSharedBoard = vi.hoisted(() => vi.fn())
const addBoardShortcut = vi.hoisted(() => vi.fn())
vi.mock("@/lib/server/shared-board", () => ({
  saveSharedBoard,
  addBoardShortcut,
}))
const adopt = vi.hoisted(() => vi.fn(async () => true))
vi.mock("@/lib/markx/store", () => ({
  useMarkxStore: () => ({
    getSyncEngine: () => ({ adoptNewerCloudIfClean: adopt }),
  }),
}))
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }))
vi.mock("@/components/markx/image-viewer-loader", () => ({
  ImageViewer: ({ image }: { image: { id: string } | null }) =>
    image ? <div data-testid="viewer">{image.id}</div> : null,
}))
vi.mock("@/components/markx/auth-dialog", () => ({
  AuthDialog: ({ open, title }: { open: boolean; title?: string }) =>
    open ? <div role="dialog">{title}</div> : null,
}))

function makeSnapshot(): SharedBoardSnapshot {
  return {
    boardId: "board-1",
    title: "UI Resources",
    state: createEmptyState(),
    version: 1,
    updatedAt: "2026-10-27T00:00:00.000Z",
    access: "view",
    role: null,
  }
}

const cta = () =>
  screen.queryByRole("button", {
    name: "Make yours: make your own board on markx",
  })
const add = () => screen.queryByRole("button", { name: "Add to my board" })

describe("SharedBoardView share CTA", () => {
  beforeEach(() => {
    session.current = { user: null, isPending: false }
    mobile.current = false
  })

  it("shows the zoom dock for the board's items, except on phones", () => {
    const snapshot = makeSnapshot()
    snapshot.state = {
      ...snapshot.state,
      folders: [{ id: "f", name: "F", x: 0, y: 0, z: 1 }],
      notes: [
        {
          id: "n1",
          folderId: "f",
          content: "",
          color: "yellow",
          font: "sans",
          fontSize: "m",
          x: 0,
          y: 0,
          z: 2,
        },
      ],
    }
    const view = <SharedBoardView snapshot={snapshot} token="t" mode="view" />
    const { unmount } = render(view)
    expect(screen.getByTestId("dock").textContent).toBe("n1")
    unmount()

    mobile.current = true
    render(view)
    expect(screen.queryByTestId("dock")).toBeNull()
  })

  it("shows the CTA to anonymous viewers and opens the sign-up dialog", () => {
    render(
      <SharedBoardView
        snapshot={makeSnapshot()}
        token="t"
        mode="view"
        showCreateCta
      />
    )
    expect(cta()).not.toBeNull()
    expect(add()).toBeNull()
    fireEvent.click(cta()!)
    expect(screen.getByRole("dialog").textContent).toBe(
      "Create your free board"
    )
  })

  it("shows Add instead of the CTA to signed-in viewers", () => {
    session.current = { user: { id: "u1" }, isPending: false }
    render(
      <SharedBoardView
        snapshot={makeSnapshot()}
        token="t"
        mode="view"
        showCreateCta
      />
    )
    expect(cta()).toBeNull()
    expect(add()).not.toBeNull()
  })

  it("adds a shortcut and shows it on Home right away", async () => {
    session.current = { user: { id: "u1" }, isPending: false }
    addBoardShortcut.mockResolvedValue({ ok: true, folderId: "s", isNew: true })
    render(<SharedBoardView snapshot={makeSnapshot()} token="t" mode="view" />)
    fireEvent.click(add()!)
    await waitFor(() => expect(adopt).toHaveBeenCalledOnce())
    expect(addBoardShortcut).toHaveBeenCalledWith({ data: { token: "t" } })
  })

  it("does not offer owners a shortcut to their own board", () => {
    session.current = { user: { id: "u1" }, isPending: false }
    const snapshot = { ...makeSnapshot(), role: "owner" as const }
    render(<SharedBoardView snapshot={snapshot} token="" mode="edit" />)
    expect(add()).toBeNull()
  })

  it("hides the CTA while the session is resolving", () => {
    session.current = { user: null, isPending: true }
    render(
      <SharedBoardView
        snapshot={makeSnapshot()}
        token="t"
        mode="view"
        showCreateCta
      />
    )
    expect(cta()).toBeNull()
  })

  it("keeps only 'Log in to edit' on an edit link", () => {
    render(
      <SharedBoardView
        snapshot={makeSnapshot()}
        token="t"
        mode="view"
        showCreateCta
        onRequestEdit={() => {}}
      />
    )
    expect(cta()).toBeNull()
    expect(
      screen.getByRole("button", { name: /log in to edit/i })
    ).not.toBeNull()
  })

  it("does not show the CTA unless the route asks for it", () => {
    render(<SharedBoardView snapshot={makeSnapshot()} token="t" mode="view" />)
    expect(cta()).toBeNull()
  })
})

describe("SharedBoardView opening items", () => {
  const at = { folderId: "f", x: 0, y: 0, z: 1 }
  const open = (id: string) => act(() => board.props!.onOpenItem(id))
  const page = () => {
    const snapshot = makeSnapshot()
    snapshot.state = {
      ...snapshot.state,
      folders: [{ id: "f", name: "F", x: 0, y: 0, z: 1 }],
      bookmarks: [{ ...at, id: "link", url: "https://x.y", title: "" }],
      images: [
        {
          ...at,
          id: "image",
          imageId: "a",
          mime: "image/png",
          naturalWidth: 1,
          naturalHeight: 1,
        },
      ],
    }
    return <SharedBoardView snapshot={snapshot} token="t" mode="view" />
  }

  it("asks guests to log in, then opens for them", () => {
    const openWindow = vi.spyOn(window, "open").mockReturnValue(null)
    session.current = { user: null, isPending: true }
    const view = render(page())
    open("image")
    expect(screen.queryByRole("dialog")).toBeNull()

    session.current = { user: null, isPending: false }
    view.rerender(page())
    open("image")
    expect(screen.getByRole("dialog").textContent).toBe(
      "Log in to view this image"
    )
    open("link")
    expect(screen.getByRole("dialog").textContent).toBe(
      "Log in to open this link"
    )
    expect(screen.queryByTestId("viewer")).toBeNull()
    expect(openWindow).not.toHaveBeenCalled()

    session.current = { user: { id: "u1" }, isPending: false }
    view.rerender(page())
    open("image")
    expect(screen.getByTestId("viewer").textContent).toBe("image")
    open("link")
    expect(openWindow).toHaveBeenCalledOnce()
    openWindow.mockRestore()
  })

  it("waits for the mouse to be released before asking", async () => {
    session.current = { user: null, isPending: false }
    const { container } = render(page())
    const press = () => {
      fireEvent.pointerDown(container.firstElementChild!)
      open("image")
      expect(screen.queryByRole("dialog")).toBeNull()
    }
    press()
    fireEvent.pointerCancel(container.firstElementChild!)
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
    expect(screen.queryByRole("dialog")).toBeNull()

    press()
    fireEvent.pointerUp(container.firstElementChild!)
    expect(await screen.findByRole("dialog")).not.toBeNull()
  })
})

describe("SharedBoardView editing", () => {
  it("shows what others added after a save, and builds on it", async () => {
    const note = (id: string) => ({
      id,
      folderId: "f",
      content: "",
      color: "yellow" as const,
      font: "sans" as const,
      fontSize: "m" as const,
      x: 0,
      y: 0,
      z: 1,
    })
    const snapshot = makeSnapshot()
    snapshot.state = {
      ...snapshot.state,
      folders: [{ id: "f", name: "F", x: 0, y: 0, z: 1 }],
      notes: [note("mine")],
    }
    saveSharedBoard.mockImplementation(
      async ({ data }: { data: { state: SharedBoardSnapshot["state"] } }) => ({
        ok: true,
        version: 2,
        updatedAt: "",
        state: {
          ...data.state,
          notes: [
            ...data.state.notes.filter((n) => n.id !== "theirs"),
            data.state.notes.find((n) => n.id === "theirs") ?? note("theirs"),
          ],
        },
      })
    )
    const positions = () =>
      Object.fromEntries(board.props!.items.map((i) => [i.id, i.data.x]))

    const view = render(
      <SharedBoardView snapshot={snapshot} token="t" mode="edit" />
    )
    act(() => board.props!.onMoveItems([{ id: "mine", x: 500, y: 0 }]))
    expect(positions()).toEqual({ mine: 500 })
    await waitFor(() => expect(positions()).toEqual({ mine: 500, theirs: 0 }), {
      timeout: 4000,
    })

    act(() => board.props!.onMoveItems([{ id: "theirs", x: 70, y: 0 }]))
    view.unmount()
    await waitFor(() => expect(saveSharedBoard).toHaveBeenCalledTimes(2))
    const { data } = saveSharedBoard.mock.calls[1][0]
    expect(data.baseState.notes).toHaveLength(2)
    expect(data.state.notes[1]).toMatchObject({ id: "theirs", x: 70 })
  })

  it("shows the newer board that logging in to edit loaded", () => {
    const before = makeSnapshot()
    before.state = {
      ...before.state,
      folders: [{ id: "f", name: "F", x: 0, y: 0, z: 1 }],
    }
    const after = {
      ...before,
      state: {
        ...before.state,
        bookmarks: [
          {
            id: "new",
            folderId: "f",
            url: "https://x.y",
            title: "",
            x: 0,
            y: 0,
            z: 1,
          },
        ],
      },
    }
    const view = render(
      <SharedBoardView snapshot={before} token="t" mode="view" />
    )
    expect(board.props!.items).toHaveLength(0)
    view.rerender(<SharedBoardView snapshot={after} token="t" mode="edit" />)
    expect(board.props!.items.map((i) => i.id)).toEqual(["new"])
  })

  it("switches to another board completely", async () => {
    saveSharedBoard.mockReset()
    saveSharedBoard.mockResolvedValue({
      ok: false,
      reason: "error",
      message: "",
    })
    const boardWith = (id: string): SharedBoardSnapshot => ({
      ...makeSnapshot(),
      boardId: id,
      state: {
        ...createEmptyState(),
        folders: [{ id: "f", name: "F", x: 0, y: 0, z: 1 }],
        bookmarks: [
          {
            id: `in-${id}`,
            folderId: "f",
            url: "https://x.y",
            title: "",
            x: 0,
            y: 0,
            z: 1,
          },
        ],
      },
    })
    const view = render(
      <SharedBoardView snapshot={boardWith("one")} token="" mode="edit" />
    )
    view.rerender(
      <SharedBoardView snapshot={boardWith("two")} token="" mode="edit" />
    )
    expect(board.props!.items.map((i) => i.id)).toEqual(["in-two"])
    act(() => board.props!.onMoveItems([{ id: "in-two", x: 5, y: 0 }]))
    view.unmount()
    await waitFor(() => expect(saveSharedBoard).toHaveBeenCalledTimes(1))
    expect(saveSharedBoard.mock.calls[0][0].data.boardId).toBe("two")
  })
})
