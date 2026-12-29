import {
  and,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  min,
  sql,
} from "drizzle-orm"
import type { SQL } from "drizzle-orm"

import { withDb } from "@/lib/db/client"
import type { Database } from "@/lib/db/client"
import { assets, workspaces } from "@/lib/db/schema"
import { imageAssetIds } from "@/lib/markx/board-items"
import { ASSET_RETENTION_MS } from "@/lib/markx/image-limits"
import { filterDeletedImageIdsForState } from "@/lib/markx/merge-workspace"
import type { MarkxState } from "@/lib/markx/types"
import { ASSET_CLEANUP_BATCH, assetKey } from "@/lib/server/asset-helpers"
import {
  noteAssetPurgeDue,
  readAssetPurgeDue,
  resetAssetPurgeDue,
} from "@/lib/server/edge-kv.server"

type AssetMutationDb = Pick<Database, "update">

const purgeCutoff = () => new Date(Date.now() - ASSET_RETENTION_MS)

/** The caller's assets among `ids` that are not marked as deleted yet. */
function liveAssets(userId: string, ids: string[]): SQL | undefined {
  return and(
    eq(assets.userId, userId),
    // Marking again would make an expired row look restorable.
    isNull(assets.deletedAt),
    inArray(assets.id, ids)
  )
}

/**
 * The caller's soft-deleted assets among `ids` that can still be restored.
 *
 * Rows past the retention period cannot: the cron may already have deleted
 * their objects. The client uploads those images again.
 */
function restorableAssets(userId: string, ids: string[]): SQL | undefined {
  return and(
    eq(assets.userId, userId),
    gte(assets.deletedAt, purgeCutoff()),
    inArray(assets.id, ids)
  )
}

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
      .where(liveAssets(userId, removed))
    await noteAssetPurgeDue(Date.now() + ASSET_RETENTION_MS)
  }

  const referenced = state.images.flatMap(imageAssetIds)
  if (referenced.length > 0) {
    await db
      .update(assets)
      .set({ deletedAt: null })
      .where(restorableAssets(userId, referenced))
  }
}

/**
 * Replace a workspace that is still at `baseVersion`, and match its asset rows
 * like {@link reconcileAssetRows}. Returns undefined when the version moved on,
 * and then changes nothing.
 *
 * This is what every autosave runs, so it is a single statement: one round
 * trip, and Postgres commits or undoes all of it.
 */
export async function writeWorkspaceAt(
  db: Database,
  userId: string,
  input: { state: MarkxState; baseVersion: number; deletedImageIds?: string[] }
): Promise<{ version: number; updatedAt: Date } | undefined> {
  const { state, baseVersion } = input
  const saved = db.$with("saved").as(
    db
      .update(workspaces)
      .set({ state, version: baseVersion + 1, updatedAt: new Date() })
      .where(
        and(eq(workspaces.userId, userId), eq(workspaces.version, baseVersion))
      )
      .returning({
        version: workspaces.version,
        updatedAt: workspaces.updatedAt,
      })
  )
  const isSaved = sql`exists (select 1 from ${saved})`
  const removed = filterDeletedImageIdsForState(input.deletedImageIds, state)
  const referenced = state.images.flatMap(imageAssetIds)

  // Postgres runs these updates although nothing selects from them. They never
  // touch the same row: an image that the state refers to is not removed.
  const assetUpdates = []
  if (removed.length > 0) {
    assetUpdates.push(
      db.$with("removed").as(
        db
          .update(assets)
          .set({ deletedAt: new Date() })
          .where(and(isSaved, liveAssets(userId, removed)))
          .returning({ id: assets.id })
      )
    )
  }
  if (referenced.length > 0) {
    assetUpdates.push(
      db.$with("restored").as(
        db
          .update(assets)
          .set({ deletedAt: null })
          .where(and(isSaved, restorableAssets(userId, referenced)))
          .returning({ id: assets.id })
      )
    )
  }
  const rows = await db
    .with(saved, ...assetUpdates)
    .select()
    .from(saved)
  const row = rows.at(0)
  if (row && removed.length > 0) {
    await noteAssetPurgeDue(Date.now() + ASSET_RETENTION_MS)
  }
  return row
}

/**
 * Daily cron entry. Skips the database, and so a Neon wake, on days when no
 * asset is due. Sundays always run, in case KV lost the due time.
 */
export async function cleanupExpiredAssetsIfDue(now: Date): Promise<void> {
  if (now.getUTCDay() !== 0) {
    const dueAt = await readAssetPurgeDue()
    if (dueAt === null || dueAt > now.getTime()) return
  }
  await cleanupExpiredAssets()
}

/**
 * Purge assets removed longer ago than the retention period.
 *
 * Saves never restore these rows, so only a new upload can compete. Each
 * batch keeps its rows locked while the objects are deleted: an upload either
 * holds the row first, and the batch skips it, or finds it gone and retries.
 * If R2 or the database fails, the rows stay expired for the next run.
 */
