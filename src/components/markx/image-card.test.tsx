import { fireEvent, render, screen } from "@testing-library/react"
import { beforeAll, describe, expect, it, vi } from "vitest"

import { ImageCard } from "./image-card"
import { ImageSourceContext } from "./image-source-context"
import { cacheImageUrl } from "@/lib/markx/image-urls"

const image = {
  id: "img",
  folderId: null,
  imageId: "original",
  thumbId: "preview",
  mime: "image/png",
  naturalWidth: 1600,
  naturalHeight: 1000,
  x: 0,
  y: 0,
  z: 1,
}

describe("ImageCard", () => {
  beforeAll(() => {
    // Nor object URLs.
    URL.createObjectURL = () => "blob:new"
    // jsdom has no matchMedia; the resize handle asks for the pointer type.
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
  })

  it("tries the original when a cached preview on the own board is broken", () => {
    let next = 0
    vi.spyOn(URL, "createObjectURL").mockImplementation(
      () => `blob:${(next += 1)}`
    )
    const preview = cacheImageUrl("preview", new Blob())
    const original = cacheImageUrl("original", new Blob())
    const { container } = render(<ImageCard image={image} />)
    const img = () => container.querySelector("img")

    expect(img()?.getAttribute("src")).toBe(preview)
    fireEvent.error(img()!)
    expect(img()?.getAttribute("src")).toBe(original)
  })

  it("on a share link, shows a picture added in this tab before it is saved", () => {
    const url = cacheImageUrl("just-added", new Blob())
    const { container } = render(
      <ImageSourceContext value={{ kind: "link", token: "tok" }}>
        <ImageCard image={{ ...image, thumbId: "just-added" }} />
      </ImageSourceContext>
    )
    expect(container.querySelector("img")?.getAttribute("src")).toBe(url)
  })

  it("on a share link, tries the original, then says it is missing", () => {
    const { container } = render(
      <ImageSourceContext value={{ kind: "link", token: "tok" }}>
        <ImageCard image={{ ...image, imageId: "o2", thumbId: "p2" }} />
      </ImageSourceContext>
    )
    const img = () => container.querySelector("img")

    expect(img()?.getAttribute("src")).toBe("/s/tok/asset/p2")
    fireEvent.error(img()!)
    expect(img()?.getAttribute("src")).toBe("/s/tok/asset/o2")
    fireEvent.error(img()!)
    expect(img()).toBeNull()
    expect(screen.getByLabelText("Image unavailable")).toBeTruthy()
  })
})
