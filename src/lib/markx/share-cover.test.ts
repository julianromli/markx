import { describe, expect, it } from "vitest"

import { resolveCoverStyle, shareCover } from "./share-cover"
import type { BoardImage, Bookmark, FolderColor, MarkxState } from "./types"

const image = (id: string, more: Partial<BoardImage> = {}): BoardImage => ({
  id,
  folderId: "f",
  imageId: id,
  mime: "image/png",
  naturalWidth: 1200,
  naturalHeight: 900,
  x: 0,
  y: 0,
  z: 1,
  ...more,
})

const bookmark = (id: string, imageUrl?: string): Bookmark => ({
  id,
  folderId: "f",
  url: "https://example.com",
  title: id,
  imageUrl,
  x: 0,
  y: 0,
  z: 1,
})

const slice = (more: Partial<MarkxState>): MarkxState => ({
  folders: [{ id: "f", name: "Refs", x: 0, y: 0, z: 1 }],
  bookmarks: [],
  notes: [],
  images: [],
  hasOnboarded: true,
  zCounter: 1,
  ...more,
})

describe("shareCover", () => {
  it("reads the board top to bottom, with awkward crops last", () => {
    const cover = shareCover(
      slice({
        images: [
          image("tall", { naturalWidth: 300, naturalHeight: 3000 }),
          image("low", { y: 500 }),
          image("right", { x: 400 }),
          image("left", { thumbId: "left-thumb" }),
        ],
      }),
      "Refs"
    )
    expect(cover.pictures.map((p) => p.source)).toEqual([
      { assetId: "left-thumb" },
      { assetId: "right" },
      { assetId: "low" },
      { assetId: "tall" },
    ])
  })

  it("uses only bookmark pictures markx stores, each one once", () => {
    const stored = "/api/og-preview/abc"
    const cover = shareCover(
      slice({
        bookmarks: [
          bookmark("a", stored),
          bookmark("b", stored),
          bookmark("c", "https://elsewhere.test/og.png"),
          bookmark("d"),
        ],
      }),
      "Refs"
    )
    expect(cover.pictures.map((p) => p.source)).toEqual([
      { previewPath: stored },
    ])
    expect(cover.summary).toBe("4 bookmarks")
  })

  it("shows a video by its still, never by the video file", () => {
    const poster = "/api/og-preview/abc"
    const video = { mime: "video/mp4" }
    const cover = shareCover(
      slice({
        images: [
          image("still", { ...video, thumbId: "still-thumb" }),
          image("bare", { ...video, x: 1 }),
          image("linked", { ...video, x: 2, imageId: "", posterUrl: poster }),
        ],
      }),
      "Refs"
    )
    expect(cover.pictures.map((p) => p.source)).toEqual([
      { assetId: "still-thumb" },
      { previewPath: poster },
    ])
    expect(cover.summary).toBe("3 videos")
  })

  it("carries the folder's color, but not blue, which older covers have", () => {
    const colorOf = (color?: FolderColor) =>
      shareCover(
        slice({
          folders: [{ id: "f", name: "Refs", color, x: 0, y: 0, z: 1 }],
        }),
        "Refs"
      )
    expect(colorOf("pink").folderColor).toBe("pink")
    expect(colorOf("blue")).toEqual(colorOf())
    expect(colorOf()).not.toHaveProperty("folderColor")
  })

  it("never carries a note's text", () => {
    const cover = shareCover(
      slice({
        notes: [
          {
            id: "n",
            folderId: "f",
            content: "secret",
            color: "yellow",
            font: "sans",
            fontSize: "m",
            x: 0,
            y: 0,
            z: 1,
          },
        ],
      }),
      "Refs"
    )
    expect(JSON.stringify(cover)).not.toContain("secret")
    expect(cover.summary).toBe("1 note")
  })
})

describe("resolveCoverStyle", () => {
  it("falls back to what the board has pictures for", () => {
    expect(resolveCoverStyle("board", 6)).toBe("board")
    expect(resolveCoverStyle("folder", 6)).toBe("folder")
    expect(resolveCoverStyle("board", 5)).toBe("folder")
    expect(resolveCoverStyle("board", 0)).toBeNull()
    expect(resolveCoverStyle("unknown", 6)).toBe("board")
  })
})
