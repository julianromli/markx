import { useEffect, useSyncExternalStore } from "react"

import { NEON_IDLE_POLL_MS } from "@/lib/neon-compute"
import { listBoardsForHome } from "@/lib/server/shared-board"

/** Board id by folder id. */
type SharedBoards = ReadonlyMap<string, string>

const NONE: SharedBoards = new Map()

let boards = NONE
/** Current names of other people's boards, by board id, for shortcuts. */
let titles: ReadonlyMap<string, string> = NONE
let owner: string | null = null
let loadedAt = 0
/** The running load. A load that is no longer this one was replaced. */
let running: symbol | null = null
/** Shared (id) or unshared (null) here since the running load started. */
let changes = new Map<string, string | null>()
const listeners = new Set<() => void>()

function publish(next: SharedBoards): void {
  boards = next
  for (const listener of listeners) listener()
}

function withChanges(base: SharedBoards): SharedBoards {
  const next = new Map(base)
  for (const [folderId, boardId] of changes) {
    if (boardId === null) next.delete(folderId)
    else next.set(folderId, boardId)
  }
  return next
}

/**
 * Load the folders `userId` shares, unless that happened recently. Every folder
 * the user opens calls this, and each load is a query that can wake Neon.
 */
export async function loadMySharedBoards(userId: string | null): Promise<void> {
  if (userId !== owner) {
    owner = userId
    loadedAt = 0
    running = null
    changes = new Map()
    titles = NONE
    if (boards.size > 0) publish(NONE)
  }
  if (!userId || running || Date.now() - loadedAt < NEON_IDLE_POLL_MS) return

  const load = Symbol("load")
  running = load
  changes = new Map()
  try {
    const found = await listBoardsForHome()
    if (running !== load) return
    loadedAt = Date.now()
    titles = new Map(found.titles.map((b) => [b.boardId, b.title]))
    publish(
      withChanges(new Map(found.mine.map((b) => [b.folderId, b.boardId])))
    )
  } catch {
    // The badges are decorative. The next board that opens tries again.
  } finally {
    if (running === load) running = null
  }
}

/**
 * Note that `userId` shared a folder, or with null that they no longer do. Does
 * nothing when someone else is signed in by now.
 */
export function setMySharedBoard(
  userId: string | null,
  folderId: string,
  boardId: string | null
): void {
  if (!userId || userId !== owner) return
  changes.set(folderId, boardId)
  publish(withChanges(boards))
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * The folders the signed-in user shares, for their badges and the dialog.
 * `openFolder` is what the user looks at; another one checks for an update.
 */
export function useMySharedBoards(
  userId: string | null,
  openFolder: string | null
): SharedBoards {
  useEffect(() => {
    void loadMySharedBoards(userId)
  }, [userId, openFolder])
  return useSyncExternalStore(
    subscribe,
    // Until the effect ran, the store still belongs to the previous user.
    () => (owner === userId ? boards : NONE),
    () => NONE
  )
}

/** Names of the boards that the signed-in user's shortcuts can open. */
export function useSharedTitles(
  userId: string | null
): ReadonlyMap<string, string> {
  return useSyncExternalStore(
    subscribe,
    () => (owner === userId ? titles : NONE),
    () => NONE
  )
}
