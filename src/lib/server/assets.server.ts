import { and, eq, inArray, isNotNull, isNull, lt } from "drizzle-orm"

import { mapWithConcurrency } from "@/lib/concurrency"
import { withDb } from "@/lib/db/client"
import type { Database } from "@/lib/db/client"
import { assets } from "@/lib/db/schema"
import { imageAssetIds } from "@/lib/markx/board-items"
import { filterDeletedImageIdsForState } from "@/lib/markx/merge-workspace"
import type { MarkxState } from "@/lib/markx/types"
import {
  ASSET_CLEANUP_CONCURRENCY,
  ASSET_RETENTION_DAYS,
  assetKey,
} from "@/lib/server/asset-helpers"

type AssetMutationDb = Pick<Database, "update">

/**
 * Match asset rows to the workspace state being written, in the same
 * transaction: soft-delete the removed images, and restore any the state
 * still refers to. Undoing a delete brings an image back after its assets
 * were marked, and without the restore the cleanup cron would remove them.
 */
export async function reconcileAssetRows(
  db: AssetMutationDb,
  userId: string,
  state: MarkxState,
  deletedImageIds: string[] | undefined
): Promise<void> {
  const removed = filterDeletedImageIdsForState(deletedImageIds, state)
  if (removed.length > 0) {
    await db
      .update(assets)
      .set({ deletedAt: new Date() })
      .where(and(eq(assets.userId, userId), inArray(assets.id, removed)))
  }

  const referenced = state.images.flatMap(imageAssetIds)
  if (referenced.length > 0) {
    await db
      .update(assets)
      .set({ deletedAt: null })
      .where(
        and(
          eq(assets.userId, userId),
          isNotNull(assets.deletedAt),
          inArray(assets.id, referenced)
        )
      )
  }
}

export async function cleanupExpiredAssets(): Promise<void> {
  const { env } = await import("cloudflare:workers")

  await withDb(async ({ db }) => {
    const cutoff = new Date(
      Date.now() - ASSET_RETENTION_DAYS * 24 * 60 * 60 * 1000
    )
    const expired = await db
      .select({ id: assets.id, objectKey: assets.objectKey })
      .from(assets)
      .where(and(isNotNull(assets.deletedAt), lt(assets.deletedAt, cutoff)))

    const deletedIds = (
      await mapWithConcurrency(
        expired,
        ASSET_CLEANUP_CONCURRENCY,
        async (row) => {
          try {
            await env.MARKX_BUCKET.delete(row.objectKey)
            return row.id
          } catch (error) {
            console.error(
              `[asset cleanup] failed to delete ${row.objectKey}`,
              error
            )
            return null
          }
        }
      )
    ).filter((id): id is string => id !== null)

    if (deletedIds.length > 0) {
      await db
        .delete(assets)
        .where(
          and(
            inArray(assets.id, deletedIds),
            isNotNull(assets.deletedAt),
            lt(assets.deletedAt, cutoff)
          )
        )
    }
  })
}

/**
 * Store an image under the user's private prefix and record the row.
 *
 * A `pending` asset starts out soft-deleted: `reconcileAssetRows` restores it
 * when a board that uses it is saved, and the cleanup cron takes it otherwise.
 */
export async function uploadImageAssetForUser(
  userId: string,
  input: { imageId: string; file: Blob; pending?: boolean }
) {
  const mime = input.file.type
  const deletedAt = input.pending ? new Date() : null
  const objectKey = assetKey(userId, input.imageId)
  const { env } = await import("cloudflare:workers")

  return withDb(async ({ db }) => {
    return db.transaction(async (tx) => {
      const inserted = await tx
        .insert(assets)
        .values({
          id: input.imageId,
          userId,
          objectKey,
          mime,
          deletedAt,
        })
        .onConflictDoNothing()
        .returning({ id: assets.id })

      if (inserted.length === 0) {
        const existingRows = await tx
          .select({
            userId: assets.userId,
            objectKey: assets.objectKey,
          })
          .from(assets)
          .where(eq(assets.id, input.imageId))
          .limit(1)

        if (existingRows.length === 0) {
          return { ok: false as const, reason: "image_id_conflict" as const }
        }
        const existing = existingRows[0]
        if (existing.userId !== userId || existing.objectKey !== objectKey) {
          return { ok: false as const, reason: "image_id_conflict" as const }
        }
      }

      try {
        await env.MARKX_BUCKET.put(objectKey, input.file, {
          httpMetadata: { contentType: mime },
        })

        await tx
          .update(assets)
          .set({ mime, deletedAt })
          .where(and(eq(assets.id, input.imageId), eq(assets.userId, userId)))

        return { ok: true as const, imageId: input.imageId, objectKey }
      } catch (error) {
        // The transaction rolls back a newly inserted reservation. Remove
        // the corresponding object while competing inserts are still blocked.
        if (inserted.length > 0) {
          try {
            await env.MARKX_BUCKET.delete(objectKey)
          } catch (cleanupError) {
            console.error(
              `[asset upload] failed to compensate ${objectKey}`,
              cleanupError
            )
          }
        }
        throw error
      }
    })
  })
}

/**
 * Private response for an asset row the caller may read (404 without one).
 * Streams from R2, so the object's size never counts against Worker memory.
 */
export async function streamPrivateAsset(
  row: { objectKey: string; mime: string } | undefined
): Promise<Response> {
  const { env } = await import("cloudflare:workers")
  const object = row ? await env.MARKX_BUCKET.get(row.objectKey) : null
  if (!row || !object) return new Response("Not Found", { status: 404 })

  return new Response(object.body, {
    headers: {
      "Content-Type": object.httpMetadata?.contentType ?? row.mime,
      "Content-Length": String(object.size),
      // The client keeps its own copy.
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  })
}

export async function fetchImageAssetForUser(
  userId: string,
  imageId: string
): Promise<Response> {
  const rows = await withDb(({ db }) =>
    db
      .select({ objectKey: assets.objectKey, mime: assets.mime })
      .from(assets)
      .where(
        and(
          eq(assets.id, imageId),
          eq(assets.userId, userId),
          isNull(assets.deletedAt)
        )
      )
      .limit(1)
  )
  return streamPrivateAsset(rows.at(0))
}
