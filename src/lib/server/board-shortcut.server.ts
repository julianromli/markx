import type { AddShortcutResult } from "@/lib/markx/shared-board"
import { addFolder } from "@/lib/server/mcp/board-ops"
import { mutateBoard } from "@/lib/server/mcp/board-store.server"
import {
  addViewerForUser,
  loadSharedBoardByIdForCaller,
  loadSharedBoardSnapshotForCaller,
  removeMembership,
} from "@/lib/server/shared-board.server"

/**
 * Put a folder on the caller's Home that opens someone else's board.
 *
 * It has no content, so it takes no storage. The caller becomes a viewer of
 * the board, so that the shortcut also works when the link gets a new address.
 */
export async function addBoardShortcutForUser(
  user: { id: string; email: string },
  board: { token: string } | { boardId: string }
): Promise<AddShortcutResult> {
  const snapshot =
    "token" in board
      ? await loadSharedBoardSnapshotForCaller(board.token, user.id)
      : await loadSharedBoardByIdForCaller(user.id, board.boardId)
  if (!snapshot) return { ok: false, reason: "not_found" }
  if (snapshot.role === "owner") return { ok: false, reason: "own_board" }

  const { boardId, title } = snapshot
  if (!snapshot.role) await addViewerForUser(user, boardId)
  return mutateBoard<AddShortcutResult>({ userId: user.id }, (state) => {
    const known = state.folders.find((item) => item.shortcutTo === boardId)
    if (known) {
      return { state, result: { ok: true, folderId: known.id, isNew: false } }
    }
    const added = addFolder(state, {
      name: title,
      color: snapshot.state.folders.at(0)?.color,
      shortcutTo: boardId,
    })
    return {
      state: added.state,
      result: { ok: true, folderId: added.folder.id, isNew: true },
    }
  })
}

/** Leave a board of someone else: its shortcut goes, and so does the access. */
export async function leaveBoardForUser(
  userId: string,
  boardId: string
): Promise<void> {
  // The shortcut first: if this breaks off, the board is still listed under
  // "Shared with me", to try again.
  await mutateBoard({ userId }, (state) => {
    const folders = state.folders.filter((item) => item.shortcutTo !== boardId)
    const isGone = folders.length === state.folders.length
    return { state: isGone ? state : { ...state, folders }, result: null }
  })
  await removeMembership(userId, boardId)
}
