// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

import { AccountMenu } from "@/components/markx/account-menu"
import { EXTENSION_DOWNLOAD_URL } from "@/lib/site-meta"

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }))
vi.mock("@/lib/markx/auth-actions", () => ({ signOut: vi.fn() }))
vi.mock("@/lib/markx/hooks", () => ({
  useAuthSession: () => ({
    user: { email: "person@example.com" },
    isPending: false,
  }),
}))

afterEach(cleanup)

it("links to the Chrome extension download in a new tab", async () => {
  render(<AccountMenu />)
  fireEvent.click(screen.getByRole("button", { name: "Account" }))

  const item = await screen.findByRole("menuitem", {
    name: "Download Chrome extension",
  })
  expect(item.getAttribute("href")).toBe(EXTENSION_DOWNLOAD_URL)
  expect(item.getAttribute("target")).toBe("_blank")
})
