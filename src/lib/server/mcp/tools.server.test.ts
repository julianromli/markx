import { Client, InMemoryTransport } from "@modelcontextprotocol/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createEmptyState } from "@/lib/markx/seed"
import type { MarkxState } from "@/lib/markx/types"
import type { Mutation } from "./board-store.server"
import { createMarkxMcpServer } from "./tools.server"

let state: MarkxState
const loadBoard = vi.fn(async () => ({ state, ownerUserId: "u1" }))

vi.mock("./board-store.server", () => ({
  loadBoard: () => loadBoard(),
  mutateBoard: async (
    _target: unknown,
    mutate: (current: MarkxState) => Mutation<unknown>
  ) => {
    const mutation = mutate(state)
    state = mutation.state
    return mutation.result
  },
}))

const uploadImageAssetForUser = vi.fn(async () => ({ ok: true }))
vi.mock("@/lib/server/assets.server", () => ({
  fetchImageAssetForUser: async (_user: string, id: string) =>
    id === "still"
      ? new Response(pngBytes(), { headers: { "content-type": "image/png" } })
      : new Response(null, { status: 404 }),
  findAssetForUser: async (_user: string, id: string) =>
    id === "original"
      ? { objectKey: "users/u1/images/original", mime: "video/quicktime" }
      : undefined,
  uploadImageAssetForUser: (...args: unknown[]) =>
    uploadImageAssetForUser(...(args as [])),
}))

vi.mock("@/lib/server/media.server", () => ({
  createMediaPath: async (
    asset: { objectKey: string },
    ttl: number,
    name: string
  ) => `/media/${asset.objectKey.split("/").at(-1)}-${ttl}-${name}`,
  createUploadPath: async (claims: { assetId: string }) => {
    uploadClaims = claims
    return `/media/upload/${claims.assetId}`
  },
}))

let uploadClaims: object | undefined
const copyVideoFromUrl = vi.fn(async () => ({
  mime: "video/mp4",
  width: 1920,
  height: 1080,
}))
vi.mock("./video-source.server", () => ({
  CannotCopyError: class extends Error {},
  copyVideoFromUrl: (...args: unknown[]) => copyVideoFromUrl(...(args as [])),
}))
vi.mock("@/lib/server/enrich.server", () => ({
  enrichAndMirror: async () => ({
    title: "Page title",
    imageUrl: "/api/og-preview/x",
  }),
}))

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
const pngBytes = () =>
  Uint8Array.from(atob(PNG), (character) => character.charCodeAt(0))

/** The board behind the only working link, `design`. */
let linked: MarkxState | null
let linkAccess: "view" | "edit" = "view"
const fetchSharedBoardImageByToken = vi.fn(
  async (_token: string, imageId: string) =>
    imageId === "thumb"
      ? new Response(pngBytes(), { headers: { "content-type": "image/png" } })
      : new Response(null, { status: 404 })
)

const deleteSharedBoardForUser = vi.fn(async () => ({ ok: true }))
vi.mock("@/lib/server/shared-board.server", () => ({
  listMySharedBoardsForUser: async () =>
    [...state.folders.map((f) => f.id), "gone", "other"].map((id) => ({
      folderId: id,
      boardId: `board-${id}`,
      title: "",
    })),
  loadSharedBoardSnapshotForCaller: async (token: string) =>
    linked && token === "design"
      ? {
          title: "Inspiration",
          state: linked,
          access: linkAccess,
          role: null,
          updatedAt: "2026-01-01T00:00:00.000Z",
        }
      : null,
  fetchSharedBoardImageByToken: (token: string, imageId: string) =>
    fetchSharedBoardImageByToken(token, imageId),
  deleteSharedBoardForUser: (...args: unknown[]) =>
    deleteSharedBoardForUser(...(args as [])),
}))

async function connect(canWrite: boolean) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  const server = createMarkxMcpServer({
    user: { id: "u1", email: "a@b.test" },
    canWrite,
    origin: "https://markx.app",
    waitUntil: () => {},
  })
  await server.connect(serverSide)
  const client = new Client({ name: "test", version: "1" })
  await client.connect(clientSide)
  return client
}

