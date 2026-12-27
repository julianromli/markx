import { ConvexError, v } from "convex/values"

import { mutation, query } from "./_generated/server"
import type { MutationCtx } from "./_generated/server"
import { boardOp, clientItem, patchItem } from "./items"

/**
 * PROTOTYPE: there is no sign-in here, so anyone who can reach the deployment
 * can edit every board. Run it locally only. Before this goes to the cloud,
 * both functions need the owner/editor checks from `shared-board.server.ts`.
 */

const MAX_ITEMS = 1000
const MAX_CONTENT = 100_000

const findItem = (ctx: MutationCtx, board: string, itemId: string) =>
  ctx.db
    .query("items")
    .withIndex("by_board_and_itemId", (q) =>
      q.eq("board", board).eq("itemId", itemId)
    )
    .unique()

export const list = query({
  args: { board: v.string() },
  returns: v.array(clientItem),
  handler: async (ctx, { board }) => {
    const rows = await ctx.db
      .query("items")
      .withIndex("by_board_and_itemId", (q) => q.eq("board", board))
      .take(MAX_ITEMS)
    return rows.map(({ _id, _creationTime, board: _board, ...item }) => item)
  },
})

export const apply = mutation({
  args: { board: v.string(), op: boardOp },
  returns: v.null(),
  handler: async (ctx, { board, op }) => {
    if (op.type === "create") {
      if (op.item.kind === "note" && op.item.content.length > MAX_CONTENT) {
        throw new ConvexError("This note is too long.")
      }
      if (!(await findItem(ctx, board, op.item.itemId))) {
        await ctx.db.insert("items", { board, ...op.item })
      }
      return null
    }

    const count = op.type === "update" ? op.patches.length : op.itemIds.length
    if (count > MAX_ITEMS) throw new ConvexError("Too many items at once.")

    if (op.type === "remove") {
      for (const itemId of op.itemIds) {
        const row = await findItem(ctx, board, itemId)
        if (row) await ctx.db.delete(row._id)
      }
      return null
    }

    for (const patch of op.patches) {
      if ((patch.content?.length ?? 0) > MAX_CONTENT) {
        throw new ConvexError("This note is too long.")
      }
      // Someone may have deleted the card in the meantime. Deletes win.
      const row = await findItem(ctx, board, patch.itemId)
      if (row) await ctx.db.replace(row._id, patchItem(row, patch))
    }
    return null
  },
})
