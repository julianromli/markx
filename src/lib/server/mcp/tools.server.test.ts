import { Client, InMemoryTransport } from "@modelcontextprotocol/client"
import { beforeEach, describe, expect, it, vi } from "vitest"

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
  fetchImageAssetForUser: vi.fn(),
  uploadImageAssetForUser: (...args: unknown[]) =>
    uploadImageAssetForUser(...(args as [])),
}))

const deleteSharedBoardForUser = vi.fn(async () => ({ ok: true }))
vi.mock("@/lib/server/shared-board.server", () => ({
  listMySharedBoardsForUser: async () =>
    [...state.folders.map((f) => f.id), "gone", "other"].map((id) => ({
      folderId: id,
      boardId: `board-${id}`,
      title: "",
    })),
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
})

describe("markx MCP server", () => {
  it("offers only read-only tools without write access", async () => {
    const { tools } = await (await connect(false)).listTools()
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "get_account",
      "get_folder_sharing",
      "get_image",
      "get_item",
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
        data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
      },
    })
    expect(added.isError).toBeFalsy()
    expect(uploadImageAssetForUser).toHaveBeenCalledWith(
      "owner",
      expect.objectContaining({ pending: true })
    )
    expect(state.images[0].folderId).toBe("shared")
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
    log.mockRestore()
  })
})
