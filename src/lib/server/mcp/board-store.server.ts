import { and, eq } from "drizzle-orm"

import { withDb } from "@/lib/db/client"
import type { Database } from "@/lib/db/client"
import { sharedBoardMembers, sharedBoards, workspaces } from "@/lib/db/schema"
import { createEmptyState } from "@/lib/markx/seed"
import type { MarkxState } from "@/lib/markx/types"
import { reconcileAssetRows } from "@/lib/server/assets.server"
import { publishWorkspaceVersion } from "@/lib/server/edge-kv.server"
import { ToolError } from "@/lib/server/mcp/tool-error"
import {
  applySliceToOwner,
  extractSlice,
  roleOnBoard,
} from "@/lib/server/shared-board.server"
import { parseWorkspaceState } from "@/lib/server/workspace-helpers"

/** The caller's own workspace, or a board someone shared with them. */
export type BoardTarget = { userId: string; boardId?: string }

export type Mutation<T> = {
  state: MarkxState
  result: T
  removedImageIds?: string[]
}

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0]

const NO_BOARD_ACCESS =
  "That shared board does not exist or you are not an editor of it. Call list_shared_boards to see the boards you can edit."

/** Resolve a board the user can change: their own, or as an editor. */
async function requireBoardAccess(
  db: Pick<Database, "select">,
  userId: string,
  boardId: string,
  /** Inside a transaction: hold both rows, so access cannot change under it. */
  options?: { lock: true }
): Promise<typeof sharedBoards.$inferSelect> {
  const boardQuery = db
    .select()
    .from(sharedBoards)
    .where(eq(sharedBoards.id, boardId))
    .limit(1)
  const board = (
    await (options?.lock ? boardQuery.for("update") : boardQuery)
  ).at(0)
  if (!board) throw new ToolError(NO_BOARD_ACCESS)
  if (board.ownerUserId === userId) return board
  const query = db
    .select({ userId: sharedBoardMembers.userId })
    .from(sharedBoardMembers)
    .where(
      and(
        eq(sharedBoardMembers.boardId, boardId),
        eq(sharedBoardMembers.userId, userId),
        eq(sharedBoardMembers.role, "editor")
      )
    )
    .limit(1)
  const member = await (options?.lock ? query.for("update") : query)
  if (member.length === 0) throw new ToolError(NO_BOARD_ACCESS)
  return board
}

/** Resolve a board the user can open, also as a viewer. */
async function requireBoardToRead(
  db: Pick<Database, "select">,
  userId: string,
  boardId: string
): Promise<typeof sharedBoards.$inferSelect> {
  const rows = await db
    .select()
    .from(sharedBoards)
    .where(eq(sharedBoards.id, boardId))
    .limit(1)
  const board = rows.at(0)
  if (!board || !(await roleOnBoard(db, board, userId))) {
    throw new ToolError(NO_BOARD_ACCESS)
  }
  return board
}

export async function loadBoard(
  target: BoardTarget,
  /** Set when nothing will be changed, so that viewers can use it too. */
  options?: { readOnly: true }
): Promise<{
  state: MarkxState
  /** Who the board, its items, and its image files belong to. */
  ownerUserId: string
}> {
  return withDb(async ({ db }) => {
    const board = target.boardId
      ? await (options?.readOnly ? requireBoardToRead : requireBoardAccess)(
          db,
          target.userId,
          target.boardId
        )
      : null
    const ownerUserId = board?.ownerUserId ?? target.userId
    const row = (
      await db
        .select({ state: workspaces.state })
        .from(workspaces)
        .where(eq(workspaces.userId, ownerUserId))
        .limit(1)
    ).at(0)
    const state = row ? parseWorkspaceState(row.state) : createEmptyState()
    return {
      ownerUserId,
      state: board ? extractSlice(state, board.folderId) : state,
    }
  })
}

function itemIds(state: MarkxState): string[] {
  const { folders, bookmarks, notes, images } = state
  return [...folders, ...bookmarks, ...notes, ...images].map(({ id }) => id)
}

async function lockWorkspace(tx: Transaction, userId: string) {
  const row = (
    await tx
      .select()
      .from(workspaces)
      .where(eq(workspaces.userId, userId))
      .limit(1)
      .for("update")
  ).at(0)
  if (!row) throw new ToolError("Workspace not found.")
  return row
}

/**
 * Read, change, and write a board in one transaction. The row lock makes
 * the change apply to the latest state, so it cannot drop a concurrent save.
 * The version bump makes open browser tabs merge it on their next save.
 *
 * `mutate` must be synchronous and pure. Throwing rolls everything back.
 */
export async function mutateBoard<T>(
  target: BoardTarget,
  mutate: (state: MarkxState) => Mutation<T>
): Promise<T> {
  return withDb(async ({ db }) => {
    const { boardId } = target
    let ownerUserId = target.userId
    if (boardId) {
      const board = await requireBoardAccess(db, target.userId, boardId)
      ownerUserId = board.ownerUserId
    } else {
      await db
        .insert(workspaces)
        .values({
          id: crypto.randomUUID(),
          userId: ownerUserId,
          state: createEmptyState(),
          version: 1,
        })
        .onConflictDoNothing()
    }

    const outcome = await db.transaction(async (tx) => {
      // Same lock order as saveSharedBoardForUser: board, then workspace.
      // Checked again under lock: the editor may have been removed since.
      const board = boardId
        ? await requireBoardAccess(tx, target.userId, boardId, { lock: true })
        : null
      const workspace = await lockWorkspace(tx, ownerUserId)
      const before = parseWorkspaceState(workspace.state)
      const visible = board ? extractSlice(before, board.folderId) : before
      const { state, result, removedImageIds } = mutate(visible)
      if (state === visible) return { result, version: null }
      if (board && board.ownerUserId !== target.userId) {
        const kept = new Set(itemIds(state))
        if (itemIds(visible).some((id) => !kept.has(id))) {
          throw new ToolError(
            "Nothing was deleted: only the owner of a shared board can delete from it."
          )
        }
        if (JSON.stringify(state.folders) !== JSON.stringify(visible.folders)) {
          throw new ToolError(
            "Nothing was changed: only the owner can change the folder of a shared board."
          )
        }
      }

      const after = board
        ? applySliceToOwner(before, board.folderId, state)
        : state

      await tx
        .update(workspaces)
        .set({
          state: after,
          version: workspace.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(workspaces.id, workspace.id))
      if (board) {
        await tx
          .update(sharedBoards)
          .set({ version: board.version + 1, updatedAt: new Date() })
          .where(eq(sharedBoards.id, board.id))
      }
      await reconcileAssetRows(tx, ownerUserId, after, removedImageIds)
      return { result, version: workspace.version + 1 }
    })
    if (outcome.version !== null) {
      await publishWorkspaceVersion(ownerUserId, outcome.version)
    }
    return outcome.result
  })
}
