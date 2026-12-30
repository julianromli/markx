// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { refusalFor } from "@/lib/server-error"
import { FeedbackDialog } from "@/components/markx/feedback-dialog"

const { sendFeedback } = vi.hoisted(() => ({ sendFeedback: vi.fn() }))
vi.mock("@/lib/server/feedback", () => ({ sendFeedback }))
vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({
    state: { matches: [{ routeId: "__root__" }, { routeId: "/s/$token" }] },
  }),
}))

beforeEach(() => {
  sendFeedback.mockReset()
  URL.createObjectURL = () => "blob:preview"
  URL.revokeObjectURL = () => undefined
})
afterEach(cleanup)

function sentFields() {
  const [{ data }] = sendFeedback.mock.calls[0] as [{ data: FormData }]
  return Object.fromEntries(data)
}

const png = (name = "shot.png") => new File(["x"], name, { type: "image/png" })

function paste(files: File[], text = "") {
  fireEvent.paste(screen.getByLabelText("Message"), {
    clipboardData: { files, getData: () => text },
  })
}

function fillAndSend() {
  const onOpenChange = vi.fn()
  render(<FeedbackDialog open onOpenChange={onOpenChange} />)
  fireEvent.click(screen.getByRole("radio", { name: "Idea" }))
  fireEvent.change(screen.getByLabelText("Message"), {
    target: { value: " Dark mode " },
  })
  fireEvent.click(screen.getByRole("button", { name: "Send" }))
  return onOpenChange
}

it("sends the type, message, and route pattern, then closes", async () => {
  sendFeedback.mockResolvedValue({ ok: true })
  const onOpenChange = fillAndSend()

  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  expect(sentFields()).toEqual({
    type: "idea",
    message: "Dark mode",
    page: "/s/$token",
  })
})

it("stays open with the message when the server refuses it", async () => {
  // `start.ts` turns a 401 or 429 into this error.
  sendFeedback.mockRejectedValue(refusalFor(new Response("", { status: 429 })))
  const onOpenChange = fillAndSend()

  await waitFor(() =>
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Send" }).disabled
    ).toBe(false)
  )
  expect(onOpenChange).not.toHaveBeenCalled()
  expect(screen.getByLabelText<HTMLTextAreaElement>("Message").value).toBe(
    " Dark mode "
  )
})

it("sends a pasted screenshot", async () => {
  sendFeedback.mockResolvedValue({ ok: true })
  render(<FeedbackDialog open onOpenChange={vi.fn()} />)
  paste([png()])
  expect(await screen.findByTitle("shot.png")).toBeTruthy()

  fireEvent.change(screen.getByLabelText("Message"), {
    target: { value: "Broken" },
  })
  fireEvent.click(screen.getByRole("button", { name: "Send" }))
  await waitFor(() => expect(sendFeedback).toHaveBeenCalled())
  expect(sentFields().screenshot).toBeInstanceOf(File)
})

it("takes a file dropped anywhere, and lets you remove it", async () => {
  render(<FeedbackDialog open onOpenChange={vi.fn()} />)
  const dropped = fireEvent.drop(document.body, {
    dataTransfer: { types: ["Files"], files: [png("dropped.png")] },
  })
  // False: the browser must not open the file instead of the page.
  expect(dropped).toBe(false)
  expect(await screen.findByTitle("dropped.png")).toBeTruthy()

  fireEvent.click(screen.getByRole("button", { name: "Remove screenshot" }))
  expect(screen.queryByTitle("dropped.png")).toBeNull()
})

it("explains why a file is refused", async () => {
  render(<FeedbackDialog open onOpenChange={vi.fn()} />)
  paste([new File(["x"], "notes.pdf", { type: "application/pdf" })])
  expect((await screen.findByRole("alert")).textContent).toContain("PNG")
})

it("leaves pasted text alone when it comes with a picture of itself", () => {
  render(<FeedbackDialog open onOpenChange={vi.fn()} />)
  paste([png()], "copied cells")
  expect(screen.queryByTitle("shot.png")).toBeNull()
})
