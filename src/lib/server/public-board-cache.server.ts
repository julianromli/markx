import { nanoid } from "nanoid"

import type { MarkxState } from "@/lib/markx/types"
import { readLatestWorkspaceVersion } from "@/lib/server/edge-kv.server"
import { loggableError } from "@/lib/server/log-error"

/** Everything a visitor of a share link needs, without who they are. */
export type PublicBoard = {
  boardId: string
  ownerUserId: string
  title: string
  slice: MarkxState
  coverStyle: string
  version: number
  updatedAt: string
  allowEdit: boolean
  /** The owner's workspace version this was read from. */
  workspaceVersion: number
  /** Files of the board's images, by asset id. */
  files: Record<string, { objectKey: string; mime: string }>
}

/** Without `board`, the object only marks that the last copy was dropped. */
type StoredBoard = {
  id: string
  loadedAt: number
  board?: PublicBoard
  /** Store no copy before this time (ms). */
  heldUntil?: number
}

/**
 * Also the longest a board can stay outdated if a version marker got lost. The
 * markers must outlive it, see `VERSION_EXPIRATION_TTL_S`.
 */
const MAX_AGE_MS = 24 * 60 * 60 * 1000
/**
 * A copy is dropped just before the change commits. Visits that start in this
 * time may still read the old state, so they must not store what they read.
 */
const HOLD_MS = 60 * 1000
/** Generated tokens and custom names are far shorter. */
const MAX_TOKEN_LENGTH = 200

/**
 * R2 rather than KV, because it is strongly consistent: once a link is turned
 * off, no location may serve the board from an old copy.
 */
const boardKey = (token: string) =>
  `public-boards/${encodeURIComponent(token)}.json`

async function getBucket(): Promise<R2Bucket> {
  const { env } = await import("cloudflare:workers")
  return env.MARKX_BUCKET
}

/** The id makes every object, and so its ETag, unique. */
function putBoard(
  bucket: R2Bucket,
  token: string,
  stored: Omit<StoredBoard, "id">,
  onlyIf?: R2PutOptions["onlyIf"]
) {
  return bucket.put(
    boardKey(token),
    JSON.stringify({ id: nanoid(), ...stored } satisfies StoredBoard),
    { onlyIf }
  )
}

async function isCurrent({ board, loadedAt }: StoredBoard): Promise<boolean> {
  if (!board || Date.now() - loadedAt > MAX_AGE_MS) return false
  const latest = await readLatestWorkspaceVersion(board.ownerUserId)
  return latest === null || latest <= board.workspaceVersion
}

/**
 * Answer from the stored copy of a board, or `load` and store it.
 *
 * A copy is only stored if the object did not change since before the load, so
 * a load that overlaps with {@link forgetPublicBoards} cannot undo it. When R2
 * fails, visitors get the board from the database.
 */
export async function cachedPublicBoard(
  token: string,
  load: () => Promise<PublicBoard | null>,
  { fresh = false } = {}
): Promise<PublicBoard | null> {
  if (token.length === 0 || token.length > MAX_TOKEN_LENGTH) return null

  let etag: string | undefined
  let held = false
  try {
    const object = await (await getBucket()).get(boardKey(token))
    if (object) {
      etag = object.etag
      const stored = await object.json<StoredBoard>()
      if (!fresh && stored.board && (await isCurrent(stored))) {
        return stored.board
      }
      held = (stored.heldUntil ?? 0) > Date.now()
    }
  } catch (error) {
    console.warn(
      "[markx public board] could not read the copy",
      loggableError(error)
    )
    return load()
  }

  const loadedAt = Date.now()
  const board = await load()
  // Made-up links must not fill the bucket.
  if (!board || held) return board
  try {
    await putBoard(
      await getBucket(),
      token,
      { loadedAt, board },
      etag ? { etagMatches: etag } : new Headers({ "If-None-Match": "*" })
    )
  } catch (error) {
    console.warn(
      "[markx public board] could not store a copy",
      loggableError(error)
    )
  }
  return board
}

/**
 * Drop the copies under `tokens`. Call it when a link shows or grants something
 * else, in the transaction that changes it (see `changeLink`), and let it undo
 * the change when it throws: an old copy could then still answer.
 *
 * Edits of the board's content need no call. They raise the workspace version.
 */
export async function forgetPublicBoards(
  tokens: readonly string[]
): Promise<void> {
  const bucket = await getBucket()
  await Promise.all(
    tokens.map(async (token) => {
      const forget = () =>
        putBoard(bucket, token, {
          loadedAt: 0,
          heldUntil: Date.now() + HOLD_MS,
        })
      await forget().catch(forget)
    })
  )
}
