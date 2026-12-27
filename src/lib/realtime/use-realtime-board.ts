import { useConvexConnectionState, useMutation, useQuery } from "convex/react"
import { useCallback, useEffect, useMemo } from "react"
import { toast } from "sonner"

import { api } from "../../../convex/_generated/api"
import { patchItem } from "../../../convex/items"
import type { BoardOp, ClientItem } from "../../../convex/items"
import { addToOutbox, readOutbox, removeFromOutbox } from "./outbox"

/** The client-side twin of the `board.apply` mutation. */
export function applyOp(items: ClientItem[], op: BoardOp): ClientItem[] {
  if (op.type === "create") {
    return items.some((item) => item.itemId === op.item.itemId)
      ? items
      : [...items, op.item]
  }
  if (op.type === "remove") {
    const removed = new Set(op.itemIds)
    return items.filter((item) => !removed.has(item.itemId))
  }
  const patches = new Map(op.patches.map((patch) => [patch.itemId, patch]))
  return items.map((item) => {
    const patch = patches.get(item.itemId)
    return patch ? patchItem(item, patch) : item
  })
}

/** Live items of a board, and a `send` that shows its change immediately. */
export function useRealtimeBoard(board: string) {
  const items = useQuery(api.board.list, { board })
  const connection = useConvexConnectionState()
  const mutate = useMutation(api.board.apply)
  const apply = useMemo(
    () =>
      mutate.withOptimisticUpdate((store, args) => {
        const current = store.getQuery(api.board.list, { board: args.board })
        if (!current) return
        store.setQuery(
          api.board.list,
          { board: args.board },
          applyOp(current, args.op)
        )
      }),
    [mutate]
  )

  const deliver = useCallback(
    async (id: string, op: BoardOp) => {
      try {
        await apply({ board, op })
      } catch (error) {
        // The client retries lost connections itself, so this is a rejection
        // and sending it again cannot help.
        console.error("[markx realtime] change rejected", error)
        toast.error("That change could not be saved.")
      }
      removeFromOutbox(board, id)
    },
    [apply, board]
  )

  // Send what an earlier tab could not. Runs once per board.
  useEffect(() => {
    for (const { id, op } of readOutbox(board)) void deliver(id, op)
  }, [board, deliver])

  const send = useCallback(
    (op: BoardOp) => void deliver(addToOutbox(board, op), op),
    [board, deliver]
  )

  return {
    items,
    send,
    online: connection.isWebSocketConnected,
    pending: connection.inflightMutations,
  }
}
