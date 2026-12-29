import { and, eq, inArray, isNull, or } from "drizzle-orm"

import { withDb } from "@/lib/db/client"
import {
  assets,
  sharedBoardLinks,
  sharedBoards,
  workspaces,
} from "@/lib/db/schema"
import { imageAssetIds } from "@/lib/markx/board-items"
import type { SharedBoardSnapshot } from "@/lib/markx/shared-board"
import type { StoredAsset } from "@/lib/server/assets.server"
import { noteBoardView } from "@/lib/server/board-views.server"
import {
  edgeCacheKey,
  readEdgeCache,
  writeEdgeCache,
} from "@/lib/server/edge-cache.server"
import { cachedPublicBoard } from "@/lib/server/public-board-cache.server"
import type { PublicBoard } from "@/lib/server/public-board-cache.server"
import {
  extractSlice,
  findSharedBoardImageByToken,
} from "@/lib/server/shared-board.server"
import { parseWorkspaceState } from "@/lib/server/workspace-helpers"

/** In one transaction, so the board, its version, and its files match. */
function readPublicBoard(token: string): Promise<PublicBoard | null> {
  return withDb(({ db }) =>
    db.transaction(async (tx) => {
      const rows = await tx
        .select({
          board: sharedBoards,
          allowEdit: sharedBoardLinks.allowEdit,
          state: workspaces.state,
          workspaceVersion: workspaces.version,
          updatedAt: workspaces.updatedAt,
        })
        .from(sharedBoardLinks)
        .innerJoin(sharedBoards, eq(sharedBoards.id, sharedBoardLinks.boardId))
        .innerJoin(workspaces, eq(workspaces.userId, sharedBoards.ownerUserId))
        .where(
          and(
            eq(sharedBoardLinks.token, token),
            or(sharedBoardLinks.allowRead, sharedBoardLinks.allowEdit)
          )
        )
        .limit(1)
      const row = rows.at(0)
      if (!row) return null

      const { board } = row
      const slice = extractSlice(parseWorkspaceState(row.state), board.folderId)
      const assetIds = slice.images.flatMap(imageAssetIds)
      const files =
        assetIds.length === 0
          ? []
          : await tx
              .select({
                id: assets.id,
                objectKey: assets.objectKey,
                mime: assets.mime,
              })
              .from(assets)
              .where(
                and(
                  eq(assets.userId, board.ownerUserId),
                  inArray(assets.id, assetIds),
                  isNull(assets.deletedAt)
                )
              )
      return {
        boardId: board.id,
        ownerUserId: board.ownerUserId,
        title: slice.folders.at(0)?.name ?? board.title,
        slice,
        coverStyle: board.coverStyle,
        version: board.version,
        updatedAt: row.updatedAt.toISOString(),
        allowEdit: row.allowEdit,
        workspaceVersion: row.workspaceVersion,
        files: Object.fromEntries(
          files.map(({ id, ...file }) => [id, file] as const)
        ),
      }
    })
  )
}

/**
 * The board behind a share link, while the link grants anything. Usually
 * answered without the database, and then up to about a minute behind the
 * owner's edits. Changes to the link itself apply at once.
 */
export function loadPublicBoard(
  token: string,
  options?: { fresh?: boolean }
): Promise<PublicBoard | null> {
  return cachedPublicBoard(token, () => readPublicBoard(token), options)
}

/** What a visitor who is not signed in sees. */
export async function loadSharedBoardSnapshotForGuest(
  token: string
): Promise<SharedBoardSnapshot | null> {
  const board = await loadPublicBoard(token)
  if (!board || board.slice.folders.length === 0) return null
  return {
    boardId: board.boardId,
    title: board.title,
    state: board.slice,
    version: board.version,
    updatedAt: board.updatedAt,
    access: board.allowEdit ? "edit" : "view",
    requiresLogin: board.allowEdit,
    role: null,
  }
}

/**
 * How long a location remembers the files of a board. Until then it can still
 * serve them after the link was turned off, so keep it short.
 */
const FILES_TTL_S = 30

/**
 * Image of a board opened through its link, while the link grants anything.
 * `origin` is the app's own, see {@link edgeCacheKey}.
 */
export async function findPublicBoardImage(
  origin: string,
  token: string,
  imageId: string
): Promise<StoredAsset | undefined> {
  const key = edgeCacheKey(origin, "board-files", token)
  const known = await (await readEdgeCache(key))?.json<PublicBoard["files"]>()
  if (known && Object.hasOwn(known, imageId)) return known[imageId]

  const board = await loadPublicBoard(token)
  if (!board) return
  if (Object.hasOwn(board.files, imageId)) {
    await writeEdgeCache(key, Response.json(board.files), FILES_TTL_S)
    return board.files[imageId]
  }
  // Added in the last minute, or its upload finished after the copy was made.
  const image = await findSharedBoardImageByToken(token, imageId)
  if (image) await loadPublicBoard(token, { fresh: true })
  return image
}

/** Count one public view. The client sends it once per browser session. */
export async function recordSharedBoardView(
  token: string,
  viewerSeed: string
): Promise<boolean> {
  const board = await loadPublicBoard(token)
  if (!board) return false
  await noteBoardView(board.boardId, viewerSeed)
  return true
}
