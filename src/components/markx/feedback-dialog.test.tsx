// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { FeedbackDialog } from "@/components/markx/feedback-dialog"

const { sendFeedback } = vi.hoisted(() => ({ sendFeedback: vi.fn() }))
vi.mock("@/lib/server/feedback", () => ({ sendFeedback }))
vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({
    state: { matches: [{ routeId: "__root__" }, { routeId: "/s/$token" }] },
  }),
}))

beforeEach(() => sendFeedback.mockReset())
afterEach(cleanup)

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
  expect(sendFeedback).toHaveBeenCalledWith({
    data: { type: "idea", message: "Dark mode", page: "/s/$token" },
  })
})

it("stays open with the message when the server refuses it", async () => {
  sendFeedback.mockResolvedValue(new Response("", { status: 429 }))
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