export async function cleanupExpiredAssets(): Promise<void> {
  const { env } = await import("cloudflare:workers")
  const cutoff = purgeCutoff()

  await withDb(async ({ db }) => {
    let purged: number
    do {
      purged = await db.transaction(async (tx) => {
        const expired = await tx
          .select({ id: assets.id, objectKey: assets.objectKey })
          .from(assets)
          .where(lt(assets.deletedAt, cutoff))
          .limit(ASSET_CLEANUP_BATCH)
          .for("update", { skipLocked: true })
        if (expired.length === 0) return 0

        await env.MARKX_BUCKET.delete(expired.map((row) => row.objectKey))
        await tx.delete(assets).where(
          inArray(
            assets.id,
            expired.map((row) => row.id)
          )
        )
        return expired.length
      })
    } while (purged > 0)

    const [next] = await db
      .select({ deletedAt: min(assets.deletedAt) })
      .from(assets)
    // With nothing left, still look again in a week: a save that is committing
    // a delete right now is not visible here, and relies on this time.
    await resetAssetPurgeDue(
      (next.deletedAt?.getTime() ?? Date.now()) + ASSET_RETENTION_MS
    )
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
  input: {
    imageId: string
    file: Blob
    pending?: boolean
    /** Refuse an id that is already in use, instead of storing over it. */
    onlyNew?: boolean
  }
) {
  const mime = input.file.type
  const deletedAt = input.pending ? new Date() : null
  const objectKey = assetKey(userId, input.imageId)
  if (deletedAt) {
    await noteAssetPurgeDue(deletedAt.getTime() + ASSET_RETENTION_MS)
  }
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
        if (input.onlyNew) {
          return { ok: false as const, reason: "image_id_conflict" as const }
        }
        const existingRows = await tx
          .select({
            userId: assets.userId,
            objectKey: assets.objectKey,
          })
          .from(assets)
          .where(eq(assets.id, input.imageId))
          .limit(1)
          // Keep the cleanup away from this row until the upload commits.
          .for("update")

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
 * Store a large upload straight from the request, without holding it in
 * memory. The row starts out soft-deleted, so an upload that breaks off is
 * cleaned up like a removed image. No transaction stays open meanwhile: on a
 * phone this can take minutes.
 */
export async function streamVideoAssetForUser(
  userId: string,
  input: {
    assetId: string
    mime: string
    body: ReadableStream
    /** Refuse an id that was used before, even by an upload that broke off. */
    onlyNew?: boolean
  }
): Promise<{ ok: boolean }> {
  const { assetId, mime, body, onlyNew } = input
  const objectKey = assetKey(userId, assetId)
  const isOwn = and(
    eq(assets.id, assetId),
    eq(assets.userId, userId),
    eq(assets.objectKey, objectKey)
  )
  const deletedAt = new Date()
  await noteAssetPurgeDue(deletedAt.getTime() + ASSET_RETENTION_MS)

  const reserved = await withDb(async ({ db }) => {
    const row = { id: assetId, userId, objectKey, mime, deletedAt }
    if (onlyNew) {
      return db
        .insert(assets)
        .values(row)
        .onConflictDoNothing()
        .returning({ id: assets.id })
    }
    await db
      .insert(assets)
      .values(row)
      .onConflictDoUpdate({
        target: assets.id,
        // Keep the cleanup away from a row that is about to expire.
        set: { deletedAt },
        setWhere: and(isOwn, isNotNull(assets.deletedAt)),
      })
    return db.select({ id: assets.id }).from(assets).where(isOwn).limit(1)
  })
  // The id is someone else's, or taken.
  if (reserved.length === 0) return { ok: false }

  const { env } = await import("cloudflare:workers")
  await env.MARKX_BUCKET.put(objectKey, body, {
    httpMetadata: { contentType: mime },
  })
  // Deleted from the board meanwhile, or not saved to it yet: the row stays
  // pending, for the next save to restore or the cleanup to take.
  const onBoard = sql`exists (
    select 1 from ${workspaces}
    where ${workspaces.userId} = ${userId}
      and ${workspaces.state} @> jsonb_build_object('images', jsonb_build_array(
        jsonb_build_object('imageId', ${assetId}::text)
      ))
  )`
  const stored = await withDb(({ db }) =>
    db
      .update(assets)
      .set({
        mime,
        deletedAt: sql`case when ${onBoard} then null else ${assets.deletedAt} end`,
      })
      .where(isOwn)
      .returning({ id: assets.id })
  )
  return { ok: stored.length > 0 }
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

export type StoredAsset = { objectKey: string; mime: string }

export async function findAssetForUser(
  userId: string,
  imageId: string
): Promise<StoredAsset | undefined> {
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
  return rows.at(0)
}

/** {@link findAssetForUser} of several at once; missing ones are left out. */
export async function findAssetsForUser(
  userId: string,
  assetIds: string[]
): Promise<Map<string, StoredAsset>> {
  const rows = await withDb(({ db }) =>
    db
      .select({
        id: assets.id,
        objectKey: assets.objectKey,
        mime: assets.mime,
      })
      .from(assets)
      .where(
        and(
          inArray(assets.id, assetIds),
          eq(assets.userId, userId),
          isNull(assets.deletedAt)
        )
      )
  )
  return new Map(rows.map(({ id, ...asset }) => [id, asset]))
}

export async function fetchImageAssetForUser(
  userId: string,
  imageId: string
): Promise<Response> {
  return streamPrivateAsset(await findAssetForUser(userId, imageId))
}
