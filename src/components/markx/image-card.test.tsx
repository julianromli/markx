import { fireEvent, render, screen } from "@testing-library/react"
import { beforeAll, describe, expect, it, vi } from "vitest"

import { ImageCard } from "./image-card"
import { ImageSourceContext } from "./image-source-context"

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

describe("ImageCard on a share link", () => {
  beforeAll(() => {
    // jsdom has no matchMedia; the resize handle asks for the pointer type.
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
  })

  it("tries the original when the preview fails, then says it is missing", () => {
    const { container } = render(
      <ImageSourceContext value={{ kind: "link", token: "tok" }}>
        <ImageCard image={image} />
      </ImageSourceContext>
    )
    const img = () => container.querySelector("img")

    expect(img()?.getAttribute("src")).toBe("/s/tok/asset/preview")
    fireEvent.error(img()!)
    expect(img()?.getAttribute("src")).toBe("/s/tok/asset/original")
    fireEvent.error(img()!)
    expect(img()).toBeNull()
    expect(screen.getByLabelText("Image unavailable")).toBeTruthy()
  })
})
