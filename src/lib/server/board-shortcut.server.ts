import { shortcutPath } from "@/lib/markx/shared-board"
import type { AddShortcutResult } from "@/lib/markx/shared-board"
import { addFolder } from "@/lib/server/mcp/board-ops"
import { mutateBoard } from "@/lib/server/mcp/board-store.server"
import {
  loadSharedBoardByIdForCaller,
  loadSharedBoardSnapshotForCaller,
} from "@/lib/server/shared-board.server"

/**
 * Put a folder on the caller's Home that opens someone else's board.
 *
 * It holds a path and no content, so it takes no storage and gives no access
 * of its own: opening it checks the link or the membership again.
 */
export async function addBoardShortcutForUser(
  userId: string,
  board: { token: string } | { boardId: string }
): Promise<AddShortcutResult> {
  const snapshot =
    "token" in board
      ? await loadSharedBoardSnapshotForCaller(board.token, userId)
      : await loadSharedBoardByIdForCaller(userId, board.boardId)
  if (!snapshot) return { ok: false, reason: "not_found" }
  if (snapshot.role === "owner") return { ok: false, reason: "own_board" }

  // An editor keeps access when the link changes, so prefer that address.
  const asEditor = shortcutPath({ boardId: snapshot.boardId })
  const paths = [
    ...(snapshot.role === "editor" ? [asEditor] : []),
    ...("token" in board ? [shortcutPath(board)] : []),
  ]
  const path = paths[0]
  return mutateBoard<AddShortcutResult>({ userId }, (state) => {
    const known = state.folders.find(
      ({ shortcutTo }) => shortcutTo && paths.includes(shortcutTo)
    )
    if (known) {
      const result = { ok: true, folderId: known.id, isNew: false } as const
      if (known.shortcutTo === path) return { state, result }
      const folders = state.folders.map((folder) =>
        folder === known ? { ...folder, shortcutTo: path } : folder
      )
      return { state: { ...state, folders }, result }
    }
    const added = addFolder(state, {
      name: snapshot.title,
      color: snapshot.state.folders.at(0)?.color,
      shortcutTo: path,
    })
    return {
      state: added.state,
      result: { ok: true, folderId: added.folder.id, isNew: true },
    }
  })
}
