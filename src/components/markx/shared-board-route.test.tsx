import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, expect, it, vi } from "vitest"
import type { ComponentType } from "react"

import { Route } from "@/routes/s.$token"

type User = { id: string } | null

const mocks = vi.hoisted(() => ({
  session: { user: null as { id: string } | null, isPending: false },
  accept: vi.fn(),
  load: vi.fn(),
}))

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({
    options,
    useParams: () => ({ token: "design" }),
  }),
  useNavigate: () => vi.fn(),
}))
vi.mock("@/lib/markx/hooks", () => ({ useAuthSession: () => mocks.session }))
vi.mock("@/lib/server/shared-board", () => ({
  acceptEditorLink: mocks.accept,
  loadSharedBoardByToken: mocks.load,
  recordSharedBoardViewEvent: vi.fn(),
}))
vi.mock("@/components/markx/shared-board-view", () => ({
  SharedBoardView: (props: {
    mode: string
    showAdd?: boolean
    onRequestEdit?: () => void
  }) => (
    <div data-testid="board" data-mode={props.mode}>
      {props.showAdd ? "add" : null}
      {props.onRequestEdit ? (
        <button onClick={props.onRequestEdit}>Log in to edit</button>
      ) : null}
    </div>
  ),
}))
vi.mock("@/components/markx/auth-dialog", () => ({
  AuthDialog: ({ open, title }: { open: boolean; title?: string }) =>
    open ? <div role="dialog">{title}</div> : null,
}))

const Page = (Route as unknown as { options: { component: ComponentType } })
  .options.component

const setUser = (user: User) => {
  mocks.session = { user, isPending: false }
}

beforeEach(() => {
  setUser(null)
  mocks.accept.mockReset().mockResolvedValue({ boardId: "b" })
  mocks.load.mockReset().mockImplementation(async () => ({
    boardId: "b",
    access: "edit",
    role: mocks.accept.mock.calls.length > 0 ? "editor" : null,
  }))
})

it("lets a guest view an edit link, and asks to log in only on request", async () => {
  render(<Page />)
  const board = await screen.findByTestId("board")
  expect(board.dataset.mode).toBe("view")
  expect(board.textContent).not.toContain("add")
  expect(screen.queryByRole("dialog")).toBeNull()

  fireEvent.click(screen.getByRole("button", { name: "Log in to edit" }))
  expect(screen.getByRole("dialog").textContent).toBe(
    "Log in to edit this board"
  )
  expect(mocks.accept).not.toHaveBeenCalled()
})

it("switches to editing once the guest logs in", async () => {
  const view = render(<Page />)
  await screen.findByTestId("board")
  setUser({ id: "u1" })
  act(() => view.rerender(<Page />))
  await waitFor(() =>
    expect(screen.getByTestId("board").dataset.mode).toBe("edit")
  )
  expect(mocks.accept).toHaveBeenCalledOnce()
  expect(screen.queryByRole("button", { name: "Log in to edit" })).toBeNull()
})

it("does not call a board missing when it only failed to load", async () => {
  mocks.load.mockRejectedValue(new Error("select * from boards"))
  render(<Page />)
  await screen.findByText("Couldn't open this board")
  expect(document.body.textContent).not.toMatch(/not found|select/i)
})

it("says when a share link leads nowhere", async () => {
  mocks.load.mockResolvedValue(null)
  render(<Page />)
  await screen.findByText("Board not found")
})
