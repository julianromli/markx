import { and, eq } from "drizzle-orm"

import { withDb } from "@/lib/db/client"
import type { Database } from "@/lib/db/client"
import { sharedBoardMembers, sharedBoards, workspaces } from "@/lib/db/schema"
import { countMarkxEntities } from "@/lib/markx/entity-count"
import { filterDeletedImageIdsForState } from "@/lib/markx/merge-workspace"
import { createEmptyState } from "@/lib/markx/seed"
import type { MarkxState } from "@/lib/markx/types"
import {
  activateAssetRows,
  softDeleteAssetRows,
} from "@/lib/server/assets.server"
import { ToolError } from "@/lib/server/mcp/tool-error"
import {
  applySliceToOwner,
  extractSlice,
} from "@/lib/server/shared-board.server"
import {
  assertWorkspaceEntityLimit,
  getEntitlementsForUser,
} from "@/lib/server/subscription.server"
import type { UserEntitlements } from "@/lib/server/subscription.server"
import { parseWorkspaceState } from "@/lib/server/workspace-helpers"

/** The caller's own workspace, or a board someone shared with them. */
export type BoardTarget = { userId: string; boardId?: string }

export type LoadedBoard = {
  /** Whose `assets` rows and R2 keys the board's images live under. */
  ownerUserId: string
  state: MarkxState
}

export type Mutation<T> = {
  state: MarkxState
  result: T
  removedImageIds?: string[]
  /** Assets stored as pending that this change puts on the board. */
  addedImageIds?: string[]
}

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0]

const NO_BOARD_ACCESS =
  "That shared board does not exist or you are not an editor of it. Call list_shared_boards to see the boards you can edit."

/** Resolve a board the user owns or was added to as an editor. */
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
        eq(sharedBoardMembers.userId, userId)
      )
    )
    .limit(1)
  const member = await (options?.lock ? query.for("update") : query)
  if (member.length === 0) throw new ToolError(NO_BOARD_ACCESS)
  return board
}

export async function loadBoard(target: BoardTarget): Promise<LoadedBoard> {
  return withDb(async ({ db }) => {
    const board = target.boardId
      ? await requireBoardAccess(db, target.userId, target.boardId)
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

function assertRoomToGrow(
  entitlements: UserEntitlements,
  before: MarkxState,
  after: MarkxState
): void {
  // Someone over the cap (an expired Pro plan) can still edit and clean up.
  if (countMarkxEntities(after) <= countMarkxEntities(before)) return
  const limit = assertWorkspaceEntityLimit(entitlements, after)
  if (limit.ok) return
  throw new ToolError(
    `Nothing was saved: the free plan is limited to ${limit.limit} items and this would make ${limit.count}. Remove items or upgrade to Pro (see get_account).`
  )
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
    // Outside the transaction: this may call the payment provider.
    const entitlements = await getEntitlementsForUser(
      ownerUserId,
      undefined,
      db
    )

    return db.transaction(async (tx) => {
      // Same lock order as saveSharedBoardForUser: board, then workspace.
      // Checked again under lock: the editor may have been removed since.
      const board = boardId
        ? await requireBoardAccess(tx, target.userId, boardId, { lock: true })
        : null
      const workspace = await lockWorkspace(tx, ownerUserId)
      const before = parseWorkspaceState(workspace.state)
      const visible = board ? extractSlice(before, board.folderId) : before
      const { state, result, removedImageIds, addedImageIds } = mutate(visible)
      if (state === visible) return result

      const after = board
        ? applySliceToOwner(before, board.folderId, state)
        : state
      assertRoomToGrow(entitlements, before, after)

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
      await softDeleteAssetRows(
        tx,
        ownerUserId,
        filterDeletedImageIdsForState(removedImageIds, after)
      )
      if (addedImageIds) {
        await activateAssetRows(tx, ownerUserId, addedImageIds)
      }
      return result
    })
  })
}