function text(result: { content: Array<{ type: string }> }): string {
  return (result.content[0] as unknown as { text: string }).text
}

beforeEach(() => {
  state = createEmptyState()
  loadBoard.mockClear()
  copyVideoFromUrl.mockClear()
  linked = null
  linkAccess = "view"
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("markx MCP server", () => {
  it("offers only read-only tools without write access", async () => {
    const { tools } = await (await connect(false)).listTools()
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "get_account",
      "get_folder_sharing",
      "get_image",
      "get_item",
      "get_video",
      "list_folders",
      "list_items",
      "list_shared_boards",
      "search",
      "view_shared_link",
    ])
    expect(tools.every((tool) => tool.annotations?.readOnlyHint)).toBe(true)
  })

  it("marks deleting as destructive so clients can ask first", async () => {
    const { tools } = await (await connect(true)).listTools()
    const tool = tools.find((entry) => entry.name === "delete_items")
    expect(tool?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    })
  })

  it("does not delete a folder's contents without an explicit flag", async () => {
    const client = await connect(true)
    const folder = JSON.parse(
      text(
        await client.callTool({
          name: "create_folder",
          arguments: { name: "Inbox" },
        })
      )
    ) as { id: string }
    await client.callTool({
      name: "create_note",
      arguments: { content: "hi", folder_id: folder.id },
    })

    const refused = await client.callTool({
      name: "delete_items",
      arguments: { ids: [folder.id] },
    })
    expect(refused.isError).toBe(true)
    expect(text(refused)).toContain("1 note")
    expect(state.folders).toHaveLength(1)

    await client.callTool({
      name: "delete_items",
      arguments: { ids: [folder.id], delete_folder_contents: true },
    })
    expect(state).toMatchObject({ folders: [], notes: [] })
  })

  it("colors folders, and shows uncolored ones as blue", async () => {
    state.folders = ["a", "b"].map((id) => ({ id, name: id, x: 0, y: 0, z: 1 }))
    const client = await connect(true)
    await client.callTool({
      name: "create_folder",
      arguments: { name: "New", color: "pink" },
    })
    await client.callTool({
      name: "set_folder_color",
      arguments: { ids: ["a"], color: "yellow" },
    })
    const colors = async () =>
      (
        JSON.parse(
          text(await client.callTool({ name: "list_folders", arguments: {} }))
        ) as { folders: Array<{ color: string }> }
      ).folders.map((folder) => folder.color)
    expect(await colors()).toEqual(["yellow", "blue", "pink"])

    // One wrong id changes nothing.
    const refused = await client.callTool({
      name: "set_folder_color",
      arguments: { ids: ["b", "nope"], color: "red" },
    })
    expect(refused.isError).toBe(true)
    expect(await colors()).toEqual(["yellow", "blue", "pink"])
  })

  it("stops sharing a folder it deletes, and only that one", async () => {
    state.folders = [{ id: "gone", name: "Old", x: 0, y: 0, z: 1 }]
    const client = await connect(true)
    await client.callTool({
      name: "delete_items",
      arguments: { ids: ["gone"] },
    })
    expect(deleteSharedBoardForUser.mock.calls).toEqual([["u1", "board-gone"]])
  })

  it("counts a repeated id once when moving", async () => {
    state = {
      ...state,
      folders: [{ id: "f", name: "F", x: 0, y: 0, z: 1 }],
    }
    const client = await connect(true)
    const note = JSON.parse(
      text(
        await client.callTool({
          name: "create_note",
          arguments: { content: "hi" },
        })
      )
    ) as { id: string }
    const moved = await client.callTool({
      name: "move_items",
      arguments: { ids: [note.id, note.id], folder_id: "f" },
    })
    expect(JSON.parse(text(moved))).toMatchObject({ moved: 1 })
  })

  it("stores an editor's image under the board owner", async () => {
    state.folders = [{ id: "shared", name: "Shared", x: 0, y: 0, z: 1 }]
    loadBoard.mockResolvedValueOnce({ state, ownerUserId: "owner" })
    const client = await connect(true)
    const added = await client.callTool({
      name: "add_image",
      arguments: {
        board_id: "board",
        data: PNG,
      },
    })
    expect(added.isError).toBeFalsy()
    expect(uploadImageAssetForUser).toHaveBeenCalledWith(
      "owner",
      expect.objectContaining({ file: expect.any(Blob) })
    )
    expect(state.images[0].folderId).toBe("shared")
  })

  describe("with a share link", () => {
    const link = "https://markx.app/s/design"
    const longNote = "Warm colors. ".repeat(60).trim()
    const at = { folderId: "f", x: 0, y: 0, z: 1 }

    beforeEach(() => {
      linked = {
        ...createEmptyState(),
        folders: [{ id: "f", name: "Inspiration", x: 0, y: 0, z: 1 }],
        notes: [
          {
            ...at,
            id: "note",
            content: `<p>${longNote}</p>`,
            color: "yellow",
            font: "sans",
            fontSize: "md",
          } as unknown as MarkxState["notes"][number],
        ],
        images: [
          {
            ...at,
            id: "image",
            imageId: "original",
            thumbId: "thumb",
            mime: "image/png",
            naturalWidth: 1,
            naturalHeight: 1,
          },
        ],
        bookmarks: [
          {
            ...at,
            id: "site",
            url: "https://example.com",
            title: "Example",
            imageUrl: "https://cdn.example.com/og.png",
          },
          {
            ...at,
            id: "plain",
            url: "https://plain.example.com",
            title: "Plain",
          },
        ],
      }
    })

    async function call(name: string, args: Record<string, unknown>) {
      return (await connect(false)).callTool({ name, arguments: args })
    }

    it("reads the full note without joining", async () => {
      const board = JSON.parse(
        text(await call("view_shared_link", { link }))
      ) as { items: Array<Record<string, unknown>> }
      const listed = (id: string) => board.items.find((item) => item.id === id)
      expect(listed("note")).toMatchObject({ truncated: true })
      expect(listed("site")).toMatchObject({ has_preview: true })
      expect(listed("plain")).toMatchObject({ has_preview: false })
      expect(listed("image")).toMatchObject({
        image_url: "https://markx.app/s/design/asset/original",
      })

      const note = await call("get_item", { link, id: "note" })
      expect(JSON.parse(text(note))).toMatchObject({ text: longNote })
      expect(loadBoard).not.toHaveBeenCalled()
    })

    it("reads an edit link as a viewer, with images to download", async () => {
      linkAccess = "edit"
      const board = JSON.parse(text(await call("view_shared_link", { link })))
      expect(board).toMatchObject({ your_role: "viewer", link_allows: "edit" })
      expect(board.items).toContainEqual(
        expect.objectContaining({
          image_url: "https://markx.app/s/design/asset/original",
        })
      )
    })

    it("shows an image through the link's own access check", async () => {
      const seen = await call("get_image", { link, id: "image" })
      expect(seen.content).toEqual([
        { type: "image", data: PNG, mimeType: "image/png" },
      ])
      expect(fetchSharedBoardImageByToken).toHaveBeenCalledWith(
        "design",
        "thumb"
      )
    })

    it("shows a bookmark's preview, and says when there is none", async () => {
      const web = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async () => new Response(pngBytes()))
      const seen = await call("get_image", { link, id: "site" })
      expect(seen.content[0]).toMatchObject({ type: "image", data: PNG })
      expect(web).toHaveBeenCalledOnce()

      const none = await call("get_image", { link, id: "plain" })
      expect(none.isError).toBe(true)
      expect(text(none)).toContain("https://plain.example.com")
    })

    it("trusts an image's bytes, not the type it was stored with", async () => {
      const stored = (body: BodyInit) =>
        fetchSharedBoardImageByToken.mockResolvedValueOnce(
          new Response(body, { headers: { "content-type": "image/jpeg" } })
        )
      stored(pngBytes())
      const seen = await call("get_image", { link, id: "image" })
      expect(seen.content[0]).toMatchObject({ mimeType: "image/png" })

      stored("<html>Not found</html>")
      const page = await call("get_image", { link, id: "image" })
      expect(page.isError).toBe(true)
      expect(text(page)).toContain("not a readable image")
    })

    it("never fetches a preview from a private address", async () => {
      if (linked) linked.bookmarks[0].imageUrl = "http://169.254.169.254/x.png"
      const web = vi.spyOn(globalThis, "fetch")
      const seen = await call("get_image", { link, id: "site" })
      expect(seen.isError).toBe(true)
      expect(web).not.toHaveBeenCalled()
    })

    it("refuses a dead link, and a link mixed with board_id", async () => {
      const both = await call("get_item", { link, board_id: "b", id: "note" })
      expect(text(both)).toContain("not both")
      linked = null
      const dead = await call("get_image", { link, id: "image" })
      expect(text(dead)).toContain("turned off")
    })
  })

  describe("get_video", () => {
    const video = {
      id: "v1",
      folderId: null,
      imageId: "original",
      thumbId: "still",
      mime: "video/quicktime",
      naturalWidth: 1920,
      naturalHeight: 1080,
      x: 0,
      y: 0,
      z: 1,
    }
    const call = async (itemId: string) =>
      (await connect(false)).callTool({
        name: "get_video",
        arguments: { id: itemId },
      })

    it("gives a temporary link to the original file", async () => {
      state = { ...state, images: [video] }
      const result = await call("v1")
      expect(result.content[1]).toEqual({
        type: "image",
        data: PNG,
        mimeType: "image/png",
      })
      expect(JSON.parse(text(result))).toMatchObject({
        kind: "video",
        natural_width: 1920,
        file_name: "markx-v1.mov",
        download_url: "https://markx.app/media/original-3600-markx-v1.mov",
      })
    })

    it("gives the address of a linked video", async () => {
      const videoUrl = "https://vimeo.com/76979871"
      state = {
        ...state,
        images: [{ ...video, imageId: "", thumbId: undefined, videoUrl }],
      }
      const details = JSON.parse(text(await call("v1")))
      expect(details).toMatchObject({ source_url: videoUrl, provider: "vimeo" })
      expect(details).not.toHaveProperty("download_url")
    })

    it("refuses a still image and a file that is not uploaded yet", async () => {
      state = {
        ...state,
        images: [
          { ...video, id: "png", mime: "image/png" },
          { ...video, id: "late", imageId: "missing" },
        ],
      }
      expect((await call("png")).isError).toBe(true)
      expect(text(await call("late"))).toMatch(/still be uploading/)
    })

    it("lists videos apart from images", async () => {
      state = {
        ...state,
        images: [video, { ...video, id: "png", mime: "image/png" }],
      }
      const client = await connect(false)
      for (const [kind, itemId] of [
        ["video", "v1"],
        ["image", "png"],
      ]) {
        const page = await client.callTool({
          name: "list_items",
          arguments: { kind },
        })
        expect(JSON.parse(text(page))).toMatchObject({
          total: 1,
          items: [{ id: itemId, kind }],
        })
      }
    })
  })

  describe("adding media", () => {
    async function call(name: string, args: Record<string, unknown>) {
      return (await connect(true)).callTool({ name, arguments: args })
    }

    it("plays a video service link from the service", async () => {
      const added = await call("add_video", {
        url: "https://youtu.be/dQw4w9WgXcQ",
      })
      expect(JSON.parse(text(added))).toMatchObject({
        kind: "video",
        title: "Page title",
        provider: "youtube",
        natural_width: 1280,
      })
      expect(state.images[0]).toMatchObject({
        imageId: "",
        posterUrl: "/api/og-preview/x",
      })
      expect(copyVideoFromUrl).not.toHaveBeenCalled()
    })

    it("copies a video file, also from an address without an extension", async () => {
      for (const url of [
        "https://cdn.test/a.mp4",
        "https://cdn.test/download?id=1",
      ]) {
        const added = await call("add_video", { url, title: "Demo" })
        expect(JSON.parse(text(added))).toMatchObject({
          kind: "video",
          title: "Demo",
          mime: "video/mp4",
          natural_width: 1920,
        })
      }
      expect(state.images).toHaveLength(2)
      expect(state.images[0].videoUrl).toBeUndefined()
    })

    it("links to a file it cannot copy, and says so", async () => {
      const { CannotCopyError } = await import("./video-source.server")
      const refuse = () =>
        copyVideoFromUrl.mockRejectedValueOnce(new CannotCopyError("too large"))
      refuse()
      const added = await call("add_video", { url: "https://cdn.test/a.mp4" })
      expect(JSON.parse(text(added))).toMatchObject({
        source_url: "https://cdn.test/a.mp4",
        note: expect.stringContaining("too large"),
      })

      // Nothing suggests that this one would play.
      refuse()
      const page = await call("add_video", { url: "https://cdn.test/x" })
      expect(page.isError).toBe(true)
      expect(state.images).toHaveLength(1)
    })

    it("refuses a private address and an unknown folder up front", async () => {
      const local = await call("add_video", { url: "http://10.0.0.1/a.mp4" })
      expect(local.isError).toBe(true)
      const lost = await call("add_video", {
        url: "https://cdn.test/a.mp4",
        folder_id: "nope",
      })
      expect(lost.isError).toBe(true)
      expect(copyVideoFromUrl).not.toHaveBeenCalled()
    })

    const web = (answers: Record<string, () => Response>) =>
      vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async (input) => answers[String(input)]())
    const png = () => new Response(pngBytes())
    const page = () =>
      new Response("<html>", { headers: { "content-type": "text/html" } })

    it("adds an image from the web", async () => {
      web({ "https://cdn.test/a.png": png })
      const added = await call("add_image", { url: "https://cdn.test/a.png" })
      expect(JSON.parse(text(added))).toMatchObject({
        kind: "image",
        mime: "image/png",
      })
      expect(state.images).toHaveLength(1)
    })

    it("says what to do with the page of a post", async () => {
      web({ "https://social.test/post/1": page })
      const url = "https://social.test/post/1"
      const refused = await call("add_image", { url })
      expect(refused.isError).toBe(true)
      expect(text(refused)).toMatch(/web page.*add_image without url/)
    })

    it("gives upload links, one for each image, and adds nothing yet", async () => {
      const read = async (args: Record<string, unknown>) =>
        (
          JSON.parse(text(await call("add_image", args))) as {
            upload_urls: string[]
          }
        ).upload_urls
      expect(new Set(await read({ upload_count: 3 })).size).toBe(3)
      expect(uploadClaims).toMatchObject({ kind: "image", folderId: null })
      expect(await read({})).toHaveLength(1)
      expect(state.images).toEqual([])
    })

    it("adds the images that ChatGPT passes from the chat", async () => {
      const { tools } = await (await connect(true)).listTools()
      const tool = tools.find((entry) => entry.name === "add_image")
      expect(tool?._meta).toMatchObject({ "openai/fileParams": ["files"] })
      // ChatGPT refuses the tool unless each file is declared like this.
      expect(tool?.inputSchema.properties?.files).toMatchObject({
        type: "array",
        items: {
          type: "object",
          properties: {
            download_url: { type: "string" },
            file_id: { type: "string" },
            mime_type: { type: "string" },
            file_name: { type: "string" },
          },
          required: ["download_url", "file_id"],
        },
      })

      web({ "https://files.test/1": png, "https://files.test/2": page })
      const files = [
        { download_url: "https://files.test/1", file_id: "file_1" },
        {
          download_url: "https://files.test/2",
          file_id: "file_2",
          file_name: "notes.html",
        },
      ]
      const mixed = JSON.parse(text(await call("add_image", { files }))) as {
        added: unknown[]
        failed: unknown[]
      }
      expect(mixed.added).toHaveLength(1)
      expect(mixed.failed).toMatchObject([{ file: "notes.html" }])
      expect(state.images).toHaveLength(1)

      web({
        "https://files.test/1": () =>
          new Response(
            new ReadableStream({
              start: (body) => body.error(new TypeError("Network lost")),
            })
          ),
        "https://files.test/2": png,
      })
      const cut = JSON.parse(text(await call("add_image", { files })))
      expect(cut).toMatchObject({
        added: [{ kind: "image" }],
        failed: [{ file: "file 1", error: expect.stringContaining("broke") }],
      })
      expect(state.images).toHaveLength(2)

      web({ "https://files.test/2": page })
      const none = await call("add_image", { files: files.slice(1) })
      expect(none.isError).toBe(true)
    })

    it("refuses two sources, a shared position, and an unknown folder", async () => {
      const refuse = async (args: Record<string, unknown>) =>
        expect((await call("add_image", args)).isError).toBe(true)
      await refuse({ url: "https://cdn.test/a.png", upload_count: 1 })
      await refuse({ upload_count: 2, x: 1 })
      await refuse({ folder_id: "nope" })
      await refuse({ data: "" })
      expect(state.images).toEqual([])
    })

    it("gives links that upload videos to the chosen place", async () => {
      state.folders = [{ id: "shared", name: "Shared", x: 0, y: 0, z: 1 }]
      const answer = JSON.parse(
        text(
          await call("add_video", {
            upload_count: 1,
            board_id: "b",
            title: "Demo",
          })
        )
      ) as { upload_urls: string[]; example: string; max_bytes: number }
      expect(answer.upload_urls[0]).toMatch(
        /^https:\/\/markx\.app\/media\/upload\/[\w-]+$/
      )
      expect(answer.example).toContain("curl")
      expect(answer.max_bytes).toBe(95_000_000)
      expect(uploadClaims).toMatchObject({
        kind: "video",
        userId: "u1",
        boardId: "b",
        folderId: "shared",
        title: "Demo",
      })
      const several = await call("add_video", { upload_count: 3 })
      const { upload_urls: urls } = JSON.parse(text(several)) as typeof answer
      expect(new Set(urls).size).toBe(3)
      expect(state.images).toEqual([])
    })

    it("adds the videos that ChatGPT passes, and reports one that fails", async () => {
      const { tools } = await (await connect(true)).listTools()
      const tool = tools.find((entry) => entry.name === "add_video")
      expect(tool?._meta).toMatchObject({ "openai/fileParams": ["files"] })
      expect(tools.map(({ name }) => name)).not.toContain("create_video_upload")

      const { CannotCopyError } = await import("./video-source.server")
      copyVideoFromUrl
        .mockResolvedValueOnce({ mime: "video/mp4", width: 1920, height: 1080 })
        .mockRejectedValueOnce(new CannotCopyError("it is too large"))
      const answer = await call("add_video", {
        files: [1, 2].map((n) => ({
          download_url: `https://files.test/${n}.mp4`,
          file_id: `file_${n}`,
          file_name: `${n}.mp4`,
        })),
      })
      expect(JSON.parse(text(answer))).toMatchObject({
        added: [{ kind: "video", mime: "video/mp4" }],
        failed: [
          { file: "2.mp4", error: expect.stringContaining("too large") },
        ],
      })
      expect(
        copyVideoFromUrl.mock.calls.map((args: unknown[]) => args[2])
      ).toEqual(["https://files.test/1.mp4", "https://files.test/2.mp4"])
      // The address of a chat file expires, so no card may link to it.
      expect(state.images.map(({ videoUrl }) => videoUrl)).toEqual([undefined])
    })

    it("refuses two video sources, and one title for several", async () => {
      const refuse = async (args: Record<string, unknown>) =>
        expect((await call("add_video", args)).isError).toBe(true)
      await refuse({ url: "https://youtu.be/dQw4w9WgXcQ", upload_count: 1 })
      await refuse({ upload_count: 2, title: "Demo" })
    })
  })

  it("hides internal errors from the client", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    loadBoard.mockRejectedValueOnce(
      new Error("Failed query: select state params: secret-user-id")
    )
    const result = await (
      await connect(false)
    ).callTool({ name: "search", arguments: { query: "x" } })
    expect(result.isError).toBe(true)
    expect(text(result)).not.toContain("secret-user-id")
    expect(log).toHaveBeenCalled()
  })
})
