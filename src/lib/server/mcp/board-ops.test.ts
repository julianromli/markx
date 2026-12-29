import { describe, expect, it } from "vitest"

import { createEmptyState } from "@/lib/markx/seed"
import type { MarkxState } from "@/lib/markx/types"
import {
  addBookmark,
  addFolder,
  addImage,
  addNote,
  applyLayout,
  applyMetadata,
  describeItem,
  editNote,
  parseShareToken,
  renameItem,
  requireItem,
  resolveFolderId,
  searchItems,
} from "./board-ops"
import { ToolError } from "./tool-error"

function withFolder(): { state: MarkxState; folderId: string } {
  const { state, folder } = addFolder(createEmptyState(), { name: "Inbox" })
  return { state, folderId: folder.id }
}

const image = {
  folderId: null,
  imageId: "blob",
  mime: "image/png",
  naturalWidth: 200,
  naturalHeight: 100,
}

describe("placement", () => {
  it("fills a three-column grid without overlaps", () => {
    const { state: start, folderId } = withFolder()
    let state = start
    for (let i = 0; i < 4; i += 1) {
      state = addBookmark(state, { folderId, url: `https://a.test/${i}` }).state
    }
    expect(state.bookmarks.map((b) => [b.x, b.y])).toEqual([
      [0, 0],
      [504, 0],
      [1008, 0],
      [0, 276],
    ])
  })

  it.each([{ x: 0 }, { y: 0 }])(
    "keeps one given coordinate and still avoids overlaps: %o",
    (point) => {
      const { state, folderId } = withFolder()
      const first = addBookmark(state, { folderId, url: "https://a.test" })
      const { bookmark } = addBookmark(first.state, {
        folderId,
        url: "https://b.test",
        ...point,
      })
      expect(bookmark).toMatchObject(point)
      expect([bookmark.x, bookmark.y]).not.toEqual([0, 0])
    }
  )

  it("uses given coordinates as they are", () => {
    const { note } = addNote(createEmptyState(), {
      folderId: null,
      content: "",
      style: {},
      x: -40,
      y: 7,
    })
    expect(note).toMatchObject({ x: -40, y: 7, color: "yellow", font: "sans" })
  })
})

describe("addBookmark", () => {
  it("needs an existing folder and a web link", () => {
    const { state, folderId } = withFolder()
    expect(() =>
      addBookmark(state, { folderId: "gone", url: "https://a.test" })
    ).toThrow(ToolError)
    expect(() =>
      addBookmark(state, { folderId, url: "javascript:alert(1)" })
    ).toThrow(ToolError)
  })
})

describe("resolveFolderId", () => {
  it("uses the folder argument in the user's own workspace", () => {
    const { state } = withFolder()
    expect(resolveFolderId(state, {})).toBeNull()
    expect(resolveFolderId(state, { folder_id: "f" })).toBe("f")
  })

  it("always uses the board's folder on a shared board", () => {
    const { state, folderId } = withFolder()
    expect(resolveFolderId(state, { board_id: "b" })).toBe(folderId)
    expect(() =>
      resolveFolderId(state, { board_id: "b", folder_id: "other" })
    ).toThrow(ToolError)
    expect(() =>
      resolveFolderId(createEmptyState(), { board_id: "b" })
    ).toThrow(ToolError)
  })
})

describe("applyMetadata", () => {
  it("fills in the page title but keeps a chosen one", () => {
    const { state, folderId } = withFolder()
    const plain = addBookmark(state, { folderId, url: "https://www.a.test" })
    const named = addBookmark(plain.state, {
      folderId,
      url: "https://b.test",
      title: "Mine",
    })
    const meta = { title: "Page", description: "About" }
    const next = applyMetadata(
      named.state,
      new Map([
        [plain.bookmark.id, meta],
        [named.bookmark.id, meta],
      ])
    )
    expect(next.bookmarks.map((b) => [b.title, b.description])).toEqual([
      ["Page", "About"],
      ["Mine", "About"],
    ])
  })

  it("ends the loading state when the scrape failed", () => {
    const { state, folderId } = withFolder()
    const added = addBookmark(state, { folderId, url: "https://a.test" })
    const next = applyMetadata(
      added.state,
      new Map([[added.bookmark.id, null]])
    )
    expect(next.bookmarks[0]).toMatchObject({
      title: "a.test",
      enrichStatus: "done",
    })
  })
})

