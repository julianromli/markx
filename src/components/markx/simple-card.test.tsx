import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { SimpleCard } from "./simple-card"
import type { Bookmark, Note } from "@/lib/markx/types"

beforeEach(() => {
  // jsdom has no matchMedia.
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const bookmark: Bookmark = {
  id: "b",
  folderId: "f",
  url: "https://example.com",
  title: "Example",
  description: "An example page",
  faviconUrl: "https://example.com/favicon.ico",
  x: 0,
  y: 0,
  z: 1,
}
const note: Note = {
  id: "n",
  folderId: null,
  content: "",
  color: "yellow",
  font: "sans",
  fontSize: "m",
  x: 0,
  y: 0,
  z: 1,
}

it("shows the same fallback as the full card when a preview fails", () => {
  const data = { ...bookmark, imageUrl: "https://example.com/gone.png" }
  const { container } = render(
    <SimpleCard item={{ id: "b", kind: "bookmark", data }} selected={false} />
  )
  expect(screen.queryByText("Example")).toBeNull()
  fireEvent.error(container.querySelector("img")!)
  expect(screen.getByText("Example")).toBeTruthy()
  expect(screen.getByText("An example page")).toBeTruthy()
  expect(container.querySelector("img")?.getAttribute("src")).toBe(
    bookmark.faviconUrl
  )
})

it("keeps the hint on an empty note", () => {
  render(
    <SimpleCard item={{ id: "n", kind: "note", data: note }} selected={false} />
  )
  expect(screen.getByText(/to edit$/)).toBeTruthy()
})
