import type { BoardOp } from "../../../convex/items"

/**
 * Operations the server has not confirmed yet, kept in localStorage.
 *
 * The Convex client already queues mutations while a tab is offline and sends
 * them on reconnect, but only in memory. This copy survives closing the tab.
 */
export type OutboxEntry = { id: string; op: BoardOp }

const storageKey = (board: string) => `markx:realtime-outbox:${board}`

export function readOutbox(board: string): OutboxEntry[] {
  try {
    const raw = window.localStorage.getItem(storageKey(board))
    return raw ? (JSON.parse(raw) as OutboxEntry[]) : []
  } catch {
    return []
  }
}

function writeOutbox(board: string, entries: OutboxEntry[]): void {
  try {
    if (entries.length === 0) window.localStorage.removeItem(storageKey(board))
    else window.localStorage.setItem(storageKey(board), JSON.stringify(entries))
  } catch {
    // Private browsing or a full disk: the in-memory queue still works.
  }
}

export function addToOutbox(board: string, op: BoardOp): string {
  const id = crypto.randomUUID()
  writeOutbox(board, [...readOutbox(board), { id, op }])
  return id
}

export function removeFromOutbox(board: string, id: string): void {
  writeOutbox(
    board,
    readOutbox(board).filter((entry) => entry.id !== id)
  )
}