describe("editNote", () => {
  it("appends and changes only the given style", () => {
    const added = addNote(createEmptyState(), {
      folderId: null,
      content: "<p>a</p>",
      style: { color: "blue" },
    })
    const { note } = editNote(added.state, added.note.id, {
      append: "<p>b</p>",
      style: { color: undefined, font: "mono" },
    })
    expect(note).toMatchObject({
      content: "<p>a</p><p>b</p>",
      color: "blue",
      font: "mono",
    })
  })
})

describe("applyLayout", () => {
  it("keeps an image's aspect ratio and minimum size", () => {
    const added = addImage(createEmptyState(), image)
    const id = added.image.id
    const size = (change: { width?: number; height?: number }) =>
      applyLayout(added.state, [{ id, ...change }]).images[0]
    expect(size({ width: 300 })).toMatchObject({ width: 300, height: 150 })
    expect(size({ height: 300 })).toMatchObject({ width: 600, height: 300 })
    expect(size({ width: 1 })).toMatchObject({ width: 160, height: 80 })
  })

  it("resets sizes, raises items, and refuses to resize folders", () => {
    const { state, folderId } = withFolder()
    const added = addNote(state, { folderId, content: "", style: {} })
    const id = added.note.id
    const big = applyLayout(added.state, [{ id, width: 500, height: 500 }])
    const next = applyLayout(big, [{ id, resetSize: true, bringToFront: true }])
    expect(next.notes[0].width).toBeUndefined()
    expect(next.notes[0].z).toBe(next.zCounter)
    expect(() => applyLayout(state, [{ id: folderId, width: 9 }])).toThrow(
      ToolError
    )
  })
})

describe("renameItem", () => {
  it("renames folders and rejects notes", () => {
    const { state, folderId } = withFolder()
    expect(renameItem(state, folderId, "Done").folders[0].name).toBe("Done")
    const added = addNote(state, { folderId, content: "", style: {} })
    expect(() => renameItem(added.state, added.note.id, "x")).toThrow(ToolError)
  })
})

describe("reading", () => {
  it("cuts long notes in lists and returns them whole on request", () => {
    const { state, note } = addNote(createEmptyState(), {
      folderId: null,
      content: `<p>${"a".repeat(1000)}</p>`,
      style: {},
    })
    const item = requireItem(state, note.id)
    const options = { origin: "https://markx.app" }
    expect(describeItem(state, item, options)).toMatchObject({
      text: `${"a".repeat(280)}…`,
      truncated: true,
    })
    expect(describeItem(state, item, { ...options, full: true })).toMatchObject(
      {
        text: "a".repeat(1000),
        html: note.content,
      }
    )
  })

  it("matches every search word across titles, links, and notes", () => {
    const { state, folderId } = withFolder()
    const a = addBookmark(state, {
      folderId,
      url: "https://docs.test",
      title: "Drizzle guide",
    })
    const b = addNote(a.state, {
      folderId: null,
      content: "<p>drizzle todo</p>",
      style: {},
    })
    const ids = (query: string, kind?: "note") =>
      searchItems(b.state, query, kind).map((item) => item.id)
    expect(ids("drizzle").sort()).toEqual([a.bookmark.id, b.note.id].sort())
    expect(ids("docs guide")).toEqual([a.bookmark.id])
    expect(ids("drizzle", "note")).toEqual([b.note.id])
  })
})

describe("parseShareToken", () => {
  // Old random token, short random code, custom name.
  it.each(["AbCdEfGhIjKlMnOpQrSt_-", "aB3dEf7H", "my-board"])(
    "accepts %s as a link or on its own",
    (token) => {
      expect(parseShareToken(`https://markx.app/s/${token}?x=1`)).toBe(token)
      expect(parseShareToken(` ${token} `)).toBe(token)
    }
  )
  it("rejects anything else", () => {
    expect(() => parseShareToken("https://markx.app/folder/1")).toThrow(
      ToolError
    )
  })
})

describe("a shortcut to someone else's board", () => {
  const { state, folder } = addFolder(createEmptyState(), {
    name: "Theirs",
    shortcutTo: "board-1",
  })

  it("takes no items, and says how to reach the board", () => {
    expect(() =>
      addNote(state, {
        folderId: folder.id,
        content: "",
        style: { color: "yellow", font: "sans", fontSize: "m" },
      })
    ).toThrow('Use board_id "board-1"')
    expect(
      describeItem(state, requireItem(state, folder.id), {
        origin: "https://markx.app",
      })
    ).toMatchObject({
      board_id: "board-1",
      url: "https://markx.app/b/board-1",
    })
    expect(() => renameItem(state, folder.id, "Mine")).toThrow("cannot be")
  })
})
